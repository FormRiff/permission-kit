import { useMemo, useState } from 'react';
import { basicPermissions, basicRoles, type BasicRole } from './kits.js';
import { Segmented } from './ui.js';

const features = [
  {
    icon: '⌨️',
    title: 'Type-safe by inference',
    text: 'Permission, role and feature names are inferred from your configuration: autocomplete everywhere, typos are compile errors.',
    href: '/reference/typescript',
  },
  {
    icon: '🧩',
    title: 'Framework-agnostic',
    text: 'A zero-dependency core with native adapters for React, Vue, Angular, Next.js, Express, Fastify, Koa, Hono and NestJS.',
    href: '/guide/introduction#one-package-every-framework',
  },
  {
    icon: '🛡️',
    title: 'Fail-closed by design',
    text: 'Default deny, explicit denies always win, and malformed or unknown input never widens access.',
    href: '/reference/security',
  },
  {
    icon: '🧭',
    title: 'Beyond RBAC',
    text: 'Resource policies (ABAC, ownership), multi-tenancy, feature entitlements, super admins and admin hierarchies.',
    href: '/authorization/policies',
  },
  {
    icon: '🔁',
    title: 'Backend → frontend',
    text: 'Send a versioned access snapshot from your API and render it with the same permissions.ts.',
    href: '/authorization/snapshots',
  },
  {
    icon: '🔍',
    title: 'Explainable decisions',
    text: 'Every decision carries a reason and a message. Observe them all with onDecision for audit logs.',
    href: '/authorization/decision-logging',
  },
] as const;

export function Hero() {
  const [role, setRole] = useState<BasicRole>('manager');
  const access = useMemo(() => basicPermissions.for({ id: 'user-123', roles: [role] }), [role]);
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void navigator.clipboard.writeText('pnpm add @formriff/permission-kit').then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="hero-wrap">
      <div className="hero">
        <div className="hero-text">
          <p className="eyebrow">MIT · TypeScript · zero runtime dependencies</p>
          <h1 className="hero-title">
            Authorization, <span className="gradient-text">simplified.</span>
          </h1>
          <p className="hero-lead">
            A lightweight, type-safe, framework-agnostic authorization toolkit. Define roles, permissions and policies once
            — enforce them everywhere: React, Vue, Angular, Next.js and any Node.js server.
          </p>
          <div className="hero-actions">
            <a className="button primary" href="/guide/getting-started">
              Get started →
            </a>
            <a className="button" href="/guide/introduction">
              Why permission-kit?
            </a>
          </div>
          <button type="button" className="install" onClick={copy} aria-label="Copy install command">
            <span className="prompt">$</span> pnpm add @formriff/permission-kit
            <span className="install-copy">{copied ? 'Copied!' : 'Copy'}</span>
          </button>
        </div>

        <div className="hero-card">
          <div className="window-bar">
            <span className="dot" />
            <span className="dot" />
            <span className="dot" />
            <code>permissions.for(user)</code>
          </div>
          <div className="hero-card-body">
            <p className="hero-card-label">Signed in as</p>
            <Segmented label="Role" options={basicRoles} value={role} onChange={setRole} />
            <ul className="hero-checks">
              {basicPermissions.permissions.map((permission) => {
                const allowed = access.can(permission);
                return (
                  <li key={permission} className={allowed ? 'allowed' : 'denied'}>
                    <code>
                      access.can(<span className="string">'{permission}'</span>)
                    </code>
                    <span className="hero-result">{allowed ? 'true' : 'false'}</span>
                  </li>
                );
              })}
            </ul>
            <p className="hero-card-foot">The real engine, running in your browser.</p>
          </div>
        </div>
      </div>

      <div className="features">
        {features.map((feature) => (
          <a key={feature.title} className="feature" href={feature.href}>
            <span className="feature-icon" aria-hidden="true">
              {feature.icon}
            </span>
            <span className="feature-title">{feature.title}</span>
            <span className="feature-text">{feature.text}</span>
          </a>
        ))}
      </div>
    </div>
  );
}
