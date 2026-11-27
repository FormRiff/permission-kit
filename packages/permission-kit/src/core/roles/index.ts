import { ConfigurationError } from '../errors/index.js';
import { parseConfiguredRule, type ParsedRule } from '../permissions/index.js';

export interface RoleGraph {
  readonly names: readonly string[];
  has(role: unknown): role is string;
  /** Rules declared directly on the role (excluding inherited ones). */
  rules(role: string): readonly ParsedRule[];
  /** The role followed by all roles it inherits from, transitively. */
  closure(role: string): readonly string[];
}

const ROLE_KEYS = new Set(['inherits', 'permissions']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toStringArray(value: unknown, where: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new ConfigurationError(`${where} must be an array of strings.`);
  }
  return value as string[];
}

export function compileRoles(roles: unknown, declared: ReadonlySet<string>): RoleGraph {
  if (!isPlainObject(roles)) {
    throw new ConfigurationError('`roles` must be an object mapping role names to permission rules.');
  }

  const rulesByRole = new Map<string, readonly ParsedRule[]>();
  const parents = new Map<string, readonly string[]>();

  for (const name of Object.keys(roles)) {
    if (name.trim() === '') throw new ConfigurationError('Role names must be non-empty.');
    const definition = roles[name];
    let rawRules: unknown[];
    let inherits: string[] = [];
    if (Array.isArray(definition)) {
      rawRules = definition;
    } else if (isPlainObject(definition)) {
      const unknownKey = Object.keys(definition).find((key) => !ROLE_KEYS.has(key));
      if (unknownKey) {
        throw new ConfigurationError(`Unknown key "${unknownKey}" in role "${name}". Expected "inherits" or "permissions".`);
      }
      rawRules = toStringArray(definition.permissions, `roles.${name}.permissions`);
      inherits = toStringArray(definition.inherits, `roles.${name}.inherits`);
    } else {
      throw new ConfigurationError(`Role "${name}" must be an array of rules or { inherits, permissions }.`);
    }
    rulesByRole.set(
      name,
      Object.freeze(rawRules.map((rule) => parseConfiguredRule(rule, declared, `role "${name}"`))),
    );
    parents.set(name, Object.freeze([...new Set(inherits)]));
  }

  for (const [name, inherited] of parents) {
    for (const parent of inherited) {
      if (!parents.has(parent)) {
        throw new ConfigurationError(`Role "${name}" inherits unknown role "${parent}".`);
      }
    }
  }

  const VISITING = 1;
  const DONE = 2;
  const state = new Map<string, number>();
  const visit = (name: string, path: string[]): void => {
    const current = state.get(name);
    if (current === DONE) return;
    if (current === VISITING) {
      throw new ConfigurationError(`Circular role inheritance: ${[...path, name].join(' -> ')}.`);
    }
    state.set(name, VISITING);
    for (const parent of parents.get(name) ?? []) visit(parent, [...path, name]);
    state.set(name, DONE);
  };
  for (const name of parents.keys()) visit(name, []);

  const closures = new Map<string, readonly string[]>();
  const closureOf = (name: string): readonly string[] => {
    const cached = closures.get(name);
    if (cached) return cached;
    const result = new Set<string>([name]);
    for (const parent of parents.get(name) ?? []) {
      for (const ancestor of closureOf(parent)) result.add(ancestor);
    }
    const frozen = Object.freeze([...result]);
    closures.set(name, frozen);
    return frozen;
  };

  const names = Object.freeze([...rulesByRole.keys()]);
  for (const name of names) closureOf(name);

  return {
    names,
    has: (role): role is string => typeof role === 'string' && rulesByRole.has(role),
    rules: (role) => rulesByRole.get(role) ?? [],
    closure: (role) => closures.get(role) ?? [],
  };
}
