import { useMemo, useState } from 'react';
import type { AccessOf, DecisionReason, SnapshotOf } from '@formriff/permission-kit';
import { Can, PermissionGuard, PermissionProvider, usePermissions } from '@formriff/permission-kit/react';
import { permissions, type Member, type OrganizationRole } from './permissions.js';

type Persona = 'platformAdmin' | OrganizationRole;
type Page = 'organizations' | 'members' | 'reports' | 'settings' | 'billing';
type Plan = 'free' | 'pro';
type PlaygroundAccess = AccessOf<typeof permissions>;
type Snapshot = SnapshotOf<typeof permissions>;
interface Outcome { permission: string; allowed: boolean; reason: DecisionReason; message: string }

const ACTIVE_ORGANIZATION = 'acme';
const ORGANIZATIONS: Record<string, string> = { acme: 'Acme Corp', globex: 'Globex Inc' };
const ROLE_LABELS: Record<OrganizationRole, string> = { owner: 'Owner', admin: 'Admin', manager: 'Manager', viewer: 'Viewer' };
const ORGANIZATION_ROLES = Object.keys(ROLE_LABELS) as OrganizationRole[];

const PERSONAS: Record<Persona, { id: string; name: string; label: string; title: string }> = {
  platformAdmin: { id: 'u-0', name: 'Nina de Vries', label: 'Platform super admin', title: 'Platform super admin · all organizations' },
  owner: { id: 'u-1', name: 'Emma Jansen', label: 'Org owner', title: 'Organization owner (org super admin) · Acme Corp' },
  admin: { id: 'u-2', name: 'Alex Morgan', label: 'Org admin', title: 'Organization admin · Acme Corp' },
  manager: { id: 'u-4', name: 'Sarah Wilson', label: 'Manager', title: 'Manager · Acme Corp' },
  viewer: { id: 'u-5', name: 'Daniel Smith', label: 'Viewer', title: 'Viewer · Acme Corp' },
};
const PERSONA_ORDER: readonly Persona[] = ['platformAdmin', 'owner', 'admin', 'manager', 'viewer'];

const MEMBERS: readonly Member[] = [
  { id: 'u-1', name: 'Emma Jansen', organizationId: 'acme', role: 'owner' },
  { id: 'u-2', name: 'Alex Morgan', organizationId: 'acme', role: 'admin' },
  { id: 'u-3', name: 'Ruben Bakker', organizationId: 'acme', role: 'admin' },
  { id: 'u-4', name: 'Sarah Wilson', organizationId: 'acme', role: 'manager' },
  { id: 'u-5', name: 'Daniel Smith', organizationId: 'acme', role: 'viewer' },
  { id: 'u-6', name: 'Liam Chen', organizationId: 'globex', role: 'owner' },
  { id: 'u-7', name: 'Olivia Brown', organizationId: 'globex', role: 'viewer' },
];
const member = (id: string): Member => MEMBERS.find((candidate) => candidate.id === id)!;

const NAVIGATION = [
  { page: 'organizations', label: 'Organizations', permission: 'organizations:read' },
  { page: 'members', label: 'Members', permission: 'members:read' },
  { page: 'reports', label: 'Reports', permission: 'reports:read' },
  { page: 'settings', label: 'Settings', permission: 'settings:manage' },
  { page: 'billing', label: 'Billing', permission: 'billing:manage' },
] as const;

/**
 * What your backend loads for the signed-in user: platform roles are global (`roles`),
 * organization roles are per organization (`tenantRoles`). Everyone is looking at Acme.
 */
function subjectFor(persona: Persona, plan: Plan) {
  const { id } = PERSONAS[persona];
  const features = plan === 'pro' ? ['pro'] : [];
  return persona === 'platformAdmin'
    ? { id, roles: ['platformAdmin'], features }
    : { id, tenantRoles: { [ACTIVE_ORGANIZATION]: [persona] }, features };
}

function accessFor(persona: Persona, plan: Plan): PlaygroundAccess {
  return permissions.for(subjectFor(persona, plan), { tenant: ACTIVE_ORGANIZATION });
}

/** Simulates `GET /api/me/access` on your backend. */
function fetchAccessSnapshot(persona: Persona, plan: Plan): Snapshot {
  return JSON.parse(JSON.stringify(accessFor(persona, plan).toSnapshot()));
}

