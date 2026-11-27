/** Grants or denies every declared permission. */
export type AllWildcard = '*';

/**
 * Prefix wildcards derived from colon-separated permission names.
 * `'org:users:read'` produces `'org:*' | 'org:users:*'`.
 */
export type PrefixWildcard<P extends string> = P extends `${infer Head}:${infer Rest}`
  ? `${Head}:*` | (Rest extends `${string}:${string}` ? `${Head}:${PrefixWildcard<Rest>}` : never)
  : never;

/** A rule that grants a permission: exact name, prefix wildcard or `*`. */
export type Grant<P extends string> = P | AllWildcard | PrefixWildcard<P>;

/** A rule that explicitly denies a permission. Denies always win over grants. */
export type Deny<P extends string> = `!${Grant<P>}`;

export type PermissionRule<P extends string> = Grant<P> | Deny<P>;

/** Accepts the known literals (with autocomplete) while tolerating runtime strings. */
export type LooseString<T extends string> = T | (string & {});

export interface RoleDefinitionObject<P extends string, R extends string> {
  /** Roles whose permissions (and denies) are inherited. */
  readonly inherits?: readonly R[];
  readonly permissions?: readonly PermissionRule<P>[];
}

export type RoleDefinition<P extends string, R extends string> =
  | readonly PermissionRule<P>[]
  | RoleDefinitionObject<P, R>;

export type DefaultPolicy = 'deny' | 'allow';

export type TenantId = string | number | bigint;

/**
 * The identity being authorized. On the server this must come from a trusted,
 * authenticated source, never from client-supplied roles or permissions.
 */
export interface SubjectBase<
  R extends string = string,
  P extends string = string,
  F extends string = string,
> {
  readonly id: string | number;
  /**
   * Global role assignments. Unknown roles are ignored; a value that is not an array of
   * strings denies everything (it might hide a restricted role).
   */
  readonly roles?: readonly LooseString<R>[];
  /**
   * Direct grants/denies (PBAC), e.g. `['reports:export', '!users:delete']`. Malformed grants are
   * ignored; malformed denies, or a value that is not an array of strings, deny everything.
   */
  readonly permissions?: readonly LooseString<PermissionRule<P>>[];
  /** Product entitlements, e.g. subscription features. Unknown features are ignored. */
  readonly features?: readonly LooseString<F>[];
  /** Tenant-scoped role assignments, keyed by tenant id. Malformed entries for the active tenant deny everything. */
  readonly tenantRoles?: Readonly<Record<string, readonly LooseString<R>[]>>;
}

/** Subject type seen by policies whose context parameter is not annotated. */
export type PolicySubject<
  R extends string = string,
  P extends string = string,
  F extends string = string,
> = SubjectBase<R, P, F> & { readonly [attribute: string]: any };

export type PolicyEnvironment = Readonly<Record<string, unknown>>;

export interface PolicyContext<S = PolicySubject, Res = any> {
  readonly subject: S;
  /** The resource being accessed, or `undefined` when the check has no resource. */
  readonly resource: Res | undefined;
  /** Environment attributes passed with the check (time, IP, request data, ...). */
  readonly context: PolicyEnvironment;
  /** The active tenant, if any. */
  readonly tenant: string | undefined;
  readonly permission: string;
  /** The subject's effective roles: global roles, roles in the active tenant and inherited roles. */
  readonly roles: readonly string[];
  /**
   * True when the subject ranks above every given role: one of its effective roles inherits it
   * (directly or transitively). Use it for hierarchies, e.g. an organization admin may manage
   * managers but not other admins or the owner. Unknown roles and empty lists return `false`.
   */
  outranks(roles: string | readonly string[]): boolean;
}

/**
 * Resource-level / attribute-based rule evaluated after role and permission grants.
 * Only a literal `true` allows access. Throwing denies access.
 */
export type Policy<S = PolicySubject, Res = any> = {
  // Method syntax keeps parameters bivariant so annotated policies stay assignable.
  bivarianceHack(context: PolicyContext<S, Res>): boolean | PromiseLike<boolean>;
}['bivarianceHack'];

export type PolicyMap<P extends string> = { readonly [K in P]?: Policy<any, any> };

export interface TenancyConfig {
  /** Property name (or resolver) identifying the tenant that owns a resource. */
  readonly resourceTenant: string | ((resource: any) => TenantId | null | undefined);
  /**
   * Allow resources without a tenant (global resources). Defaults to `false`,
   * which denies access to unscoped resources whenever tenancy is configured.
   */
  readonly allowUnscopedResources?: boolean;
}

