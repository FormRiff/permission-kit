import type { AnyAccess, AnyPermissionKit, Decision, PermissionOf } from '../core/index.js';
import { buildAuthorizer, outcomeError } from '../server/authorizer.js';
import type { AuthorizerOptions, MaybePromise } from '../server/authorizer.js';

/** Minimal request shape; Express, Connect and compatible frameworks satisfy it. */
export type RequestLike = { readonly [key: string]: any };

/** Minimal response shape; Express responses satisfy it. */
export interface ResponseLike {
  status(code: number): ResponseLike;
  json(body: unknown): unknown;
  readonly headersSent?: boolean;
  locals?: Record<string, any>;
}

export type NextFunctionLike = (error?: unknown) => void;

export interface AuthorizeOptions<K extends AnyPermissionKit, Perm extends string, Req extends RequestLike = RequestLike>
  extends AuthorizerOptions<K, Perm, [req: Req]> {
  /**
   * Custom response when access is denied (default: `403 { error: 'Forbidden' }`).
   * Calling `next()` without an error forwards a `ForbiddenError` instead of continuing.
   */
  readonly onDenied?: (
    req: Req,
    res: ResponseLike,
    next: NextFunctionLike,
    decisions: readonly Decision<Perm>[],
  ) => MaybePromise<void>;
  /**
   * Custom response when no subject is resolved (default: `401 { error: 'Unauthorized' }`).
   * Calling `next()` without an error forwards an `UnauthenticatedError` instead of continuing.
   */
  readonly onUnauthenticated?: (req: Req, res: ResponseLike, next: NextFunctionLike) => MaybePromise<void>;
  /**
   * Custom response when the `resource` loader finds nothing but the permissions are granted
   * without a resource (default: `403 { error: 'Forbidden' }`). Respond `404` here only if the
   * loader is scoped to the active tenant; calling `next()` continues without a resource.
   */
  readonly onNotFound?: (req: Req, res: ResponseLike, next: NextFunctionLike) => MaybePromise<void>;
}

export interface AuthorizationResult<Perm extends string = string> {
  readonly access: AnyAccess;
  readonly resource: unknown;
  readonly decisions: readonly Decision<Perm>[];
}

const LOCALS_KEY = 'permissionKit';

/** Reads the authorization result stored by `authorize()` on `res.locals`. */
export function getAuthorization<K extends AnyPermissionKit = AnyPermissionKit>(
  res: ResponseLike,
): (AuthorizationResult<PermissionOf<K>> & { readonly access: ReturnType<K['for']> }) | undefined {
  return res.locals?.[LOCALS_KEY];
}

const defaultSubject = (req: RequestLike): unknown => req.user;

export { ForbiddenError, UnauthenticatedError } from '../core/index.js';

/**
 * Express middleware that evaluates permissions for the authenticated subject.
 * Responds with 401 when there is no subject and 403 when access is denied.
 * Denial reasons are never sent to the client; use `onDecision` to log them.
 */
export function authorize<K extends AnyPermissionKit, Perm extends PermissionOf<K>, Req extends RequestLike = RequestLike>(
  permissions: K,
  permission: Perm | readonly Perm[],
  options: AuthorizeOptions<K, Perm, Req> = {},
): (req: NoInfer<Req>, res: ResponseLike, next: NextFunctionLike) => Promise<void> {
  const authorizer = buildAuthorizer('authorize', permissions, permission, options, defaultSubject);

  return async (req, res, rawNext) => {
    let nextCalled = false;
    const next: NextFunctionLike = (error) => {
      if (nextCalled) return;
      nextCalled = true;
      rawNext(error);
    };

    let outcome: Awaited<ReturnType<typeof authorizer>>;
    try {
      outcome = await authorizer(req);
      if (outcome.status !== 'unauthenticated' && res.locals && typeof res.locals === 'object') {
        res.locals[LOCALS_KEY] = Object.freeze({
          access: outcome.access,
          resource: outcome.resource,
          decisions: outcome.decisions,
        });
      }
    } catch (error) {
      next(error);
      return;
    }

    if (outcome.status === 'allowed') {
      next();
      return;
    }
    // A bare `next()` from a denial handler must never reach the protected route handler.
    const failClosedNext: NextFunctionLike = (error) => next(error ?? outcomeError(outcome));
    try {
      switch (outcome.status) {
        case 'unauthenticated':
          if (options.onUnauthenticated) await options.onUnauthenticated(req, res, failClosedNext);
          else respond(res, next, 401, 'Unauthorized', outcome);
          break;
        case 'not_found':
          if (options.onNotFound) await options.onNotFound(req, res, next);
          else respond(res, next, 403, 'Forbidden', outcome);
          break;
        case 'denied':
          if (options.onDenied) await options.onDenied(req, res, failClosedNext, outcome.decisions);
          else respond(res, next, 403, 'Forbidden', outcome);
          break;
      }
    } catch (error) {
      next(error);
    }
  };
}

/** Sends the default error response, or hands an error to `next` if a response was already started. */
function respond(
  res: ResponseLike,
  next: NextFunctionLike,
  status: number,
  error: string,
  outcome: Parameters<typeof outcomeError>[0],
): void {
  if (res.headersSent) {
    next(outcomeError(outcome));
    return;
  }
  res.status(status).json({ error });
}
