import {
  CARLOS,
  expenseEntry,
  memberEntry,
  THING,
  transferEntry,
} from '@/features/history/test-entries';

import { createTestRepositories } from '../test-utils';

const GROUP = '01990000-0000-7000-8000-0000000000f1';
const OTHER = '01990000-0000-7000-8000-0000000000f2';

describe('repos.history: el historial guardado en el teléfono', () => {
  it('empieza vacío y su último id es 0', async () => {
    const { repos } = await createTestRepositories();

    expect(repos.history.list(GROUP)).toEqual([]);
    expect(repos.history.lastId(GROUP)).toBe(0);
  });

  it('guarda y devuelve cada entrada tal cual, de la más nueva a la más vieja', async () => {
    const { repos } = await createTestRepositories();
    const entries = [
      expenseEntry({ id: 3, action: 'create', fields: ['title'] }),
      transferEntry({ id: 7, actorMemberId: null }),
      expenseEntry({ id: 5, fields: ['amount'], changes: { amount: [4500, 0] } }),
    ];

    repos.history.save(GROUP, entries);

    expect(repos.history.list(GROUP)).toEqual([entries[1], entries[2], entries[0]]);
    expect(repos.history.lastId(GROUP)).toBe(7);
  });

  it('repetir una entrada no la duplica, y cada grupo tiene lo suyo', async () => {
    const { repos } = await createTestRepositories();

    repos.history.save(GROUP, [expenseEntry({ id: 1 })]);
    repos.history.save(GROUP, [expenseEntry({ id: 1 }), expenseEntry({ id: 2 })]);
    repos.history.save(OTHER, [expenseEntry({ id: 9 })]);

    expect(repos.history.list(GROUP).map((e) => e.id)).toEqual([2, 1]);
    expect(repos.history.lastId(GROUP)).toBe(2);
    expect(repos.history.lastId(OTHER)).toBe(9);
  });

  it('avisa a las pantallas solo si guardó algo', async () => {
    const { repos, bus } = await createTestRepositories();
    const seen: string[] = [];
    bus.subscribe((change) => seen.push([...change.tables].join()));

    repos.history.save(GROUP, []);
    repos.history.save(GROUP, [expenseEntry({ id: 1 })]);

    expect(seen).toEqual(['history_entries']);
  });

  it('una supresión borra el nombre anterior de lo ya guardado de ese miembro', async () => {
    const { repos, sqlite } = await createTestRepositories();
    repos.history.save(GROUP, [
      memberEntry({ id: 1, action: 'create' }, 'Carlos Pérez'),
      memberEntry({ id: 2, changes: { display_name: ['Carlos Pérez', 'Carlitos'] } }, 'Carlitos'),
      memberEntry({ id: 3, entityId: THING }, 'Otra persona'),
    ]);

    repos.history.save(GROUP, [
      memberEntry(
        { id: 4, action: 'redact', actorMemberId: null, entityId: CARLOS },
        'Persona eliminada',
      ),
    ]);

    const stored = JSON.stringify(sqlite.exec('SELECT label, changes FROM history_entries'));
    expect(stored).not.toContain('Carlos Pérez');
    expect(stored).not.toContain('Carlitos');
    expect(stored).toContain('Otra persona');
    expect(repos.history.list(GROUP).map((e) => e.id)).toEqual([4, 3, 2, 1]);
  });

  it('una fila ilegible no rompe la lista', async () => {
    const { repos, sqlite } = await createTestRepositories();
    repos.history.save(GROUP, [expenseEntry({ id: 1 }), expenseEntry({ id: 2 })]);
    sqlite.run(`UPDATE history_entries SET label = 'no es json' WHERE id = 1`);

    expect(repos.history.list(GROUP).map((e) => e.id)).toEqual([2]);
  });
});
