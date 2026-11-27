import { ConfigurationError } from '../errors/index.js';
import { parseConfiguredRule, ruleMatches } from '../permissions/index.js';

export interface FeatureIndex {
  readonly names: readonly string[];
  has(feature: unknown): feature is string;
  /** Features gating a permission (access requires at least one of them). */
  gating(permission: string): readonly string[];
}

export function compileFeatures(features: unknown, permissions: readonly string[]): FeatureIndex {
  const declared = new Set(permissions);
  const names = new Set<string>();
  const gatingByPermission = new Map<string, string[]>();

  if (features !== undefined) {
    if (features === null || typeof features !== 'object' || Array.isArray(features)) {
      throw new ConfigurationError('`features` must be an object mapping feature names to permission rules.');
    }
    for (const [feature, rules] of Object.entries(features)) {
      if (feature.trim() === '') throw new ConfigurationError('Feature names must be non-empty.');
      if (!Array.isArray(rules)) {
        throw new ConfigurationError(`Feature "${feature}" must be an array of permission rules.`);
      }
      names.add(feature);
      for (const raw of rules) {
        const rule = parseConfiguredRule(raw, declared, `feature "${feature}"`);
        if (rule.effect === 'deny') {
          throw new ConfigurationError(`Feature "${feature}" cannot contain deny rules ("${rule.raw}").`);
        }
        for (const permission of permissions) {
          if (!ruleMatches(rule, permission)) continue;
          const gating = gatingByPermission.get(permission) ?? [];
          if (!gating.includes(feature)) gating.push(feature);
          gatingByPermission.set(permission, gating);
        }
      }
    }
  }

  return {
    names: Object.freeze([...names]),
    has: (feature): feature is string => typeof feature === 'string' && names.has(feature),
    gating: (permission) => gatingByPermission.get(permission) ?? [],
  };
}
