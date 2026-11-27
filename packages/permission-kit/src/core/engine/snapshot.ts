import { PermissionKitError } from '../errors/index.js';
import type { JsonValue, SubjectBase } from '../types/index.js';

export const SNAPSHOT_VERSION = 1;

/** Subject fields that the snapshot carries itself and that attributes may not shadow. */
const RESERVED_ATTRIBUTES: ReadonlySet<string> = new Set([
  'id',
  'roles',
  'permissions',
  'features',
  'tenantRoles',
  '__proto__',
  'constructor',
  'prototype',
]);

const MAX_JSON_DEPTH = 32;

const own = (object: object, key: string): unknown =>
  Object.hasOwn(object, key) ? (object as Record<string, unknown>)[key] : undefined;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** True for values that `JSON.stringify` + `JSON.parse` reproduce (no Dates, Maps, NaN, functions, cycles). */
export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (depth >= MAX_JSON_DEPTH) return false;
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1));
  return isPlainObject(value) && Object.values(value).every((item) => isJsonValue(item, depth + 1));
}

/** Copies the requested, JSON-safe attributes of a subject. Missing attributes are omitted. */
export function collectAttributes(
  subject: SubjectBase,
  keys: readonly string[] | undefined,
): Record<string, JsonValue> | undefined {
  if (keys === undefined) return undefined;
  if (!Array.isArray(keys)) {
    throw new PermissionKitError('toSnapshot(): `attributes` must be an array of attribute names.');
  }
  const entries: [string, JsonValue][] = [];
  for (const key of keys) {
    if (typeof key !== 'string' || RESERVED_ATTRIBUTES.has(key)) {
      throw new PermissionKitError(`toSnapshot(): ${JSON.stringify(String(key))} cannot be used as a snapshot attribute.`);
    }
    if (!Object.hasOwn(subject, key)) continue;
    const value = own(subject, key);
    if (value === undefined) continue;
    if (!isJsonValue(value)) {
      throw new PermissionKitError(`toSnapshot(): subject attribute "${key}" is not JSON-serializable.`);
    }
    entries.push([key, value]);
  }
  // fromEntries defines own properties, so no key can touch a prototype.
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function invalid(detail: string): PermissionKitError {
  return new PermissionKitError(`Invalid access snapshot: ${detail}.`);
}

/**
 * Validates the snapshot envelope and rebuilds the subject. Lists inside the subject are left to
 * the engine, which already treats malformed lists as "deny everything".
 */
export function parseSnapshot(value: unknown): { subject: SubjectBase | null; tenant: string | undefined } {
  if (value === null || value === undefined) return { subject: null, tenant: undefined };
  if (!isPlainObject(value)) throw invalid('expected an object created by access.toSnapshot()');
  const version = own(value, 'version');
  if (version !== SNAPSHOT_VERSION) {
    throw new PermissionKitError(
      `Unsupported access snapshot version ${JSON.stringify(version) ?? 'undefined'} (expected ${SNAPSHOT_VERSION}). ` +
        'Make sure the server and the client use compatible permission-kit versions.',
    );
  }
  const tenant = own(value, 'tenant');
  if (tenant !== null && tenant !== undefined && typeof tenant !== 'string') throw invalid('`tenant` must be a string or null');
  const rawSubject = own(value, 'subject');
  if (rawSubject === null || rawSubject === undefined) return { subject: null, tenant: tenant ?? undefined };
  if (!isPlainObject(rawSubject)) throw invalid('`subject` must be an object or null');
  const id = own(rawSubject, 'id');
  if (typeof id !== 'string' && typeof id !== 'number') throw invalid('`subject.id` must be a string or a number');
  const attributes = own(rawSubject, 'attributes');
  if (attributes !== undefined && !isPlainObject(attributes)) throw invalid('`subject.attributes` must be an object');

  const subject: Record<string, unknown> = {};
  for (const [key, attribute] of Object.entries(attributes ?? {})) {
    if (!RESERVED_ATTRIBUTES.has(key)) Object.defineProperty(subject, key, { value: attribute, enumerable: true });
  }
  subject['id'] = id;
  for (const key of ['roles', 'permissions', 'features', 'tenantRoles'] as const) {
    const field = own(rawSubject, key);
    if (field !== undefined) subject[key] = field;
  }
  return { subject: subject as unknown as SubjectBase, tenant: tenant ?? undefined };
}