/**
 * Super admin (system administrator) settings. A super admin is granted every declared permission
 * and, by default, skips policies, feature gates and tenant scoping. Explicit denies still apply.
 */
export interface SuperAdminConfig<R extends string = string, P extends string = string, F extends string = string> {
  /**
   * Roles that make a subject a super admin when assigned globally (`subject.roles`, including
   * inherited roles). The same role assigned through `tenantRoles` only grants its own rules.
   */
  readonly roles?: readonly R[];
  /**
   * Custom check on the trusted subject, e.g. `(subject) => subject.isSystemAdmin === true`.
   * Only a literal `true` counts; errors and promises count as `false`.
   */
  readonly when?: (subject: PolicySubject<R, P, F>) => boolean;
  /** Checks a super admin skips. Each defaults to `true`; set one to `false` to keep enforcing it. */
  readonly bypass?: {
    /** Skip resource policies (ABAC, ownership, relationships). */
    readonly policies?: boolean;
    /** Skip feature (subscription/entitlement) gates. */
    readonly features?: boolean;
    /** Allow resources of every tenant. */
    readonly tenancy?: boolean;
  };
}

export type DecisionReason =
  | 'granted'
  | 'super_admin'
  | 'default_allow'
  | 'unknown_permission'
  | 'explicit_deny'
  | 'no_grant'
  | 'missing_feature'
  | 'tenant_mismatch'
  | 'no_subject'
  | 'policy_denied'
  | 'policy_error'
  | 'async_policy'
  /** Produced by the server adapters (never by the engine) when a resource loader finds nothing. */
  | 'resource_not_found';

export type RuleSource =
  | { readonly type: 'role'; readonly role: string }
  | { readonly type: 'subject' };

export interface MatchedRule {
  /** The rule as written, e.g. `'users:*'` or `'!users:delete'`. */
  readonly rule: string;
  readonly source: RuleSource;
}

export interface Decision<P extends string = string> {
  readonly allowed: boolean;
  readonly permission: P;
  readonly reason: DecisionReason;
  /** Human-readable explanation, intended for logs and debugging. */
  readonly message: string;
  /** The grant or deny rule that determined the outcome, if any. */
  readonly rule?: MatchedRule;
  readonly subjectId?: string | number;
  readonly tenant?: string;
  /** Error thrown by a policy when `reason` is `'policy_error'`. */
  readonly error?: unknown;
}

export interface DecisionDetails {
  readonly subject: SubjectBase | null;
  readonly resource: unknown;
  readonly context: PolicyEnvironment;
}

export interface PermissionConfig<
  P extends string,
  R extends string,
  F extends string,
  Pol extends PolicyMap<P>,
> {
  readonly permissions: readonly P[];
  readonly roles: { readonly [K in R]: RoleDefinition<NoInfer<P>, NoInfer<R>> };
  /** Feature entitlements: each feature gates the listed permissions. */
  readonly features?: { readonly [K in F]: readonly Grant<NoInfer<P>>[] };
  readonly policies?: Pol;
  /** Outcome when no rule matches a permission. Defaults to `'deny'`. */
  readonly defaultPolicy?: DefaultPolicy;
  readonly tenancy?: TenancyConfig;
  /**
   * Super admins (system administrators): a list of roles, or a {@link SuperAdminConfig}.
   * Their decisions use the reason `'super_admin'`, so they can be audited with `onDecision`.
   */
  readonly superAdmin?: readonly NoInfer<R>[] | SuperAdminConfig<NoInfer<R>, NoInfer<P>, NoInfer<F>>;
  /**
   * Platform-level permissions, e.g. `['organizations:*']`, that roles assigned through `tenantRoles`
   * can never grant (not even with `'*'`). Only global roles (`subject.roles`), the subject's own
   * `permissions` and super admins grant them. Denies from tenant roles still apply.
   */
  readonly platformPermissions?: readonly Grant<NoInfer<P>>[];
  /**
   * Called for every decision, e.g. for audit logging. It cannot change the outcome:
   * thrown errors and rejected promises are ignored, and promises are not awaited.
   */
  readonly onDecision?: (decision: Decision<NoInfer<P>>, details: DecisionDetails) => void | PromiseLike<void>;
}

export interface CheckOptions<Res = unknown> {
  readonly resource?: Res | null;
  readonly context?: PolicyEnvironment;
}

