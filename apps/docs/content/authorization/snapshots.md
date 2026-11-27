# Access snapshots

When your backend owns the user's roles, it can send the frontend a small JSON snapshot of the user's access. The frontend renders from it with the same `permissions.ts`, so both sides agree without duplicating any logic.

## How it works

1. The browser calls an endpoint such as `GET /api/me/access`.
2. The server loads the user from its database, resolves access, and returns `access.toSnapshot()`.
3. The frontend passes the snapshot to its provider; every `can()` is re-evaluated locally with the shared configuration.

<div data-demo="snapshot"></div>

## On the server

```ts
// GET /api/me/access (Express here; any framework works)
app.get('/api/me/access', authenticate, async (req, res) => {
  const user = await users.loadWithRoles(req.user.id); // trusted data from your database
  res.json(permissions.for(user, { tenant: req.get('x-organization') }).toSnapshot());
});
```

The snapshot looks like this:

```json
{
  "version": 1,
  "subject": { "id": "u-1", "roles": [], "permissions": [], "features": ["pro"], "tenantRoles": { "acme": ["owner"] } },
  "tenant": "acme",
  "roles": ["owner", "admin", "manager", "viewer"],
  "grantedPermissions": ["members:read", "members:invite", "members:remove", "billing:manage"],
  "isSuperAdmin": false
}
```

## On the client

::: code-group
```tsx [React]
const snapshot = await fetch('/api/me/access').then((response) => response.json());

<PermissionProvider permissions={permissions} snapshot={snapshot}>
  <App />
</PermissionProvider>
```
```ts [Vue]
const snapshot = ref<SnapshotOf<typeof permissions> | null>(null);
app.use(createPermissionPlugin(permissions, { snapshot }));

snapshot.value = await fetch('/api/me/access').then((response) => response.json());
```
```ts [Angular]
providePermissions(permissions, {
  snapshot: () => inject(HttpClient).get<SnapshotOf<typeof permissions>>('/api/me/access'),
});
```
```ts [Svelte / vanilla]
const access = createAccessStore(permissions);
access.setSnapshot(await fetch('/api/me/access').then((response) => response.json()));
```
```ts [Anywhere]
const access = permissions.fromSnapshot(snapshot);
```
:::

In the Next.js App Router, a server component can call `toSnapshot()` and pass the result as a prop to a client component that renders `<PermissionProvider snapshot={snapshot}>`. Type it with `SnapshotOf<typeof permissions>`.

## What is in a snapshot

The `subject` is minimal by default: the id, known global roles, direct permissions, known features and the roles of the **active organization only**. Names, emails, roles in other organizations and unknown roles or features are left out.

Policies that read user attributes need them on the client too. Opt in explicitly:

```ts
access.toSnapshot({ attributes: ['organizationId', 'locale'] });
```

Reserved names (`id`, `roles`, …) and values that are not JSON-safe throw, so you notice immediately.

The top-level `roles`, `grantedPermissions` and `isSuperAdmin` are resolved on the server for debugging and for clients that are not written in JavaScript. JavaScript clients ignore them and re-evaluate the `subject`.

## Faithful by construction

`toSnapshot()` replays the snapshot before returning it and **throws** when the client would end up with different roles, granted permissions or super admin status. A typical cause is a `superAdmin.when` that reads an attribute you did not include.

- `fromSnapshot(null)` means signed out.
- An invalid snapshot or unknown version throws a `PermissionKitError` (the store signs out first).
- Malformed lists inside a snapshot deny everything.

## Keeping it fresh

Fetch a new snapshot after sign-in, after switching organization and after role changes. Deploy the same `permissions.ts` to both sides; a version mismatch shows up as a frontend that hides or shows slightly different actions, never as a security problem, because the server decides.

> [!CAUTION]
> **Never accept a snapshot from a client as proof of access.** It is for rendering only. The server authorizes every request from its own data, and must never read `roles`, `grantedPermissions` or `isSuperAdmin` from a request.
