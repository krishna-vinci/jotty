import re


SECONDS_PER_UNIT = {
    "day": 24 * 60 * 60,
    "week": 7 * 24 * 60 * 60,
    "month": 30 * 24 * 60 * 60,
    "year": 365 * 24 * 60 * 60,
}

REPEAT_RULE_PATTERN = re.compile(
    r"^every\s+(?:(?P<count>\d+)\s+)?(?P<unit>day|days|week|weeks|month|months|year|years)$",
    re.IGNORECASE,
)

SHORTCUT_RULES = {
    "daily": "every day",
    "weekly": "every week",
    "monthly": "every month",
    "yearly": "every year",
}


def parse_repeat_rule(rule: str | None) -> tuple[int | None, int | None, str | None]:
    if rule is None:
        return None, None, None

    normalized = SHORTCUT_RULES.get(rule.strip().lower(), rule.strip().lower())
    if not normalized:
        return None, None, None

    match = REPEAT_RULE_PATTERN.match(normalized)
    if not match:
        raise ValueError("Unsupported repeat rule")

    count = int(match.group("count") or 1)
    unit = match.group("unit").lower().rstrip("s")
    repeat_after = count * SECONDS_PER_UNIT[unit]
    display_unit = unit if count == 1 else f"{unit}s"
    display_rule = f"every {count} {display_unit}" if count != 1 else f"every {unit}"
    return repeat_after, 0, display_rule


def format_repeat_rule(repeat_after: int | None, repeat_mode: int | None) -> str | None:
    if not repeat_after:
        return None

    for unit, seconds in reversed(tuple(SECONDS_PER_UNIT.items())):
        if repeat_after % seconds == 0:
            count = repeat_after // seconds
            if count >= 1:
                display_unit = unit if count == 1 else f"{unit}s"
                return f"every {count} {display_unit}" if count != 1 else f"every {unit}"

    return f"every {repeat_after} seconds"
