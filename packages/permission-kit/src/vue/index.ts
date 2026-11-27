import {
  computed,
  defineComponent,
  effectScope,
  inject,
  nextTick,
  provide,
  shallowRef,
  toValue,
  vShow,
  watchEffect,
  type App,
  type ComputedRef,
  type Directive,
  type EffectScope,
  type InjectionKey,
  type MaybeRefOrGetter,
  type PropType,
  type ShallowRef,
  type SlotsType,
  type VNode,
} from 'vue';
import { meetsRequirement, PermissionKitError } from '../core/index.js';
import { pickRequirement } from '../core/requirements/index.js';
import type {
  AccessOf,
  AccessRequirement,
  AnyAccess,
  AnyPermissionKit,
  CheckOptions,
  Decision,
  PolicyEnvironment,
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

/** Injection key for the reactive access object. */
export const PERMISSIONS_KEY: InjectionKey<ComputedRef<AnyAccess>> = Symbol('@formriff/permission-kit');

export type PermissionSource<K extends AnyPermissionKit> =
  | {
      /** The authenticated user (ref, getter or value), `null`/`undefined` when signed out. */
      readonly subject: MaybeRefOrGetter<SubjectOf<K> | null | undefined>;
      /** Active tenant (ref, getter or value) for multi-tenant applications. */
      readonly tenant?: MaybeRefOrGetter<TenantId | null | undefined>;
      readonly snapshot?: undefined;
    }
  | {
      /** Access snapshot from your backend (`access.toSnapshot()`; ref, getter or value), `null`/`undefined` when signed out. */
      readonly snapshot: MaybeRefOrGetter<SnapshotOf<K> | null | undefined>;
      readonly subject?: undefined;
      readonly tenant?: undefined;
    };

function createAccess<K extends AnyPermissionKit>(permissions: K, source: PermissionSource<K>): ComputedRef<AccessOf<K>> {
  if (!permissions || typeof permissions.for !== 'function') {
    throw new TypeError('@formriff/permission-kit/vue requires a permission kit created by createPermissions().');
  }
  if (source.snapshot !== undefined) {
    if (source.subject !== undefined || source.tenant !== undefined) {
      throw new TypeError('@formriff/permission-kit/vue: pass either `snapshot` or `subject`/`tenant`, not both.');
    }
    const snapshot = source.snapshot;
    return computed(() => permissions.fromSnapshot(toValue(snapshot)) as unknown as AccessOf<K>);
  }
  return computed(
    () => permissions.for(toValue(source.subject), { tenant: toValue(source.tenant) ?? undefined }) as unknown as AccessOf<K>,
  );
}

export interface PermissionPlugin<K extends AnyPermissionKit> {
  install(app: App): void;
  /** The reactive access object, also usable outside components (e.g. in router guards or stores). */
  readonly access: ComputedRef<AccessOf<K>>;
}

/**
 * Vue plugin: provides reactive access to every component and registers the `v-can` directive.
 *
 * ```ts
 * const user = ref<User | null>(null);
 * app.use(createPermissionPlugin(permissions, { subject: user }));
 * ```
 */
export function createPermissionPlugin<K extends AnyPermissionKit>(permissions: K, source: PermissionSource<K>): PermissionPlugin<K> {
  const access = createAccess(permissions, source);
  return {
    access,
    install(app) {
      app.provide(PERMISSIONS_KEY, access as ComputedRef<AnyAccess>);
      app.directive('can', createCanDirective(access as ComputedRef<AnyAccess>));
    },
  };
}

/** Provides access to the calling component's subtree (call inside `setup`). Returns the reactive access. */
export function providePermissions<K extends AnyPermissionKit>(permissions: K, source: PermissionSource<K>): ComputedRef<AccessOf<K>> {
  const access = createAccess(permissions, source);
  provide(PERMISSIONS_KEY, access as ComputedRef<AnyAccess>);
  return access;
}

function injectAccess(caller: string): ComputedRef<AnyAccess> {
  const access = inject(PERMISSIONS_KEY, null);
  if (!access) {
    throw new PermissionKitError(`${caller} requires the permission-kit plugin (app.use(createPermissionPlugin(...))) or providePermissions().`);
  }
  return access;
}

type RegisteredOptions<K extends RegisteredPermission> = CheckOptions<ResourceFor<RegisteredPolicies, K>>;

/** Reactive permission helpers. Every method reads the current access, so templates and computeds update automatically. */
export interface Permissions {
  readonly access: ComputedRef<RegisteredAccess>;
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

/** Returns reactive permission helpers for the current subject. */
export function usePermissions(): Permissions {
  const access = injectAccess('usePermissions()');
  return {
    access: access as unknown as ComputedRef<RegisteredAccess>,
    can: (permission, options) => access.value.can(permission, options),
    cannot: (permission, options) => access.value.cannot(permission, options),
    canAll: (permissions, options) => access.value.canAll(permissions, options),
    canAny: (permissions, options) => access.value.canAny(permissions, options),
    hasRole: (role) => access.value.hasRole(role),
    hasAnyRole: (roles) => access.value.hasAnyRole(roles),
    outranks: (roles) => access.value.outranks(roles),
    hasFeature: (feature) => access.value.hasFeature(feature),
    isSuperAdmin: () => access.value.isSuperAdmin,
    explain: (permission, options) => access.value.explain(permission, options),
    meets: (requirement) => meetsRequirement(access.value, requirement),
  };
}

/** A computed boolean for one permission; `options` may be a ref or getter (e.g. a reactive resource). */
export function useCan<K extends RegisteredPermission>(
  permission: MaybeRefOrGetter<K>,
  options?: MaybeRefOrGetter<RegisteredOptions<K> | undefined>,
): ComputedRef<boolean> {
  const access = injectAccess('useCan()');
  return computed(() => access.value.can(toValue(permission), toValue(options)));
}

const requirementProps = {
  /** Required permission. */
  permission: String as PropType<RegisteredPermission>,
  /** All of these permissions are required (an empty list is not a requirement). */
  allOf: Array as PropType<readonly RegisteredPermission[]>,
  /** At least one of these permissions is required. */
  anyOf: Array as PropType<readonly RegisteredPermission[]>,
  /** At least one of these roles is required (assigned or inherited). */
  role: [String, Array] as PropType<RegisteredRole | readonly RegisteredRole[]>,
  /** Required feature entitlement. */
  feature: String as PropType<RegisteredFeature>,
  /** Resource passed to policies. */
  resource: null as unknown as PropType<unknown>,
  /** Environment attributes passed to policies. */
  context: Object as PropType<PolicyEnvironment>,
};

type RequirementSlots = SlotsType<{ default?: () => unknown; fallback?: () => unknown }>;

function defineRequirementComponent(name: string) {
  return defineComponent({
    name,
    props: requirementProps,
    slots: Object as RequirementSlots,
    setup(props, { slots }) {
      const access = injectAccess(`<${name}>`);
      return () => (meetsRequirement(access.value, props as AccessRequirement) ? slots.default?.() : slots.fallback?.()) ?? null;
    },
  });
}

/**
 * Renders the default slot only when every given requirement is met, otherwise the `fallback`
 * slot. This is a UX convenience; always enforce authorization on the server as well.
 */
export const Can = defineRequirementComponent('Can');

/** Page-level guard with the same semantics as `<Can>`; use the `fallback` slot for an access-denied page. */
export const PermissionGuard = defineRequirementComponent('PermissionGuard');

/** Value of `v-can`: a permission name or a declarative requirement. */
export type CanDirectiveValue = RegisteredPermission | RequirementOf<RegisteredAccess>;

interface DirectiveState {
  readonly scope: EffectScope;
  readonly value: ShallowRef<unknown>;
  /** The `display` the template wants (from style bindings or `v-show`). */
  authorDisplay: string;
  /** The `display` last written by the directive, to detect writes by Vue. */
  lastDisplay: string | undefined;
  /** Whether the template disables the element itself (e.g. `:disabled="busy"`). */
  authorDisabled: boolean;
  /** Whether `v-show` on the same element is falsy. */
  authorHidden: boolean;
}

const directiveStates = new WeakMap<HTMLElement, DirectiveState>();

function toRequirement(value: unknown): AccessRequirement | null {
  if (typeof value === 'string') return { permission: value };
  if (value !== null && typeof value === 'object') return value as AccessRequirement;
  return null;
}

/** Vue's rule for boolean attributes: `disabled=""` and truthy values are present. */
const includeBooleanAttr = (value: unknown): boolean => !!value || value === '';

/** Reads what the template wants after Vue (re)rendered the element. */
function readTemplateState(el: HTMLElement, state: DirectiveState, vnode: VNode): void {
  if (el.style.display !== state.lastDisplay) state.authorDisplay = el.style.display;
  const show = vnode.dirs?.find((binding) => binding.dir === vShow);
  state.authorHidden = show !== undefined && !show.value;
  const props = vnode.props;
  if (props && 'disabled' in props) state.authorDisabled = includeBooleanAttr(props['disabled']);
}

/**
 * `v-can="'users:delete'"` hides the element (`display: none`) when access is denied;
 * `v-can:disable="..."` disables it instead (combined with the element's own `disabled`).
 * It re-evaluates when access or the template changes and works with `v-show`.
 * UX only: it does not remove the element from the DOM. During SSR, denied elements render
 * hidden or disabled. The directive uses the plugin's access, not `providePermissions()` scopes.
 */
function createCanDirective(access: ComputedRef<AnyAccess>): Directive<HTMLElement, CanDirectiveValue> {
  const isAllowed = (value: unknown): boolean => {
    const requirement = toRequirement(value);
    return requirement !== null && meetsRequirement(access.value, requirement);
  };
  const apply = (el: HTMLElement, state: DirectiveState, disable: boolean): void => {
    const allowed = isAllowed(state.value.value);
    if (disable) {
      el.toggleAttribute('disabled', !allowed || state.authorDisabled);
      if (allowed) el.removeAttribute('aria-disabled');
      else el.setAttribute('aria-disabled', 'true');
    } else {
      el.style.display = allowed && !state.authorHidden ? state.authorDisplay : 'none';
      state.lastDisplay = el.style.display;
    }
  };

  return {
    mounted(el, binding, vnode) {
      if (binding.arg !== undefined && binding.arg !== 'disable') {
        throw new PermissionKitError(`Unknown v-can argument "${binding.arg}". Use v-can or v-can:disable.`);
      }
      const state: DirectiveState = {
        scope: effectScope(true),
        value: shallowRef<unknown>(binding.value),
        authorDisplay: el.style.display,
        lastDisplay: undefined,
        authorDisabled: el.hasAttribute('disabled'),
        authorHidden: false,
      };
      directiveStates.set(el, state);
      readTemplateState(el, state, vnode);
      const disable = binding.arg === 'disable';
      state.scope.run(() => {
        watchEffect(() => apply(el, state, disable), { flush: 'sync' });
      });
    },
    updated(el, binding, vnode) {
      const state = directiveStates.get(el);
      if (!state) return;
      const disable = binding.arg === 'disable';
      readTemplateState(el, state, vnode);
      state.value.value = binding.value;
      apply(el, state, disable);
      // Directives listed after v-can (e.g. v-show) update the element later in the same flush.
      void nextTick(() => {
        if (directiveStates.get(el) !== state) return;
        readTemplateState(el, state, vnode);
        apply(el, state, disable);
      });
    },
    beforeUnmount(el) {
      directiveStates.get(el)?.scope.stop();
      directiveStates.delete(el);
    },
    getSSRProps(binding) {
      if (isAllowed(binding.value)) return {};
      return binding.arg === 'disable' ? { disabled: true, 'aria-disabled': 'true' } : { style: { display: 'none' } };
    },
  };
}

/**
 * Requirement keys read from route `meta` by {@link createRouteGuard}. Augment vue-router's `RouteMeta`
 * with it so requirement values are type-checked against the registered permissions:
 *
 * ```ts
 * declare module 'vue-router' {
 *   interface RouteMeta extends PermissionRouteMeta {}
 * }
 * ```
 */
export type PermissionRouteMeta = Pick<RequirementOf<RegisteredAccess>, 'permission' | 'allOf' | 'anyOf' | 'role' | 'feature'>;

/** Minimal route shape (vue-router's `RouteLocationNormalized` satisfies it). */
export interface RouteLike {
  readonly meta?: Readonly<Record<string | symbol, unknown>>;
  readonly matched?: readonly { readonly meta?: Readonly<Record<string | symbol, unknown>> }[];
}

export interface RouteGuardOptions<R> {
  /** Navigation result when the subject is signed out (default: `onDenied`, else `false`), e.g. `'/login'`. */
  readonly onUnauthenticated?: (to: RouteLike) => R;
  /** Navigation result when access is denied (default: `false`, which cancels the navigation). */
  readonly onDenied?: (to: RouteLike) => R;
}

/**
 * vue-router guard that reads requirements (`permission`, `allOf`, `anyOf`, `role`, `feature`)
 * from route `meta`. Every matched (parent and child) route record must be satisfied; records without
 * requirements are allowed, so type `meta` with {@link PermissionRouteMeta} to catch typos in values.
 * Checks are synchronous: permissions with async policies are denied (enforce them on the server).
 *
 * ```ts
 * router.beforeEach(createRouteGuard(permissionPlugin, { onDenied: () => '/forbidden' }));
 * // { path: '/settings', component: Settings, meta: { permission: 'settings:manage' } }
 * ```
 */
export function createRouteGuard<R = false>(
  source: { readonly access: ComputedRef<AnyAccess> } | ComputedRef<AnyAccess>,
  options: RouteGuardOptions<R> = {},
): (to: RouteLike) => true | R | false {
  const access = 'access' in source ? source.access : source;
  return (to) => {
    const records = to.matched && to.matched.length > 0 ? to.matched : [to];
    const required = records.map((record) => pickRequirement(record.meta)).filter((r) => r !== undefined);
    if (required.length === 0) return true;
    const current = access.value;
    if (required.every((requirement) => meetsRequirement(current, requirement))) return true;
    if (current.subject === null && options.onUnauthenticated) return options.onUnauthenticated(to);
    return options.onDenied ? options.onDenied(to) : false;
  };
}
