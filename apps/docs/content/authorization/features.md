# Feature entitlements

Features model what an organization has paid for. A role says who may export reports; a feature says whether this plan includes exporting at all.

## Gate permissions with features

```ts
createPermissions({
  permissions: ['reports:read', 'reports:export', 'audit:read'],
  roles: {
    admin: ['*'],
    viewer: ['reports:read'],
  },
  features: {
    pro: ['reports:export'],
    enterprise: ['reports:*', 'audit:read'],
  },
});
```

A gated permission needs **both** a grant from a role (or a direct permission) **and** at least one of the features that gate it:

```ts
permissions.for({ id: 'u1', roles: ['admin'], features: ['pro'] }).can('reports:export'); // true
permissions.for({ id: 'u1', roles: ['admin'], features: [] }).can('reports:export'); // false (missing_feature)
permissions.for({ id: 'u2', roles: ['viewer'], features: ['pro'] }).can('reports:export'); // false (no_grant)
```

> [!NOTE]
> Features only **gate** permissions; they never grant them. Buying the Pro plan does not make a viewer an exporter.

## Where features come from

Features usually belong to the organization's subscription, not to the user. Add them when you build the subject:

```ts
const organization = await db.organizations.find(orgId);

const access = permissions.for(
  { ...user, features: organization.plan === 'pro' ? ['pro'] : [] },
  { tenant: orgId },
);
```

Unknown feature names are ignored, so a plan your configuration does not know grants nothing.

## Show an upgrade path

Because the decision tells you *why* something is denied, the UI can offer an upgrade instead of hiding the button:

::: code-group
```tsx [React]
<Can permission="reports:export" fallback={<UpgradeMessage plan="pro" />}>
  <ExportButton />
</Can>

// Or with the reason:
const { explain } = usePermissions();
const upgrade = explain('reports:export').reason === 'missing_feature';
```
```vue [Vue]
<Can permission="reports:export">
  <ExportButton />
  <template #fallback><UpgradeMessage plan="pro" /></template>
</Can>
```
:::

Check a feature directly with `access.hasFeature('pro')`, or with the `feature` requirement in `<Can feature="pro">`, `v-can` and route guards.

## Feature flags vs entitlements

Entitlements here are about **authorization**: what a customer is allowed to use. Gradual rollouts, experiments and kill switches are a different concern; keep them in a feature-flag tool and combine both checks where needed.
