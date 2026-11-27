import { ForbiddenError, UnauthenticatedError } from '../core/index.js';
import type {
  AccessOf,
  AnyAccess,
  AnyPermissionKit,
  Decision,
  PermissionKit,
  PermissionOf,
  PolicyEnvironment,
  ResourceFor,
  SubjectOf,
  TenantId,
} from '../core/index.js';

export type MaybePromise<T> = T | PromiseLike<T>;

/** The policy map of a kit, used to type resource loaders. */
export type PoliciesOf<K> = K extends PermissionKit<any, any, any, infer Pol> ? Pol : {};

/** Resolvers shared by every server integration. They receive the integration's arguments (request, context, ...). */
export interface AuthorizerOptions<K extends AnyPermissionKit, Perm extends string, Args extends readonly unknown[]> {
  /**
   * Resolves the trusted, authenticated subject. Never build it from client-supplied roles or
   * permissions. `null`, `undefined` or any non-object means "not authenticated".
   */
  readonly subject?: (...args: Args) => MaybePromise<SubjectOf<K> | null | undefined>;
  /**
   * Loads the resource from a trusted source (e.g. the database) for tenant and policy checks.
   * When it returns `null`/`undefined` access is denied with `'not_found'`, so missing and
   * inaccessible resources (e.g. other tenants' ids) are indistinguishable by default.
   */
  readonly resource?: (...args: Args) => MaybePromise<ResourceFor<PoliciesOf<K>, Perm> | null | undefined>;
  /** Active tenant. Tenant roles are still taken from the trusted subject. */
  readonly tenant?: (...args: Args) => MaybePromise<TenantId | null | undefined>;
  /** Environment attributes passed to policies. */
  readonly context?: (...args: Args) => MaybePromise<PolicyEnvironment | undefined>;
  /** With several permissions: require `'all'` (default) or `'any'` of them. */
  readonly mode?: 'all' | 'any';
}

/** Options where the subject resolver is mandatory (no framework default exists). */
export type AuthorizerOptionsWithSubject<
  K extends AnyPermissionKit,
  Perm extends string,
  Args extends readonly unknown[],
> = AuthorizerOptions<K, Perm, Args> & Required<Pick<AuthorizerOptions<K, Perm, Args>, 'subject'>>;

/** The result of an authorization attempt for an authenticated subject. */
export interface Authorization<K extends AnyPermissionKit = AnyPermissionKit, Perm extends string = PermissionOf<K>> {
  readonly access: AccessOf<K>;
  /** The loaded resource, if a `resource` loader was configured and found one. */
  readonly resource: ResourceFor<PoliciesOf<K>, Perm> | undefined;
  readonly decisions: readonly Decision<Perm>[];
}

export type AuthorizationOutcome<K extends AnyPermissionKit = AnyPermissionKit, Perm extends string = PermissionOf<K>> =
  | { readonly status: 'unauthenticated' }
  | ({ readonly status: 'allowed' } & Authorization<K, Perm>)
  | ({
      readonly status: 'denied' | 'not_found';
      /** The decision that caused the denial (reason `'resource_not_found'` for `'not_found'`). */
      readonly denial: Decision<Perm>;
    } & Authorization<K, Perm>);

export type AllowedOutcome<K extends AnyPermissionKit, Perm extends string> = { readonly status: 'allowed' } & Authorization<
  K,
  Perm
>;

const UNAUTHENTICATED = Object.freeze({ status: 'unauthenticated' as const });

/**
 * Shared authorization pipeline used by every server adapter.
 * @internal
 */
export function buildAuthorizer<K extends AnyPermissionKit, Perm extends string, Args extends readonly unknown[]>(
  name: string,
  permissions: K,
  permission: Perm | readonly Perm[],
  options: AuthorizerOptions<K, Perm, Args>,
  defaultSubject?: (...args: Args) => unknown,
): (...args: Args) => Promise<AuthorizationOutcome<K, Perm>> {
  if (!permissions || typeof permissions.for !== 'function') {
    throw new TypeError(`${name}() requires a permission kit created by createPermissions().`);
  }
  const required: readonly Perm[] =
    typeof permission === 'string' ? [permission] : Array.isArray(permission) ? [...permission] : [];
  if (required.length === 0 || required.some((p) => typeof p !== 'string')) {
    throw new TypeError(`${name}() requires at least one permission.`);
  }
  const opts = options ?? {};
  const mode = opts.mode ?? 'all';
  if (mode !== 'all' && mode !== 'any') {
    throw new TypeError(`${name}() mode must be "all" or "any".`);
  }
  const resolveSubject = (opts.subject ?? defaultSubject) as ((...args: Args) => unknown) | undefined;
  if (typeof resolveSubject !== 'function') {
    throw new TypeError(`${name}() requires a "subject" resolver.`);
  }

  return async (...args) => {
    const subject = await resolveSubject(...args);
    if (subject === null || typeof subject !== 'object') return UNAUTHENTICATED;

    const tenant = opts.tenant ? await opts.tenant(...args) : undefined;
    const access = permissions.for(subject as SubjectOf<K>, { tenant }) as AnyAccess;
    const loaded = opts.resource ? await opts.resource(...args) : undefined;
    const missing = opts.resource !== undefined && (loaded === null || loaded === undefined);
    const resource = loaded ?? undefined;
    const context = opts.context ? await opts.context(...args) : undefined;

    const decisions: Decision<Perm>[] = [];
    for (const name of required) {
      const decision = (await access.check(name, { resource, context })) as Decision<Perm>;
      decisions.push(decision);
      if (mode === 'all' ? !decision.allowed : decision.allowed) break;
    }
    const allowed = mode === 'all' ? decisions.every((d) => d.allowed) : decisions.some((d) => d.allowed);
    const base = { access: access as AccessOf<K>, resource, decisions: Object.freeze(decisions) };

    if (!allowed) {
      const denial = decisions.find((d) => !d.allowed) ?? decisions[0]!;
      return Object.freeze({ status: 'denied' as const, denial, ...base });
    }
    if (missing) {
      const granted = decisions.find((d) => d.allowed) ?? decisions[0]!;
      return Object.freeze({ status: 'not_found' as const, denial: notFoundDecision(granted, access), ...base });
    }
    return Object.freeze({ status: 'allowed' as const, ...base });
  };
}

