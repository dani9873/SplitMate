import { act } from '@testing-library/react-native';

import type { HistoryEntry } from '@/db/sync';
import type { Money } from '@/domain';
import { changeLanguage, i18n } from '@/i18n';
import { formatMoney } from '@/lib/format';

import { describeEntry } from '../describe-entry';
import {
  accessEntry,
  ANA,
  BETO,
  CARLOS,
  categoryEntry,
  expenseEntry,
  groupEntry,
  memberEntry,
  transferEntry,
} from '../test-entries';

const members = new Map([
  [ANA, 'Ana'],
  [BETO, 'Beto'],
  [CARLOS, 'Charly'],
]);
const money = (value: Money) => formatMoney(value, 'en-US').replace(' ', ' ');
const say = (entry: HistoryEntry) => describeEntry(entry, members, i18n.t, money);

afterAll(async () => {
  await act(() => changeLanguage('en'));
});

describe('describeEntry en español', () => {
  beforeAll(async () => {
    await act(() => changeLanguage('es'));
  });

  it.each([
    ['anota un gasto', expenseEntry({ action: 'create' }), 'Ana anotó «Cena» · $45.00'],
    [
      'anota un ingreso',
      expenseEntry({ action: 'create' }, { kind: 'income', title: 'Reembolso' }),
      'Ana anotó el ingreso «Reembolso» · $45.00',
    ],
    ['elimina', expenseEntry({ action: 'delete' }), 'Ana eliminó «Cena»'],
    ['restaura', expenseEntry({ action: 'restore' }), 'Ana restauró «Cena»'],
    [
      'cambia el monto',
      expenseEntry({
        actorMemberId: BETO,
        fields: ['amount', 'group_amount'],
        changes: { amount: [4500, 0] },
      }),
      'Beto cambió el monto de «Cena» de $45.00 a $0.00',
    ],
    [
      'cambia el título',
      expenseEntry({ fields: ['title'], changes: { title: ['Almuerzo', 'Cena'] } }),
      'Ana cambió el título de «Almuerzo» a «Cena»',
    ],
    [
      'cambia las notas, sin su contenido',
      expenseEntry({ actorMemberId: BETO, fields: ['notes'] }),
      'Beto cambió las notas de «Cena»',
    ],
    [
      'cambia la fecha',
      expenseEntry({ fields: ['occurred_on'], changes: { occurred_on: ['2026-12-01', null] } }),
      'Ana cambió la fecha de «Cena»',
    ],
    [
      'cambia la categoría',
      expenseEntry({ fields: ['category_id'] }),
      'Ana cambió la categoría de «Cena»',
    ],
    ['cambia quién pagó', expenseEntry({ fields: ['payers'] }), 'Ana cambió quién pagó «Cena»'],
    [
      'cambia el reparto',
      expenseEntry({ fields: ['split_method', 'splits'] }),
      'Ana cambió el reparto de «Cena»',
    ],
    [
      'cambia la tasa',
      expenseEntry({ fields: ['exchange_rate'] }),
      'Ana cambió la tasa de cambio de «Cena»',
    ],
    [
      'cambia varias cosas',
      expenseEntry({
        fields: ['amount', 'splits', 'occurred_on'],
        changes: { amount: [4500, 100], occurred_on: ['2026-12-01', '2026-12-02'] },
      }),
      'Ana cambió «Cena»: el monto ($45.00 → $1.00), la fecha, el reparto',
    ],
    ['guarda sin cambiar nada', expenseEntry({ fields: [] }), 'Ana guardó «Cena» sin cambios'],
    [
      'un pago',
      transferEntry({ action: 'create', actorMemberId: BETO }),
      'Beto anotó un pago de Beto a Ana · $5.00',
    ],
    [
      'elimina un pago',
      transferEntry({ action: 'delete' }),
      'Ana eliminó el pago de Beto a Ana · $5.00',
    ],
    [
      'cambia el monto de un pago',
      transferEntry({ changes: { amount: [900, 500] } }),
      'Ana cambió el pago de Beto a Ana: el monto ($9.00 → $5.00)',
    ],
    [
      'un miembro se renombra a sí mismo',
      memberEntry({ actorMemberId: CARLOS, changes: { display_name: ['Carlos', 'Charly'] } }),
      'Carlos pasó a llamarse Charly',
    ],
    [
      'la dueña renombra a otra persona',
      memberEntry({ changes: { display_name: ['Carlos', 'Charly'] } }),
      'Ana cambió el nombre de Carlos a Charly',
    ],
    ['agrega un miembro', memberEntry({ action: 'create' }, 'Dani'), 'Ana agregó a Dani'],
    ['quita un miembro', memberEntry({ action: 'delete' }, 'Dani'), 'Ana quitó a Dani'],
    [
      'cambia la cuenta de un miembro',
      memberEntry({ fields: ['user_id'] }),
      'Ana cambió la cuenta vinculada a Charly',
    ],
    [
      'se suprime un nombre',
      memberEntry({ action: 'redact', actorMemberId: null }, 'Persona eliminada'),
      'El equipo de SplitMate actualizó un nombre a pedido de la persona',
    ],
    ['se une', accessEntry({ action: 'create', actorMemberId: BETO }), 'Beto se unió al grupo'],
    ['vuelve', accessEntry({ action: 'restore', actorMemberId: BETO }), 'Beto volvió al grupo'],
    ['sale', accessEntry({ action: 'delete', actorMemberId: BETO }), 'Beto salió del grupo'],
    ['le quitan el acceso', accessEntry({ action: 'delete' }), 'Ana le quitó el acceso a Beto'],
    ['crea el grupo', groupEntry({ action: 'create' }), 'Ana creó el grupo «Viaje»'],
    [
      'renombra el grupo',
      groupEntry({ changes: { name: ['Playa', 'Viaje'] } }),
      'Ana cambió el nombre del grupo de «Playa» a «Viaje»',
    ],
    ['archiva', groupEntry({ changes: { archived: [false, true] } }), 'Ana archivó el grupo'],
    ['crea una categoría', categoryEntry({ action: 'create' }), 'Ana creó la categoría «Peajes»'],
    [
      'sin actor conocido',
      expenseEntry({ action: 'delete', actorMemberId: null }),
      'Alguien que ya no está eliminó «Cena»',
    ],
  ])('%s', (_name, entry, text) => {
    expect(say(entry)).toBe(text);
  });
});

describe('describeEntry en inglés', () => {
  beforeAll(async () => {
    await act(() => changeLanguage('en'));
  });

  it.each([
    ['create', expenseEntry({ action: 'create' }), 'Ana added “Cena” · $45.00'],
    [
      'amount',
      expenseEntry({ actorMemberId: BETO, changes: { amount: [4500, 0] } }),
      'Beto changed the amount of “Cena” from $45.00 to $0.00',
    ],
    [
      'several',
      expenseEntry({ fields: ['notes', 'splits'] }),
      'Ana changed “Cena”: the notes, the split',
    ],
    ['left', accessEntry({ action: 'delete', actorMemberId: BETO }), 'Beto left the group'],
    [
      'unknown actor',
      expenseEntry({ action: 'delete', actorMemberId: null }),
      'Someone no longer here deleted “Cena”',
    ],
  ])('%s', (_name, entry, text) => {
    expect(say(entry)).toBe(text);
  });
});
