import { describe, expect, it, vi } from 'vitest';
import { derived, get } from 'svelte/store';
import { createAccessStore, createPermissions } from '@formriff/permission-kit';

const kit = createPermissions({
  permissions: ['users:read', 'users:delete', 'projects:read'],
  roles: { admin: ['*'], viewer: ['users:read'], member: ['projects:read'] },
});

describe('createAccessStore', () => {
  it('starts anonymous by default and recomputes when the subject changes', () => {
    const store = createAccessStore(kit);
    expect(store.get().subject).toBeNull();
    expect(store.get().can('users:read')).toBe(false);

    const seen: boolean[] = [];
    const unsubscribe = store.subscribe((access) => seen.push(access.can('users:delete')));
    store.setSubject({ id: 'a', roles: ['admin'] });
    store.setSubject({ id: 'v', roles: ['viewer'] });
    unsubscribe();
    store.setSubject({ id: 'a', roles: ['admin'] });
    expect(seen).toEqual([false, true, false]);
    expect(store.get().can('users:delete')).toBe(true);

    store.setSubject(null);
    expect(store.get().subject).toBeNull();
  });

  it('scopes tenant roles to the active tenant', () => {
    const store = createAccessStore(kit, { id: 'u', tenantRoles: { acme: ['member'] } }, { tenant: 'acme' });
    expect(store.get().can('projects:read')).toBe(true);
    store.setTenant('globex');
    expect(store.get().can('projects:read')).toBe(false);
    store.setTenant(undefined);
    expect(store.get().tenant).toBeUndefined();
  });

  it('loads a backend snapshot and signs out on an invalid one', () => {
    const snapshot = kit.for({ id: 'u', tenantRoles: { acme: ['member'] } }, { tenant: 'acme' }).toSnapshot();
    const store = createAccessStore(kit);
    store.setSnapshot(JSON.parse(JSON.stringify(snapshot)));
    expect(store.get()).toMatchObject({ tenant: 'acme', subject: { id: 'u' } });
    expect(store.get().can('projects:read')).toBe(true);

    expect(() => store.setSnapshot({ ...snapshot, version: 99 } as never)).toThrow(/Unsupported access snapshot version/);
    expect(store.get().subject).toBeNull();
    expect(store.get().tenant).toBeUndefined();
  });

  it('lets a listener unsubscribe itself while notifications are delivered', () => {
    const store = createAccessStore(kit, { id: 'v', roles: ['viewer'] });
    const other = vi.fn();
    let unsubscribe: (() => void) | undefined;
    const self = vi.fn(() => unsubscribe?.());
    unsubscribe = store.subscribe(self);
    store.subscribe(other);
    store.setSubject({ id: 'a', roles: ['admin'] });
    store.setSubject(null);
    expect(self).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(3);
  });

  it('signs out instead of keeping stale access when the subject is invalid', () => {
    const store = createAccessStore(kit, { id: 'a', roles: ['admin'] });
    const seen: unknown[] = [];
    store.subscribe((access) => seen.push(access.subject?.id));
    expect(() => store.setSubject('not-a-subject' as never)).toThrow(/subject/);
    expect(store.get().subject).toBeNull();
    expect(store.get().can('users:read')).toBe(false);
    expect(seen).toEqual(['a', undefined]);
    store.setTenant('acme');
    expect(store.get().subject).toBeNull();
  });

  it('notifies every subscriber before rethrowing a listener error', () => {
    const store = createAccessStore(kit);
    const failure = new Error('listener failed');
    let calls = 0;
    store.subscribe(() => {
      if (calls++ > 0) throw failure;
    });
    const after = vi.fn();
    store.subscribe(after);
    expect(() => store.setSubject({ id: 'a', roles: ['admin'] })).toThrow(failure);
    expect(after).toHaveBeenLastCalledWith(expect.objectContaining({ subject: { id: 'a', roles: ['admin'] } }));
    expect(store.get().can('users:delete')).toBe(true);
  });

  it('satisfies the Svelte store contract', () => {
    const store = createAccessStore(kit, { id: 'v', roles: ['viewer'] });
    const canDelete = derived(store, ($access) => $access.can('users:delete'));
    expect(get(store).can('users:read')).toBe(true);
    expect(get(canDelete)).toBe(false);
    store.setSubject({ id: 'a', roles: ['admin'] });
    expect(get(canDelete)).toBe(true);
  });
});