/** A value that survives `JSON.stringify`/`JSON.parse` unchanged. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** The minimal subject inside an {@link AccessSnapshot}. */
export interface SnapshotSubject<P extends string = string, R extends string = string, F extends string = string> {
  readonly id: string | number;
  /** Known global roles. */
  readonly roles: readonly R[];
  /** Direct grants and denies, as written on the subject. */
  readonly permissions: readonly LooseString<PermissionRule<P>>[];
  /** Known features. */
  readonly features: readonly F[];
  /** Known roles for the active tenant only. */
  readonly tenantRoles?: Readonly<Record<string, readonly R[]>>;
  /** Extra subject attributes, only those listed in `toSnapshot({ attributes })`. */
  readonly attributes?: Readonly<Record<string, JsonValue>>;
}

/**
 * JSON-safe, versioned description of a subject's access, created on the server with
 * `access.toSnapshot()` and turned back into access on the client with `kit.fromSnapshot()`.
 * The client re-evaluates it with the shared configuration; the server never trusts it.
 */
export interface AccessSnapshot<P extends string = string, R extends string = string, F extends string = string> {
  readonly version: 1;
  /** `null` for anonymous access. */
  readonly subject: SnapshotSubject<P, R, F> | null;
  readonly tenant: string | null;
  /** Resolved on the server: effective roles (including inherited and tenant roles). */
  readonly roles: readonly R[];
  /** Resolved on the server: permissions granted before policies (like `access.grantedPermissions`). */
  readonly grantedPermissions: readonly P[];
  readonly isSuperAdmin: boolean;
}

export interface SnapshotOptions<S = SubjectBase> {
  /**
   * Extra subject attributes to include, e.g. `['organizationId']` for client-side policies or
   * `superAdmin.when`. Values must be JSON-serializable. Nothing else from the subject is included.
   */
  readonly attributes?: readonly LooseString<Exclude<keyof S & string, keyof SubjectBase>>[];
}

export interface ForOptions {
  /** Active tenant. Adds `subject.tenantRoles[tenant]` and scopes resource checks. */
  readonly tenant?: TenantId | null;
}

type IsExactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type UnionToIntersection<U> = (U extends unknown ? (value: U) => void : never) extends (
  value: infer I,
) => void
  ? I
  : never;

/** Resource type expected by the policy attached to permission `K`. */
export type ResourceOf<Pol, K> = K extends keyof Pol
  ? NonNullable<Pol[K]> extends (context: PolicyContext<any, infer Res>) => unknown
    ? Res
    : unknown
  : unknown;

/**
 * Resource type accepted by the policies of every permission in `K`. A resource checked
 * against several permissions at once must satisfy each policy, hence the intersection.
 */
export type ResourceFor<Pol, K> = (K extends unknown ? (resource: ResourceOf<Pol, K>) => void : never) extends (
  resource: infer Res,
) => void
  ? Res
  : unknown;

type AnnotatedSubjectOf<Fn> = Fn extends (context: PolicyContext<infer S, any>) => unknown
  ? IsExactly<S, PolicySubject<any, any, any>> extends true
    ? unknown
    : 0 extends 1 & S
      ? unknown
      : S
  : unknown;

/** Intersection of subject types demanded by annotated policies. */
export type RequiredSubject<Pol> = [keyof Pol] extends [never]
  ? unknown
  : UnionToIntersection<{ [K in keyof Pol]-?: AnnotatedSubjectOf<NonNullable<Pol[K]>> }[keyof Pol]>;

/** Requirement used by `filter`: one permission, or several that must all be granted. */
export type PermissionRequirement<P extends string> = P | readonly P[];

export interface Access<
  P extends string = string,
  R extends string = string,
  F extends string = string,
  Pol = {},
  S extends SubjectBase<R, P, F> = SubjectBase<R, P, F>,
