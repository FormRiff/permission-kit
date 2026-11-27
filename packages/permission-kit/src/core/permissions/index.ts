import { ConfigurationError } from '../errors/index.js';

export type RuleEffect = 'allow' | 'deny';

export interface ParsedRule {
  readonly raw: string;
  readonly effect: RuleEffect;
  readonly kind: 'all' | 'prefix' | 'exact';
  /** Exact permission, or the prefix including the trailing `:` for prefix rules. */
  readonly value: string;
}

const SEGMENT = /^[^\s*!:]+$/;

export function isValidPermissionName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.split(':').every((segment) => SEGMENT.test(segment));
}

/** Parses a grant/deny rule. Returns `undefined` for malformed input. */
export function parseRule(raw: unknown): ParsedRule | undefined {
  if (typeof raw !== 'string') return undefined;
  const effect: RuleEffect = raw.startsWith('!') ? 'deny' : 'allow';
  const body = effect === 'deny' ? raw.slice(1) : raw;
  if (body === '*') return { raw, effect, kind: 'all', value: '*' };
  if (body.endsWith(':*')) {
    const prefix = body.slice(0, -1);
    if (!isValidPermissionName(prefix.slice(0, -1))) return undefined;
    return { raw, effect, kind: 'prefix', value: prefix };
  }
  if (!isValidPermissionName(body)) return undefined;
  return { raw, effect, kind: 'exact', value: body };
}

export function ruleMatches(rule: ParsedRule, permission: string): boolean {
  switch (rule.kind) {
    case 'all':
      return true;
    case 'prefix':
      return permission.startsWith(rule.value);
    case 'exact':
      return permission === rule.value;
  }
}

/** Parses a configured rule and verifies it refers to declared permissions. */
export function parseConfiguredRule(raw: unknown, declared: ReadonlySet<string>, where: string): ParsedRule {
  const rule = parseRule(raw);
  if (!rule) {
    throw new ConfigurationError(`Invalid permission rule ${JSON.stringify(raw)} in ${where}.`);
  }
  if (rule.kind === 'exact' && !declared.has(rule.value)) {
    throw new ConfigurationError(`Unknown permission "${rule.value}" in ${where}.`);
  }
  if (rule.kind === 'prefix' && ![...declared].some((permission) => permission.startsWith(rule.value))) {
    throw new ConfigurationError(`Wildcard "${rule.raw}" in ${where} does not match any declared permission.`);
  }
  return rule;
}

export function validatePermissions(permissions: unknown): string[] {
  if (!Array.isArray(permissions) || permissions.length === 0) {
    throw new ConfigurationError('`permissions` must be a non-empty array of permission names.');
  }
  const seen = new Set<string>();
  for (const permission of permissions) {
    if (!isValidPermissionName(permission)) {
      throw new ConfigurationError(
        `Invalid permission name ${JSON.stringify(permission)}. Use non-empty, colon-separated segments without whitespace, "*" or "!".`,
      );
    }
    if (seen.has(permission)) {
      throw new ConfigurationError(`Duplicate permission "${permission}".`);
    }
    seen.add(permission);
  }
  return [...seen];
}
