# Express

`@formriff/permission-kit/express` provides an `authorize()` middleware for Express 4 and 5. It has no dependency on Express itself.

## Protect a route

```ts [routes/users.ts]
import { Router } from 'express';
import { authorize } from '@formriff/permission-kit/express';
import { permissions } from '../permissions';

export const router = Router();

router.delete('/users/:id', authenticate, authorize(permissions, 'users:delete'), deleteUser);
```

`authenticate` is your own middleware (Passport, express-session, a JWT check, …). It must set `req.user` to the user with their roles. Use `subject` when the user lives elsewhere:

```ts
authorize(permissions, 'users:delete', { subject: (req) => req.session.user });
```

## Resources and organizations

```ts
import { authorize, getAuthorization } from '@formriff/permission-kit/express';

router.get(
  '/orgs/:org/patients/:id',
  authenticate,
  authorize(permissions, 'patients:read', {
    tenant: (req) => req.params.org,
    resource: (req) => db.patients.findOne({ id: req.params.id, organizationId: req.params.org }),
  }),
  (req, res) => {
    const { resource, access } = getAuthorization(res)!;
    res.json({ patient: resource, canEdit: access.can('patients:update', { resource }) });
  },
);
```

`getAuthorization(res)` returns the `{ access, resource, decisions }` of the request, so the handler reuses the loaded resource instead of querying again.

If each organization has its own database, see [Database per tenant](/authorization/multi-tenancy#database-per-tenant) for membership verification and database routing.

## Several permissions

```ts
authorize(permissions, ['reports:read', 'reports:export']); // all of them
authorize(permissions, ['reports:read', 'audit:read'], { mode: 'any' }); // at least one
```

## Custom responses

```ts
authorize(permissions, 'settings:manage', {
  onUnauthenticated: (req, res) => res.redirect('/login'),
  onDenied: (req, res, next, decisions) => {
    logger.warn({ user: req.user?.id, reasons: decisions.map((decision) => decision.reason) });
    res.status(403).render('forbidden');
  },
});
```

Calling `next()` without an error from `onDenied` or `onUnauthenticated` forwards a `ForbiddenError` (403) or `UnauthenticatedError` (401) to your error handler. It never continues to the route.

## Error handling

- Errors from resolvers and handlers go to `next(err)`, and `next` is called at most once.
- If a response was already started, the error (with its `status`) goes to `next` instead of writing a second response.
- `ForbiddenError` and `UnauthenticatedError` carry `status` and `statusCode`, so most error handlers map them correctly.

## Inside a handler

For checks that depend on the request body, use the access object directly:

```ts
router.patch('/users/:id', authenticate, async (req, res, next) => {
  try {
    const access = permissions.for(req.user);
    if ('role' in req.body) await access.enforce('users:manage-roles'); // throws ForbiddenError (403)
    res.json(await users.update(req.params.id, req.body));
  } catch (error) {
    next(error);
  }
});
```
