# Svelte, Solid and others

Every other framework uses `createAccessStore()` from the core. It is a small observable that implements the Svelte store contract, so it plugs into Svelte, Solid, Lit, Preact, Alpine, plain JavaScript and React Native.

## The access store

```ts [access.ts]
import { createAccessStore } from '@formriff/permission-kit';
import { permissions } from './permissions';

export const access = createAccessStore(permissions, null); // signed out

// After sign-in, sign-out or an organization switch:
access.setSubject(user);
access.setTenant(organizationId);

// Or from your backend:
access.setSnapshot(await fetch('/api/me/access').then((response) => response.json()));
```

| Member | Purpose |
| --- | --- |
| `subscribe(listener)` | Calls `listener` with the current access immediately and after every change; returns an unsubscribe function |
| `get()` | The current access object, synchronously |
| `setSubject(user)`, `setTenant(id)` | Replace the user or the active organization |
| `setSnapshot(snapshot)` | Render from an [access snapshot](/authorization/snapshots) |

## Svelte and SvelteKit

```svelte
<script lang="ts">
  import { access } from './access';
</script>

{#if $access.can('users:delete')}
  <button>Delete</button>
{/if}

<button disabled={!$access.can('reports:export')}>Export</button>
```

In SvelteKit, authorize server routes with `@formriff/permission-kit/fetch` (see [Next.js and fetch runtimes](/backend/nextjs#other-fetch-runtimes)).

## Solid

```tsx
import { from, Show } from 'solid-js';
import { access as store } from './access';

const access = from(store);

<Show when={access()?.can('users:delete')}>
  <button>Delete</button>
</Show>;
```

## Lit and web components

```ts
import { LitElement, html } from 'lit';
import { access } from './access';

class AppToolbar extends LitElement {
  #unsubscribe?: () => void;

  connectedCallback() {
    super.connectedCallback();
    this.#unsubscribe = access.subscribe(() => this.requestUpdate());
  }

  disconnectedCallback() {
    this.#unsubscribe?.();
    super.disconnectedCallback();
  }

  render() {
    return access.get().can('users:delete') ? html`<button>Delete</button>` : null;
  }
}
```

## Plain JavaScript

```ts
access.subscribe((current) => {
  document.querySelectorAll<HTMLElement>('[data-permission]').forEach((element) => {
    element.hidden = !current.can(element.dataset.permission as never);
  });
});
```

## Without a store

When the user never changes during the page's lifetime (for example in a server-rendered page), skip the store and call `permissions.for(user)` directly.
