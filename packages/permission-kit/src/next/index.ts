/**
 * Next.js integration (App Router and Pages Router). It only relies on Web-standard
 * `Request`/`Response`, so it has no dependency on `next` and works on the Node.js and Edge runtimes.
 *
 * - Route handlers: `export const DELETE = withAuthorization(permissions, 'users:delete', handler, { subject })`
 * - Server actions: `export const remove = authorizeAction(permissions, 'users:delete', action, { subject })`
 * - Middleware / proxy: `export const middleware = protectRoutes(permissions, rules, { subject })`
 * - Server components: `permissions.for(await getCurrentUser()).can('users:read')`
 *
 * Middleware is not a security boundary on its own (CVE-2025-29927): always authorize again in
 * route handlers and server actions.
 */
export {
  authorizeAction,
  createAuthorizer,
  ForbiddenError,
  jsonResponse,
  protectRoutes,
  UnauthenticatedError,
  withAuthorization,
} from '../fetch/index.js';
export type {
  Authorization,
  AuthorizationOutcome,
  ProtectRoutesOptions,
  RouteRule,
  WithAuthorizationOptions,
} from '../fetch/index.js';
