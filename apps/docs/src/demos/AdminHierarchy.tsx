import type { Decision } from '@formriff/permission-kit';
import { useState, type CSSProperties } from 'react';
import { member, orgPermissions, personas, subjectFor, type Member, type OrgPermission } from './kits.js';
import { DemoFrame, Reason, Segmented, Verdict } from './ui.js';

const levels = [
  {
    name: 'Platform super admin',
    role: 'platformAdmin',
    scope: 'Global role',
    text: 'Creates and deletes organizations, supports every tenant. Bypasses features, tenancy and policies.',
  },
  {
    name: 'Organization owner',
    role: 'owner',
    scope: 'Tenant role',
    text: "Super admin of one organization: '*' inside it, including billing. Cannot create organizations.",
  },
  { name: 'Organization admin', role: 'admin', scope: 'Tenant role', text: 'Runs the organization: settings and the members they outrank.' },
  { name: 'Manager', role: 'manager', scope: 'Tenant role', text: 'Invites members and exports reports (Pro plan).' },
  { name: 'Viewer', role: 'viewer', scope: 'Tenant role', text: 'Reads members and reports.' },
] as const;

interface Scenario {
  readonly label: string;
  readonly permission: OrgPermission;
  readonly resource?: Member;
  readonly pro?: boolean;
}

const scenarios: readonly Scenario[] = [
  { label: 'Create an organization', permission: 'organizations:create' },
  { label: 'Read Lisa, a member of Globex', permission: 'members:read', resource: member('lisa') },
  { label: 'Manage billing', permission: 'billing:manage' },
  { label: 'Manage settings', permission: 'settings:manage' },
  { label: 'Remove Ruben (admin)', permission: 'members:remove', resource: member('ruben') },
  { label: 'Remove Sarah (manager)', permission: 'members:remove', resource: member('sarah') },
  { label: 'Remove Emma (owner)', permission: 'members:remove', resource: member('emma') },
  { label: 'Export reports on the Free plan', permission: 'reports:export', pro: false },
];

const columns = ['nina', 'emma', 'alex', 'sarah'] as const;

function decide(personaKey: string, scenario: Scenario, tenant: string): Decision {
  const persona = personas.find((candidate) => candidate.key === personaKey)!;
  const access = orgPermissions.for(subjectFor(persona, scenario.pro ?? true), { tenant });
  return access.explain(scenario.permission, (scenario.resource ? { resource: scenario.resource } : undefined) as never);
}

export function AdminHierarchy() {
  const [tenant, setTenant] = useState<'acme' | 'globex'>('acme');

  return (
    <DemoFrame
      title="Admin hierarchy"
      description="Three admin levels with one configuration. Every cell below is a real access.explain() call."
    >
      <ol className="ladder">
        {levels.map((level, index) => (
          <li key={level.role} style={{ '--depth': index } as CSSProperties}>
            <span className="ladder-scope">{level.scope}</span>
            <strong>{level.name}</strong> <code>{level.role}</code>
            <span className="ladder-text">{level.text}</span>
          </li>
        ))}
      </ol>

      <div className="hierarchy-toolbar">
        <span>Active organization</span>
        <Segmented
          label="Active organization"
          options={['acme', 'globex'] as const}
          value={tenant}
          onChange={setTenant}
          labels={{ acme: 'Acme', globex: 'Globex' }}
        />
      </div>

      <div className="table-wrap">
        <table className="matrix hierarchy">
          <thead>
            <tr>
              <th>Action</th>
              {columns.map((key) => {
                const persona = personas.find((candidate) => candidate.key === key)!;
                return (
                  <th key={key}>
                    {persona.name}
                    <small>{persona.label}</small>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {scenarios.map((scenario) => (
              <tr key={scenario.label}>
                <th scope="row">
                  {scenario.label}
                  <small>
                    <code>{scenario.permission}</code>
                  </small>
                </th>
                {columns.map((key) => {
                  const decision = decide(key, scenario, tenant);
                  return (
                    <td key={key} title={decision.message}>
                      <Verdict allowed={decision.allowed} compact />
                      <Reason reason={decision.reason} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="demo-note">
        Emma owns Acme but is only a viewer in Globex: switch the organization to see her rights follow the tenant.
      </p>
    </DemoFrame>
  );
}
