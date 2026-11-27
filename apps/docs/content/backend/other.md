# Other servers

tRPC, GraphQL resolvers, WebSockets, queue workers and CLI tools use `@formriff/permission-kit/server`, the same pipeline every adapter is built on.

## `createAuthorizer`

```ts
import { assertAuthorized, createAuthorizer } from '@formriff/permission-kit/server';

const canReadPatient = createAuthorizer(permissions, 'patients:read', {
  subject: (ctx: Context, id: string) => ctx.user,
  resource: (ctx, id) => ctx.db.patient.find(id),
  tenant: (ctx) => ctx.organizationId,
});

const outcome = await canReadPatient(ctx, input.id);
```

The arguments of the authorizer are the arguments of `subject`. The outcome is one of:

| `status` | Meaning | Also contains |
| --- | --- | --- |
| `'allowed'` | Granted | `access`, `resource`, `decisions` |
| `'denied'` | A permission was denied | `denial` (the deciding decision), `access`, `decisions` |
| `'not_found'` | The resource loader returned nothing | `denial` with reason `resource_not_found` |
| `'unauthenticated'` | No subject | |

`assertAuthorized(outcome)` throws `UnauthenticatedError` (401) or `ForbiddenError` (403) unless the outcome is allowed, and narrows its type:

```ts
assertAuthorized(outcome);
return outcome.resource; // typed as the policy's resource
```

## tRPC

```ts
import { TRPCError } from '@trpc/server';

export const patientRouter = router({
  get: protectedProcedure.input(z.string()).query(async ({ ctx, input }) => {
    const outcome = await canReadPatient(ctx, input);
    if (outcome.status === 'unauthenticated') throw new TRPCError({ code: 'UNAUTHORIZED' });
    if (outcome.status !== 'allowed') throw new TRPCError({ code: 'FORBIDDEN' });
    return outcome.resource;
  }),
});
```

## GraphQL resolvers

```ts
const resolvers = {
  Mutation: {
    deleteUser: async (_parent, { id }, ctx) => {
      await permissions.for(ctx.user).enforce('users:delete'); // throws ForbiddenError (403)
      return users.delete(id);
    },
  },
};
```

## Server functions

`authorizeAction` wraps any function: Remix and React Router actions, TanStack Start server functions, SvelteKit form actions or RPC handlers:

```ts
import { authorizeAction } from '@formriff/permission-kit/server';

export const deletePatient = authorizeAction(
  permissions,
  'patients:delete',
  async ({ resource }, id: string) => db.patient.delete(resource!.id),
  { subject: () => getCurrentUser(), resource: (id) => db.patient.find(id) },
);
```

## Queue workers and scripts

Background jobs act on behalf of someone. Check the permissions of the user who created the job, loaded fresh from the database, not the payload:

```ts
worker.process('export-report', async (job) => {
  const user = await users.loadWithRoles(job.data.requestedBy);
  await permissions.for(user, { tenant: job.data.organizationId }).enforce('reports:export');
  await exportReport(job.data.reportId);
});
```

## Errors

| Error | `status` | Thrown by |
| --- | --- | --- |
| `UnauthenticatedError` | 401 | `assertAuthorized`, `authorizeAction` |
| `ForbiddenError` | 403 | `enforce`, `assertAuthorized`, `authorizeAction`; `error.decision` holds the decision |
| `ConfigurationError` | | `createPermissions` with an invalid configuration |
| `PermissionKitError` | | Base class of all of the above |

All errors are exported from `@formriff/permission-kit`; `ForbiddenError` and `UnauthenticatedError` are also exported from `@formriff/permission-kit/server`, `/next` and `/fetch`. Both carry `status`, `statusCode` and `expose: true`, so most error handlers map them correctly. Their messages name the permission but never the denial reason.
