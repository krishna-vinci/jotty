import * as chrono from 'chrono-node';

import { makeReferenceDateForTimeZone, zonedPartsToUtcDate } from './timezone';

export interface ParsedTask {
    title: string;
    labels: string[];
    priority: number | null;
    assignees: string[];
    project: string | null;
    dueDate: Date | null;
    recurring: string | null;
}

export function parseQuickAdd(input: string, timeZone = 'UTC'): ParsedTask {
    const result: ParsedTask = {
        title: input,
        labels: [],
        priority: null,
        assignees: [],
        project: null,
        dueDate: null,
        recurring: null
    };

    let remainingTitle = input;

    // 1. Parse Recurring (e.g., "every 3 days", "every month")
    const recurringRegex = /\bevery\s+(\d+\s+)?(day|days|week|weeks|month|months|year|years)\b/i;
    const recurringMatch = remainingTitle.match(recurringRegex);
    if (recurringMatch) {
        result.recurring = recurringMatch[0].trim();
        remainingTitle = remainingTitle.replace(recurringRegex, '').trim();
    }

    // 2. Parse Dates using chrono-node
    // We parse from remainingTitle to avoid picking up arbitrary numbers
    const parsedDate = chrono.parse(remainingTitle, makeReferenceDateForTimeZone(timeZone));
    if (parsedDate.length > 0) {
        const date = parsedDate[0].start.date();
        result.dueDate = zonedPartsToUtcDate(
            {
                year: date.getFullYear(),
                month: date.getMonth() + 1,
                day: date.getDate(),
                hour: date.getHours(),
                minute: date.getMinutes(),
                second: date.getSeconds(),
            },
            timeZone
        );
        remainingTitle = remainingTitle.replace(parsedDate[0].text, '').trim();
    }

    // 3. Parse Priority (!1 to !5)
    const priorityRegex = /!([1-5])/g;
    const priorities = [...remainingTitle.matchAll(priorityRegex)];
    if (priorities.length > 0) {
        result.priority = parseInt(priorities[priorities.length - 1][1]);
        remainingTitle = remainingTitle.replace(priorityRegex, '').trim();
    }

    // Helper for prefixes (*, @, +)
    // Matches prefix followed by "quoted string" or 'quoted string' or unquoted word
    const extractPrefixes = (prefix: string, text: string): { items: string[], remaining: string } => {
        // Escaping prefix for regex
        const p = `\\${prefix}`;
        // Regex matches +word, +"spaced words", or +'spaced words'
        const regex = new RegExp(`${p}"([^"]+)"|${p}'([^']+)'|${p}([^\\s]+)`, 'g');
        const items: string[] = [];
        let remaining = text;

        const matches = [...text.matchAll(regex)];
        for (const match of matches) {
            // Group 1 is "...", Group 2 is '...', Group 3 is word
            const val = match[1] || match[2] || match[3];
            if (val) items.push(val);
            remaining = remaining.replace(match[0], '').trim();
        }

        return { items, remaining };
    };

    // 4. Parse Labels (*)
    const labelsExtracted = extractPrefixes('*', remainingTitle);
    result.labels = labelsExtracted.items;
    remainingTitle = labelsExtracted.remaining;

    // 5. Parse Assignees (@)
    const assigneesExtracted = extractPrefixes('@', remainingTitle);
    result.assignees = assigneesExtracted.items;
    remainingTitle = assigneesExtracted.remaining;

    // 6. Parse Project (+)
    const projectsExtracted = extractPrefixes('+', remainingTitle);
    if (projectsExtracted.items.length > 0) {
        // Just take the last project mentioned if multiple
        result.project = projectsExtracted.items[projectsExtracted.items.length - 1];
    }
    remainingTitle = projectsExtracted.remaining;

    // The remaining text, cleaned up from extra spaces, is the task title
    result.title = remainingTitle.replace(/\s+/g, ' ').trim();

    return result;
}
