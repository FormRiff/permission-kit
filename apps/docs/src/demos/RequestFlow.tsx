import { createAuthorizer } from '@formriff/permission-kit/server';
import { useEffect, useState } from 'react';
import { basicPermissions } from './kits.js';
import { DemoFrame, Reason } from './ui.js';

interface FakeRequest {
  readonly session: string | null;
  readonly headers: Readonly<Record<string, string>>;
}

/** Your session store / database: the only trusted source of roles. */
const sessions: Readonly<Record<string, { id: string; roles: string[] }>> = {
  'session-admin': { id: 'u-admin', roles: ['admin'] },
  'session-viewer': { id: 'u-viewer', roles: ['viewer'] },
};

const authenticate = (request: FakeRequest) => (request.session ? (sessions[request.session] ?? null) : null);

const canDeleteUser = createAuthorizer(basicPermissions, 'users:delete', {
  subject: (request: FakeRequest) => authenticate(request),
});

const scenarios = {
  admin: { label: 'Admin session', request: { session: 'session-admin', headers: {} } },
  viewer: { label: 'Viewer session', request: { session: 'session-viewer', headers: {} } },
  forged: { label: 'Viewer + forged header', request: { session: 'session-viewer', headers: { 'X-Role': 'admin' } } },
  anonymous: { label: 'No session', request: { session: null, headers: {} } },
} as const satisfies Record<string, { label: string; request: FakeRequest }>;

type ScenarioKey = keyof typeof scenarios;
type Outcome = Awaited<ReturnType<typeof canDeleteUser>>;

export function RequestFlow() {
  const [key, setKey] = useState<ScenarioKey>('viewer');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [run, setRun] = useState(0);
  const scenario = scenarios[key];

  useEffect(() => {
    let active = true;
    setOutcome(null);
    void canDeleteUser(scenario.request).then((result) => {
      if (active) window.setTimeout(() => active && setOutcome(result), 350);
    });
    return () => {
      active = false;
    };
  }, [scenario, run]);

  const user = authenticate(scenario.request);
  const status = outcome?.status;
  const response =
    status === 'allowed'
      ? { code: '204 No Content', tone: 'allowed', body: '' }
      : status === 'unauthenticated'
        ? { code: '401 Unauthorized', tone: 'warning', body: '{ "error": "Unauthorized" }' }
        : status
          ? { code: '403 Forbidden', tone: 'denied', body: '{ "error": "Forbidden" }' }
          : null;

  return (
    <DemoFrame
      title="Server-side enforcement"
      description={
        <>
          <code>authorize(permissions, 'users:delete')</code> in front of <code>DELETE /users/42</code>
        </>
      }
    >
      <div className="chips" role="radiogroup" aria-label="Request">
        {(Object.keys(scenarios) as ScenarioKey[]).map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={option === key}
            className={`chip${option === key ? ' active' : ''}`}
            onClick={() => (option === key ? setRun((n) => n + 1) : setKey(option))}
          >
            {scenarios[option].label}
          </button>
        ))}
      </div>

      <ol className={`flow${outcome ? ' done' : ''}`} key={`${key}-${run}`}>
        <li className="flow-step lit">
          <span className="flow-index">1</span>
          <div>
            <strong>Incoming request</strong>
            <pre className="flow-request">
              {`DELETE /users/42\nCookie: session=${scenario.request.session ?? '(none)'}`}
              {Object.entries(scenario.request.headers).map(([name, value]) => `\n${name}: ${value}`)}
            </pre>
          </div>
        </li>
        <li className="flow-step lit">
          <span className="flow-index">2</span>
          <div>
            <strong>Authentication middleware</strong>
            <p>
              {user ? (
                <>
                  Session verified → <code>{`{ id: '${user.id}', roles: ['${user.roles.join("', '")}'] }`}</code> from your
                  session store.
                  {'X-Role' in scenario.request.headers && (
                    <>
                      {' '}
                      The <code>X-Role</code> header is <em>ignored</em>: roles never come from the client.
                    </>
                  )}
                </>
              ) : (
                <>No valid session → no subject.</>
              )}
            </p>
          </div>
        </li>
        <li className={`flow-step${outcome ? ' lit' : ' pending'}`}>
          <span className="flow-index">3</span>
          <div>
            <strong>permission-kit evaluates the policy</strong>
            <p>
              {!outcome && 'Evaluating…'}
              {outcome?.status === 'unauthenticated' && 'Skipped: there is nobody to authorize.'}
              {outcome && outcome.status !== 'unauthenticated' && (
                <>
                  <code>users:delete</code> →{' '}
                  <Reason reason={outcome.status === 'allowed' ? (outcome.decisions[0]?.reason ?? 'granted') : outcome.denial.reason} />{' '}
                  <span className="muted">
                    ({outcome.status === 'allowed' ? outcome.decisions[0]?.message : outcome.denial.message})
                  </span>
                </>
              )}
            </p>
          </div>
        </li>
        <li className={`flow-step result${response ? ` lit ${response.tone}` : ' pending'}`}>
          <span className="flow-index">4</span>
          <div>
            <strong>{status === 'allowed' ? 'Handler runs: access granted' : status ? 'Handler never runs: access denied' : 'Response'}</strong>
            {response && (
              <pre className="flow-response">
                {`HTTP/1.1 ${response.code}`}
                {response.body && `\n\n${response.body}`}
              </pre>
            )}
          </div>
        </li>
      </ol>
      <p className="demo-note">
        The response never contains the denial reason; log it on the server with <code>onDecision</code>.
      </p>
    </DemoFrame>
  );
}
