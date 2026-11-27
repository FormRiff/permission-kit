# Evaluation order

Every check runs the same steps in the same order, on the server and in the browser. The first step that fails decides the outcome, and every decision records why.

## The steps

| # | Step | Denies with |
| --- | --- | --- |
| 1 | **Declared?** The permission must be in `permissions`. | `unknown_permission` |
| 2 | **Explicit deny.** Any `!` rule from any effective role (including inherited and organization roles) or from the subject's own `permissions`. | `explicit_deny` |
| 3 | **Grant.** A matching grant from a role or the subject's `permissions`. For `platformPermissions`, grants from organization-only roles are skipped. Without a grant, `defaultPolicy` decides. | `no_grant` |
| 4 | **Features.** If features gate the permission, the subject needs at least one of them. | `missing_feature` |
| 5 | **Tenancy.** Only when tenancy is configured and the check has a resource: the resource must belong to the active organization. | `tenant_mismatch` |
| 6 | **Policy.** If one is defined: an anonymous subject is denied; otherwise the policy must return a literal `true`. | `no_subject`, `policy_denied`, `policy_error`, `async_policy` |
| 7 | **Allow.** | allowed: `granted` or `default_allow` |

```text
declared? ─▶ denied? ─▶ granted? ─▶ feature? ─▶ same tenant? ─▶ policy? ─▶ allowed
    │           │           │           │             │             │
    ▼           ▼           ▼           ▼             ▼             ▼
 unknown_    explicit_   no_grant   missing_     tenant_       policy_denied
 permission  deny                   feature      mismatch      policy_error …
```

## Super admins

For a [super admin](/authorization/super-admin), steps 1 and 2 still run, so undeclared permissions and explicit denies are still denied. Steps 3 and 4 are replaced by "allowed with reason `super_admin`", and steps 5 and 6 are skipped. Each `bypass` flag set to `false` brings its step back:

- `bypass.features: false`: a missing feature denies with `missing_feature`;
- `bypass.tenancy: false`: step 5 runs;
- `bypass.policies: false`: step 6 runs. A passing policy keeps the reason `super_admin`.

## Derived APIs

Everything else is built on the same evaluation:

| API | Definition |
| --- | --- |
| `can(p)` | `explain(p).allowed` |
| `cannot(p)` | `!can(p)` |
| `canAll(ps)` | Every permission allowed; `canAll([])` is `true` |
| `canAny(ps)` | At least one allowed; `canAny([])` is `false` |
| `check(p)` | Like `explain`, but awaits async policies |
| `enforce(p)` | Like `check`, rejects with `ForbiddenError` (403) when denied |
| `filter(items)` | Keeps items without a requirement; array requirements need every permission |
| `grantedPermissions` | Permissions passing steps 1–4, without a resource and without policies |
| `outranks(roles)` | Some other effective role inherits each given role; ignores super admin status |

## Sync and async

Steps 1–5 are always synchronous. A policy may return a promise:

- `check()`, `enforce()`, `checkRequirement()` and all server adapters await it;
- synchronous APIs (`can`, `explain`, `<Can>`, `v-can`, guards) deny with `async_policy` and handle the rejected promise, so nothing leaks as an unhandled rejection.

## Fail closed

When something is unexpected, the answer is "no":

- unknown permissions, malformed deny rules and malformed subject lists deny;
- invalid or missing organization ids deny resource checks;
- policies that throw, return something other than `true`, or are async in a synchronous check deny;
- an `onDecision` hook that throws changes nothing.
