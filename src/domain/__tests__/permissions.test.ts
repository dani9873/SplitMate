import { canChangeWhoIAm, canEditMovement, canRenameMember, type PermissionContext } from '..';

const me = 'u-me';
const owner: PermissionContext = { localUserId: me, isOwner: true, shared: true };
const member: PermissionContext = { localUserId: me, isOwner: false, shared: true };

describe('canEditMovement', () => {
  it('el creador cambia lo suyo', () => expect(canEditMovement(member, me)).toBe(true));
  it('un miembro no cambia lo ajeno', () => expect(canEditMovement(member, 'u-ana')).toBe(false));
  it('el dueño cambia lo ajeno', () => expect(canEditMovement(owner, 'u-ana')).toBe(true));

  it('sin creador, solo el dueño', () => {
    expect(canEditMovement(member, null)).toBe(false);
    expect(canEditMovement(owner, null)).toBe(true);
  });

  it('sin perfil local no hay nada propio', () => {
    const anonymous = { ...member, localUserId: null };

    expect(canEditMovement(anonymous, 'u-ana')).toBe(false);
    expect(canEditMovement(anonymous, null)).toBe(false);
  });
});

describe('canRenameMember', () => {
  it('el dueño renombra a cualquiera', () => {
    expect(canRenameMember(owner, null)).toBe(true);
    expect(canRenameMember(owner, 'u-ana')).toBe(true);
  });

  it('cada cuenta renombra a su miembro', () => expect(canRenameMember(member, me)).toBe(true));

  it('un miembro no renombra a otro, tenga cuenta o no', () => {
    expect(canRenameMember(member, null)).toBe(false);
    expect(canRenameMember(member, 'u-ana')).toBe(false);
  });

  it('sin perfil local, un miembro sin cuenta no es el propio', () =>
    expect(canRenameMember({ ...member, localUserId: null }, null)).toBe(false));
});

describe('canChangeWhoIAm', () => {
  it('el dueño siempre', () => expect(canChangeWhoIAm(owner, true)).toBe(true));

  it('un miembro elige una vez', () => {
    expect(canChangeWhoIAm(member, false)).toBe(true);
    expect(canChangeWhoIAm(member, true)).toBe(false);
  });

  it('en un grupo no compartido, siempre', () =>
    expect(canChangeWhoIAm({ ...member, shared: false }, true)).toBe(true));
});
