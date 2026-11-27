/**
 * Compile-time tests for the server, fetch/Next, Nest, Vue and Angular adapters and the store.
 * Registered (global) permissions come from the `Register` augmentation in ../react/kit.ts.
 */
import type { Routes } from '@angular/router';
import { createAccessStore, createPermissions, meetsRequirement, type PolicyContext } from '@formriff/permission-kit';
import { permissionGuard, type PermissionRouteData } from '@formriff/permission-kit/angular';
import { protectRoutes, withAuthorization } from '@formriff/permission-kit/fetch';
import { RequireAnyPermission, RequirePermissions } from '@formriff/permission-kit/nest';
import { assertAuthorized, authorizeAction, createAuthorizer } from '@formriff/permission-kit/server';
import { createRouteGuard, useCan, usePermissions as useVuePermissions, type PermissionRouteMeta } from '@formriff/permission-kit/vue';
import type { Dietitian, Patient } from '../fixtures.js';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>(): T => true as T;

const clinic = createPermissions({
  permissions: ['patients:read', 'patients:delete'],
  roles: { dietitian: ['patients:read'], admin: ['*'] },
  policies: {
    'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) => resource?.dietitianId === subject.id,
  },
});

declare const me: Dietitian;
declare function loadPatient(id: string): Promise<Patient | null>;

// --- server ---
const canRead = createAuthorizer(clinic, 'patients:read', {
  subject: (ctx: { user: Dietitian | null }, id: string) => ctx.user,
  resource: (_ctx, id) => loadPatient(id),
});
assert<Equal<Parameters<typeof canRead>, [ctx: { user: Dietitian | null }, id: string]>>();
export async function useAuthorizer() {
  const outcome = await canRead({ user: me }, 'p1');
  assertAuthorized(outcome);
  assert<Equal<typeof outcome.resource, Patient | undefined>>();
}
// @ts-expect-error unknown permission
createAuthorizer(clinic, 'patients:update', { subject: () => me });
// @ts-expect-error the resource loader must return the policy's resource type
createAuthorizer(clinic, 'patients:read', { subject: () => me, resource: () => ({ id: 'x' }) });

const readPatient = authorizeAction(
  clinic,
  'patients:read',
  async ({ resource }, id: string, verbose?: boolean) => ({ id, name: resource?.id, verbose }),
  { subject: () => me, resource: (id) => loadPatient(id) },
);
assert<Equal<Parameters<typeof readPatient>, [id: string, verbose?: boolean]>>();
assert<Equal<Awaited<ReturnType<typeof readPatient>>, { id: string; name: string | undefined; verbose: boolean | undefined }>>();
authorizeAction(
  clinic,
  'patients:read',
  async (_auth, id: string) => id,
  // @ts-expect-error resolver parameters are typed from the action
  { subject: () => me, resource: (id: number) => loadPatient(String(id)) },
);

// --- fetch / Next.js ---
const GET = withAuthorization(
  clinic,
  'patients:read',
  async (_request, { resource }, _ctx: { params: { id: string } }) => Response.json(resource),
  { subject: () => me, resource: (_request, { params }) => loadPatient(params.id) },
);
assert<Equal<Parameters<typeof GET>, [request: Request, _ctx: { params: { id: string } }]>>();
class NextLikeRequest extends Request {
  declare readonly nextUrl: URL;
}
const nextGET = withAuthorization(
  clinic,
  'patients:read',
  async (request: NextLikeRequest) => Response.json(request.nextUrl.pathname),
  { subject: (request) => (request.nextUrl.pathname ? me : null) },
);
assert<Equal<Parameters<typeof nextGET>, [request: NextLikeRequest]>>();
// Annotated resolvers work too.
const readById = authorizeAction(clinic, 'patients:read', async (_auth, id: string) => id, {
  subject: () => me,
  resource: (id: string) => loadPatient(id),
});
assert<Equal<Parameters<typeof readById>, [id: string]>>();
// Unannotated extra parameters are unusable (`never`), never an implicit `any`.
const unannotated = withAuthorization(clinic, 'patients:read', async (_request, _auth, ctx) => {
  // @ts-expect-error ctx is not typed until annotated
  ctx.params;
  return new Response();
}, { subject: () => me });
// @ts-expect-error the wrapped handler cannot be called with untyped extra arguments
unannotated(new Request('https://app.test'), { params: {} });
authorizeAction(clinic, 'patients:read', async (_auth, id) => {
  // @ts-expect-error id is not typed until annotated
  id.toUpperCase();
}, { subject: () => me });
// @ts-expect-error handlers must return a Response
withAuthorization(clinic, 'patients:read', async () => 'nope', { subject: () => me });
// @ts-expect-error `subject` is required (there is no framework default)
withAuthorization(clinic, 'patients:read', async () => new Response(), {});

protectRoutes(clinic, [{ path: '/patients', permission: 'patients:read' }, { path: /^\/admin/, anyOf: ['patients:delete'] }], {
  subject: () => me,
});
// @ts-expect-error unknown permission in a route rule
protectRoutes(clinic, [{ path: '/patients', permission: 'patients:write' }], { subject: () => me });

// --- core helpers ---
const access = clinic.for(me);
meetsRequirement(access, { anyOf: ['patients:read'], role: 'dietitian' });
// @ts-expect-error unknown role
meetsRequirement(access, { role: 'nurse' });
const store = createAccessStore(clinic, me);
store.get().can('patients:delete');
// @ts-expect-error unknown permission
store.get().can('patients:update');

// --- Nest decorators (registered permissions) ---
RequirePermissions('users:delete', 'reports:read');
RequireAnyPermission('settings:manage');
// @ts-expect-error unknown permission
RequirePermissions('users:destroy');

// --- Vue (registered permissions) ---
export function vueSetup() {
  const { can, meets } = useVuePermissions();
  can('docs:edit', { resource: { ownerId: 'u1' } });
  meets({ allOf: ['users:read'], feature: 'pro' });
  useCan(() => 'users:delete' as const);
  // @ts-expect-error unknown permission
  can('users:destroy');
  // @ts-expect-error wrong resource type for the docs:edit policy
  can('docs:edit', { resource: { owner: 1 } });
  // @ts-expect-error unknown feature
  meets({ feature: 'enterprise' });
}
declare const vuePlugin: Parameters<typeof createRouteGuard>[0];
const vueGuard = createRouteGuard(vuePlugin, { onDenied: () => '/forbidden' });
assert<Equal<ReturnType<typeof vueGuard>, true | string | false>>();
export const settingsMeta = { permission: 'settings:manage', role: ['admin'] } satisfies PermissionRouteMeta;
// @ts-expect-error unknown permission in route meta
export const badMeta = { anyOf: ['settings:destroy'] } satisfies PermissionRouteMeta;

// --- Angular (registered permissions) ---
export const routes: Routes = [
  { path: 'settings', canActivate: [permissionGuard('settings:manage')], children: [] },
  { path: 'reports', canMatch: [permissionGuard({ anyOf: ['reports:read'] })], children: [] },
  { path: 'team', canActivateChild: [permissionGuard()], data: { permission: 'users:read' }, children: [] },
  { path: 'audit', canActivate: [permissionGuard()], data: { feature: 'pro' } satisfies PermissionRouteData, children: [] },
];
// @ts-expect-error unknown permission
permissionGuard('users:destroy');
