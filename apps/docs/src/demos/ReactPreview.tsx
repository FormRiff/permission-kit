import { Can, PermissionGuard, PermissionProvider, usePermissions } from '@formriff/permission-kit/react';
import { useState } from 'react';
import { basicPermissions, basicRoles, type BasicRole } from './kits.js';
import { DemoFrame, Segmented, Verdict } from './ui.js';

type Who = BasicRole | 'signed-out';
type Screen = 'users' | 'reports' | 'settings';

const users = [
  { id: 'u1', name: 'Alex Morgan', role: 'Administrator' },
  { id: 'u2', name: 'Sarah Wilson', role: 'Manager' },
  { id: 'u3', name: 'Daniel Smith', role: 'Viewer' },
];

const navigation = [
  { screen: 'users', label: 'Users', permission: 'users:read' },
  { screen: 'reports', label: 'Reports', permission: 'reports:read' },
  { screen: 'settings', label: 'Settings', permission: 'settings:manage' },
] as const;

const subjects: Record<Who, { id: string; roles: string[] } | null> = {
  admin: { id: 'alex', roles: ['admin'] },
  manager: { id: 'sarah', roles: ['manager'] },
  viewer: { id: 'daniel', roles: ['viewer'] },
  'signed-out': null,
};

function AccessDenied() {
  return (
    <div className="mock-empty">
      <strong>403 · Access denied</strong>
      <span>You need settings:manage to open this page.</span>
    </div>
  );
}

function MockApp({ screen, onNavigate }: { screen: Screen; onNavigate: (screen: Screen) => void }) {
  const access = usePermissions();
  const visible = access.filter(navigation);

  return (
    <div className="mock-app">
      <nav className="mock-nav" aria-label="Demo navigation">
        <span className="mock-brand">Acme</span>
        {visible.length === 0 && <span className="mock-muted">No pages</span>}
        {visible.map((item) => (
          <button
            key={item.screen}
            type="button"
            className={item.screen === screen ? 'active' : ''}
            onClick={() => onNavigate(item.screen)}
          >
            {item.label}
          </button>
        ))}
        <button type="button" className={`mock-direct${screen === 'settings' ? ' active' : ''}`} onClick={() => onNavigate('settings')}>
          /settings ↗
        </button>
      </nav>
      <div className="mock-main">
        {screen === 'users' && (
          <Can permission="users:read" fallback={<div className="mock-empty">Sign in to see users.</div>}>
            <div className="mock-toolbar">
              <strong>Users</strong>
              <Can permission="users:create">
                <button type="button" className="mock-button primary">
                  + Create user
                </button>
              </Can>
            </div>
            <ul className="mock-list">
              {users.map((user) => (
                <li key={user.id}>
                  <span className="mock-avatar" aria-hidden="true">
                    {user.name[0]}
                  </span>
                  <span>
                    {user.name}
                    <small>{user.role}</small>
                  </span>
                  <Can permission="users:delete">
                    <button type="button" className="mock-button danger">
                      Delete
                    </button>
                  </Can>
                </li>
              ))}
            </ul>
          </Can>
        )}
        {screen === 'reports' && (
          <Can permission="reports:read" fallback={<div className="mock-empty">Sign in to see reports.</div>}>
            <div className="mock-toolbar">
              <strong>Reports</strong>
              <button type="button" className="mock-button" disabled={!access.can('reports:export')}>
                Export CSV
              </button>
            </div>
            <div className="mock-chart" aria-hidden="true">
              {[40, 65, 52, 80, 70, 92].map((height, index) => (
                <span key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
          </Can>
        )}
        {screen === 'settings' && (
          <PermissionGuard permission="settings:manage" fallback={<AccessDenied />}>
            <div className="mock-toolbar">
              <strong>Settings</strong>
            </div>
            <p className="mock-muted">Organization name, SSO, data retention…</p>
          </PermissionGuard>
        )}
      </div>
    </div>
  );
}

function ResolvedPermissions() {
  const { can, roles } = usePermissions();
  return (
    <div className="resolved">
      <p className="resolved-title">
        Resolved for <code>{roles.length > 0 ? roles.join(', ') : 'nobody'}</code>
      </p>
      <ul>
        {basicPermissions.permissions.map((permission) => (
          <li key={permission}>
            <code>{permission}</code>
            <Verdict allowed={can(permission)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ReactPreview() {
  const [who, setWho] = useState<Who>('manager');
  const [screen, setScreen] = useState<Screen>('users');

  return (
    <DemoFrame
      title="Permission playground"
      description={
        <>
          Real <code>&lt;PermissionProvider&gt;</code>, <code>&lt;Can&gt;</code>, <code>&lt;PermissionGuard&gt;</code> and{' '}
          <code>usePermissions()</code>. Switch the signed-in user.
        </>
      }
    >
      <Segmented
        label="Signed-in user"
        options={[...basicRoles, 'signed-out'] as const}
        value={who}
        onChange={setWho}
        labels={{ admin: 'Admin', manager: 'Manager', viewer: 'Viewer', 'signed-out': 'Signed out' }}
      />
      <PermissionProvider permissions={basicPermissions} subject={subjects[who]}>
        <div className="preview-grid">
          <MockApp screen={screen} onNavigate={setScreen} />
          <ResolvedPermissions />
        </div>
      </PermissionProvider>
      <p className="demo-note">
        The sidebar is <code>access.filter(navigation)</code>; <em>/settings ↗</em> simulates typing the URL to show the
        guard&apos;s fallback.
      </p>
    </DemoFrame>
  );
}
