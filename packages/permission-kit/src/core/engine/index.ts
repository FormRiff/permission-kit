import { ConfigurationError, ForbiddenError, PermissionKitError } from '../errors/index.js';
import { parseRule, ruleMatches, validatePermissions, type ParsedRule } from '../permissions/index.js';
import { compilePolicies, isThenable } from '../policies/index.js';
import { compileRoles, type RoleGraph } from '../roles/index.js';
import type {
  AccessSnapshot,
  AnyAccess,
  AnyPermissionKit,
  CheckOptions,
  Decision,
  DecisionDetails,
  DecisionReason,
  DefaultPolicy,
  ForOptions,
  MatchedRule,
  PermissionConfig,
  PermissionKit,
  PermissionRequirement,
  Policy,
  PolicyContext,
  PolicyEnvironment,
  PolicyMap,
  RuleSource,
  SnapshotOptions,
  SnapshotSubject,
  SubjectBase,
} from '../types/index.js';
import { compileFeatures, type FeatureIndex } from './features.js';
import { compilePlatformPermissions } from './platform.js';
import { collectAttributes, parseSnapshot, SNAPSHOT_VERSION } from './snapshot.js';
import { compileSuperAdmin, resolveSuperAdmin, type SuperAdminSettings } from './super-admin.js';
import { compileTenancy, INVALID_TENANT, normalizeTenant, type TenantResolver } from './tenancy.js';

interface Engine {
  readonly permissions: readonly string[];
  readonly declared: ReadonlySet<string>;
  readonly roles: RoleGraph;
  readonly features: FeatureIndex;
  readonly policies: ReadonlyMap<string, Policy>;
  readonly defaultPolicy: DefaultPolicy;
  readonly tenantOf: TenantResolver | undefined;
  readonly allowUnscopedResources: boolean;
  readonly superAdmin: SuperAdminSettings | undefined;
  /** Permissions that roles assigned through `tenantRoles` cannot grant. */
  readonly platform: ReadonlySet<string>;
  readonly onDecision: ((decision: Decision, details: DecisionDetails) => unknown) | undefined;
}

interface SourcedRule {
  readonly rule: ParsedRule;
  readonly source: RuleSource;
  /** The rule comes from a role that is only assigned in the active tenant. */
  readonly tenantOnly?: boolean;
}

type StaticResult =
  | { readonly passed: false; readonly reason: DecisionReason; readonly rule?: MatchedRule; readonly features?: readonly string[] }
  | { readonly passed: true; readonly reason: 'granted' | 'super_admin' | 'default_allow'; readonly rule?: MatchedRule };

interface PolicyStage {
  readonly policy: Policy;
  readonly context: PolicyContext<SubjectBase, unknown>;
  settle(result: unknown): AnyDecision;
  fail(error: unknown): AnyDecision;
  async(): AnyDecision;
}

// Decisions are produced for arbitrary permission strings internally.
type AnyDecision = Decision<any>;

const EMPTY_ENVIRONMENT: PolicyEnvironment = Object.freeze({});
const SUBJECT_SOURCE: RuleSource = Object.freeze({ type: 'subject' });

/**
 * Creates a permission kit from your application's roles, permissions and policies.
 * Permission, role and feature names are inferred from the configuration.
 */
export function createPermissions<
  const P extends string,
  R extends string,
  // No default: a default would disable contextual typing of unannotated policies.
  Pol extends PolicyMap<NoInfer<P>>,
  F extends string = never,
