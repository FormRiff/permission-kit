# Introduction

permission-kit is an authorization library you install instead of rebuilding a permission system in every application. Your application defines its own roles, permissions and policies; permission-kit makes the decisions.

## Why permission-kit

Most applications start with `if (user.role === 'admin')` and end up with hundreds of those checks spread over components, routes and API handlers. They drift apart: the button is hidden but the endpoint still accepts the request, or a new role is added in one place and forgotten in another.

permission-kit replaces those checks with one declarative configuration and one question, asked everywhere in the same way:

```ts
access.can('reports:export');
```

- **Your vocabulary.** You choose every permission, role, feature and admin level: `patients:read`, `dietitian`, `systeembeheerder`. The package hardcodes none of them.
- **Typed from your configuration.** Names are inferred, so you get autocomplete and a compile error for `'users:raed'`.
- **Same answer on both sides.** The frontend uses the configuration to hide what users cannot do; the backend uses the same file to refuse it.

## Principles

| Principle | What it means in practice |
| --- | --- |
| Zero runtime dependencies | The core is plain TypeScript. Framework packages are optional peer dependencies. |
| TypeScript-first | Permission, role and feature names are inferred; policies type their resources. |
| Fail closed | Default deny, explicit denies always win, and unknown or malformed input never widens access. |
| Framework independent | The core runs in browsers, Node.js, Bun, Deno and edge runtimes. |
| No external services | No policy server, no database, no cloud account. Decisions are local function calls. |
| Explainable | Every decision has a `reason` and a `message`, and can be observed for audit logs. |

## One package, every framework

You install a single package. Each framework gets its own entry point, and you only import the one you use:

| Framework | Import | What you get |
| --- | --- | --- |
| Any JavaScript runtime | `@formriff/permission-kit` | `permissions.for(user)`, `createAccessStore()` for Svelte, Solid, Lit and vanilla JS |
| React 18+ (Next.js, Remix, React Native) | `@formriff/permission-kit/react` | `<PermissionProvider>`, `usePermissions()`, `<Can>`, `<PermissionGuard>` |
| Vue 3.3+ (Nuxt) | `@formriff/permission-kit/vue` | Plugin, composables, `<Can>`, `v-can`, a vue-router guard |
| Angular 17+ | `@formriff/permission-kit/angular` | `providePermissions()`, signal-based helpers, functional route guards |
| Next.js | `@formriff/permission-kit/next` | Route handlers, server actions, middleware path rules |
| Web-standard servers | `@formriff/permission-kit/fetch` | `withAuthorization()` for `Request → Response` handlers |
| Express, Fastify, Koa, Hono | `@formriff/permission-kit/express` and friends | `authorize()` middleware |
| NestJS | `@formriff/permission-kit/nest` | Guards and `@RequirePermissions()` decorators |
| tRPC, GraphQL, queues | `@formriff/permission-kit/server` | `createAuthorizer()`, `authorizeAction()`, `assertAuthorized()` |

The server adapters are typed structurally and import nothing from their framework, so they add no dependencies either.

> [!IMPORTANT]
> Frontend checks are for user experience, not a security boundary. Anyone can change the JavaScript in their browser. Always enforce authorization on the server with a trusted, authenticated identity.

## Architecture

<div data-demo="architecture"></div>

The core resolves roles (including inheritance and per-organization roles), evaluates rules, runs resource policies, checks feature entitlements and tenant scope, and returns a decision. Adapters only translate that into components, hooks, guards and middleware.

## Authorization models

permission-kit is not limited to roles. The same configuration combines several models:

| Model | Description | How |
| --- | --- | --- |
| RBAC | Access based on assigned roles | `roles`, [role inheritance](/guide/core-concepts#role-inheritance) |
| PBAC | Access based on explicitly assigned permissions | Direct `permissions` on the subject |
| ABAC | Access based on user, resource and environment attributes | [Resource policies](/authorization/policies) |
| ReBAC | Access based on relationships between users and resources | [Async policies](/authorization/policies#async-policies-and-relationships) that look up relationships |
| Feature access | Access based on subscription or product entitlements | [Feature entitlements](/authorization/features) |
| Multi-tenancy | Access scoped to one organization | [Tenancy](/authorization/multi-tenancy) and [admin hierarchies](/authorization/admin-hierarchy) |

## When to use something else

permission-kit is designed for applications that want authorization inside their own codebase, typed end-to-end and shared between frontend and backend. Consider an alternative when:

- you want authorization as a **separate service** with its own policy language and deployment (for example Cerbos or Oso Cloud);
- you need the **same policy model across many programming languages** (for example Casbin);
- you already use an isomorphic library such as CASL and are happy with it.

## What it deliberately leaves out

To stay small and reusable, permission-kit does **not** include:

- authentication and login;
- token issuance or session management;
- database access;
- mandatory external services or cloud infrastructure;
- UI styling.

It works with any identity provider, authentication library and database: you give it a user, it gives you a decision.
