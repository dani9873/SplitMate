import { SyncTransportError, type RpcCall } from '@/db/sync';

import { createHistoryService, HistoryError, MAX_HISTORY_PAGES } from '../history-service';

const GROUP = '01990000-0000-7000-8000-0000000000f1';

const raw = (id: number) => ({
  id,
  entity: 'group',
  entity_id: GROUP,
  action: 'update',
  fields: ['name'],
  changed_at: '2026-12-03T10:00:00.000000+00:00',
  actor_member_id: null,
  label: { name: 'Viaje' },
  changes: null,
});

/** Un servidor con `total` entradas que responde páginas de 2. */
function serverWith(total: number) {
  const calls: Record<string, unknown>[] = [];
  const rpc: RpcCall = async (name, args) => {
    calls.push({ name, ...args });
    const after = args.p_after as number;
    const ids = [after + 1, after + 2].filter((id) => id <= total);
    return { entries: ids.map(raw), has_more: after + 2 < total };
  };
  return { rpc, calls };
}

const failureOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('No lanzó');
};

describe('createHistoryService.fetchNew', () => {
  it('pide desde el último id y sigue mientras haya más', async () => {
    const { rpc, calls } = serverWith(8);

    const page = await createHistoryService(rpc).fetchNew(GROUP, 3);

    expect(page.entries.map((e) => e.id)).toEqual([4, 5, 6, 7, 8]);
    expect(page.hasMore).toBe(false);
    expect(calls).toEqual([
      { name: 'group_history', p_group_id: GROUP, p_after: 3, p_limit: 200 },
      { name: 'group_history', p_group_id: GROUP, p_after: 5, p_limit: 200 },
      { name: 'group_history', p_group_id: GROUP, p_after: 7, p_limit: 200 },
    ]);
  });

  it(`se detiene a las ${MAX_HISTORY_PAGES} páginas y avisa que hay más`, async () => {
    const { rpc, calls } = serverWith(1000);

    const page = await createHistoryService(rpc).fetchNew(GROUP, 0);

    expect(calls).toHaveLength(MAX_HISTORY_PAGES);
    expect(page.entries).toHaveLength(MAX_HISTORY_PAGES * 2);
    expect(page.hasMore).toBe(true);
  });

  it.each([
    ['que no cumple el contrato', { entries: [{ ...raw(1), actor: GROUP }], has_more: false }],
    ['con ids que no avanzan', { entries: [raw(2), raw(2)], has_more: true }],
    ['que dice que hay más sin mandar nada', { entries: [], has_more: true }],
  ])('rechaza una respuesta %s', async (_name, body) => {
    const service = createHistoryService(async () => body);

    const error = await failureOf(() => service.fetchNew(GROUP, 0));

    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).code).toBe('SERVER');
  });

  it.each([
    ['offline', 'OFFLINE'],
    ['timeout', 'OFFLINE'],
    ['server', 'SERVER'],
    ['auth', 'SERVER'],
  ] as const)(
    'un fallo de red %s llega como %s, sin el mensaje del servidor',
    async (kind, code) => {
      const service = createHistoryService(async () => {
        throw new SyncTransportError(kind, 'detalle secreto');
      });

      const error = (await failureOf(() => service.fetchNew(GROUP, 0))) as HistoryError;

      expect(error.code).toBe(code);
      expect(error.message).not.toContain('secreto');
    },
  );

  it('no sale a la red con un id que no es de grupo', async () => {
    const { rpc, calls } = serverWith(1);

    await failureOf(() => createHistoryService(rpc).fetchNew('../x', 0));

    expect(calls).toEqual([]);
  });
});
