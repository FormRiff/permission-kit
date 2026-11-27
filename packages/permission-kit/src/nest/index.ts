import { UnauthenticatedError } from '../core/index.js';
import type {
  AnyAccess,
  AnyPermissionKit,
  Decision,
  PermissionOf,
  PolicyEnvironment,
  RegisteredPermission,
  SubjectOf,
  TenantId,
} from '../core/index.js';
import { buildAuthorizer } from '../server/authorizer.js';
import type { Authorization, AuthorizerOptions, MaybePromise } from '../server/authorizer.js';

/** Minimal `ExecutionContext` shape. NestJS's `ExecutionContext` satisfies it. */
export interface ExecutionContextLike {
  getHandler(): Function;
  getClass(): Function;
  getType(): string;
  getArgs(): any[];
  switchToHttp(): { getRequest(): any };
}

/** Minimal `CanActivate` shape, accepted by `@UseGuards()`, `useGlobalGuards()` and `APP_GUARD`. */
export interface PermissionGuard {
  canActivate(context: ExecutionContextLike): Promise<boolean>;
}

export interface NestAuthorizeOptions<K extends AnyPermissionKit, Perm extends string>
  extends AuthorizerOptions<K, Perm, [request: any, context: ExecutionContextLike]> {
  /**
   * Extracts the request from the execution context. Default: the HTTP request, or
   * `getArgs()[2].req` for GraphQL (e.g. `GqlExecutionContext.create(ctx).getContext().req`).
   */
  readonly request?: (context: ExecutionContextLike) => unknown;
}

const defaultRequest = (context: ExecutionContextLike): unknown =>
  context.getType() === 'graphql' ? context.getArgs()[2]?.req : context.switchToHttp().getRequest();

const defaultSubject = (request: any): unknown => request?.user;

const authorizations = new WeakMap<object, Authorization<any, any>>();

/** Reads the authorization stored by a permission-kit guard for this request. */
export function getAuthorization<K extends AnyPermissionKit = AnyPermissionKit>(
  request: object,
): Authorization<K, PermissionOf<K>> | undefined {
  return authorizations.get(request);
}

function remember(request: unknown, authorization: Authorization<any, any>): void {
  if (request !== null && typeof request === 'object') authorizations.set(request, Object.freeze(authorization));
}

/**
 * Creates a guard instance for one route or controller. Throws `UnauthenticatedError` (401)
 * without a subject (default: `request.user`) and returns `false` when access is denied, which
 * NestJS turns into `403 Forbidden`. A `resource` loader may throw `NotFoundException` itself
 * when it is scoped to the active tenant.
 *
 * ```ts
 * @Delete(':id')
 * @UseGuards(AuthGuard('jwt'), authorize(permissions, 'users:delete'))
 * remove(@Param('id') id: string) {}
 * ```
 */
export function authorize<K extends AnyPermissionKit, Perm extends PermissionOf<K>>(
  permissions: K,
  permission: Perm | readonly Perm[],
  options: NestAuthorizeOptions<K, Perm> = {},
): PermissionGuard {
  const authorizer = buildAuthorizer('authorize', permissions, permission, options, defaultSubject);
  const getRequest = options.request ?? defaultRequest;
  return {
    async canActivate(context) {
      const request = getRequest(context);
      const outcome = await authorizer(request, context);
      if (outcome.status === 'unauthenticated') throw new UnauthenticatedError();
      remember(request, { access: outcome.access, resource: outcome.resource, decisions: outcome.decisions });
      return outcome.status === 'allowed';
    },
  };
}

type Requirement = { readonly skip: true } | { readonly permissions: readonly string[]; readonly mode: 'all' | 'any' };

// Shared through a global symbol so duplicate copies of the package (e.g. CJS + ESM, or nested
// node_modules) see the same decorator metadata.
const REGISTRY = Symbol.for('permission-kit.nest.requirements');
const registryHost = globalThis as typeof globalThis & { [REGISTRY]?: WeakMap<Function, readonly Requirement[]> };
const requirements = (registryHost[REGISTRY] ??= new WeakMap<Function, readonly Requirement[]>());

/**
 * Class requirements from the controller and its base classes. A `@SkipPermissions()` class
 * stops the walk, so a subclass can make inherited requirements public explicitly.
 */
function classRequirements(controller: Function): { readonly required: readonly Requirement[]; readonly skipped: boolean } {
  const required: Requirement[] = [];
  for (let current: unknown = controller; typeof current === 'function' && current !== Function.prototype; ) {
    const own = requirements.get(current) ?? [];
    if (own.some(isSkip)) return { required, skipped: true };
    required.push(...own);
    current = Object.getPrototypeOf(current);
  }
  return { required, skipped: false };
}

const isSkip = (r: Requirement): r is Extract<Requirement, { skip: true }> => 'skip' in r;
const isPermissionRequirement = (r: Requirement): r is Extract<Requirement, { permissions: unknown }> => 'permissions' in r;

/** Works as a class or method decorator, with legacy (`experimentalDecorators`) and standard decorators. */
export interface PermissionDecorator {
  (target: Function): void;
  (target: object, propertyKey: string | symbol, descriptor: PropertyDescriptor): void;
  (value: Function, context: ClassDecoratorContext | ClassMethodDecoratorContext): void;
}

