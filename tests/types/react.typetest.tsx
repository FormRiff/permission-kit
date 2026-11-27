/** Compile-time tests for the React adapter, typed through the `Register` augmentation in ../react/kit.ts. */
import { Can, PermissionGuard, PermissionProvider, useCan, usePermissions } from '@formriff/permission-kit/react';
import type { SnapshotOf } from '@formriff/permission-kit';
import { kit } from '../react/kit.js';

export function Valid() {
  const { can, hasRole } = usePermissions();
  can('users:read');
  hasRole('manager');
  useCan('docs:edit', { resource: { ownerId: 'x' } });
  return (
    <PermissionProvider permissions={kit} subject={{ id: 'u1', roles: ['viewer'] }}>
      <Can permission="users:delete" fallback={<span />}>
        <span />
      </Can>
      <Can anyOf={['users:read', 'reports:read']} role="admin" feature="pro" />
      <Can permission="docs:edit" resource={{ ownerId: 'u1' }} />
      <PermissionGuard permission="settings:manage" fallback={<span>Access denied</span>} />
    </PermissionProvider>
  );
}

export function FromSnapshot({ snapshot }: { snapshot: SnapshotOf<typeof kit> | null }) {
  return (
    <PermissionProvider permissions={kit} snapshot={snapshot}>
      <span />
    </PermissionProvider>
  );
}

export function Invalid() {
  const { can } = usePermissions();
  // @ts-expect-error unknown permission
  can('users:destroy');
  // @ts-expect-error unknown permission
  useCan('billing:read');
  return (
    <>
      {/* @ts-expect-error unknown permission */}
      <Can permission="users:destroy" />
      {/* @ts-expect-error unknown role */}
      <Can role="owner" />
      {/* @ts-expect-error unknown feature */}
      <Can feature="enterprise" />
      {/* @ts-expect-error resource does not match the policy */}
      <Can permission="docs:edit" resource={{ owner: 1 }} />
      {/* @ts-expect-error subject must have an id */}
      <PermissionProvider permissions={kit} subject={{ roles: ['viewer'] }} />
      {/* @ts-expect-error either a subject or a snapshot */}
      <PermissionProvider permissions={kit} subject={{ id: 'u' }} snapshot={kit.for(null).toSnapshot()} />
    </>
  );
}
