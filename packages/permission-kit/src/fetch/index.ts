import { checkRequirement } from '../core/index.js';
import type {
  AccessOf,
  AccessRequirement,
  AnyAccess,
  AnyPermissionKit,
  Decision,
  FeatureOf,
  PermissionOf,
  PolicyEnvironment,
  RoleOf,
  SubjectOf,
  TenantId,
} from '../core/index.js';
import { buildAuthorizer } from '../server/authorizer.js';
import type { Authorization, AuthorizerOptionsWithSubject, MaybePromise } from '../server/authorizer.js';

/** Options for {@link withAuthorization}. Resolvers receive the request and any extra handler arguments. */
export interface WithAuthorizationOptions<
  K extends AnyPermissionKit,
  Perm extends string,
  Req extends Request = Request,
  Args extends readonly unknown[] = [],
> extends AuthorizerOptionsWithSubject<K, Perm, [request: Req, ...args: Args]> {
  /** Response when no subject is resolved (default: `401 { "error": "Unauthorized" }`). */
  readonly onUnauthenticated?: (request: Req) => MaybePromise<Response>;
  /** Response when access is denied (default: `403 { "error": "Forbidden" }`). Reasons are never sent by default. */
  readonly onDenied?: (request: Req, decisions: readonly Decision<Perm>[]) => MaybePromise<Response>;
  /**
   * Response when the `resource` loader finds nothing but the permissions are granted
   * (default: `403`). Respond `404` only if the loader is scoped to the active tenant.
   */
  readonly onNotFound?: (request: Req) => MaybePromise<Response>;
}

/** Builds a JSON response without relying on the newer static `Response.json()`. */
export function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

const unauthorized = (): Response => jsonResponse({ error: 'Unauthorized' }, 401);
const forbidden = (): Response => jsonResponse({ error: 'Forbidden' }, 403);

/**
 * Wraps a Web-standard `(request) => Response` handler so it only runs when the authenticated
 * subject is authorized. Works with Next.js route handlers, Remix / React Router, SvelteKit,
 * Astro, SolidStart, Nuxt (h3 `toWebRequest`), Bun, Deno and Cloudflare Workers.
 *
 * ```ts
 * export const DELETE = withAuthorization(
 *   permissions,
 *   'users:delete',
 *   async (request, { access }) => Response.json(await deleteUser(request)),
 *   { subject: () => getCurrentUser() },
 * );
 * ```
 *
 * The handler comes before the options so its parameter types (e.g. `NextRequest`, the route
 * context) flow into the resolvers. Annotate them on the handler, not on the resolvers:
 *
 * ```ts
 * export const GET = withAuthorization(
 *   permissions,
 *   'patients:read',
 *   async (request, { resource }, ctx: { params: Promise<{ id: string }> }) => Response.json(resource),
 *   { subject: () => getCurrentUser(), resource: async (request, { params }) => db.patient.find((await params).id) },
 * );
 * ```
 */
export function withAuthorization<
  K extends AnyPermissionKit,
  Perm extends PermissionOf<K>,
  Req extends Request,
  // See `authorizeAction`: `never` keeps annotated resolvers working and unannotated extras unusable.
  Args extends readonly unknown[] = never,
>(
  permissions: K,
  permission: Perm | readonly Perm[],
  handler: (request: Req, authorization: Authorization<K, Perm>, ...args: Args) => MaybePromise<Response>,
  // Typed from `handler` only (e.g. `NextRequest`, route context); resolvers may ignore trailing arguments.
  options: NoInfer<WithAuthorizationOptions<K, Perm, Req, Args>>,
): (request: Req, ...args: Args) => Promise<Response> {
  if (typeof handler !== 'function') {
    throw new TypeError('withAuthorization(permissions, permission, handler, options) requires a handler function.');
  }
  const authorizer = buildAuthorizer('withAuthorization', permissions, permission, options);

  return async (request, ...args) => {
    const outcome = await authorizer(request, ...args);
    switch (outcome.status) {
      case 'allowed': {
        const authorization: Authorization<K, Perm> = {
          access: outcome.access,
          resource: outcome.resource,
          decisions: outcome.decisions,
        };
        return handler(request, authorization, ...args);
      }
      case 'unauthenticated':
        return options.onUnauthenticated ? options.onUnauthenticated(request) : unauthorized();
      case 'not_found':
        return options.onNotFound ? options.onNotFound(request) : forbidden();
      case 'denied':
        return options.onDenied ? options.onDenied(request, outcome.decisions) : forbidden();
    }
  };
}

/** A path rule for {@link protectRoutes}. Every field of the requirement must be satisfied. */
export type RouteRule<K extends AnyPermissionKit = AnyPermissionKit, Req extends Request = Request> = Omit<
  AccessRequirement<PermissionOf<K>, RoleOf<K>, FeatureOf<K>>,
  'resource' | 'context'
> & {
  /**
   * `'/admin'` matches `/admin` and `/admin/...` (not `/administrator`), case-insensitively by
   * default. A `RegExp` or function is tested against the normalized pathname (percent-decoded,
   * duplicate slashes collapsed, original case).
   */
  readonly path: string | RegExp | ((pathname: string, request: Req) => boolean);
};

