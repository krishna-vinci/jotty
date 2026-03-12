export type QuickAddParseResult = {
	cleanContent: string;
	labels: string[];
	priority?: 1 | 2 | 3 | 4 | 5;
	assignees: string[];
	projectName?: string;
	dueAt?: string;
	repeatRule?: string;
	unknownTokens: string[];
};

const WEEKDAYS = [
	'sunday',
	'monday',
	'tuesday',
	'wednesday',
	'thursday',
	'friday',
	'saturday'
] as const;

const dedupe = (values: string[]): string[] => {
	const seen = new Set<string>();
	const result: string[] = [];

	for (const value of values) {
		const cleaned = value.trim();
		if (!cleaned) {
			continue;
		}

		const key = cleaned.toLowerCase();
		if (seen.has(key)) {
			continue;
		}

		seen.add(key);
		result.push(cleaned);
	}

	return result;
};

const normalizeWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

const setTimeOnDate = (date: Date, timeToken?: string | null): Date => {
	const out = new Date(date);

	if (!timeToken) {
		out.setHours(9, 0, 0, 0);
		return out;
	}

	const trimmed = timeToken.trim().toLowerCase();
	const hhmmMatch = trimmed.match(/^(\d{1,2}):(\d{2})$/);
	if (hhmmMatch) {
		const hours = Number(hhmmMatch[1]);
		const minutes = Number(hhmmMatch[2]);
		if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
			out.setHours(hours, minutes, 0, 0);
			return out;
		}
	}

	const ampmMatch = trimmed.match(/^(\d{1,2})(am|pm)$/);
	if (ampmMatch) {
		let hours = Number(ampmMatch[1]);
		const period = ampmMatch[2];
		if (hours >= 1 && hours <= 12) {
			if (period === 'pm' && hours < 12) {
				hours += 12;
			}
			if (period === 'am' && hours === 12) {
				hours = 0;
			}
			out.setHours(hours, 0, 0, 0);
			return out;
		}
	}

	out.setHours(9, 0, 0, 0);
	return out;
};

const getNextWeekday = (weekday: string): Date => {
	const today = new Date();
	today.setHours(0, 0, 0, 0);

	const target = WEEKDAYS.indexOf(weekday as (typeof WEEKDAYS)[number]);
	if (target < 0) {
		return today;
	}

	const current = today.getDay();
	let diff = (target - current + 7) % 7;
	if (diff === 0) {
		diff = 7;
	}

	const next = new Date(today);
	next.setDate(today.getDate() + diff);
	return next;
};

const parseDateToken = (dateToken: string): Date | null => {
	const token = dateToken.trim().toLowerCase();
	const now = new Date();

	if (token === 'today') {
		return now;
	}

	if (token === 'tonight') {
		const out = new Date(now);
		out.setHours(20, 0, 0, 0);
		return out;
	}

	if (token === 'tomorrow') {
		const out = new Date(now);
		out.setDate(out.getDate() + 1);
		return out;
	}

	if (token === 'next week') {
		const out = new Date(now);
		out.setDate(out.getDate() + 7);
		return out;
	}

	if (token === 'later this week' || token === 'this weekend') {
		return getNextWeekday('friday');
	}

	if (token === 'later next week') {
		const out = getNextWeekday('monday');
		out.setDate(out.getDate() + 4);
		return out;
	}

	if (token === 'next month') {
		const out = new Date(now);
		out.setMonth(out.getMonth() + 1, 1);
		return out;
	}

	if (token === 'end of month') {
		return new Date(now.getFullYear(), now.getMonth() + 1, 0);
	}

	const nextWeekdayMatch = token.match(/^next\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/);
	if (nextWeekdayMatch) {
		const out = getNextWeekday(nextWeekdayMatch[1]);
		out.setDate(out.getDate() + 7);
		return out;
	}

	if (WEEKDAYS.includes(token as (typeof WEEKDAYS)[number])) {
		return getNextWeekday(token);
	}

	const inRelativeMatch = token.match(/^in\s+(\d+)\s+(hour|hours|day|days|week|weeks|month|months)$/);
	if (inRelativeMatch) {
		const amount = Number(inRelativeMatch[1]);
		const unit = inRelativeMatch[2];
		const out = new Date(now);
		if (unit.startsWith('hour')) {
			out.setHours(out.getHours() + amount);
			return out;
		}
		if (unit.startsWith('day')) {
			out.setDate(out.getDate() + amount);
			return out;
		}
		if (unit.startsWith('week')) {
			out.setDate(out.getDate() + amount * 7);
			return out;
		}
		if (unit.startsWith('month')) {
			out.setMonth(out.getMonth() + amount);
			return out;
		}
	}

	const yyyyMmDd = token.match(/^(\d{4})-(\d{2})-(\d{2})$/);
	if (yyyyMmDd) {
		const out = new Date(Number(yyyyMmDd[1]), Number(yyyyMmDd[2]) - 1, Number(yyyyMmDd[3]));
		return Number.isNaN(out.getTime()) ? null : out;
	}

	const ddMmYyyyDots = token.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
	if (ddMmYyyyDots) {
		const out = new Date(Number(ddMmYyyyDots[3]), Number(ddMmYyyyDots[2]) - 1, Number(ddMmYyyyDots[1]));
		return Number.isNaN(out.getTime()) ? null : out;
	}

	const mmDdYyyySlashes = token.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (mmDdYyyySlashes) {
		const out = new Date(Number(mmDdYyyySlashes[3]), Number(mmDdYyyySlashes[1]) - 1, Number(mmDdYyyySlashes[2]));
		return Number.isNaN(out.getTime()) ? null : out;
	}

	const monthDayMatch = token.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+(\d{1,2})$/);
	if (monthDayMatch) {
		const parsed = new Date(`${monthDayMatch[1]} ${monthDayMatch[2]}, ${now.getFullYear()}`);
		return Number.isNaN(parsed.getTime()) ? null : parsed;
	}

	const ordinalDay = token.match(/^(\d{1,2})(st|nd|rd|th)$/);
	if (ordinalDay) {
		const out = new Date(now.getFullYear(), now.getMonth(), Number(ordinalDay[1]));
		return Number.isNaN(out.getTime()) ? null : out;
	}

	const nativeParsed = new Date(token);
	if (!Number.isNaN(nativeParsed.getTime())) {
		return nativeParsed;
	}

	return null;
};

