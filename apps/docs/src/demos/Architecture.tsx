export function Architecture() {
  return (
    <figure className="diagram architecture" aria-label="permission-kit architecture">
      <div className="arch-box arch-app">
        <span className="arch-kicker">Your application</span>
        <strong>permissions.ts</strong>
        <span className="arch-chips">
          <span>Roles</span>
          <span>Permissions</span>
          <span>Policies</span>
          <span>Features</span>
          <span>Tenancy</span>
        </span>
      </div>
      <div className="arch-arrow" aria-hidden="true" />
      <div className="arch-box arch-core">
        <span className="arch-kicker">import … from '@formriff/permission-kit'</span>
        <strong>Core engine — zero dependencies</strong>
        <span className="arch-chips">
          <span>Role resolution</span>
          <span>Inheritance</span>
          <span>Permission evaluation</span>
          <span>Policy engine</span>
          <span>Feature access</span>
          <span>Access decisions</span>
        </span>
      </div>
      <div className="arch-split" aria-hidden="true">
        <div className="arch-arrow" />
        <div className="arch-arrow" />
      </div>
      <div className="arch-columns">
        <div className="arch-box arch-frontend">
          <span className="arch-kicker">Frontend adapters</span>
          <span className="arch-chips">
            <span>React</span>
            <span>Vue</span>
            <span>Angular</span>
            <span>Svelte · Solid · Lit</span>
          </span>
          <span className="arch-role">
            <strong>User experience</strong> — route guards, component visibility, navigation
          </span>
        </div>
        <div className="arch-box arch-backend">
          <span className="arch-kicker">Server adapters</span>
          <span className="arch-chips">
            <span>Express</span>
            <span>Fastify</span>
            <span>Koa</span>
            <span>Hono</span>
            <span>NestJS</span>
            <span>Next.js / fetch</span>
          </span>
          <span className="arch-role">
            <strong>Security boundary</strong> — API authorization, resource ownership, policy enforcement
          </span>
        </div>
      </div>
    </figure>
  );
}
