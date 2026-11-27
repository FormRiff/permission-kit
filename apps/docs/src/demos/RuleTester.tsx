import { createPermissions } from '@formriff/permission-kit';
import { useMemo, useState } from 'react';
import { DemoFrame, Reason, Verdict } from './ui.js';

const PERMISSIONS = ['users:read', 'users:create', 'users:delete', 'reports:read', 'reports:export', 'settings:manage'];

interface RoleRow {
  readonly name: string;
  readonly rules: string;
  readonly inherits: string;
  readonly assigned: boolean;
}

const presets: Readonly<Record<string, { label: string; roles: readonly RoleRow[] }>> = {
  basic: {
    label: 'Basic roles',
    roles: [
      { name: 'admin', rules: '*', inherits: '', assigned: false },
      { name: 'manager', rules: 'users:read, users:create, reports:*', inherits: '', assigned: true },
      { name: 'viewer', rules: 'users:read, reports:read', inherits: '', assigned: false },
    ],
  },
  deny: {
    label: 'Wildcards & denies',
    roles: [
      { name: 'admin', rules: '*, !settings:manage', inherits: '', assigned: false },
      { name: 'support', rules: 'users:*, !users:delete', inherits: '', assigned: true },
      { name: 'auditor', rules: 'reports:*', inherits: '', assigned: true },
    ],
  },
  inheritance: {
    label: 'Inheritance',
    roles: [
      { name: 'viewer', rules: 'users:read, reports:read', inherits: '', assigned: false },
      { name: 'manager', rules: 'users:create, reports:export', inherits: 'viewer', assigned: true },
      { name: 'admin', rules: 'users:delete, settings:manage', inherits: 'manager', assigned: false },
    ],
  },
  broken: {
    label: 'A typo',
    roles: [
      { name: 'manager', rules: 'users:read, users:raed', inherits: '', assigned: true },
      { name: 'viewer', rules: 'reports:read', inherits: 'guest', assigned: false },
    ],
  },
};

const list = (value: string) => value.split(/[\s,]+/).filter(Boolean);

function configCode(rows: readonly RoleRow[]): string {
  const roles = rows.map((row) => {
    const rules = list(row.rules).map((rule) => `'${rule}'`).join(', ');
    const inherits = list(row.inherits).map((role) => `'${role}'`).join(', ');
    const key = /^[A-Za-z_$][\w$]*$/.test(row.name) ? row.name : `'${row.name}'`;
    return inherits
      ? `    ${key}: { inherits: [${inherits}], permissions: [${rules}] },`
      : `    ${key}: [${rules}],`;
  });
  return `createPermissions({\n  permissions: [${PERMISSIONS.map((p) => `'${p}'`).join(', ')}],\n  roles: {\n${roles.join('\n')}\n  },\n});`;
}

export function RuleTester() {
  const [preset, setPreset] = useState('deny');
  const [rows, setRows] = useState<readonly RoleRow[]>(presets.deny?.roles ?? []);

  const result = useMemo(() => {
    const names = rows.map((row) => row.name.trim());
    if (names.some((name) => !name)) return { error: 'Every role needs a name.' } as const;
    if (new Set(names).size !== names.length) return { error: 'Role names must be unique.' } as const;
    try {
      const kit = createPermissions({
        permissions: PERMISSIONS,
        roles: Object.fromEntries(
          rows.map((row) => {
            const inherits = list(row.inherits);
            return [row.name.trim(), inherits.length > 0 ? { inherits, permissions: list(row.rules) } : list(row.rules)];
          }),
        ),
      });
      const assigned = rows.filter((row) => row.assigned).map((row) => row.name.trim());
      const matrix = [
        ...rows.map((row) => ({ label: row.name.trim(), access: kit.for({ id: 'demo', roles: [row.name.trim()] }), user: false })),
        { label: `user with [${assigned.join(', ')}]`, access: kit.for({ id: 'demo', roles: assigned }), user: true },
      ];
      return { matrix } as const;
    } catch (error) {
      return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) } as const;
    }
  }, [rows]);

  const update = (index: number, patch: Partial<RoleRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  return (
    <DemoFrame
      title="Rule tester"
      description="Edit the rules (comma-separated) and see what every role, and a user holding several roles, can do."
    >
      <div className="chips" role="radiogroup" aria-label="Preset">
        {Object.entries(presets).map(([key, value]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={key === preset}
            className={`chip${key === preset ? ' active' : ''}`}
            onClick={() => {
              setPreset(key);
              setRows(value.roles);
            }}
          >
            {value.label}
          </button>
        ))}
      </div>

      <div className="rule-rows">
        <div className="rule-row rule-head" aria-hidden="true">
          <span>Role</span>
          <span>Rules</span>
          <span>Inherits</span>
          <span>User has it</span>
        </div>
        {rows.map((row, index) => (
          <div className="rule-row" key={index}>
            <input aria-label="Role name" value={row.name} onChange={(e) => update(index, { name: e.target.value })} />
            <input
              aria-label={`Rules of ${row.name}`}
              value={row.rules}
              spellCheck={false}
              onChange={(e) => update(index, { rules: e.target.value })}
            />
            <input
              aria-label={`Roles ${row.name} inherits`}
              value={row.inherits}
              placeholder="—"
              spellCheck={false}
              onChange={(e) => update(index, { inherits: e.target.value })}
            />
            <input
              type="checkbox"
              aria-label={`Assign ${row.name} to the user`}
              checked={row.assigned}
              onChange={(e) => update(index, { assigned: e.target.checked })}
            />
          </div>
        ))}
      </div>

      {'error' in result ? (
        <p className="demo-error" role="alert">
          {result.error}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="matrix">
            <thead>
              <tr>
                <th />
                {PERMISSIONS.map((permission) => (
                  <th key={permission}>
                    <code>{permission}</code>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.matrix.map((entry) => (
                <tr key={entry.label} className={entry.user ? 'matrix-user' : ''}>
                  <th scope="row">{entry.label}</th>
                  {PERMISSIONS.map((permission) => {
                    const decision = entry.access.explain(permission);
                    return (
                      <td key={permission} title={decision.message}>
                        <Verdict allowed={decision.allowed} compact />
                        {decision.reason === 'explicit_deny' && <Reason reason="explicit_deny" />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <details className="demo-details">
        <summary>Show the configuration</summary>
        <pre className="mini-code">{configCode(rows)}</pre>
      </details>
      <p className="demo-note">Hover a cell for the decision message. Denies win across every assigned role.</p>
    </DemoFrame>
  );
}
