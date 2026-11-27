// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  createApp,
  createSSRApp,
  defineComponent,
  h,
  nextTick,
  ref,
  resolveDirective,
  vShow,
  withDirectives,
  type App,
  type Component,
} from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createPermissions, type SnapshotOf } from '@formriff/permission-kit';
import {
  Can,
  createPermissionPlugin,
  createRouteGuard,
  PermissionGuard,
  providePermissions,
  useCan,
  usePermissions,
  type Permissions,
} from '@formriff/permission-kit/vue';
import { kit } from '../react/kit.js';

type Subject = { id: string; roles?: string[]; features?: string[] } | null;

const mounted: App[] = [];
afterEach(() => {
  for (const app of mounted.splice(0)) app.unmount();
  document.body.innerHTML = '';
});

function mount(subject: ReturnType<typeof ref<Subject>>, root: Component) {
  const el = document.createElement('div');
  document.body.append(el);
  const plugin = createPermissionPlugin(kit, { subject });
  const app = createApp(root).use(plugin);
  app.config.warnHandler = () => {};
  app.mount(el);
  mounted.push(app);
  return { el, plugin };
}

const manager = { id: 'u1', roles: ['manager'], features: ['pro'] };
const viewer = { id: 'u2', roles: ['viewer'] };

describe('createPermissionPlugin + usePermissions', () => {
  it('exposes reactive helpers that follow the subject ref', async () => {
    const subject = ref<Subject>(manager);
    let helpers!: Permissions;
    const { el, plugin } = mount(
      subject,
      defineComponent({
        setup() {
          helpers = usePermissions();
          return () => h('span', helpers.can('users:create') ? 'yes' : 'no');
        },
      }),
    );
    expect(el.textContent).toBe('yes');
    expect(helpers.hasRole('manager')).toBe(true);
    expect(helpers.canAll(['users:read', 'reports:read'])).toBe(true);
    expect(helpers.meets({ anyOf: ['users:delete', 'reports:export'] })).toBe(true);
    expect(helpers.explain('users:delete').reason).toBe('no_grant');

    subject.value = viewer;
    await nextTick();
    expect(el.textContent).toBe('no');
    expect(plugin.access.value.hasRole('viewer')).toBe(true);
    expect(helpers.isSuperAdmin()).toBe(false);

    subject.value = { id: 'root', roles: ['sysadmin'] };
    await nextTick();
    expect(helpers.isSuperAdmin()).toBe(true);
    expect(el.textContent).toBe('yes');

    subject.value = null;
    await nextTick();
    expect(helpers.access.value.subject).toBeNull();
    expect(helpers.can('users:read')).toBe(false);
  });

  it('throws a helpful error without the plugin', () => {
    const app = createApp(
      defineComponent({
        setup() {
          usePermissions();
          return () => null;
        },
      }),
    );
    let error: unknown;
    app.config.errorHandler = (err) => {
      error = err;
    };
    app.config.warnHandler = () => {};
    app.mount(document.createElement('div'));
    mounted.push(app);
    expect(String(error)).toContain('createPermissionPlugin');
  });

  it('rejects something that is not a permission kit', () => {
    expect(() => createPermissionPlugin({} as never, { subject: null })).toThrow(TypeError);
  });

  it('supports a reactive tenant', async () => {
    const tenantKit = createPermissions({
      permissions: ['projects:read'],
      roles: { member: ['projects:read'] },
    });
    const tenant = ref<string | null>('acme');
    const plugin = createPermissionPlugin(tenantKit, {
      subject: { id: 'u1', tenantRoles: { acme: ['member'] } },
      tenant,
    });
    expect(plugin.access.value.can('projects:read')).toBe(true);
    tenant.value = 'globex';
    expect(plugin.access.value.can('projects:read')).toBe(false);
  });
});

describe('backend snapshots', () => {
  it('follows a snapshot ref and rejects mixing it with a subject', () => {
    type Snapshot = SnapshotOf<typeof kit>;
    const toWire = (subject: Parameters<typeof kit.for>[0]): Snapshot => JSON.parse(JSON.stringify(kit.for(subject).toSnapshot()));
    const snapshot = ref<Snapshot | null>(toWire(viewer));
    const plugin = createPermissionPlugin(kit, { snapshot });
    expect(plugin.access.value.can('users:create')).toBe(false);
    snapshot.value = toWire(manager);
    expect(plugin.access.value.can('reports:export')).toBe(true);
    snapshot.value = null;
    expect(plugin.access.value.subject).toBeNull();

    expect(() => createPermissionPlugin(kit, { snapshot, subject: manager } as never)).toThrow(TypeError);
  });
});

