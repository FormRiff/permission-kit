import { ConfigurationError } from '../errors/index.js';
import type { Policy } from '../types/index.js';

export function compilePolicies(policies: unknown, declared: ReadonlySet<string>): ReadonlyMap<string, Policy> {
  const compiled = new Map<string, Policy>();
  if (policies === undefined) return compiled;
  if (policies === null || typeof policies !== 'object' || Array.isArray(policies)) {
    throw new ConfigurationError('`policies` must be an object mapping permissions to policy functions.');
  }
  for (const [permission, policy] of Object.entries(policies)) {
    if (!declared.has(permission)) {
      throw new ConfigurationError(`Policy defined for unknown permission "${permission}".`);
    }
    if (typeof policy !== 'function') {
      throw new ConfigurationError(`Policy for "${permission}" must be a function.`);
    }
    compiled.set(permission, policy as Policy);
  }
  return compiled;
}

export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}