>(config: PermissionConfig<P, R, F, Pol>): PermissionKit<P, R, F, Pol> {
  if (config === null || typeof config !== 'object') {
    throw new ConfigurationError('createPermissions expects a configuration object.');
  }
  const permissions = Object.freeze(validatePermissions(config.permissions));
  const declared = new Set<string>(permissions);
  const defaultPolicy = config.defaultPolicy ?? 'deny';
  if (defaultPolicy !== 'deny' && defaultPolicy !== 'allow') {
    throw new ConfigurationError('`defaultPolicy` must be "deny" or "allow".');
  }
  if (config.onDecision !== undefined && typeof config.onDecision !== 'function') {
    throw new ConfigurationError('`onDecision` must be a function.');
  }

  const roles = compileRoles(config.roles, declared);
  const engine: Engine = {
    permissions,
    declared,
    roles,
    features: compileFeatures(config.features, permissions),
    policies: compilePolicies(config.policies, declared),
    defaultPolicy,
    tenantOf: compileTenancy(config.tenancy),
    allowUnscopedResources: config.tenancy?.allowUnscopedResources === true,
    superAdmin: compileSuperAdmin(config.superAdmin, roles),
    platform: compilePlatformPermissions(config.platformPermissions, permissions),
    onDecision: config.onDecision as Engine['onDecision'],
  };

  const kit: AnyPermissionKit = {
    permissions,
    roles: engine.roles.names,
    features: engine.features.names,
    defaultPolicy,
    for: (subject, options) => createAccess(engine, subject, options),
    fromSnapshot: (snapshot) => {
      const { subject, tenant } = parseSnapshot(snapshot);
      return createAccess(engine, subject, { tenant });
    },
    isPermission: (value): value is string => typeof value === 'string' && declared.has(value),
    isRole: (value): value is string => engine.roles.has(value),
    isFeature: (value): value is string => engine.features.has(value),
  };
  return Object.freeze(kit) as unknown as PermissionKit<P, R, F, Pol>;
}

function toArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A subject list is malformed when present but not an array of strings. */
function isMalformedList(value: unknown): boolean {
  return value !== null && value !== undefined && !(Array.isArray(value) && value.every((item) => typeof item === 'string'));
}

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((item) => b.includes(item));

const denyAll = (raw: string): ParsedRule => ({ raw, effect: 'deny', kind: 'all', value: '*' });

function describeRule(match: MatchedRule): string {
  const origin = match.source.type === 'role' ? `role "${match.source.role}"` : 'subject permissions';
  return `"${match.rule}" from ${origin}`;
}