describe('useCan', () => {
  it('tracks a reactive resource', async () => {
    const subject = ref<Subject>(manager);
    const doc = ref({ ownerId: 'u1' });
    const { el } = mount(
      subject,
      defineComponent({
        setup() {
          const canEdit = useCan('docs:edit', () => ({ resource: doc.value }));
          return () => h('span', String(canEdit.value));
        },
      }),
    );
    expect(el.textContent).toBe('true');
    doc.value = { ownerId: 'someone-else' };
    await nextTick();
    expect(el.textContent).toBe('false');
  });
});

describe('<Can> and <PermissionGuard>', () => {
  const ui = () =>
    defineComponent({
      setup() {
        return () => [
          h(Can, { permission: 'users:delete' }, { default: () => 'delete', fallback: () => 'no-delete' }),
          h(Can, { allOf: ['users:read', 'reports:read'] }, () => '|read'),
          h(Can, { role: ['admin', 'manager'] }, () => '|staff'),
          h(Can, {}, { default: () => '|empty', fallback: () => '|closed' }),
          h(PermissionGuard, { permission: 'settings:manage' }, { default: () => '|settings', fallback: () => '|forbidden' }),
        ];
      },
    });

  it('renders the default or fallback slot and updates on subject change', async () => {
    const subject = ref<Subject>({ id: 'a', roles: ['admin'] });
    const { el } = mount(subject, ui());
    expect(el.textContent).toBe('delete|read|staff|closed|settings');

    subject.value = viewer;
    await nextTick();
    expect(el.textContent).toBe('no-delete|read|closed|forbidden');
  });

  it('passes the resource to policies', () => {
    const { el } = mount(
      ref<Subject>(manager),
      defineComponent({
        setup: () => () => [
          h(Can, { permission: 'docs:edit', resource: { ownerId: 'u1' } }, () => 'mine'),
          h(Can, { permission: 'docs:edit', resource: { ownerId: 'u9' } }, { fallback: () => '|theirs' }),
        ],
      }),
    );
    expect(el.textContent).toBe('mine|theirs');
  });
});

