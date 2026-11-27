# Decision logging

Every check produces a decision with a reason. Observe all of them with one hook to build audit logs, debug a denied request, or measure how often a feature gate blocks users.

## The `onDecision` hook

```ts
createPermissions({
  // ...
  onDecision: (decision, { subject, resource, context }) => {
    if (!decision.allowed || decision.reason === 'super_admin') {
      audit.log({
        at: new Date().toISOString(),
        user: decision.subjectId,
        tenant: decision.tenant,
        permission: decision.permission,
        allowed: decision.allowed,
        reason: decision.reason,
        message: decision.message,
      });
    }
  },
});
```

The hook is purely observational:

- errors thrown by `onDecision` are ignored;
- returned promises are not awaited, and their rejections are ignored;
- it can never change an outcome or crash a request.

> [!TIP]
> Frontend checks run often (every render). Configure `onDecision` only in the server build of your configuration, or filter for denials as above.

## Decision reasons

| Reason | Allowed | Meaning |
| --- | --- | --- |
| `granted` | ✅ | A role or direct grant matched, and the policy (if any) passed |
| `super_admin` | ✅ | The user is a super admin; bypassed checks were skipped |
| `default_allow` | ✅ | No rule matched and `defaultPolicy` is `'allow'` |
| `unknown_permission` | ❌ | The permission is not declared |
| `explicit_deny` | ❌ | A `!` rule matched |
| `no_grant` | ❌ | Nothing grants it (default deny), or only an organization role grants a platform permission |
| `missing_feature` | ❌ | The user lacks a feature that gates the permission |
| `tenant_mismatch` | ❌ | The resource belongs to another organization, or to none |
| `no_subject` | ❌ | A policy needs a user but nobody is signed in |
| `policy_denied` | ❌ | The policy did not return `true` |
| `policy_error` | ❌ | The policy threw; see `decision.error` |
| `async_policy` | ❌ | An async policy was used in a synchronous check |
| `resource_not_found` | ❌ | A server adapter's resource loader found nothing |

## Reasons stay on the server

The server adapters respond with a generic `403 { "error": "Forbidden" }` and never include the reason. Telling an attacker *why* a request failed ("belongs to another organization") leaks information. Log the reason instead, or return it yourself from `onDenied` in internal tools.

## Debugging a denial

During development, `explain()` gives you the same decision on demand:

```ts
console.log(access.explain('members:remove', { resource: member }));
// {
//   allowed: false,
//   permission: 'members:remove',
//   reason: 'policy_denied',
//   message: 'Denied "members:remove": the policy did not return true.',
//   rule: { rule: 'members:*', source: { type: 'role', role: 'admin' } },
//   subjectId: 'alex',
//   tenant: 'acme'
// }
```

The [decision explorer](/guide/checking-access#explore-a-decision) shows each step of a decision interactively.