function notFoundDecision<Perm extends string>(granted: Decision<Perm>, access: AnyAccess): Decision<Perm> {
  const subjectId = access.subject?.id;
  return Object.freeze({
    allowed: false,
    permission: granted.permission,
    reason: 'resource_not_found' as const,
    message: `Denied "${granted.permission}": the resource was not found.`,
    ...(subjectId !== undefined && { subjectId }),
    ...(access.tenant !== undefined && { tenant: access.tenant }),
  });
}

/** The error matching a non-allowed outcome: `UnauthenticatedError` (401) or `ForbiddenError` (403). */
export function outcomeError(
  outcome: Exclude<AuthorizationOutcome<any, any>, { status: 'allowed' }>,
): UnauthenticatedError | ForbiddenError {
  return outcome.status === 'unauthenticated' ? new UnauthenticatedError() : new ForbiddenError(outcome.denial);
}

/**
 * Creates a framework-independent authorizer. Use it to build integrations for frameworks
 * without a dedicated adapter (tRPC, GraphQL resolvers, WebSockets, queue workers, ...).
 *
 * ```ts
 * const canDelete = createAuthorizer(permissions, 'users:delete', { subject: (ctx: Ctx) => ctx.user });
 * const outcome = await canDelete(ctx);
 * if (outcome.status !== 'allowed') throw new TRPCError({ code: 'FORBIDDEN' });
 * ```
 */
export function createAuthorizer<
  K extends AnyPermissionKit,
  Perm extends PermissionOf<K>,
  Args extends readonly unknown[] = [],
>(
  permissions: K,
  permission: Perm | readonly Perm[],
  // The authorizer's arguments are inferred from `subject` only; other resolvers may take fewer.
  options: AuthorizerOptions<K, Perm, NoInfer<Args>> & {
    readonly subject: (...args: Args) => MaybePromise<SubjectOf<K> | null | undefined>;
  },
): (...args: Args) => Promise<AuthorizationOutcome<K, Perm>> {
  return buildAuthorizer('createAuthorizer', permissions, permission, options as AuthorizerOptions<K, Perm, Args>);
}

/** Throws `UnauthenticatedError` (401) or `ForbiddenError` (403) unless the outcome is `'allowed'`. */
export function assertAuthorized<K extends AnyPermissionKit, Perm extends string>(
  outcome: AuthorizationOutcome<K, Perm>,
): asserts outcome is AllowedOutcome<K, Perm> {
  if (outcome.status !== 'allowed') throw outcomeError(outcome);
}

/**
 * Wraps a server function (Next.js server action, Remix / React Router action, TanStack Start
 * server function, SvelteKit form action, RPC handler, ...) so it only runs when the subject is
 * authorized. Throws `UnauthenticatedError` (401) or `ForbiddenError` (403) otherwise.
 *
 * The action comes before the options so its parameter types flow into the resolvers; annotate
 * the action's extra parameters and leave the resolvers' parameters to inference.
 *
 * ```ts
 * export const deletePatient = authorizeAction(
 *   permissions,
 *   'patients:delete',
 *   async ({ resource }, id: string) => db.patient.delete(resource!.id),
 *   { subject: () => getCurrentUser(), resource: (id) => db.patient.find(id) },
 * );
 * ```
 */
export function authorizeAction<
  K extends AnyPermissionKit,
  Perm extends PermissionOf<K>,
  // `never` (not the constraint) while inferring, so annotated resolvers are not rejected before
  // the action's parameters are known; unannotated extra parameters stay unusable, never `any`.
  Args extends readonly unknown[] = never,
  Result = unknown,
>(
  permissions: K,
  permission: Perm | readonly Perm[],
  action: (authorization: Authorization<K, Perm>, ...args: Args) => Result,
  // Typed from `action` only; resolvers may ignore trailing arguments.
  options: NoInfer<AuthorizerOptionsWithSubject<K, Perm, Args>>,
): (...args: Args) => Promise<Awaited<Result>> {
  if (typeof action !== 'function') {
    throw new TypeError('authorizeAction(permissions, permission, action, options) requires an action function.');
  }
  const authorizer = buildAuthorizer('authorizeAction', permissions, permission, options);
  return async (...args): Promise<Awaited<Result>> => {
    const outcome = await authorizer(...args);
    assertAuthorized(outcome);
    const authorization: Authorization<K, Perm> = {
      access: outcome.access,
      resource: outcome.resource,
      decisions: outcome.decisions,
    };
    return (await action(authorization, ...args)) as Awaited<Result>;
  };
}

