import type { Decision } from '@formriff/permission-kit';
import { useMemo, useState } from 'react';
import {
  member,
  members,
  orgFeatures,
  orgPermissionList,
  orgPermissions,
  orgPolicies,
  personas,
  subjectFor,
  type OrgPermission,
} from './kits.js';
import { DemoFrame, Field, Reason, Segmented, Verdict } from './ui.js';

const UNDECLARED = 'invoices:approve';

type StepStatus = 'pass' | 'fail' | 'skip' | 'bypass' | 'idle';

const steps = [
  { label: 'Declared permission', fails: ['unknown_permission'] },
  { label: 'Explicit deny', fails: ['explicit_deny'] },
  { label: 'Role or direct grant', fails: ['no_grant'] },
  { label: 'Feature entitlement', fails: ['missing_feature'] },
  { label: 'Tenant scope', fails: ['tenant_mismatch'] },
  { label: 'Resource policy', fails: ['no_subject', 'policy_denied', 'policy_error', 'async_policy'] },
] as const;

const statusText: Record<StepStatus, string> = {
  pass: 'passed',
  fail: 'denied here',
  skip: 'not applicable',
  bypass: 'bypassed (super admin)',
  idle: 'not reached',
};

const matchesRule = (rule: string, permission: string) =>
  rule === '*' || rule === permission || (rule.endsWith(':*') && permission.startsWith(rule.slice(0, -1)));

function stepStatuses(decision: Decision, permission: string, hasResource: boolean): StepStatus[] {
  const featureGated = Object.values<readonly string[]>(orgFeatures).some((rules) =>
    rules.some((rule) => matchesRule(rule, permission)),
  );
  const applicable = [true, true, true, featureGated, hasResource, Object.hasOwn(orgPolicies, permission)];
  if (decision.reason === 'super_admin') {
    return steps.map((_, index) => (index < 2 ? 'pass' : applicable[index] ? 'bypass' : 'skip'));
  }
  const failed = steps.findIndex((step) => (step.fails as readonly string[]).includes(decision.reason));
  return steps.map((_, index) => {
    if (failed >= 0 && index > failed) return 'idle';
    if (index === failed) return 'fail';
    return applicable[index] ? 'pass' : 'skip';
  });
}

export function DecisionExplorer() {
  const [personaKey, setPersonaKey] = useState('alex');
  const [tenant, setTenant] = useState<'acme' | 'globex'>('acme');
  const [pro, setPro] = useState(true);
  const [permission, setPermission] = useState<string>('members:remove');
  const [resourceId, setResourceId] = useState('ruben');

  const persona = personas.find((candidate) => candidate.key === personaKey) ?? personas[0]!;
  const resource = resourceId ? member(resourceId) : undefined;

  const decision = useMemo(() => {
    const access = orgPermissions.for(subjectFor(persona, pro), { tenant });
    return access.explain(permission as OrgPermission, (resource ? { resource } : undefined) as never);
  }, [persona, pro, tenant, permission, resource]);

  const statuses = stepStatuses(decision, permission, resource !== undefined);
  const call = `permissions.for(${persona.subject ? persona.key : 'null'}, { tenant: '${tenant}' })\n  .explain('${permission}'${resource ? `, { resource: ${resource.id} }` : ''})`;
  const shown = {
    allowed: decision.allowed,
    permission: decision.permission,
    reason: decision.reason,
    message: decision.message,
    ...(decision.rule ? { rule: decision.rule } : {}),
    ...(decision.subjectId !== undefined ? { subjectId: decision.subjectId } : {}),
    ...(decision.tenant !== undefined ? { tenant: decision.tenant } : {}),
  };

  return (
    <DemoFrame
      title="Decision explorer"
      description="Pick a user, a permission and a resource, and follow the evaluation step by step."
    >
      <div className="explorer-controls">
        <Field label="User">
          <select value={personaKey} onChange={(e) => setPersonaKey(e.target.value)}>
            {personas.map((candidate) => (
              <option key={candidate.key} value={candidate.key}>
                {candidate.name} — {candidate.label}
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
            labels={{ acme: 'Acme', globex: 'Globex' }}
          />
        </Field>
        <Field label="Plan">
          <Segmented
            label="Plan"
            options={['free', 'pro'] as const}
            value={pro ? 'pro' : 'free'}
            onChange={(value) => setPro(value === 'pro')}
            labels={{ free: 'Free', pro: 'Pro' }}
          />
        </Field>
        <Field label="Permission">
          <select value={permission} onChange={(e) => setPermission(e.target.value)}>
            {orgPermissionList.map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate}
              </option>
            ))}
            <option value={UNDECLARED}>{UNDECLARED} (not declared)</option>
          </select>
        </Field>
        <Field label="Resource">
          <select value={resourceId} onChange={(e) => setResourceId(e.target.value)}>
            <option value="">No resource</option>
            {members.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                Member {candidate.name} ({candidate.role}, {candidate.organizationId === 'acme' ? 'Acme' : 'Globex'})
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="explorer-output">
        <ol className="pipeline">
          {steps.map((step, index) => (
            <li key={step.label} className={`pipeline-step ${statuses[index]}`}>
              <span className="pipeline-dot" aria-hidden="true">
                {statuses[index] === 'pass' ? '✓' : statuses[index] === 'fail' ? '✕' : statuses[index] === 'bypass' ? '↷' : index + 1}
              </span>
              <span className="pipeline-label">{step.label}</span>
              <span className="pipeline-status">{statusText[statuses[index] ?? 'idle']}</span>
            </li>
          ))}
          <li className={`pipeline-step result ${decision.allowed ? 'pass' : 'fail'}`}>
            <span className="pipeline-dot" aria-hidden="true">
              {decision.allowed ? '✓' : '✕'}
            </span>
            <span className="pipeline-label">Decision</span>
            <span className="pipeline-status">
              <Verdict allowed={decision.allowed} /> <Reason reason={decision.reason} />
            </span>
          </li>
        </ol>
        <div className="explorer-code">
          <pre className="mini-code">{call}</pre>
          <pre className="mini-code json">{JSON.stringify(shown, null, 2)}</pre>
        </div>
      </div>
      <p className="demo-note">
        Configuration: <a href="/authorization/admin-hierarchy#the-configuration">the admin hierarchy example</a>. Emma
        is the owner of Acme and only a viewer in Globex; Nina is a platform super admin.
      </p>
    </DemoFrame>
  );
}
