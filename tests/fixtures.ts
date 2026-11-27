import { createPermissions } from '@formriff/permission-kit';

/** The configuration from the README example. */
export const appPermissions = createPermissions({
  permissions: ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'],
  roles: {
    admin: ['*'],
    manager: ['users:read', 'users:create', 'reports:read', 'reports:export'],
    viewer: ['users:read', 'reports:read'],
  },
  defaultPolicy: 'deny',
});

export interface Patient {
  id: string;
  dietitianId: string;
  organizationId: string;
}

export interface Dietitian {
  id: string;
  organizationId: string;
  roles: string[];
  features?: string[];
  tenantRoles?: Record<string, string[]>;
}
