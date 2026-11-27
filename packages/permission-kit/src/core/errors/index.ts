import type { Decision } from '../types/index.js';

export class PermissionKitError extends Error {
  override name = 'PermissionKitError';
}

/** Thrown by `createPermissions` when the configuration is invalid. */
export class ConfigurationError extends PermissionKitError {
  override name = 'ConfigurationError';
}

/**
 * Thrown by `access.enforce()` and the server adapters when access is denied. Exposes
 * `status`/`statusCode`/`expose` (the `http-errors` shape) so Express, Fastify, Koa, NestJS and
 * most other HTTP frameworks map it to `403 Forbidden` automatically.
 * The message names the permission but never the denial reason.
 */
export class ForbiddenError<P extends string = string> extends PermissionKitError {
  override name = 'ForbiddenError';
  readonly status = 403;
  readonly statusCode = 403;
  readonly expose = true;
  readonly decision: Decision<P>;

  constructor(decision: Decision<P>) {
    super(`Access denied for permission "${decision.permission}"`);
    this.decision = decision;
  }
}

/** Thrown by the server adapters when no authenticated subject is available (`401`). */
export class UnauthenticatedError extends PermissionKitError {
  override name = 'UnauthenticatedError';
  readonly status = 401;
  readonly statusCode = 401;
  readonly expose = true;

  constructor(message = 'Authentication required') {
    super(message);
  }
}
