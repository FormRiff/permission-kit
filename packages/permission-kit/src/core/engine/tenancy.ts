import { ConfigurationError } from '../errors/index.js';
import type { TenancyConfig } from '../types/index.js';

/** Marker for a tenant value that is present but not a usable tenant id. */
export const INVALID_TENANT = Symbol('invalid tenant');

/** Resolves a resource's tenant: a string id, `undefined` when unscoped, or `INVALID_TENANT`. */
export type TenantResolver = (resource: unknown) => string | undefined | typeof INVALID_TENANT;

/**
 * Converts a tenant id to its string form. `null`/`undefined` mean "no tenant"; empty strings,
 * non-finite numbers and non-primitive values are invalid so they can never match each other.
 */
export function parseTenant(value: unknown): string | undefined | typeof INVALID_TENANT {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value === '' ? INVALID_TENANT : value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : INVALID_TENANT;
  if (typeof value === 'bigint') return String(value);
  return INVALID_TENANT;
}

/** Normalizes the active tenant; invalid values mean "no active tenant" (fewer privileges). */
export function normalizeTenant(value: unknown): string | undefined {
  const tenant = parseTenant(value);
  return tenant === INVALID_TENANT ? undefined : tenant;
}

export function compileTenancy(tenancy: TenancyConfig | undefined): TenantResolver | undefined {
  if (tenancy === undefined) return undefined;
  if (tenancy === null || typeof tenancy !== 'object') {
    throw new ConfigurationError('`tenancy` must be an object.');
  }
  const { resourceTenant } = tenancy;
  if (typeof resourceTenant === 'function') {
    return (resource) => parseTenant(resourceTenant(resource));
  }
  if (typeof resourceTenant === 'string' && resourceTenant !== '') {
    return (resource) =>
      resource !== null && typeof resource === 'object'
        ? parseTenant((resource as Record<string, unknown>)[resourceTenant])
        : undefined;
  }
  throw new ConfigurationError('`tenancy.resourceTenant` must be a property name or a function.');
}
