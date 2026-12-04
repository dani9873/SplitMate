import { toRows } from '../history-rows';
import { expenseEntry } from '../test-entries';

const at = (id: number, day: number, hour: number) =>
  expenseEntry({ id, changedAt: new Date(2026, 9, day, hour, 0).getTime() });

describe('toRows', () => {
  it('pone un encabezado por día del teléfono y respeta el orden recibido', () => {
    const rows = toRows([at(9, 12, 23), at(7, 12, 0), at(2, 10, 8)]);

    expect(rows.map((row) => (row.type === 'day' ? row.date : row.entry.id))).toEqual([
      '2026-10-12',
      9,
      7,
      '2026-10-10',
      2,
    ]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('sin entradas no hay filas', () => {
    expect(toRows([])).toEqual([]);
  });
});
