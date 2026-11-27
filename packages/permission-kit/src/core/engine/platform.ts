import { ConfigurationError } from '../errors/index.js';
import { parseConfiguredRule, ruleMatches } from '../permissions/index.js';

/** Resolves `platformPermissions` rules to the declared permissions they cover. */
export function compilePlatformPermissions(rules: unknown, permissions: readonly string[]): ReadonlySet<string> {
  const result = new Set<string>();
  if (rules === undefined) return result;
  if (!Array.isArray(rules)) {
    throw new ConfigurationError('`platformPermissions` must be an array of permission rules.');
  }
  const declared = new Set(permissions);
  for (const raw of rules) {
    const rule = parseConfiguredRule(raw, declared, '`platformPermissions`');
    if (rule.effect === 'deny') {
      throw new ConfigurationError(`\`platformPermissions\` cannot contain deny rules ("${rule.raw}").`);
    }
    for (const permission of permissions) {
      if (ruleMatches(rule, permission)) result.add(permission);
    }
  }
  return result;
}
