import { ConfigurationError } from '../errors/index.js';
import { isThenable } from '../policies/index.js';
import type { RoleGraph } from '../roles/index.js';
import type { SubjectBase } from '../types/index.js';

export interface SuperAdminSettings {
  readonly roles: ReadonlySet<string>;
  readonly when: ((subject: SubjectBase) => unknown) | undefined;
  readonly bypassPolicies: boolean;
  readonly bypassFeatures: boolean;
  readonly bypassTenancy: boolean;
}

const CONFIG_KEYS = new Set(['roles', 'when', 'bypass']);
const BYPASS_KEYS = ['policies', 'features', 'tenancy'] as const;

export function compileSuperAdmin(config: unknown, roles: RoleGraph): SuperAdminSettings | undefined {
  if (config === undefined) return undefined;
  const object: Record<string, unknown> | null = Array.isArray(config)
    ? { roles: config }
    : config !== null && typeof config === 'object'
      ? (config as Record<string, unknown>)
      : null;
  if (!object) {
    throw new ConfigurationError('`superAdmin` must be an array of role names or an object.');
  }
  for (const key of Object.keys(object)) {
    if (!CONFIG_KEYS.has(key)) throw new ConfigurationError(`Unknown \`superAdmin\` option "${key}".`);
  }

  const roleNames = object.roles ?? [];
  if (!Array.isArray(roleNames)) throw new ConfigurationError('`superAdmin.roles` must be an array of role names.');
  for (const role of roleNames) {
    if (!roles.has(role)) {
      throw new ConfigurationError(`\`superAdmin.roles\` references unknown role "${String(role)}".`);
    }
  }
  const when = object.when;
  if (when !== undefined && typeof when !== 'function') {
    throw new ConfigurationError('`superAdmin.when` must be a function.');
  }
  if (roleNames.length === 0 && when === undefined) {
    throw new ConfigurationError('`superAdmin` requires at least one role or a `when` function.');
  }

  const bypass = object.bypass ?? {};
  if (bypass === null || typeof bypass !== 'object' || Array.isArray(bypass)) {
    throw new ConfigurationError('`superAdmin.bypass` must be an object.');
  }
  for (const [key, value] of Object.entries(bypass)) {
    if (!(BYPASS_KEYS as readonly string[]).includes(key)) {
      throw new ConfigurationError(`Unknown \`superAdmin.bypass\` option "${key}".`);
    }
    if (typeof value !== 'boolean') throw new ConfigurationError(`\`superAdmin.bypass.${key}\` must be a boolean.`);
  }
  const flags = bypass as { policies?: boolean; features?: boolean; tenancy?: boolean };

  return Object.freeze({
    roles: new Set(roleNames as string[]),
    when: when as SuperAdminSettings['when'],
    bypassPolicies: flags.policies ?? true,
    bypassFeatures: flags.features ?? true,
    bypassTenancy: flags.tenancy ?? true,
  });
}

/**
 * Describes why the subject is a super admin, or returns `undefined` when it is not.
 * Only globally assigned roles (and the roles they inherit) count: a super admin role assigned
 * through `tenantRoles` must not be able to escape its tenant. `when` must return a literal `true`;
 * errors and async results count as "not a super admin".
 */
export function resolveSuperAdmin(
  settings: SuperAdminSettings | undefined,
  subject: SubjectBase | null,
  globalRoles: ReadonlySet<string>,
): string | undefined {
  if (!settings || !subject) return undefined;
  for (const role of globalRoles) {
    if (settings.roles.has(role)) return `role "${role}"`;
  }
  if (!settings.when) return undefined;
  try {
    const result = settings.when(subject);
    if (isThenable(result)) {
      Promise.resolve(result).catch(() => undefined);
      return undefined;
    }
    return result === true ? 'superAdmin.when' : undefined;
  } catch {
    return undefined;
  }
}
