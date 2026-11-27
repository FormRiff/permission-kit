import { parseSnapshot } from '../engine/snapshot.js';
import type { AccessOf, AnyPermissionKit, ForOptions, SnapshotOf, SubjectOf, TenantId } from '../types/index.js';

/**
 * Observable access for frameworks without a dedicated adapter. Implements the Svelte store
 * contract (`$access.can(...)`), and works with Solid's `from()`, Lit reactive controllers and
 * plain JavaScript. For RxJS: `new Observable((o) => store.subscribe((a) => o.next(a)))`.
 */
export interface AccessStore<A, S, Snapshot = unknown> {
  /** Calls `run` with the current access immediately and after every change. Returns an unsubscribe function. */
  subscribe(run: (access: A) => void): () => void;
  /** The current access. */
  get(): A;
  /**
   * Replaces the subject, e.g. after sign-in or sign-out. An invalid subject resets the store to
   * anonymous access and throws. Every subscriber is notified even if one throws; the first error
   * is rethrown afterwards.
   */
  setSubject(subject: S | null | undefined): void;
  /** Replaces the active tenant. */
  setTenant(tenant: TenantId | null | undefined): void;
  /**
   * Replaces subject and tenant with those of a server snapshot (`access.toSnapshot()`). An invalid
   * snapshot resets the store to anonymous access and throws.
   */
  setSnapshot(snapshot: Snapshot | null | undefined): void;
}

/** Creates an observable access store for `subject` that recomputes when the subject or tenant changes. */
export function createAccessStore<K extends AnyPermissionKit>(
  permissions: K,
  subject?: SubjectOf<K> | null,
  options: ForOptions = {},
): AccessStore<AccessOf<K>, SubjectOf<K>, SnapshotOf<K>> {
  let currentSubject = subject ?? null;
  let currentTenant = options.tenant ?? undefined;
  const resolve = () => permissions.for(currentSubject, { tenant: currentTenant }) as unknown as AccessOf<K>;
  let access = resolve();
  const listeners = new Set<(access: AccessOf<K>) => void>();

  /** Commits the new access before notifying, so a failure can never leave a previous user's access active. */
  const update = () => {
    let failure: { error: unknown } | undefined;
    try {
      access = resolve();
    } catch (error) {
      // Fail closed: an invalid subject signs everyone out.
      currentSubject = null;
      access = permissions.for(null) as unknown as AccessOf<K>;
      failure = { error };
    }
    for (const listener of [...listeners]) {
      try {
        listener(access);
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure) throw failure.error;
  };

  return {
    subscribe(run) {
      const listener = (value: AccessOf<K>) => run(value);
      listeners.add(listener);
      run(access);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => access,
    setSubject(next) {
      currentSubject = next ?? null;
      update();
    },
    setTenant(next) {
      currentTenant = next ?? undefined;
      update();
    },
    setSnapshot(next) {
      let parsed: ReturnType<typeof parseSnapshot>;
      try {
        parsed = parseSnapshot(next);
      } catch (error) {
        // Fail closed: an invalid snapshot signs everyone out.
        currentSubject = null;
        currentTenant = undefined;
        update();
        throw error;
      }
      currentSubject = parsed.subject as SubjectOf<K> | null;
      currentTenant = parsed.tenant;
      update();
    },
  };
}
