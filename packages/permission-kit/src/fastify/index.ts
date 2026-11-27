import type { AnyPermissionKit, Decision, PermissionOf } from '../core/index.js';
import { buildAuthorizer } from '../server/authorizer.js';
import type { Authorization, AuthorizerOptions, MaybePromise } from '../server/authorizer.js';

/** Minimal Fastify request shape. `FastifyRequest` satisfies it. */
export type FastifyRequestLike = { readonly [key: string]: any };

/** Minimal Fastify reply shape. `FastifyReply` satisfies it. */
export interface FastifyReplyLike {
  code(statusCode: number): FastifyReplyLike;
  send(payload?: unknown): FastifyReplyLike;
  readonly sent: boolean;
}

export interface FastifyAuthorizeOptions<
  K extends AnyPermissionKit,
  Perm extends string,
  Req extends FastifyRequestLike = FastifyRequestLike,
> extends AuthorizerOptions<K, Perm, [request: Req]> {
  /** Custom reply when no subject is resolved (default: `401 { error: 'Unauthorized' }`). */
  readonly onUnauthenticated?: (request: Req, reply: FastifyReplyLike) => MaybePromise<unknown>;
  /** Custom reply when access is denied (default: `403 { error: 'Forbidden' }`). */
  readonly onDenied?: (request: Req, reply: FastifyReplyLike, decisions: readonly Decision<Perm>[]) => MaybePromise<unknown>;
  /**
   * Custom reply when the `resource` loader finds nothing but the permissions are granted
   * (default: `403`). Reply `404` only if the loader is scoped to the active tenant.
   */
  readonly onNotFound?: (request: Req, reply: FastifyReplyLike) => MaybePromise<unknown>;
}

const authorizations = new WeakMap<object, Authorization<any, any>>();

/** Reads the authorization stored by `authorize()` for this request. */
export function getAuthorization<K extends AnyPermissionKit = AnyPermissionKit>(
  request: FastifyRequestLike,
): Authorization<K, PermissionOf<K>> | undefined {
  return authorizations.get(request);
}

const defaultSubject = (request: FastifyRequestLike): unknown => request.user;

/**
 * Fastify `preHandler` hook that evaluates permissions for the authenticated subject
 * (default: `request.user`). Replies 401 without a subject and 403 when access is denied;
 * denial reasons are never sent to the client. Resolver errors go to Fastify's error handler.
 *
 * ```ts
 * app.delete('/users/:id', { preHandler: authorize(permissions, 'users:delete') }, handler);
 * ```
 */
export function authorize<
  K extends AnyPermissionKit,
  Perm extends PermissionOf<K>,
  Req extends FastifyRequestLike = FastifyRequestLike,
>(
  permissions: K,
  permission: Perm | readonly Perm[],
  options: FastifyAuthorizeOptions<K, Perm, Req> = {},
): (request: NoInfer<Req>, reply: FastifyReplyLike) => Promise<unknown> {
  const authorizer = buildAuthorizer('authorize', permissions, permission, options, defaultSubject);

  return async (request, reply) => {
    const outcome = await authorizer(request);
    if (outcome.status !== 'unauthenticated') {
      authorizations.set(request, Object.freeze({ access: outcome.access, resource: outcome.resource, decisions: outcome.decisions }));
    }
    switch (outcome.status) {
      case 'allowed':
        return undefined;
      case 'unauthenticated':
        if (options.onUnauthenticated) await options.onUnauthenticated(request, reply);
        return sendDefault(reply, 401, 'Unauthorized');
      case 'not_found':
        if (options.onNotFound) await options.onNotFound(request, reply);
        return sendDefault(reply, 403, 'Forbidden');
      case 'denied':
        if (options.onDenied) await options.onDenied(request, reply, outcome.decisions);
        return sendDefault(reply, 403, 'Forbidden');
    }
  };
}

/** Sends the default reply unless a custom handler already replied; never lets the request continue. */
function sendDefault(reply: FastifyReplyLike, status: number, error: string): FastifyReplyLike {
  if (!reply.sent) reply.code(status).send({ error });
  return reply;
}

export { ForbiddenError, UnauthenticatedError } from '../core/index.js';
export type { Authorization } from '../server/index.js';
