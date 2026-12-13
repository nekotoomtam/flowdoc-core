export const DEFAULT_REPORT_TIME_ZONE = 'Asia/Bangkok';
const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const timestampPattern = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const zonePattern = /^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: unknown): Intl.DateTimeFormat | undefined {
    if (typeof timeZone !== 'string' || timeZone.trim() !== timeZone || !zonePattern.test(timeZone)) return;
    const key = timeZone.toLowerCase();
    const cached = formatters.get(key);
    if (cached) return cached;
    try {
        const formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
            timeZone, year: 'numeric', month: '2-digit', day: '2-digit', era: 'short',
        });
        formatters.set(key, formatter);
        return formatter;
    } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return undefined;
    }
}

export function validReportTimeZone(timeZone: unknown): boolean {
    return formatterFor(timeZone) !== undefined;
}

export function validCalendarDate(value: string): boolean {
    if (value.length !== 10) return false;
    const match = dayPattern.exec(value);
    if (!match) return false;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    if (year < 1 || month < 1 || month > 12 || day < 1) return false;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysInMonth[month - 1]!;
}

export function normalizeReportDate(value: string, timeZone = DEFAULT_REPORT_TIME_ZONE): string | undefined {
    if (validCalendarDate(value)) return value;
    const timestamp = timestampPattern.exec(value);
    if (!timestamp || timestamp[0] !== value || !validCalendarDate(timestamp[1]!)) return;
    const instant = Date.parse(value);
    const formatter = formatterFor(timeZone);
    if (!Number.isFinite(instant) || !formatter) return;
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
    if (parts.era !== 'AD' || !parts.year || !parts.month || !parts.day) return;
    const date = parts.year.padStart(4, '0') + '-' + parts.month + '-' + parts.day;
    return validCalendarDate(date) ? date : undefined;
}
