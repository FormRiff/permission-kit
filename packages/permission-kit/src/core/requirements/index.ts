import type { Access, AnyAccess, PolicyEnvironment } from '../types/index.js';

/**
 * Declarative access requirement used by components, directives and route guards.
 * Every given field must be satisfied; a requirement without any field is never met.
 */
export interface AccessRequirement<P extends string = string, R extends string = string, F extends string = string, Res = unknown> {
  /** Required permission. */
  readonly permission?: P;
  /** All of these permissions are required (an empty list is not a requirement). */
  readonly allOf?: readonly P[];
  /** At least one of these permissions is required. */
  readonly anyOf?: readonly P[];
  /** At least one of these roles is required (assigned or inherited). */
  readonly role?: R | readonly R[];
  /** Required feature entitlement. */
  readonly feature?: F;
  /** Resource passed to policies. */
  readonly resource?: Res | null;
  /** Environment attributes passed to policies. */
  readonly context?: PolicyEnvironment;
}

/** The requirement type matching an access object's permissions, roles and features. */
export type RequirementOf<A> = A extends Access<infer P, infer R, infer F, any, any> ? AccessRequirement<P, R, F> : AccessRequirement;

const REQUIREMENT_KEYS = ['permission', 'allOf', 'anyOf', 'role', 'feature'] as const;

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

interface ParsedRequirement {
  /** Permission groups: `every` for `permission`/`allOf`, otherwise at least one (`anyOf`). */
  readonly groups: readonly { readonly every: boolean; readonly permissions: readonly string[] }[];
  readonly roles: readonly string[] | undefined;
  readonly feature: string | undefined;
  readonly options: { readonly resource: unknown; readonly context: PolicyEnvironment | undefined };
}

/** Validates a requirement; `null` when it is malformed or has no fields (never met). */
function parseRequirement(requirement: unknown): ParsedRequirement | null {
  if (requirement === null || typeof requirement !== 'object') return null;
  const { permission, allOf, anyOf, role, feature, resource, context } = requirement as AccessRequirement;
  const groups: { every: boolean; permissions: readonly string[] }[] = [];
  if (permission !== undefined) {
    if (typeof permission !== 'string') return null;
    groups.push({ every: true, permissions: [permission] });
  }
  if (allOf !== undefined) {
    if (!isStringList(allOf)) return null;
    // An empty `allOf` is vacuously true, so it must not count as a requirement on its own.
    if (allOf.length > 0) groups.push({ every: true, permissions: allOf });
  }
  if (anyOf !== undefined) {
    if (!isStringList(anyOf)) return null;
    groups.push({ every: false, permissions: anyOf });
  }
  const roles = typeof role === 'string' ? [role] : role;
  if (roles !== undefined && !isStringList(roles)) return null;
  if (feature !== undefined && typeof feature !== 'string') return null;
  if (groups.length === 0 && roles === undefined && feature === undefined) return null;
  return { groups, roles, feature, options: { resource, context } };
}

/**
 * Returns whether `access` satisfies every field of `requirement`. Fails closed: a requirement
 * without fields, or with malformed fields (e.g. from untyped route data), is not met.
 * Asynchronous policies are denied here; use {@link checkRequirement} on the server.
 */
export function meetsRequirement<A extends AnyAccess>(access: A, requirement: RequirementOf<A>): boolean {
  const parsed = parseRequirement(requirement);
  if (parsed === null) return false;
  const { groups, roles, feature, options } = parsed;
  if (roles !== undefined && !access.hasAnyRole(roles)) return false;
  if (feature !== undefined && !access.hasFeature(feature)) return false;
  return groups.every(({ every, permissions }) =>
    every ? access.canAll(permissions, options) : access.canAny(permissions, options),
  );
}

/** Like {@link meetsRequirement}, but evaluates asynchronous policies via `access.check()`. */
export async function checkRequirement<A extends AnyAccess>(access: A, requirement: RequirementOf<A>): Promise<boolean> {
  const parsed = parseRequirement(requirement);
  if (parsed === null) return false;
  const { groups, roles, feature, options } = parsed;
  if (roles !== undefined && !access.hasAnyRole(roles)) return false;
  if (feature !== undefined && !access.hasFeature(feature)) return false;
  for (const { every, permissions } of groups) {
    let met = every;
    for (const permission of permissions) {
      const { allowed } = await access.check(permission, options);
      if (allowed !== every) {
        met = allowed;
        break;
      }
    }
    if (!met) return false;
  }
  return true;
}

/**
 * Extracts a requirement from untyped route data (`route.meta`, `route.data`). Returns
 * `undefined` when no requirement key is present; malformed values are kept so they fail closed.
 * @internal
 */
export function pickRequirement(data: unknown): AccessRequirement | undefined {
  if (data === null || typeof data !== 'object') return undefined;
  const record = data as Record<string, unknown>;
  let requirement: Record<string, unknown> | undefined;
  for (const key of REQUIREMENT_KEYS) {
    if (record[key] !== undefined) (requirement ??= {})[key] = record[key];
  }
  return requirement as AccessRequirement | undefined;
}
