import { useMemo, useState } from 'react';
import { orgPermissionList, orgPermissions, personas } from './kits.js';
import { DemoFrame, Field, Segmented, Verdict } from './ui.js';

/** What your database knows about each user. Never sent to the browser as-is. */
const records: Record<string, Record<string, unknown>> = {
  nina: { id: 'nina', email: 'nina@platform.io', passwordHash: '$argon2id$v=19$…', roles: ['platformAdmin'], locale: 'en-GB' },
  emma: {
    id: 'emma',
    email: 'emma@acme.com',
    passwordHash: '$argon2id$v=19$…',
    tenantRoles: { acme: ['owner'], globex: ['viewer'] },
    locale: 'nl-NL',
  },
  alex: { id: 'alex', email: 'alex@acme.com', passwordHash: '$argon2id$v=19$…', tenantRoles: { acme: ['admin'] }, locale: 'en-US' },
  daniel: { id: 'daniel', email: 'daniel@acme.com', passwordHash: '$argon2id$v=19$…', tenantRoles: { acme: ['viewer'] }, locale: 'de-DE' },
};

const plans: Record<'acme' | 'globex', string[]> = { acme: ['pro'], globex: [] };

export function Snapshot() {
  const [personaKey, setPersonaKey] = useState('emma');
  const [tenant, setTenant] = useState<'acme' | 'globex'>('acme');
  const [withLocale, setWithLocale] = useState(false);

  const record = records[personaKey]!;
  const { snapshot, json, rows } = useMemo(() => {
    // Server: load the user, add the organization's plan, resolve access, serialize it.
    const subject = { ...record, features: plans[tenant] } as { id: string; features: string[] };
    const server = orgPermissions.for(subject, { tenant });
    const snapshot = server.toSnapshot(withLocale ? { attributes: ['locale'] } : undefined);
    const json = JSON.stringify(snapshot, null, 2);
    // Browser: parse the response and resolve access again with the same configuration.
    const client = orgPermissions.fromSnapshot(JSON.parse(json));
    const rows = orgPermissionList.map((permission) => ({
      permission,
      server: server.can(permission),
      client: client.can(permission),
    }));
    return { snapshot, json, rows };
  }, [record, tenant, withLocale]);

  const { passwordHash: _hidden, ...visibleRecord } = record;
  const agree = rows.every((row) => row.server === row.client);

  return (
    <DemoFrame
      title="Access snapshot"
      description="The server resolves access from the database and sends a minimal JSON snapshot; the browser renders from it."
    >
      <div className="explorer-controls">
        <Field label="User">
          <select value={personaKey} onChange={(e) => setPersonaKey(e.target.value)}>
            {personas
              .filter((persona) => persona.key in records)
              .map((persona) => (
                <option key={persona.key} value={persona.key}>
                  {persona.name} — {persona.label}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Active organization">
          <Segmented
            label="Active organization"
            options={['acme', 'globex'] as const}
            value={tenant}
            onChange={setTenant}
            labels={{ acme: 'Acme (Pro)', globex: 'Globex (Free)' }}
          />
        </Field>
        <Field label="Extra attributes">
          <label className="checkbox">
            <input type="checkbox" checked={withLocale} onChange={(e) => setWithLocale(e.target.checked)} />
            <code>attributes: ['locale']</code>
          </label>
        </Field>
      </div>

      <div className="snapshot-columns">
        <div>
          <p className="column-title">
            <span className="step-badge">1</span> Database (server only)
          </p>
          <pre className="mini-code json">{JSON.stringify({ ...visibleRecord, passwordHash: '…' }, null, 2)}</pre>
        </div>
        <div>
          <p className="column-title">
            <span className="step-badge">2</span> <code>GET /api/me/access</code> → <code>access.toSnapshot()</code>
          </p>
          <pre className="mini-code json">{json}</pre>
        </div>
        <div>
          <p className="column-title">
            <span className="step-badge">3</span> Browser: <code>permissions.fromSnapshot()</code>
          </p>
          <ul className="snapshot-checks">
            {rows.map((row) => (
              <li key={row.permission}>
                <code>{row.permission}</code>
                <Verdict allowed={row.client} compact />
              </li>
            ))}
          </ul>
          <p className={`agreement ${agree ? 'ok' : 'bad'}`}>
            {agree ? '✓ Client and server agree on every permission' : '✕ Client and server disagree'}
          </p>
        </div>
      </div>
      <p className="demo-note">
        No email or password hash, only the roles of the active organization ({snapshot.tenant ?? 'none'}). The server
        never trusts a snapshot: it always resolves access from its own database.
      </p>
    </DemoFrame>
  );
}