export function App() {
  const [persona, setPersona] = useState<Persona>('admin');
  const [plan, setPlan] = useState<Plan>('free');
  const [page, setPage] = useState<Page>('members');
  const snapshot = useMemo(() => fetchAccessSnapshot(persona, plan), [persona, plan]);

  return (
    <PermissionProvider permissions={permissions} snapshot={snapshot}>
      <main className="shell">
        <header>
          <h1>Permission Playground</h1>
          <p>Switch users to see how the platform → organization hierarchy changes what they can do.</p>
          <div className="toolbar">
            <div className="switcher" role="tablist" aria-label="User">
              {PERSONA_ORDER.map((name) => (
                <button key={name} role="tab" aria-selected={name === persona} onClick={() => setPersona(name)}>
                  {PERSONAS[name].label}
                </button>
              ))}
            </div>
            <div className="switcher" role="tablist" aria-label="Acme plan">
              {(['free', 'pro'] as const).map((value) => (
                <button key={value} role="tab" aria-selected={value === plan} onClick={() => setPlan(value)}>
                  Acme · {value === 'pro' ? 'Pro plan' : 'Free plan'}
                </button>
              ))}
            </div>
          </div>
          <CurrentUser persona={persona} />
          <p className="hierarchy">
            <span>Platform super admin</span> → <span>Organization owner</span> → <span>Organization admin</span> →{' '}
            <span>Manager</span> → <span>Viewer</span>
          </p>
        </header>
        <div className="layout">
          <Sidebar page={page} onNavigate={setPage} />
          <section className="content">
            {NAVIGATION.filter((item) => item.page === page).map((item) => (
              <PermissionGuard key={item.page} permission={item.permission} fallback={<AccessDenied />}>
                {page === 'organizations' && <OrganizationsPage />}
                {page === 'members' && <MembersPage />}
                {page === 'reports' && <ReportsPage />}
                {page === 'settings' && <SimplePage title="Settings" text="Organization name, logo and defaults." />}
                {page === 'billing' && <SimplePage title="Billing" text="Plan, invoices and payment details. Only the owner manages billing." />}
              </PermissionGuard>
            ))}
          </section>
          <ResolvedPermissions />
        </div>
        <HierarchyComparison plan={plan} />
        <SnapshotPanel snapshot={snapshot} />
      </main>
    </PermissionProvider>
  );
}

function CurrentUser({ persona }: { persona: Persona }) {
  const { isSuperAdmin } = usePermissions();
  const user = PERSONAS[persona];
  return (
    <p className="current-user">
      Signed in as <strong>{user.name}</strong> · {user.title}
      {isSuperAdmin && <span className="badge">Super admin</span>}
    </p>
  );
}