const DATE_PATTERNS: RegExp[] = [
	/\b(today|tonight|tomorrow|next\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|this\s+weekend|later\s+this\s+week|later\s+next\s+week|next\s+week|next\s+month|end\s+of\s+month|in\s+\d+\s+(?:hour|hours|day|days|week|weeks|month|months)|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i,
	/\b\d{4}-\d{2}-\d{2}\b/,
	/\b\d{1,2}\.\d{1,2}\.\d{4}\b/,
	/\b\d{1,2}\/\d{1,2}\/\d{4}\b/,
	/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}\b/i,
	/\b\d{1,2}(?:st|nd|rd|th)\b/i
];

const parseDueAt = (input: string): { dueAt?: string; content: string } => {
	let content = input;
	let dueDate: Date | null = null;
	let consumedDateToken: string | null = null;

	for (const pattern of DATE_PATTERNS) {
		const match = content.match(pattern);
		if (!match || !match[0]) {
			continue;
		}

		const parsed = parseDateToken(match[0]);
		if (!parsed) {
			continue;
		}

		dueDate = parsed;
		consumedDateToken = match[0];
		break;
	}

	if (!dueDate || !consumedDateToken) {
		return { content };
	}

	content = content.replace(consumedDateToken, ' ');

	let timeToken: string | null = null;
	const timeMatch = content.match(/\bat\s+(\d{1,2}:\d{2}|\d{1,2}(?:am|pm))\b/i);
	if (timeMatch) {
		timeToken = timeMatch[1];
		content = content.replace(timeMatch[0], ' ');
	}

	const withTime = setTimeOnDate(dueDate, timeToken);
	return {
		dueAt: withTime.toISOString(),
		content
	};
};

export const parseQuickAdd = (rawInput: string): QuickAddParseResult => {
	let working = rawInput;
	const labels: string[] = [];
	const assignees: string[] = [];
	const unknownTokens: string[] = [];
	let projectName: string | undefined;
	let priority: 1 | 2 | 3 | 4 | 5 | undefined;
	let repeatRule: string | undefined;

	working = working.replace(/\*(?:"([^"]+)"|'([^']+)')/g, (_full, quotedA: string, quotedB: string) => {
		labels.push((quotedA || quotedB || '').trim());
		return ' ';
	});

	working = working.replace(/\+\s*(?:"([^"]+)"|'([^']+)')/g, (_full, quotedA: string, quotedB: string) => {
		const parsed = (quotedA || quotedB || '').trim();
		if (parsed) {
			projectName = parsed;
		}
		return ' ';
	});

	working = working.replace(/\*([a-zA-Z0-9._-]+)/g, (_full, label: string) => {
		labels.push(label);
		return ' ';
	});

	working = working.replace(/\+([a-zA-Z0-9._-]+)/g, (_full, project: string) => {
		projectName = project;
		return ' ';
	});

	working = working.replace(/@([a-zA-Z0-9._-]+)/g, (_full, assignee: string) => {
		assignees.push(assignee);
		return ' ';
	});

	working = working.replace(/!([1-5])\b/g, (_full, parsedPriority: string) => {
		priority = Number(parsedPriority) as 1 | 2 | 3 | 4 | 5;
		return ' ';
	});

	working = working.replace(/\bevery(?:\s+\d+)?\s+(?:minute|minutes|hour|hours|day|days|week|weeks|month|months|year|years)\b/gi, (matched) => {
		repeatRule = normalizeWhitespace(matched.toLowerCase());
		return ' ';
	});

	const due = parseDueAt(working);
	working = due.content;

	const unknownMatches = working.match(/(?:\+|\*|@|!)[^\s]+/g);
	if (unknownMatches) {
		unknownTokens.push(...unknownMatches.map((token) => token.trim()));
		for (const token of unknownMatches) {
			working = working.replace(token, ' ');
		}
	}

	return {
		cleanContent: normalizeWhitespace(working),
		labels: dedupe(labels),
		priority,
		assignees: dedupe(assignees),
		projectName,
		dueAt: due.dueAt,
		repeatRule,
		unknownTokens: dedupe(unknownTokens)
	};
};