describe('v-can directive', () => {
  function directiveUi(value: () => unknown, arg?: string, attrs: Record<string, unknown> = {}) {
    return defineComponent({
      setup() {
        return () => {
          const can = resolveDirective('can')!;
          return withDirectives(h('button', { id: 'btn', ...attrs }, 'x'), [[can, value(), arg]]);
        };
      },
    });
  }

  it('hides the element when denied and restores its display when allowed', async () => {
    const subject = ref<Subject>(viewer);
    const { el } = mount(subject, directiveUi(() => 'users:create', undefined, { style: 'display: inline-block' }));
    const button = el.querySelector('button')!;
    expect(button.style.display).toBe('none');
    subject.value = manager;
    await nextTick();
    expect(button.style.display).toBe('inline-block');
  });

  it('disables instead of hiding with v-can:disable, keeping an author-set disabled', async () => {
    const subject = ref<Subject>(viewer);
    const { el } = mount(subject, directiveUi(() => ({ permission: 'reports:export' }), 'disable'));
    const button = el.querySelector('button')!;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    subject.value = manager;
    await nextTick();
    expect(button.disabled).toBe(false);
    expect(button.hasAttribute('aria-disabled')).toBe(false);

    const locked = mount(ref<Subject>(manager), directiveUi(() => 'reports:export', 'disable', { disabled: true }));
    expect(locked.el.querySelector('button')!.disabled).toBe(true);
  });

  it('re-evaluates when the bound value changes and fails closed on invalid values', async () => {
    const permission = ref<unknown>('users:read');
    const { el } = mount(ref<Subject>(viewer), directiveUi(() => permission.value));
    const button = el.querySelector('button')!;
    expect(button.style.display).toBe('');
    permission.value = 'users:delete';
    await nextTick();
    expect(button.style.display).toBe('none');
    permission.value = 'users:read';
    await nextTick();
    expect(button.style.display).toBe('');
    permission.value = undefined;
    await nextTick();
    expect(button.style.display).toBe('none');
  });

  /** Lets directive work deferred to the end of Vue's flush run. */
  const settle = async () => {
    await nextTick();
    await nextTick();
  };

  it('keeps a denied element disabled when a bound :disabled changes', async () => {
    const subject = ref<Subject>(viewer);
    const busy = ref(true);
    const Ui = defineComponent({
      setup: () => () =>
        withDirectives(h('button', { disabled: busy.value }, 'x'), [[resolveDirective('can')!, 'reports:export', 'disable']]),
    });
    const { el } = mount(subject, Ui);
    const button = el.querySelector('button')!;
    busy.value = false;
    await settle();
    expect(button.disabled).toBe(true);
    subject.value = manager;
    await settle();
    expect(button.disabled).toBe(false);
    busy.value = true;
    await settle();
    expect(button.disabled).toBe(true);
  });

  it('keeps a denied element hidden across style re-renders and v-show changes', async () => {
    const subject = ref<Subject>(viewer);
    const color = ref('red');
    const shown = ref(false);
    const Ui = defineComponent({
      setup: () => () =>
        withDirectives(h('button', { style: `color: ${color.value}` }, 'x'), [
          [resolveDirective('can')!, 'users:create'],
          [vShow, shown.value],
        ]),
    });
    const { el } = mount(subject, Ui);
    const button = el.querySelector('button')!;
    color.value = 'blue';
    await settle();
    expect(button.style.display).toBe('none');
    shown.value = true;
    await settle();
    expect(button.style.display).toBe('none');

    subject.value = manager;
    await settle();
    expect(button.style.display).toBe('');
    shown.value = false;
    await settle();
    expect(button.style.display).toBe('none');
    subject.value = viewer;
    subject.value = manager;
    await settle();
    expect(button.style.display).toBe('none');
  });

  it('renders denied elements hidden or disabled during SSR', async () => {
    const Ui = defineComponent({
      setup: () => () =>
        h('div', [
          withDirectives(h('a', { id: 'hidden' }), [[resolveDirective('can')!, 'users:delete']]),
          withDirectives(h('button', { id: 'disabled' }), [[resolveDirective('can')!, 'users:delete', 'disable']]),
          withDirectives(h('i', { id: 'allowed' }), [[resolveDirective('can')!, 'users:read']]),
        ]),
    });
    const html = await renderToString(createSSRApp(Ui).use(createPermissionPlugin(kit, { subject: viewer })));
    expect(html).toContain('<a id="hidden" style="display:none;">');
    expect(html).toMatch(/<button id="disabled" disabled aria-disabled="true">/);
    expect(html).toContain('<i id="allowed">');
  });

  it('rejects unknown arguments', () => {
    let error: unknown;
    const el = document.createElement('div');
    const app = createApp(directiveUi(() => 'users:read', 'hide')).use(createPermissionPlugin(kit, { subject: manager }));
    app.config.errorHandler = (err) => {
      error = err;
    };
    app.config.warnHandler = () => {};
    app.mount(el);
    mounted.push(app);
    expect(String(error)).toContain('Unknown v-can argument');
  });
});

describe('providePermissions', () => {
  it('scopes access to a subtree', () => {
    const Child = defineComponent({ setup: () => () => h(Can, { permission: 'users:delete' }, () => 'child-can') });
    const Parent = defineComponent({
      setup() {
        providePermissions(kit, { subject: { id: 'a', roles: ['admin'] } });
        return () => h(Child);
      },
    });
    const { el } = mount(
      ref<Subject>(viewer),
      defineComponent({ setup: () => () => [h(Can, { permission: 'users:delete' }, { fallback: () => 'root-denied|' }), h(Parent)] }),
    );
    expect(el.textContent).toBe('root-denied|child-can');
  });
});

describe('createRouteGuard', () => {
  const subject = ref<Subject>(manager);
  const plugin = createPermissionPlugin(kit, { subject });
  const guard = createRouteGuard(plugin, { onDenied: () => '/forbidden', onUnauthenticated: () => '/login' });

  it('allows routes without requirements and checks every matched record', () => {
    subject.value = manager;
    expect(guard({ meta: {} })).toBe(true);
    expect(guard({ matched: [{ meta: { permission: 'users:read' } }, { meta: { anyOf: ['reports:export'] } }] })).toBe(true);
    expect(guard({ matched: [{ meta: { permission: 'users:read' } }, { meta: { permission: 'settings:manage' } }] })).toBe(
      '/forbidden',
    );
  });

  it('redirects signed-out users and fails closed on malformed meta', () => {
    subject.value = null;
    expect(guard({ meta: { permission: 'users:read' } })).toBe('/login');
    subject.value = manager;
    expect(guard({ meta: { permission: 42 } })).toBe('/forbidden');
    expect(guard({ meta: { allOf: [] } })).toBe('/forbidden');
  });

  it('cancels navigation by default', () => {
    subject.value = viewer;
    expect(createRouteGuard(plugin)({ meta: { role: 'admin' } })).toBe(false);
    expect(createRouteGuard(plugin.access)({ meta: { feature: 'pro' } })).toBe(false);
  });
});
