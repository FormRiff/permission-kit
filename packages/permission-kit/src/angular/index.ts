import {
  computed,
  DestroyRef,
  inject,
  InjectionToken,
  Injector,
  isSignal,
  makeEnvironmentProviders,
  runInInjectionContext,
  signal,
  type EnvironmentProviders,
  type Signal,
} from '@angular/core';
import { meetsRequirement, PermissionKitError } from '../core/index.js';
import { pickRequirement } from '../core/requirements/index.js';
import type {
  AccessOf,
  AccessRequirement,
  AnyAccess,
  AnyPermissionKit,
  CheckOptions,
  Decision,
  RegisteredAccess,
  RegisteredFeature,
  RegisteredPermission,
  RegisteredPolicies,
  RegisteredRole,
  RequirementOf,
  ResourceFor,
  SnapshotOf,
  SubjectOf,
  TenantId,
} from '../core/index.js';

/** Injection token holding the reactive access signal. Prefer `injectPermissions()`. */
export const PERMISSIONS = new InjectionToken<Signal<AnyAccess>>('@formriff/permission-kit');

/** Anything with an RxJS-compatible `subscribe` (Observables, BehaviorSubjects, ...). */
export interface SubscribableLike<T> {
  subscribe(observer: { next: (value: T) => void; error: (error: unknown) => void }): { unsubscribe(): void };
}

/** A signal, an observable or a plain value. */
export type ValueSource<T> = Signal<T> | SubscribableLike<T> | T;

export type PermissionSource<K extends AnyPermissionKit> =
  | {
      /**
       * The authenticated user (`null`/`undefined` when signed out). Pass a signal directly, or a
       * factory that runs in an injection context and returns a signal, an observable or a value:
       * `subject: () => inject(AuthService).user`.
       */
      readonly subject: Signal<SubjectOf<K> | null | undefined> | (() => ValueSource<SubjectOf<K> | null | undefined>);
      /** Active tenant for multi-tenant applications; same forms as `subject`. */
      readonly tenant?: Signal<TenantId | null | undefined> | (() => ValueSource<TenantId | null | undefined>);
      readonly snapshot?: undefined;
    }
  | {
      /**
       * Access snapshot from your backend (`access.toSnapshot()`); same forms as `subject`, e.g.
       * `snapshot: () => inject(HttpClient).get<SnapshotOf<typeof permissions>>('/api/me/access')`.
       */
      readonly snapshot:
        | Signal<SnapshotOf<K> | null | undefined>
        | (() => ValueSource<SnapshotOf<K> | null | undefined>);
      readonly subject?: undefined;
      readonly tenant?: undefined;
    };

const isSubscribable = (value: unknown): value is SubscribableLike<unknown> =>
  value !== null && typeof value === 'object' && typeof (value as { subscribe?: unknown }).subscribe === 'function';

