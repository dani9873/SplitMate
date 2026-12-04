import type { HistoryEntry } from '@/db/sync';
import { today, type CalendarDate } from '@/lib/calendar-date';

export type HistoryRow =
  | { readonly type: 'day'; readonly key: string; readonly date: CalendarDate }
  | { readonly type: 'entry'; readonly key: string; readonly entry: HistoryEntry };

/** Las entradas con un encabezado por día del teléfono. */
export function toRows(entries: readonly HistoryEntry[]): HistoryRow[] {
  const rows: HistoryRow[] = [];
  let day: CalendarDate | null = null;
  for (const entry of entries) {
    const date = today(new Date(entry.changedAt));
    if (date !== day) {
      day = date;
      rows.push({ type: 'day', key: `day-${entry.id}`, date });
    }
    rows.push({ type: 'entry', key: `entry-${entry.id}`, entry });
  }
  return rows;
}
