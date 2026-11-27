# Resource policies

Roles answer "may this user read patients at all?". Policies answer "may this user read this particular patient?". They add attribute-based access (ABAC), ownership and relationship checks on top of roles.

## A first policy

In a dietitian application, a dietitian may only read the patients assigned to them, in their own organization:

```ts [permissions.ts]
import { createPermissions, type PolicyContext } from '@formriff/permission-kit';

interface Dietitian {
  id: string;
  organizationId: string;
}

interface Patient {
  id: string;
  dietitianId: string;
  organizationId: string;
}

export const permissions = createPermissions({
  permissions: ['patients:read', 'patients:update'],
  roles: {
    dietitian: ['patients:read', 'patients:update'],
  },
  policies: {
    'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
      resource !== undefined &&
      resource.dietitianId === subject.id &&
      resource.organizationId === subject.organizationId,
  },
});
```

```ts
const access = permissions.for({ id: 'd-1', organizationId: 'org-1', roles: ['dietitian'] });

access.can('patients:read', { resource: { id: 'p-1', dietitianId: 'd-1', organizationId: 'org-1' } }); // true
access.can('patients:read', { resource: { id: 'p-2', dietitianId: 'd-9', organizationId: 'org-1' } }); // false (policy_denied)
```

## How policies run

A policy is the last step of a check. It runs only when everything before it allowed the request: the permission is declared, not explicitly denied, granted by a role or direct permission, covered by the user's features, and the resource belongs to the active tenant.

- **Only a literal `true` allows.** `false`, `undefined`, `1` or a truthy object deny with `policy_denied`.
- **A policy that throws denies** with `policy_error`; the error is available on `decision.error` for logging.
- **Anonymous users never reach a policy.** Without a subject the check is denied with `no_subject`.
- A policy **always** runs when it is defined, also when the check has no resource.

## Checks without a resource

Menus and list pages often ask "may this user read patients at all?" without a specific patient. The policy then receives `resource: undefined`, and you decide what that means:

```ts
policies: {
  // Show the "Patients" menu item to every dietitian; check each patient individually.
  'patients:read': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
    resource === undefined || resource.dietitianId === subject.id,

  // Never allow an update without knowing which patient it is.
  'patients:update': ({ subject, resource }: PolicyContext<Dietitian, Patient>) =>
    resource !== undefined && resource.dietitianId === subject.id,
},
```

> [!TIP]
> Start every policy with `resource === undefined ||` (show the action) or `resource !== undefined &&` (require a resource), so the choice is explicit and reviewable.

## The policy context

| Field | Contents |
| --- | --- |
| `subject` | The user, including any extra attributes you passed to `for()` |
| `resource` | The `resource` option of the check, or `undefined` |
| `context` | The `context` option: environment attributes such as time or IP address |
| `tenant` | The active organization, if any |
| `permission` | The permission being checked |
| `roles` | The user's effective roles (assigned, per organization and inherited) |
| `outranks(role \| roles)` | Whether the user ranks above a role, see [Admin hierarchy](/authorization/admin-hierarchy) |

Environment attributes make time- or location-based rules possible:

```ts
policies: {
  // Only during office hours. A missing or invalid `now` denies.
  'payouts:approve': ({ context }: PolicyContext<User, Payout>) =>
    context.now instanceof Date && context.now.getUTCHours() >= 8 && context.now.getUTCHours() < 18,
},

access.can('payouts:approve', { resource: payout, context: { now: new Date() } });
```

## Typed resources

Annotating a policy with `PolicyContext<Subject, Resource>` types the rest of your code:

- `access.can('patients:read', { resource })` only accepts a `Patient`;
- `permissions.for(user)` requires a user with the attributes the policy reads (here `organizationId`);
- with `canAll` and `canAny`, the resource must satisfy the policy of every listed permission.

## Async policies and relationships

Relationship-based access (ReBAC), such as "members of the project may edit its documents", often needs a lookup. Policies may return a promise:

```ts
policies: {
  'documents:edit': async ({ subject, resource }: PolicyContext<User, Document>) =>
    resource !== undefined && (await projects.isMember(resource.projectId, subject.id)),
},
```

```ts
await access.check('documents:edit', { resource: document }); // Decision
await access.enforce('documents:edit', { resource: document }); // throws ForbiddenError when denied
```

Synchronous APIs (`can`, `<Can>`, `v-can`, route guards) deny async policies with the reason `async_policy`. The server adapters always await them.

## Trusted resources

On the server, a policy is only as good as the resource it receives. Load resources from your database, scoped to the active organization, never from the request body:

```ts
authorize(permissions, 'patients:read', {
  resource: (req) => db.patients.findOne({ id: req.params.id, organizationId: req.params.org }),
});
```

If the client could send `{ dietitianId: 'me' }` along with the patient, every ownership check would pass.