const isThenable = (value: unknown): boolean =>
  value !== null &&
  (typeof value === 'object' || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function';

function rejectThenable(value: unknown): void {
  if (isThenable(value)) {
    throw new TypeError(
      '@formriff/permission-kit/angular: subject/tenant/snapshot factories must return a signal, an observable or a value, not a Promise.',
    );
  }
}

function toSignal<T>(
  source: Signal<T> | (() => ValueSource<T>) | undefined,
  injector: Injector,
  destroyRef: DestroyRef,
): Signal<T | null | undefined> {
  if (source === undefined) return signal(undefined);
  if (isSignal(source)) return source;
  const value = source();
  rejectThenable(value);
  if (isSignal(value)) return value;
  if (isSubscribable(value)) {
    // Until the observable emits, and after it errors, nobody is signed in (fail closed).
    const state = signal<T | null | undefined>(undefined);
    const subscription = value.subscribe({
      next: (next) => state.set(next as T),
      error: () => state.set(null),
    });
    destroyRef.onDestroy(() => subscription.unsubscribe());
    return state.asReadonly();
  }
  // A factory returning a plain value may read signals (`() => auth.user()`), so re-run it reactively.
  return computed(() => {
    const current = runInInjectionContext(injector, source);
    rejectThenable(current);
    if (isSignal(current)) return current();
    // A factory that switches to returning an observable cannot be tracked; fail closed.
    return isSubscribable(current) ? null : (current as T | null | undefined);
  });
}

/**
 * Provides reactive access to the application (or a lazy route's environment injector).
 *
 * ```ts
 * bootstrapApplication(App, {
 *   providers: [providePermissions(permissions, { subject: () => inject(AuthService).user })],
 * });
 * ```
 */
export function providePermissions<K extends AnyPermissionKit>(permissions: K, source: PermissionSource<K>): EnvironmentProviders {
  if (!permissions || typeof permissions.for !== 'function') {
    throw new TypeError('@formriff/permission-kit/angular requires a permission kit created by createPermissions().');
  }
  if (source.snapshot !== undefined && (source.subject !== undefined || source.tenant !== undefined)) {
    throw new TypeError('@formriff/permission-kit/angular: pass either `snapshot` or `subject`/`tenant`, not both.');
  }
  return makeEnvironmentProviders([
    {
      provide: PERMISSIONS,
      useFactory: (): Signal<AnyAccess> => {
        const injector = inject(Injector);
        const destroyRef = inject(DestroyRef);
        if (source.snapshot !== undefined) {
          const snapshot = toSignal(source.snapshot, injector, destroyRef);
          return computed(() => permissions.fromSnapshot(snapshot()) as unknown as AnyAccess);
        }
        const subject = toSignal(source.subject, injector, destroyRef);
        const tenant = toSignal(source.tenant, injector, destroyRef);
        return computed(() => permissions.for(subject(), { tenant: tenant() ?? undefined }) as unknown as AccessOf<K> as AnyAccess);
      },
    },
  ]);
}

function injectAccess(caller: string): Signal<AnyAccess> {
  const access = inject(PERMISSIONS, { optional: true });
  if (!access) {
    throw new PermissionKitError(`${caller} requires providePermissions(...) in the application or route providers.`);
  }
  return access;
}

type RegisteredOptions<K extends RegisteredPermission> = CheckOptions<ResourceFor<RegisteredPolicies, K>>;

/**
 * Permission helpers backed by a signal: calling them in templates, `computed()` or `effect()`
 * re-evaluates automatically when the subject or tenant changes.
 */
export interface Permissions {
  readonly access: Signal<RegisteredAccess>;
  can<K extends RegisteredPermission>(permission: K, options?: RegisteredOptions<K>): boolean;
  cannot<K extends RegisteredPermission>(permission: K, options?: RegisteredOptions<K>): boolean;
  canAll<K extends RegisteredPermission>(permissions: readonly K[], options?: RegisteredOptions<K>): boolean;
  canAny<K extends RegisteredPermission>(permissions: readonly K[], options?: RegisteredOptions<K>): boolean;
  hasRole(role: RegisteredRole): boolean;
  hasAnyRole(roles: readonly RegisteredRole[]): boolean;
  /** Whether the subject ranks above every given role (one of its roles inherits it). */
  outranks(roles: RegisteredRole | readonly RegisteredRole[]): boolean;
  hasFeature(feature: RegisteredFeature): boolean;
  /** Whether the subject is a super admin (see the `superAdmin` option). */
  isSuperAdmin(): boolean;
  explain<K extends RegisteredPermission>(permission: K, options?: RegisteredOptions<K>): Decision<K>;
  /** Whether every field of a declarative requirement is met. */
  meets(requirement: RequirementOf<RegisteredAccess>): boolean;
}

/**
 * Returns signal-backed permission helpers. Call in an injection context (constructor, field
 * initializer, `runInInjectionContext`). In templates: `@if (permissions.can('users:delete')) { ... }`.
 */
export function injectPermissions(): Permissions {
  const access = injectAccess('injectPermissions()');
  return {
    access: access as unknown as Signal<RegisteredAccess>,
    can: (permission, options) => access().can(permission, options),
    cannot: (permission, options) => access().cannot(permission, options),
    canAll: (permissions, options) => access().canAll(permissions, options),
    canAny: (permissions, options) => access().canAny(permissions, options),
    hasRole: (role) => access().hasRole(role),
    hasAnyRole: (roles) => access().hasAnyRole(roles),
    outranks: (roles) => access().outranks(roles),
    hasFeature: (feature) => access().hasFeature(feature),
    isSuperAdmin: () => access().isSuperAdmin,
    explain: (permission, options) => access().explain(permission, options),
    meets: (requirement) => meetsRequirement(access(), requirement),
  };
}

/** A signal for one permission; pass `options` as a function to track signals (e.g. a resource input). */
export function injectCan<K extends RegisteredPermission>(
  permission: K,
  options?: RegisteredOptions<K> | (() => RegisteredOptions<K> | undefined),
): Signal<boolean> {
  const access = injectAccess('injectCan()');
  return computed(() => access().can(permission, typeof options === 'function' ? options() : options));
}

/** Minimal route shape: `ActivatedRouteSnapshot` (canActivate/canActivateChild) and `Route` (canMatch) satisfy it. */
export interface RouteLike {
  readonly data?: unknown;
  readonly routeConfig?: { readonly data?: unknown } | null;
  readonly pathFromRoot?: readonly RouteLike[];
}

/**
 * Requirements declared by the route and its ancestors. Each snapshot's own config `data` is
 * used, because Angular merges inherited `data` and a child could otherwise override a parent.
 */
function routeRequirements(route: RouteLike | undefined): AccessRequirement[] {
  const chain = route?.pathFromRoot && route.pathFromRoot.length > 0 ? route.pathFromRoot : [route];
  const required: AccessRequirement[] = [];
  for (const entry of chain) {
    const data = entry?.routeConfig !== undefined ? entry.routeConfig?.data : entry?.data;
    const requirement = pickRequirement(data);
    if (requirement !== undefined) required.push(requirement);
  }
  return required;
}

export interface PermissionGuardOptions<R> {
  /**
   * Result when access is denied, e.g. `() => inject(Router).parseUrl('/forbidden')`.
   * Runs in the guard's injection context. Defaults to `false` (navigation is cancelled).
   */
  readonly onDenied?: (route: RouteLike) => R;
  /** Result when the subject is signed out, e.g. `() => inject(Router).parseUrl('/login')`. Defaults to `onDenied`. */
  readonly onUnauthenticated?: (route: RouteLike) => R;
}

/** Value accepted by `permissionGuard`: a permission name or a declarative requirement. */
export type GuardRequirement = RegisteredPermission | RequirementOf<RegisteredAccess>;

/**
 * Requirement keys read from route `data` by {@link permissionGuard}. Use it to type-check route data:
 * `data: { anyOf: ['reports:read'] } satisfies PermissionRouteData`.
 */
export type PermissionRouteData = Pick<RequirementOf<RegisteredAccess>, 'permission' | 'allOf' | 'anyOf' | 'role' | 'feature'>;

/**
 * Functional route guard usable as `canActivate`, `canActivateChild` and `canMatch`. Checks the
 * given requirement, or reads `permission`/`allOf`/`anyOf`/`role`/`feature` from the `data` of
 * the route and every ancestor route (all must be met). A guarded route without any requirement
 * is denied (fail closed). Asynchronous policies are denied; enforce them on the server.
 *
 * ```ts
 * { path: 'settings', component: Settings, canActivate: [permissionGuard('settings:manage')] }
 * { path: 'reports', canMatch: [permissionGuard()], data: { anyOf: ['reports:read'] }, ... }
 * ```
 */
export function permissionGuard<R = false>(
  requirement?: GuardRequirement,
  options: PermissionGuardOptions<R> = {},
): (route: RouteLike, ...rest: readonly unknown[]) => true | R | false {
  const fixed: AccessRequirement | undefined = typeof requirement === 'string' ? { permission: requirement } : requirement;
  if (fixed !== undefined && (fixed === null || typeof fixed !== 'object')) {
    throw new TypeError('permissionGuard() expects a permission name or a requirement object.');
  }
  return (route) => {
    const access = injectAccess('permissionGuard()')();
    const required = fixed !== undefined ? [fixed] : routeRequirements(route);
    if (required.length > 0 && required.every((entry) => meetsRequirement(access, entry))) return true;
    if (access.subject === null && options.onUnauthenticated) return options.onUnauthenticated(route);
    return options.onDenied ? options.onDenied(route) : false;
  };
}
