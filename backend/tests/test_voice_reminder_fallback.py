from datetime import datetime, timezone
import unittest
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

from backend.schemas import AIDraftTask, DraftResponse
from backend.services.ai_service import _recover_trailing_reminder, parse_brain_dump


class VoiceReminderFallbackTest(unittest.IsolatedAsyncioTestCase):
    async def test_recovers_spoken_time_when_model_omits_reminder(self):
        phrase = "Find and buy a shelf for inside my cupboards at three p.m."
        response = (
            '{"tasks":[{"content":"Find and buy a shelf for inside my cupboards at 3 pm",'
            '"project_name":"Daily","reminder_times":[]}]}'
        )
        zone = ZoneInfo("Asia/Kolkata")
        now = datetime(2026, 12, 2, 10, 30, tzinfo=zone)
        with patch("backend.services.ai_service.datetime", wraps=datetime) as clock:
            clock.now.return_value = now
            with patch("backend.services.ai_service.draft_with_pi", new=AsyncMock(return_value=response)):
                draft = (await parse_brain_dump(phrase, timezone_name=zone.key)).tasks[0]

        self.assertEqual(draft.content, "Find and buy a shelf for inside my cupboards")
        self.assertEqual(draft.project_name, "Daily")
        self.assertIsNone(draft.due_at)
        self.assertEqual(draft.reminder_times, [datetime(2026, 12, 2, 9, 30, tzinfo=timezone.utc)])

    def test_time_passed_uses_tomorrow(self):
        draft = DraftResponse(tasks=[AIDraftTask(content="Buy shelf, set 3 p.m.")])
        _recover_trailing_reminder(
            draft, draft.tasks[0].content,
            datetime(2026, 12, 2, 16, tzinfo=ZoneInfo("Asia/Kolkata")),
        )
        self.assertEqual(draft.tasks[0].content, "Buy shelf")
        self.assertEqual(draft.tasks[0].reminder_times, [datetime(2026, 12, 3, 9, 30, tzinfo=timezone.utc)])

    def test_ambiguous_and_explicit_schedules_use_the_original_draft(self):
        for phrase in (
            "Buy shelf tomorrow at 3 pm",
            "Buy shelf by 3 pm",
            "Buy shelf in UTC at 3 pm",
            "Call at 2 pm and buy shelf at 3 pm",
        ):
            with self.subTest(phrase=phrase):
                draft = DraftResponse(tasks=[AIDraftTask(content=phrase)])
                _recover_trailing_reminder(draft, phrase, datetime(2026, 12, 2, 10, tzinfo=timezone.utc))
                self.assertEqual(draft.tasks[0].content, phrase)
                self.assertEqual(draft.tasks[0].reminder_times, [])

    def test_existing_reminder_is_preserved(self):
        reminder = datetime(2026, 12, 4, 15, tzinfo=timezone.utc)
        task = AIDraftTask(content="Buy shelf", reminder_times=[reminder])
        _recover_trailing_reminder(
            DraftResponse(tasks=[task]), "Buy shelf at 3 pm",
            datetime(2026, 12, 2, 10, tzinfo=timezone.utc),
        )
        self.assertEqual(task.reminder_times, [reminder])