function Sidebar({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  const { filter } = usePermissions();
  return (
    <nav className="sidebar">
      {filter(NAVIGATION).map((item) => (
        <button key={item.page} className={item.page === page ? 'active' : ''} onClick={() => onNavigate(item.page)}>
          {item.label}
        </button>
      ))}
    </nav>
  );
}

function OrganizationsPage() {
  return (
    <div className="card">
      <div className="card-header">
        <h2>Organizations</h2>
        <Can permission="organizations:create">
          <button className="primary">Create organization</button>
        </Can>
      </div>
      <ul className="users">
        {Object.entries(ORGANIZATIONS).map(([id, name]) => (
          <li key={id}>
            <div>
              <strong>{name}</strong>
              <span>{MEMBERS.filter((candidate) => candidate.organizationId === id).length} members</span>
            </div>
            <Can permission="organizations:delete">
              <button className="danger">Delete</button>
            </Can>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MembersPage() {
  const { can, outranks, isSuperAdmin, grantedPermissions } = usePermissions();
  // Resource-level checks: tenancy limits members to the active organization.
  const visible = MEMBERS.filter((candidate) => can('members:read', { resource: candidate }));
  const hidden = MEMBERS.length - visible.length;
  const assignable = ORGANIZATION_ROLES.filter((role) => isSuperAdmin || outranks(role));
  return (
    <div className="card">
      <div className="card-header">
        <h2>Members</h2>
        <Can permission="members:invite">
          <button className="primary">Invite member</button>
        </Can>
      </div>
      <ul className="users">
        {visible.map((candidate) => (
          <li key={candidate.id}>
            <div>
              <strong>{candidate.name}</strong>
              <span>
                {ROLE_LABELS[candidate.role]} · {ORGANIZATIONS[candidate.organizationId]}
              </span>
            </div>
            <div className="actions">
              <Can permission="members:change-role" resource={candidate}>
                <button>Change role</button>
              </Can>
              <Can permission="members:remove" resource={candidate}>
                <button className="danger">Remove</button>
              </Can>
            </div>
          </li>
        ))}
      </ul>
      {hidden > 0 && <p className="hint">{hidden} members of other organizations are not visible.</p>}
      {grantedPermissions.includes('members:change-role') && (
        <p className="hint">Roles you can assign: {assignable.map((role) => ROLE_LABELS[role]).join(', ')}.</p>
      )}
    </div>
  );
}

function ReportsPage() {
  const { explain } = usePermissions();
  const exportDecision = explain('reports:export');
  return (
    <div className="card">
      <div className="card-header">
        <h2>Reports</h2>
        <button className="primary" disabled={!exportDecision.allowed}>
          Export
        </button>
      </div>
      <p>Monthly revenue, active users and retention.</p>
      {exportDecision.reason === 'missing_feature' && <p className="hint">Upgrade Acme to the Pro plan to export reports.</p>}
    </div>
  );
}

function SimplePage({ title, text }: { title: string; text: string }) {
  return (
    <div className="card">
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}

function AccessDenied() {
  return (
    <div className="card denied">
      <h2>403 · Access denied</h2>
      <p>You do not have permission to view this page.</p>
    </div>
  );
}

function describe(decision: Outcome): { label: string; tone: 'allowed' | 'denied' | 'neutral' } {
  switch (decision.reason) {
    case 'granted':
    case 'default_allow':
      return { label: 'Allowed', tone: 'allowed' };
    case 'super_admin':
      return { label: 'Allowed · super admin', tone: 'allowed' };
    case 'missing_feature':
      return { label: 'Denied · needs Pro', tone: 'denied' };
    case 'tenant_mismatch':
      return { label: 'Denied · other organization', tone: 'denied' };
    case 'policy_denied':
      return { label: 'Denied · rank/policy', tone: 'denied' };
    case 'no_grant':
      return { label: decision.permission.startsWith('organizations:') ? 'Denied · platform only' : 'Denied', tone: 'denied' };
    default:
      return { label: 'Denied', tone: 'denied' };
  }
}

function ResolvedPermissions() {
  const { explain } = usePermissions();
  return (
    <aside className="card resolved">
      <h2>Resolved permissions</h2>
      <ul>
        {permissions.permissions.map((permission) => {
          const decision = explain(permission);
          // Member policies need a concrete member, so they are decided per row.
          const perItem = decision.reason === 'policy_denied';
          const { label, tone } = perItem ? { label: 'Per member', tone: 'neutral' as const } : describe(decision);
          return (
            <li key={permission} title={decision.message}>
              <code>{permission}</code>
              <span className={tone}>{label}</span>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

const SCENARIOS: readonly { label: string; check: (access: PlaygroundAccess) => Outcome }[] = [
  { label: 'Create an organization', check: (access) => access.explain('organizations:create') },
  { label: 'See Globex members (another organization)', check: (access) => access.explain('members:read', { resource: member('u-7') }) },
  { label: 'Manage billing', check: (access) => access.explain('billing:manage') },
  { label: 'Manage organization settings', check: (access) => access.explain('settings:manage') },
  { label: 'Remove Ruben Bakker (an org admin)', check: (access) => access.explain('members:remove', { resource: member('u-3') }) },
  { label: 'Remove Sarah Wilson (a manager)', check: (access) => access.explain('members:remove', { resource: member('u-4') }) },
  { label: 'Remove Emma Jansen (the owner)', check: (access) => access.explain('members:remove', { resource: member('u-1') }) },
  { label: 'Export reports (requires the Pro plan)', check: (access) => access.explain('reports:export') },
];
const COMPARED: readonly Persona[] = ['platformAdmin', 'owner', 'admin'];

function HierarchyComparison({ plan }: { plan: Plan }) {
  const accesses = COMPARED.map((persona) => accessFor(persona, plan));
  return (
    <section className="card comparison">
      <h2>Platform super admin vs Organization owner vs Organization admin</h2>
      <p className="hint">
        <code>superAdmin: ['platformAdmin']</code> skips policies, plan features and tenancy. The owner&apos;s{' '}
        <code>'*'</code> covers everything in Acme except <code>platformPermissions: ['organizations:*']</code>. Admins
        only manage members they <code>outrank</code> (owner inherits admin inherits manager). Acme is on the{' '}
        {plan === 'pro' ? 'Pro' : 'Free'} plan.
      </p>
      <table>
        <thead>
          <tr>
            <th>Scenario</th>
            {COMPARED.map((persona) => (
              <th key={persona}>{PERSONAS[persona].label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SCENARIOS.map((scenario) => {
            const results = accesses.map((access) => scenario.check(access));
            const differs = new Set(results.map((decision) => decision.allowed)).size > 1;
            return (
              <tr key={scenario.label} className={differs ? 'differs' : ''}>
                <td>{scenario.label}</td>
                {results.map((decision, index) => {
                  const { label, tone } = describe(decision);
                  return (
                    <td key={COMPARED[index]} title={decision.message}>
                      <span className={tone}>{label}</span> <code className="reason">{decision.reason}</code>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function SnapshotPanel({ snapshot }: { snapshot: Snapshot }) {
  return (
    <details className="card snapshot">
      <summary>
        Backend response · <code>GET /api/me/access</code>
      </summary>
      <p className="hint">
        The backend returns <code>permissions.for(user, {'{ tenant }'}).toSnapshot()</code> and this page renders from{' '}
        <code>&lt;PermissionProvider snapshot={'{snapshot}'}&gt;</code>. Names, emails and other fields are not included
        unless listed in <code>attributes</code>. The backend still enforces every request.
      </p>
      <pre>{JSON.stringify(snapshot, null, 2)}</pre>
    </details>
  );
}