function createDecorator(name: string, requirement: Requirement): PermissionDecorator {
  if ('permissions' in requirement) {
    const { permissions } = requirement;
    if (permissions.length === 0 || permissions.some((p) => typeof p !== 'string' || p === '')) {
      throw new TypeError(`@${name}() requires at least one permission name.`);
    }
  }
  return ((target: unknown, keyOrContext?: unknown, descriptor?: PropertyDescriptor) => {
    const isStandard = typeof keyOrContext === 'object' && keyOrContext !== null && 'kind' in keyOrContext;
    const decorated = isStandard || descriptor === undefined ? target : descriptor.value;
    if (typeof decorated !== 'function') {
      throw new TypeError(`@${name}() can only decorate classes and methods.`);
    }
    requirements.set(decorated, Object.freeze([...(requirements.get(decorated) ?? []), requirement]));
  }) as PermissionDecorator;
}

/** Requires every listed permission (class or route handler). Stacked decorators must all pass. */
export function RequirePermissions(...permissions: RegisteredPermission[]): PermissionDecorator {
  return createDecorator('RequirePermissions', { permissions: Object.freeze([...permissions]), mode: 'all' });
}

/** Requires at least one of the listed permissions (class or route handler). */
export function RequireAnyPermission(...permissions: RegisteredPermission[]): PermissionDecorator {
  return createDecorator('RequireAnyPermission', { permissions: Object.freeze([...permissions]), mode: 'any' });
}

/**
 * Marks a controller or handler as public for `createPermissionsGuard`. On a handler it also
 * overrides class-level requirements. It does not bypass `authorize()` guards.
 */
export function SkipPermissions(): PermissionDecorator {
  return createDecorator('SkipPermissions', { skip: true });
}

export interface PermissionsGuardOptions<K extends AnyPermissionKit> {
  /**
   * What to do for routes without `@RequirePermissions` / `@RequireAnyPermission` /
   * `@SkipPermissions`: `'deny'` (403, recommended for global guards) or `'allow'`.
   */
  readonly undecorated: 'allow' | 'deny';
  /** Resolves the trusted subject (default: `request.user`). */
  readonly subject?: (request: any, context: ExecutionContextLike) => MaybePromise<SubjectOf<K> | null | undefined>;
  readonly tenant?: (request: any, context: ExecutionContextLike) => MaybePromise<TenantId | null | undefined>;
  readonly context?: (request: any, context: ExecutionContextLike) => MaybePromise<PolicyEnvironment | undefined>;
  /** Extracts the request (see {@link NestAuthorizeOptions.request}). */
  readonly request?: (context: ExecutionContextLike) => unknown;
}

/**
 * Creates a guard that enforces `@RequirePermissions()` / `@RequireAnyPermission()` metadata,
 * including requirements inherited from base controller classes. Register it globally
 * (`{ provide: APP_GUARD, useValue: createPermissionsGuard(...) }`) after a global
 * authentication guard, so `request.user` is set before it runs.
 */
export function createPermissionsGuard<K extends AnyPermissionKit>(
  permissions: K,
  options: PermissionsGuardOptions<K>,
): PermissionGuard {
  if (!permissions || typeof permissions.for !== 'function') {
    throw new TypeError('createPermissionsGuard() requires a permission kit created by createPermissions().');
  }
  if (options?.undecorated !== 'allow' && options?.undecorated !== 'deny') {
    throw new TypeError('createPermissionsGuard() requires `undecorated: "allow" | "deny"`.');
  }
  const getRequest = options.request ?? defaultRequest;
  const resolveSubject = options.subject ?? defaultSubject;

  return {
    async canActivate(context) {
      const onHandler = requirements.get(context.getHandler()) ?? [];
      if (onHandler.some(isSkip)) return true;
      const onClass = classRequirements(context.getClass());
      const required = [...onClass.required, ...onHandler].filter(isPermissionRequirement);
      if (required.length === 0) return onClass.skipped || options.undecorated === 'allow';

      const request = getRequest(context);
      const subject = await resolveSubject(request, context);
      if (subject === null || typeof subject !== 'object') throw new UnauthenticatedError();
      const tenant = options.tenant ? await options.tenant(request, context) : undefined;
      const env = options.context ? await options.context(request, context) : undefined;
      const access = permissions.for(subject as SubjectOf<K>, { tenant }) as AnyAccess;

      const decisions: Decision[] = [];
      let allowed = true;
      for (const { permissions: names, mode } of required) {
        let satisfied = mode === 'all';
        for (const name of names) {
          const decision: Decision = await access.check(name, { context: env });
          decisions.push(decision);
          if (mode === 'all' && !decision.allowed) {
            satisfied = false;
            break;
          }
          if (mode === 'any' && decision.allowed) {
            satisfied = true;
            break;
          }
        }
        if (!satisfied) {
          allowed = false;
          break;
        }
      }
      remember(request, { access, resource: undefined, decisions: Object.freeze(decisions) });
      return allowed;
    },
  };
}

export { ForbiddenError, UnauthenticatedError } from '../core/index.js';
export type { Authorization } from '../server/index.js';
