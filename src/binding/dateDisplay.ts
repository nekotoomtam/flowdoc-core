import type { DateDisplay } from '../template/types.js';

export const dateDisplays = ['iso', 'dmy', 'th-short'] as const;
const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export function displayDate(date: string, display: DateDisplay): string {
    if (!date || display === 'iso') return date;
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    const day = date.slice(8, 10);
    if (display === 'dmy') return day + '/' + month + '/' + year;
    return Number(day) + ' ' + thaiMonths[Number(month) - 1] + ' ' + (Number(year) + 543);
}
