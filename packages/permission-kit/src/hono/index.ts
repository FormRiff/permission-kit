import type { AnyPermissionKit, Decision, PermissionOf } from '../core/index.js';
import { buildAuthorizer } from '../server/authorizer.js';
import type { Authorization, AuthorizerOptions, MaybePromise } from '../server/authorizer.js';

/**
 * Minimal Hono context shape. Hono's `Context` satisfies it; annotate your resolvers with
 * `(c: Context<AppEnv>)` to get typed variables and params.
 */
export type HonoContextLike = { readonly [key: string]: any };

export type HonoNext = () => Promise<void>;

export interface HonoAuthorizeOptions<K extends AnyPermissionKit, Perm extends string, C extends HonoContextLike = HonoContextLike>
  extends AuthorizerOptions<K, Perm, [c: C]> {
  /** Response when no subject is resolved (default: `401 { error: 'Unauthorized' }`). */
  readonly onUnauthenticated?: (c: C) => MaybePromise<Response>;
  /** Response when access is denied (default: `403 { error: 'Forbidden' }`). */
  readonly onDenied?: (c: C, decisions: readonly Decision<Perm>[]) => MaybePromise<Response>;
  /**
   * Response when the `resource` loader finds nothing but the permissions are granted
   * (default: `403`). Respond `404` only if the loader is scoped to the active tenant.
   */
  readonly onNotFound?: (c: C) => MaybePromise<Response>;
}

/** Context variable holding the authorization: `c.get('permissionKit')`. */
export const AUTHORIZATION_KEY = 'permissionKit';

/** Reads the authorization stored by `authorize()` (`c.get('permissionKit')`). */
export function getAuthorization<K extends AnyPermissionKit = AnyPermissionKit>(
  c: HonoContextLike,
): Authorization<K, PermissionOf<K>> | undefined {
  return c.get(AUTHORIZATION_KEY);
}

const defaultSubject = (c: HonoContextLike): unknown => c.get('user');

/**
 * Hono middleware that evaluates permissions for the authenticated subject (default:
 * `c.get('user')`). Responds 401 without a subject and 403 when access is denied; denial
 * reasons are never sent. Works on every Hono runtime (Node.js, Bun, Deno, Workers, ...).
 *
 * ```ts
 * app.delete('/users/:id', authorize(permissions, 'users:delete'), (c) => c.json(deleted));
 * ```
 */
export function authorize<K extends AnyPermissionKit, Perm extends PermissionOf<K>, C extends HonoContextLike = HonoContextLike>(
  permissions: K,
  permission: Perm | readonly Perm[],
  options: HonoAuthorizeOptions<K, Perm, C> = {},
): (c: NoInfer<C>, next: HonoNext) => Promise<Response | void> {
  const authorizer = buildAuthorizer('authorize', permissions, permission, options, defaultSubject);

  return async (c, next) => {
    const outcome = await authorizer(c);
    if (outcome.status !== 'unauthenticated') {
      c.set(AUTHORIZATION_KEY, Object.freeze({ access: outcome.access, resource: outcome.resource, decisions: outcome.decisions }));
    }
    switch (outcome.status) {
      case 'allowed':
        await next();
        return;
      case 'unauthenticated':
        return options.onUnauthenticated ? options.onUnauthenticated(c) : c.json({ error: 'Unauthorized' }, 401);
      case 'not_found':
        return options.onNotFound ? options.onNotFound(c) : c.json({ error: 'Forbidden' }, 403);
      case 'denied':
        return options.onDenied ? options.onDenied(c, outcome.decisions) : c.json({ error: 'Forbidden' }, 403);
    }
  };
}

export { ForbiddenError, UnauthenticatedError } from '../core/index.js';
export type { Authorization } from '../server/index.js';
