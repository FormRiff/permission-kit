import type { AnyPermissionKit, Decision, PermissionOf } from '../core/index.js';
import { buildAuthorizer } from '../server/authorizer.js';
import type { Authorization, AuthorizerOptions, MaybePromise } from '../server/authorizer.js';

/** Minimal Koa context shape. Koa's `Context` (and `@koa/router`'s `RouterContext`) satisfy it. */
export type KoaContextLike = { [key: string]: any };

export type KoaNext = () => Promise<unknown>;

export interface KoaAuthorizeOptions<K extends AnyPermissionKit, Perm extends string, Ctx extends KoaContextLike = KoaContextLike>
  extends AuthorizerOptions<K, Perm, [ctx: Ctx]> {
  /**
   * Called after the default `401 { error: 'Unauthorized' }` was set when no subject is
   * resolved; override `ctx.status` / `ctx.body` or throw (e.g. `ctx.throw(401)`).
   */
  readonly onUnauthenticated?: (ctx: Ctx) => MaybePromise<void>;
  /** Called after the default `403 { error: 'Forbidden' }` was set when access is denied. */
  readonly onDenied?: (ctx: Ctx, decisions: readonly Decision<Perm>[]) => MaybePromise<void>;
  /**
   * Called after the default `403` was set when the `resource` loader finds nothing but the
   * permissions are granted. Set `404` only if the loader is scoped to the active tenant.
   */
  readonly onNotFound?: (ctx: Ctx) => MaybePromise<void>;
}

const STATE_KEY = 'permissionKit';

/** Reads the authorization stored by `authorize()` on `ctx.state.permissionKit`. */
export function getAuthorization<K extends AnyPermissionKit = AnyPermissionKit>(
  ctx: KoaContextLike,
): Authorization<K, PermissionOf<K>> | undefined {
  return ctx.state?.[STATE_KEY];
}

const defaultSubject = (ctx: KoaContextLike): unknown => ctx.state?.user;

/**
 * Koa middleware that evaluates permissions for the authenticated subject (default:
 * `ctx.state.user`, as set by koa-passport / koa-jwt). Responds 401 without a subject and 403
 * when access is denied; denial reasons are never sent. Resolver errors propagate to Koa.
 *
 * ```ts
 * router.delete('/users/:id', authorize(permissions, 'users:delete'), deleteUser);
 * ```
 */
export function authorize<K extends AnyPermissionKit, Perm extends PermissionOf<K>, Ctx extends KoaContextLike = KoaContextLike>(
  permissions: K,
  permission: Perm | readonly Perm[],
  options: KoaAuthorizeOptions<K, Perm, Ctx> = {},
): (ctx: NoInfer<Ctx>, next: KoaNext) => Promise<void> {
  const authorizer = buildAuthorizer('authorize', permissions, permission, options, defaultSubject);

  return async (ctx, next) => {
    const outcome = await authorizer(ctx);
    if (outcome.status !== 'unauthenticated' && ctx.state && typeof ctx.state === 'object') {
      ctx.state[STATE_KEY] = Object.freeze({ access: outcome.access, resource: outcome.resource, decisions: outcome.decisions });
    }
    switch (outcome.status) {
      case 'allowed':
        await next();
        return;
      case 'unauthenticated':
        setDefault(ctx, 401, 'Unauthorized');
        if (options.onUnauthenticated) await options.onUnauthenticated(ctx);
        return;
      case 'not_found':
        setDefault(ctx, 403, 'Forbidden');
        if (options.onNotFound) await options.onNotFound(ctx);
        return;
      case 'denied':
        setDefault(ctx, 403, 'Forbidden');
        if (options.onDenied) await options.onDenied(ctx, outcome.decisions);
        return;
    }
  };
}

/** Sets the default error response; custom handlers may override it afterwards. */
function setDefault(ctx: KoaContextLike, status: number, error: string): void {
  ctx.status = status;
  ctx.body = { error };
}

export { ForbiddenError, UnauthenticatedError } from '../core/index.js';
export type { Authorization } from '../server/index.js';
