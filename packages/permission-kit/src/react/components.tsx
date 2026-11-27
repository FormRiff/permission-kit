'use client';

import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from 'react';
import { meetsRequirement, PermissionKitError } from '../core/index.js';
import type {
  AnyAccess,
  AnyPermissionKit,
  CheckOptions,
  PolicyEnvironment,
  RegisteredAccess,
  RegisteredFeature,
  RegisteredPermission,
  RegisteredPolicies,
  RegisteredRole,
  ResourceFor,
  SnapshotOf,
  SubjectOf,
  TenantId,
} from '../core/index.js';

const AccessContext = createContext<AnyAccess | null>(null);
AccessContext.displayName = 'PermissionKitAccess';

export type PermissionProviderProps<K extends AnyPermissionKit> = {
  /** The kit returned by `createPermissions`. */
  readonly permissions: K;
  readonly children?: ReactNode;
} & (
  | {
      /** The authenticated user, or `null`/`undefined` when signed out. */
      readonly subject: SubjectOf<K> | null | undefined;
      /** Active tenant for multi-tenant applications. */
      readonly tenant?: TenantId | null | undefined;
      readonly snapshot?: undefined;
    }
  | {
      /** Access snapshot from your backend (`access.toSnapshot()`), `null`/`undefined` when signed out. */
      readonly snapshot: SnapshotOf<K> | null | undefined;
      readonly subject?: undefined;
      readonly tenant?: undefined;
    }
);

/** Resolves access for `subject` (or a server `snapshot`) and makes it available to hooks and components below. */
export function PermissionProvider<K extends AnyPermissionKit>({
  permissions,
  subject,
  tenant,
  snapshot,
  children,
}: PermissionProviderProps<K>): ReactElement {
  const access = useMemo<AnyAccess>(() => {
    if (snapshot === null || snapshot === undefined) return permissions.for(subject, { tenant: tenant ?? undefined });
    if (subject != null || tenant != null) {
      throw new PermissionKitError('<PermissionProvider> accepts either `snapshot` or `subject`/`tenant`, not both.');
    }
    return permissions.fromSnapshot(snapshot);
  }, [permissions, subject, tenant, snapshot]);
  return <AccessContext.Provider value={access}>{children}</AccessContext.Provider>;
}

/** Returns the current access object (`can`, `hasRole`, `canAll`, ...). */
export function usePermissions(): RegisteredAccess {
  const access = useContext(AccessContext);
  if (!access) {
    throw new PermissionKitError('usePermissions() must be used inside <PermissionProvider>.');
  }
  return access as RegisteredAccess;
}

/** Returns whether the current subject has `permission` (optionally for a resource). */
export function useCan<K extends RegisteredPermission>(
  permission: K,
  options?: CheckOptions<ResourceFor<RegisteredPolicies, K>>,
): boolean {
  return (usePermissions() as AnyAccess).can(permission, options);
}

export interface CanProps<K extends RegisteredPermission = RegisteredPermission> {
  /** Required permission. */
  readonly permission?: K;
  /** All of these permissions are required (an empty list is not a requirement). */
  readonly allOf?: readonly K[];
  /** At least one of these permissions is required. */
  readonly anyOf?: readonly K[];
  /** At least one of these roles is required (assigned or inherited). */
  readonly role?: RegisteredRole | readonly RegisteredRole[];
  /** Required feature entitlement. */
  readonly feature?: RegisteredFeature;
  /** Resource passed to policies. */
  readonly resource?: ResourceFor<RegisteredPolicies, K> | null;
  /** Environment attributes passed to policies. */
  readonly context?: PolicyEnvironment;
  /** Rendered when access is denied. */
  readonly fallback?: ReactNode;
  readonly children?: ReactNode;
}

/**
 * Renders `children` only when every given requirement is met, otherwise `fallback`.
 * This is a UX convenience; always enforce authorization on the server as well.
 */
export function Can<K extends RegisteredPermission>(props: CanProps<K>): ReactElement {
  const access = usePermissions() as AnyAccess;
  return <>{meetsRequirement(access, props) ? props.children : (props.fallback ?? null)}</>;
}

export type PermissionGuardProps<K extends RegisteredPermission = RegisteredPermission> = CanProps<K>;

/** Route/page-level guard. Same semantics as `<Can>`; use `fallback` for an access-denied page or redirect. */
export function PermissionGuard<K extends RegisteredPermission>(props: PermissionGuardProps<K>): ReactElement {
  return <Can {...props} />;
}