export interface ProtectRoutesOptions<K extends AnyPermissionKit, Req extends Request = Request> {
  /** Resolves the trusted, authenticated subject. Only called when a rule matches. */
  readonly subject: (request: Req) => MaybePromise<SubjectOf<K> | null | undefined>;
  readonly tenant?: (request: Req) => MaybePromise<TenantId | null | undefined>;
  /** Environment attributes passed to policies. */
  readonly context?: (request: Req) => MaybePromise<PolicyEnvironment | undefined>;
  /**
   * The pathname the router matches (default: `new URL(request.url).pathname`). Use
   * `(request) => request.nextUrl.pathname` with a Next.js `basePath` or i18n locales.
   */
  readonly pathname?: (request: Req) => string;
  /** Match string rules case-sensitively (default: `false`, so `/Admin` is protected by `/admin`). */
  readonly caseSensitive?: boolean;
  /** Response when a protected path is requested without a subject (default: `401`). E.g. redirect to login. */
  readonly onUnauthenticated?: (request: Req, rule: RouteRule<K, Req>) => MaybePromise<Response>;
  /** Response when a rule is not satisfied (default: `403`). */
  readonly onDenied?: (request: Req, rule: RouteRule<K, Req>, access: AccessOf<K>) => MaybePromise<Response>;
}

const hasDotSegment = (path: string): boolean => path.split('/').some((segment) => segment === '.' || segment === '..');
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Normalizes a URL pathname so encoded or doubled separators cannot bypass a rule. `null` when
 * it cannot be matched reliably (malformed encoding, dot segments, control characters).
 */
function normalizePath(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const collapsed = decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!collapsed.startsWith('/') || hasDotSegment(collapsed) || CONTROL_CHARACTERS.test(collapsed)) return null;
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed;
}

/** Validates a string rule eagerly; rules that would need normalization are almost always mistakes. */
function normalizeRulePath(path: string): string {
  if (
    !path.startsWith('/') ||
    /[\\%?#]/.test(path) ||
    /\/{2,}/.test(path) ||
    hasDotSegment(path) ||
    CONTROL_CHARACTERS.test(path)
  ) {
    throw new TypeError(
      `protectRoutes() rule path "${path}" must be a normalized absolute path ("/admin"): no "//", ".", "..", "\\", "%", "?" or "#".`,
    );
  }
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

type RouteMatcher<Req extends Request> = (pathname: string, request: Req) => boolean;

function compileRule<Req extends Request>(rule: RouteRule<any, Req>, caseSensitive: boolean): RouteMatcher<Req> {
  const { path } = rule ?? {};
  if (typeof path === 'string') {
    const fold = (value: string) => (caseSensitive ? value : value.toLowerCase());
    const prefix = fold(normalizeRulePath(path));
    return (pathname) => {
      const candidate = fold(pathname);
      return prefix === '/' || candidate === prefix || candidate.startsWith(`${prefix}/`);
    };
  }
  if (path instanceof RegExp) {
    return (pathname) => {
      path.lastIndex = 0;
      return path.test(pathname);
    };
  }
  if (typeof path === 'function') return (pathname, request) => path(pathname, request) === true;
  throw new TypeError('protectRoutes() rule paths must be absolute strings ("/..."), RegExps or functions.');
}

/**
 * Path-based protection for middleware (Next.js `middleware.ts`, SvelteKit `handle`, Astro
 * middleware, Workers, ...). Returns a `Response` to short-circuit the request, or `undefined`
 * to let it continue. Every matching rule must be satisfied; asynchronous policies are awaited.
 * Paths that cannot be matched reliably (malformed encoding, `.`/`..` segments) get `400`.
 *
 * Middleware is a convenience layer, not the security boundary: always authorize again in the
 * route handler, server action or API (see Next.js CVE-2025-29927).
 */
export function protectRoutes<K extends AnyPermissionKit, Req extends Request = Request>(
  permissions: K,
  rules: readonly RouteRule<K, Req>[],
  options: ProtectRoutesOptions<K, Req>,
): (request: Req) => Promise<Response | undefined> {
  if (!permissions || typeof permissions.for !== 'function') {
    throw new TypeError('protectRoutes() requires a permission kit created by createPermissions().');
  }
  if (!Array.isArray(rules)) throw new TypeError('protectRoutes() requires an array of rules.');
  if (typeof options?.subject !== 'function') throw new TypeError('protectRoutes() requires a "subject" resolver.');
  if (options.pathname !== undefined && typeof options.pathname !== 'function') {
    throw new TypeError('protectRoutes() "pathname" must be a function.');
  }
  const compiled = rules.map((rule) => ({ rule, matches: compileRule(rule, options.caseSensitive === true) }));
  const readPathname = options.pathname ?? ((request: Req) => new URL(request.url).pathname);

  return async (request) => {
    const raw = readPathname(request);
    const pathname = typeof raw === 'string' ? normalizePath(raw) : null;
    if (pathname === null) return jsonResponse({ error: 'Bad Request' }, 400);
    const matched = compiled.filter(({ matches }) => matches(pathname, request)).map(({ rule }) => rule);
    if (matched.length === 0) return undefined;

    const subject = await options.subject(request);
    if (subject === null || typeof subject !== 'object') {
      return options.onUnauthenticated ? options.onUnauthenticated(request, matched[0]!) : unauthorized();
    }
    const tenant = options.tenant ? await options.tenant(request) : undefined;
    const context = options.context ? await options.context(request) : undefined;
    const access = permissions.for(subject, { tenant }) as AnyAccess;
    for (const rule of matched) {
      const { path: _path, ...requirement } = rule;
      if (!(await checkRequirement(access, { ...requirement, context }))) {
        return options.onDenied ? options.onDenied(request, rule, access as AccessOf<K>) : forbidden();
      }
    }
    return undefined;
  };
}

export { authorizeAction, createAuthorizer, ForbiddenError, UnauthenticatedError } from '../server/index.js';
export type { Authorization, AuthorizationOutcome } from '../server/index.js';