> {
  /** The subject, or `null` for anonymous access. */
  readonly subject: S | null;
  readonly tenant: string | undefined;
  /** Effective roles: assigned (global + tenant) roles plus inherited roles. */
  readonly roles: readonly R[];
  readonly features: readonly F[];
  /** Permissions granted by roles, direct grants and features, before policies are applied. */
  readonly grantedPermissions: readonly P[];
  /** True when the subject is a super admin (see the `superAdmin` option). */
  readonly isSuperAdmin: boolean;

  can<K extends P>(permission: K, options?: CheckOptions<ResourceFor<Pol, K>>): boolean;
  cannot<K extends P>(permission: K, options?: CheckOptions<ResourceFor<Pol, K>>): boolean;
  canAll<K extends P>(permissions: readonly K[], options?: CheckOptions<ResourceFor<Pol, K>>): boolean;
  canAny<K extends P>(permissions: readonly K[], options?: CheckOptions<ResourceFor<Pol, K>>): boolean;
  /** True when the role is assigned or inherited. */
  hasRole(role: R): boolean;
  hasAnyRole(roles: readonly R[]): boolean;
  /**
   * True when the subject ranks above every given role, i.e. one of its effective roles inherits it.
   * Role inheritance is the hierarchy (`owner` inherits `admin` ⇒ owners outrank admins).
   * Purely role-based: super admins only outrank roles their own roles inherit.
   */
  outranks(roles: R | readonly R[]): boolean;
  hasFeature(feature: F): boolean;
  /** Synchronous decision with reason. Async policies resolve to `'async_policy'` (denied). */
  explain<K extends P>(permission: K, options?: CheckOptions<ResourceFor<Pol, K>>): Decision<K>;
  /** Decision that supports async policies. */
  check<K extends P>(permission: K, options?: CheckOptions<ResourceFor<Pol, K>>): Promise<Decision<K>>;
  /** Like `check`, but rejects with `ForbiddenError` when access is denied. */
  enforce<K extends P>(permission: K, options?: CheckOptions<ResourceFor<Pol, K>>): Promise<Decision<K>>;
  /** Keeps items whose `permission` requirement is satisfied (items without one are kept). */
  filter<T extends { readonly permission?: PermissionRequirement<P> | undefined }>(items: readonly T[]): T[];
  filter<T>(
    items: readonly T[],
    select: (item: T) => PermissionRequirement<P> | null | undefined,
  ): T[];
  /**
   * Creates a JSON-safe snapshot to send to your frontend (e.g. from `/api/me/access`).
   * Contains only authorization data; extra subject fields require `attributes`.
   */
  toSnapshot(options?: SnapshotOptions<S>): AccessSnapshot<P, R, F>;
}

export interface PermissionKit<
  P extends string = string,
  R extends string = string,
  F extends string = string,
  Pol = {},
> {
  readonly permissions: readonly P[];
  readonly roles: readonly R[];
  readonly features: readonly F[];
  readonly defaultPolicy: DefaultPolicy;
  /** Resolve access for a subject. Pass `null`/`undefined` for anonymous access. */
  for<S extends SubjectBase<R, P, F> & RequiredSubject<Pol>>(
    subject: S | null | undefined,
    options?: ForOptions,
  ): Access<P, R, F, Pol, S>;
  /**
   * Resolves access from a snapshot created by `access.toSnapshot()` (`null`/`undefined` for
   * anonymous access). Throws `PermissionKitError` for an invalid snapshot. Only use snapshots
   * your own server created; never accept them from a client as proof of access.
   */
  fromSnapshot(snapshot: AccessSnapshot<P, R, F> | null | undefined): Access<P, R, F, Pol>;
  isPermission(value: unknown): value is P;
  isRole(value: unknown): value is R;
  isFeature(value: unknown): value is F;
}

export type AnyPermissionKit = PermissionKit<any, any, any, any>;
export type AnyAccess = Access<any, any, any, any, any>;

export type PermissionOf<K> = K extends PermissionKit<infer P, any, any, any> ? P : never;
export type RoleOf<K> = K extends PermissionKit<any, infer R, any, any> ? R : never;
export type FeatureOf<K> = K extends PermissionKit<any, any, infer F, any> ? F : never;
/** Subject shape accepted by `kit.for()`. */
export type SubjectOf<K> = K extends PermissionKit<infer P, infer R, infer F, infer Pol>
  ? SubjectBase<R, P, F> & RequiredSubject<Pol>
  : never;
export type AccessOf<K> = K extends PermissionKit<infer P, infer R, infer F, infer Pol>
  ? Access<P, R, F, Pol>
  : never;
/** Snapshot type produced and accepted by kit `K`. */
export type SnapshotOf<K> = K extends PermissionKit<infer P, infer R, infer F, any> ? AccessSnapshot<P, R, F> : never;

/**
 * Register your kit to get typed framework adapters:
 *
 * ```ts
 * declare module '@formriff/permission-kit' {
 *   interface Register {
 *     permissions: typeof permissions;
 *   }
 * }
 * ```
 */
export interface Register {}

export type RegisteredKit = Register extends { permissions: infer K extends AnyPermissionKit }
  ? K
  : PermissionKit;
export type RegisteredPermission = PermissionOf<RegisteredKit>;
export type RegisteredRole = RoleOf<RegisteredKit>;
export type RegisteredFeature = FeatureOf<RegisteredKit>;
export type RegisteredAccess = AccessOf<RegisteredKit>;
export type RegisteredPolicies = RegisteredKit extends PermissionKit<any, any, any, infer Pol> ? Pol : {};