function createAccess(engine: Engine, rawSubject: unknown, options: ForOptions | undefined): AnyAccess {
  if (rawSubject !== null && rawSubject !== undefined && typeof rawSubject !== 'object') {
    throw new PermissionKitError('The subject must be an object, null or undefined.');
  }
  const subject = (rawSubject ?? null) as SubjectBase | null;
  const tenant = normalizeTenant(options?.tenant);

  // Malformed lists may hide denies (directly or via restricted roles), so they deny everything.
  const malformed: string[] = [];
  if (isMalformedList(subject?.roles)) malformed.push('roles');
  if (isMalformedList(subject?.permissions)) malformed.push('permissions');

  const assigned: string[] = [];
  for (const role of toArray(subject?.roles)) {
    if (engine.roles.has(role)) assigned.push(role);
  }
  const globalAssigned = Object.freeze([...assigned]);
  const tenantAssigned: string[] = [];
  const globalRoles = new Set<string>();
  for (const role of assigned) {
    for (const inherited of engine.roles.closure(role)) globalRoles.add(inherited);
  }
  const tenantRoles: unknown = subject?.tenantRoles;
  if (tenant !== undefined && tenantRoles !== null && tenantRoles !== undefined) {
    if (typeof tenantRoles !== 'object' || Array.isArray(tenantRoles)) {
      malformed.push('tenantRoles');
    } else if (Object.hasOwn(tenantRoles, tenant)) {
      const list: unknown = (tenantRoles as Record<string, unknown>)[tenant];
      if (isMalformedList(list)) malformed.push(`tenantRoles[${JSON.stringify(tenant)}]`);
      for (const role of toArray(list)) {
        if (engine.roles.has(role)) {
          assigned.push(role);
          tenantAssigned.push(role);
        }
      }
    }
  }

  const effectiveRoles = new Set<string>();
  for (const role of assigned) {
    for (const inherited of engine.roles.closure(role)) effectiveRoles.add(inherited);
  }

  const rules: SourcedRule[] = [];
  for (const field of malformed) {
    rules.push({ rule: denyAll(`!* (malformed subject.${field})`), source: SUBJECT_SOURCE });
  }
  for (const role of effectiveRoles) {
    const source: RuleSource = Object.freeze({ type: 'role', role });
    const tenantOnly = !globalRoles.has(role);
    for (const rule of engine.roles.rules(role)) rules.push({ rule, source, tenantOnly });
  }
  for (const raw of toArray(subject?.permissions)) {
    const rule = parseRule(raw);
    if (rule) {
      rules.push({ rule, source: SUBJECT_SOURCE });
    } else if (typeof raw === 'string' && raw.trimStart().startsWith('!')) {
      // A deny that cannot be parsed must not silently widen access: treat it as "deny all".
      rules.push({ rule: denyAll(raw), source: SUBJECT_SOURCE });
    }
  }

  const features = new Set<string>();
  for (const feature of toArray(subject?.features)) {
    if (engine.features.has(feature)) features.add(feature);
  }

  // A malformed subject never counts as a super admin (it already denies everything).
  const superAdminVia = malformed.length === 0 ? resolveSuperAdmin(engine.superAdmin, subject, globalRoles) : undefined;
  const superAdmin = superAdminVia !== undefined ? engine.superAdmin : undefined;

  const findRule = (permission: string, effect: ParsedRule['effect']): MatchedRule | undefined => {
    // Tenant roles never grant platform permissions; their denies still apply.
    const skipTenantGrants = effect === 'allow' && engine.platform.has(permission);
    for (const { rule, source, tenantOnly } of rules) {
      if (skipTenantGrants && tenantOnly) continue;
      if (rule.effect === effect && ruleMatches(rule, permission)) return Object.freeze({ rule: rule.raw, source });
    }
    return undefined;
  };

  const roles = Object.freeze([...effectiveRoles]);
  const outranks = (targets: unknown): boolean => {
    if (malformed.length > 0) return false;
    const list: readonly unknown[] = typeof targets === 'string' ? [targets] : toArray(targets);
    return (
      list.length > 0 &&
      list.every(
        (target) =>
          engine.roles.has(target) &&
          roles.some((own) => own !== target && engine.roles.closure(own).includes(target)),
      )
    );
  };

  const staticCache = new Map<string, StaticResult>();
  const evaluateStatic = (permission: string): StaticResult => {
    const cached = staticCache.get(permission);
    if (cached) return cached;
    let result: StaticResult;
    const deny = engine.declared.has(permission) ? findRule(permission, 'deny') : undefined;
    const grant = engine.declared.has(permission) && !deny ? findRule(permission, 'allow') : undefined;
    const gating = engine.features.gating(permission);
    if (!engine.declared.has(permission)) {
      result = { passed: false, reason: 'unknown_permission' };
    } else if (deny) {
      result = { passed: false, reason: 'explicit_deny', rule: deny };
    } else if (superAdmin && (superAdmin.bypassFeatures || gating.length === 0 || gating.some((f) => features.has(f)))) {
      result = { passed: true, reason: 'super_admin' };
    } else if (superAdmin) {
      result = { passed: false, reason: 'missing_feature', features: gating };
    } else if (!grant && engine.defaultPolicy === 'deny') {
      result = { passed: false, reason: 'no_grant' };
    } else if (gating.length > 0 && !gating.some((feature) => features.has(feature))) {
      result = { passed: false, reason: 'missing_feature', features: gating, ...(grant && { rule: grant }) };
    } else {
      result = grant ? { passed: true, reason: 'granted', rule: grant } : { passed: true, reason: 'default_allow' };
    }
    staticCache.set(permission, result);
    return result;
  };

  const makeDecision = (
    permission: string,
    allowed: boolean,
    reason: DecisionReason,
    extra: { rule?: MatchedRule | undefined; features?: readonly string[] | undefined; error?: unknown; unscoped?: boolean } = {},
  ): AnyDecision => {
    let message: string;
    switch (reason) {
      case 'granted':
        message = `Allowed "${permission}": granted by ${extra.rule ? describeRule(extra.rule) : 'a rule'}.`;
        break;
      case 'super_admin':
        message = `Allowed "${permission}": the subject is a super admin (${superAdminVia ?? 'unknown'}).`;
        break;
      case 'default_allow':
        message = `Allowed "${permission}": no rule matched and the default policy is "allow".`;
        break;
      case 'unknown_permission':
        message = `Denied "${String(permission)}": the permission is not declared.`;
        break;
      case 'explicit_deny':
        message = `Denied "${permission}": explicitly denied by ${extra.rule ? describeRule(extra.rule) : 'a rule'}.`;
        break;
      case 'no_grant':
        message = engine.platform.has(permission)
          ? `Denied "${permission}": no global role or direct permission grants this platform permission (tenant roles cannot).`
          : `Denied "${permission}": no role or direct permission grants it.`;
        break;
      case 'missing_feature':
        message = `Denied "${permission}": requires feature ${(extra.features ?? []).map((f) => `"${f}"`).join(' or ')}.`;
        break;
      case 'tenant_mismatch':
        message = extra.unscoped
          ? `Denied "${permission}": the resource has no tenant and unscoped resources are not allowed.`
          : `Denied "${permission}": the resource does not belong to the active tenant.`;
        break;
      case 'no_subject':
        message = `Denied "${permission}": the policy requires an authenticated subject.`;
        break;
      case 'policy_denied':
        message = `Denied "${permission}": the policy did not return true.`;
        break;
      case 'policy_error':
        message = `Denied "${permission}": the policy threw an error.`;
        break;
      case 'async_policy':
        message = `Denied "${permission}": the policy is asynchronous; use check() or enforce().`;
        break;
      case 'resource_not_found':
        message = `Denied "${permission}": the resource was not found.`;
        break;
    }
    const decision: AnyDecision = {
      allowed,
      permission,
      reason,
      message,
      ...(extra.rule && { rule: extra.rule }),
      ...(subject && { subjectId: subject.id }),
      ...(tenant !== undefined && { tenant }),
      ...('error' in extra && { error: extra.error }),
    };
    return Object.freeze(decision);
  };

  const emit = (decision: AnyDecision, resource: unknown, context: PolicyEnvironment): AnyDecision => {
    if (engine.onDecision) {
      try {
        const result = engine.onDecision(decision, { subject, resource, context });
        if (isThenable(result)) Promise.resolve(result).catch(() => undefined);
      } catch {
        // A failing observer must never change an authorization decision.
      }
    }
    return decision;
  };

  const prepare = (permission: string, options: CheckOptions | undefined): AnyDecision | PolicyStage => {
    const result = evaluateStatic(permission);
    if (!result.passed) {
      return makeDecision(permission, false, result.reason, { rule: result.rule, features: result.features });
    }
    const resource = options?.resource ?? undefined;

    const bypass = result.reason === 'super_admin' ? superAdmin : undefined;

    if (engine.tenantOf && resource !== undefined && !bypass?.bypassTenancy) {
      let resourceTenant: ReturnType<TenantResolver>;
      try {
        resourceTenant = engine.tenantOf(resource);
      } catch (error) {
        return makeDecision(permission, false, 'tenant_mismatch', { rule: result.rule, error });
      }
      const unscoped = resourceTenant === undefined;
      if (unscoped ? !engine.allowUnscopedResources : resourceTenant === INVALID_TENANT || resourceTenant !== tenant) {
        return makeDecision(permission, false, 'tenant_mismatch', { rule: result.rule, unscoped });
      }
    }

    const policy = engine.policies.get(permission);
    if (!policy || bypass?.bypassPolicies) return makeDecision(permission, true, result.reason, { rule: result.rule });
    if (!subject) return makeDecision(permission, false, 'no_subject', { rule: result.rule });

    const context: PolicyContext<SubjectBase, unknown> = Object.freeze({
      subject,
      resource,
      context: options?.context ?? EMPTY_ENVIRONMENT,
      tenant,
      permission,
      roles,
      outranks,
    });
    return {
      policy,
      context,
      settle: (value) =>
        value === true
          ? makeDecision(permission, true, result.reason, { rule: result.rule })
          : makeDecision(permission, false, 'policy_denied', { rule: result.rule }),
      fail: (error) => makeDecision(permission, false, 'policy_error', { rule: result.rule, error }),
      async: () => makeDecision(permission, false, 'async_policy', { rule: result.rule }),
    };
  };

  const isStage = (value: AnyDecision | PolicyStage): value is PolicyStage => 'policy' in value;

  const explain = (permission: string, options?: CheckOptions): AnyDecision => {
    const resource = options?.resource ?? undefined;
    const environment = options?.context ?? EMPTY_ENVIRONMENT;
    const prepared = prepare(permission, options);
    if (!isStage(prepared)) return emit(prepared, resource, environment);
    let value: unknown;
    try {
      value = prepared.policy(prepared.context);
      if (isThenable(value)) {
        // Avoid unhandled rejections from async policies evaluated synchronously.
        Promise.resolve(value).catch(() => undefined);
        return emit(prepared.async(), resource, environment);
      }
    } catch (error) {
      return emit(prepared.fail(error), resource, environment);
    }
    return emit(prepared.settle(value), resource, environment);
  };

  const check = async (permission: string, options?: CheckOptions): Promise<AnyDecision> => {
    const resource = options?.resource ?? undefined;
    const environment = options?.context ?? EMPTY_ENVIRONMENT;
    const prepared = prepare(permission, options);
    if (!isStage(prepared)) return emit(prepared, resource, environment);
    let value: unknown;
    try {
      value = await prepared.policy(prepared.context);
    } catch (error) {
      return emit(prepared.fail(error), resource, environment);
    }
    return emit(prepared.settle(value), resource, environment);
  };

  const can = (permission: string, options?: CheckOptions): boolean => explain(permission, options).allowed;

  const satisfies = (requirement: PermissionRequirement<string> | null | undefined): boolean => {
    if (requirement === null || requirement === undefined) return true;
    const required: readonly string[] = Array.isArray(requirement) ? requirement : [requirement as string];
    return required.every((permission) => can(permission));
  };

  const snapshotSubject = (current: SubjectBase, options: SnapshotOptions | undefined): SnapshotSubject => {
    const id: unknown = current.id;
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) {
      throw new PermissionKitError('toSnapshot(): `subject.id` must be a string or a finite number.');
    }
    // A malformed subject denies everything; "!*" keeps it that way on the client.
    if (malformed.length > 0) return { id, roles: [], permissions: ['!*'], features: [] };
    const attributes = collectAttributes(current, options?.attributes);
    return {
      id,
      roles: [...globalAssigned],
      permissions: toArray(current.permissions) as string[],
      features: [...features],
      ...(tenant !== undefined && tenantAssigned.length > 0 && { tenantRoles: Object.fromEntries([[tenant, [...tenantAssigned]]]) }),
      ...(attributes !== undefined && { attributes }),
    };
  };

  const toSnapshot = (options?: SnapshotOptions): AccessSnapshot => {
    const snapshot: AccessSnapshot = {
      version: SNAPSHOT_VERSION,
      subject: subject === null ? null : snapshotSubject(subject, options),
      tenant: tenant ?? null,
      roles: [...roles],
      grantedPermissions: [...access.grantedPermissions],
      isSuperAdmin: access.isSuperAdmin,
    };
    // The client re-evaluates the snapshot with the same configuration: verify that it reproduces this access.
    const replayed = parseSnapshot(JSON.parse(JSON.stringify(snapshot)));
    const replay = createAccess(engine, replayed.subject, { tenant: replayed.tenant });
    if (
      replay.isSuperAdmin !== access.isSuperAdmin ||
      !sameMembers(replay.roles, roles) ||
      !sameMembers(replay.grantedPermissions, access.grantedPermissions)
    ) {
      throw new PermissionKitError(
        'toSnapshot(): the snapshot would not reproduce this access on the client. If `superAdmin.when` reads ' +
          'subject attributes, include them with `toSnapshot({ attributes: [...] })`.',
      );
    }
    return snapshot;
  };

  const access: AnyAccess = {
    subject,
    tenant,
    roles,
    features: Object.freeze([...features]),
    grantedPermissions: Object.freeze(engine.permissions.filter((permission) => evaluateStatic(permission).passed)),
    isSuperAdmin: superAdmin !== undefined,
    can,
    cannot: (permission, options) => !can(permission, options),
    canAll: (permissions, options) => permissions.every((permission) => can(permission, options)),
    canAny: (permissions, options) => permissions.some((permission) => can(permission, options)),
    hasRole: (role) => effectiveRoles.has(role),
    hasAnyRole: (candidates) => candidates.some((role) => effectiveRoles.has(role)),
    outranks,
    hasFeature: (feature) => features.has(feature),
    explain,
    check,
    enforce: async (permission, options) => {
      const decision = await check(permission, options);
      if (!decision.allowed) throw new ForbiddenError(decision);
      return decision;
    },
    filter: <T>(items: readonly T[], select?: (item: T) => PermissionRequirement<string> | null | undefined): T[] =>
      items.filter((item) =>
        satisfies(select ? select(item) : (item as { permission?: PermissionRequirement<string> } | null)?.permission),
      ),
    toSnapshot,
  };
  return Object.freeze(access);
}
