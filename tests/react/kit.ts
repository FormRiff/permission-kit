import { createPermissions, type PolicyContext } from '@formriff/permission-kit';

export interface Document {
  ownerId: string;
}

export const kit = createPermissions({
  permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage', 'docs:edit'],
  roles: {
    admin: ['*'],
    manager: ['users:read', 'users:create', 'reports:read', 'reports:export', 'docs:edit'],
    viewer: ['users:read', 'reports:read'],
    sysadmin: [],
  },
  features: { pro: ['reports:export'] },
  superAdmin: ['sysadmin'],
  policies: {
    'docs:edit': ({ subject, resource }: PolicyContext<{ id: string }, Document>) => resource?.ownerId === subject.id,
  },
});

declare module '@formriff/permission-kit' {
  interface Register {
    permissions: typeof kit;
  }
}
