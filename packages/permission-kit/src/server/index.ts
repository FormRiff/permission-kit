/**
 * Framework-neutral server authorization: use it directly in tRPC procedures, GraphQL resolvers,
 * server actions, queue workers or any backend without a dedicated adapter.
 */
export {
  assertAuthorized,
  authorizeAction,
  createAuthorizer,
  outcomeError,
  type AllowedOutcome,
  type Authorization,
  type AuthorizationOutcome,
  type AuthorizerOptions,
  type AuthorizerOptionsWithSubject,
  type MaybePromise,
  type PoliciesOf,
} from './authorizer.js';
export { ForbiddenError, UnauthenticatedError, type Decision } from '../core/index.js';
