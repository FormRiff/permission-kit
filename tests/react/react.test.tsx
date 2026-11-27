// @vitest-environment jsdom
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Can, PermissionGuard, PermissionProvider, useCan, usePermissions, type PermissionProviderProps } from '@formriff/permission-kit/react';
import { kit } from './kit.js';

afterEach(cleanup);

type Subject = { id: string; roles?: string[]; features?: string[] } | null;

function renderAs(subject: Subject, ui: ReactNode) {
  return render(
    <PermissionProvider permissions={kit} subject={subject}>
      {ui}
    </PermissionProvider>,
  );
}

const manager = { id: 'm1', roles: ['manager'] };

describe('<Can>', () => {
  it('renders children when allowed and fallback when denied', () => {
    renderAs(
      manager,
      <>
        <Can permission="users:create">
          <button>Create user</button>
        </Can>
        <Can permission="users:delete" fallback={<span>No delete</span>}>
          <button>Delete</button>
        </Can>
      </>,
    );
    expect(screen.getByText('Create user')).toBeTruthy();
    expect(screen.queryByText('Delete')).toBeNull();
    expect(screen.getByText('No delete')).toBeTruthy();
  });

  it('combines allOf, anyOf, role and feature requirements', () => {
    renderAs(
      { ...manager, features: ['pro'] },
      <>
        <Can allOf={['users:read', 'reports:read']}>
          <span>all</span>
        </Can>
        <Can anyOf={['users:delete', 'settings:manage']}>
          <span>any</span>
        </Can>
        <Can role={['admin', 'manager']}>
          <span>role</span>
        </Can>
        <Can feature="pro" permission="reports:export">
          <span>pro-export</span>
        </Can>
      </>,
    );
    expect(screen.queryByText('all')).toBeTruthy();
    expect(screen.queryByText('any')).toBeNull();
    expect(screen.queryByText('role')).toBeTruthy();
    expect(screen.queryByText('pro-export')).toBeTruthy();
  });

  it('fails closed without any requirement', () => {
    renderAs(
      manager,
      <>
        <Can fallback="denied">visible</Can>
        <Can allOf={[]} fallback={<span>empty-allOf</span>}>
          <span>vacuous</span>
        </Can>
      </>,
    );
    expect(screen.getByText('denied')).toBeTruthy();
    expect(screen.getByText('empty-allOf')).toBeTruthy();
    expect(screen.queryByText('vacuous')).toBeNull();
  });

  it('passes resources to policies', () => {
    renderAs(
      manager,
      <>
        <Can permission="docs:edit" resource={{ ownerId: 'm1' }}>
          <span>own-doc</span>
        </Can>
        <Can permission="docs:edit" resource={{ ownerId: 'x' }}>
          <span>other-doc</span>
        </Can>
      </>,
    );
    expect(screen.queryByText('own-doc')).toBeTruthy();
    expect(screen.queryByText('other-doc')).toBeNull();
  });

  it('denies everything for signed-out users', () => {
    renderAs(null, <PermissionGuard permission="users:read" fallback="sign in">users</PermissionGuard>);
    expect(screen.getByText('sign in')).toBeTruthy();
  });
});

describe('hooks', () => {
  it('exposes access helpers and reacts to subject changes', () => {
    let subject: Subject = { id: 'v', roles: ['viewer'] };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PermissionProvider permissions={kit} subject={subject}>
        {children}
      </PermissionProvider>
    );
    const { result, rerender } = renderHook(
      () => {
        const { can, hasRole, canAll } = usePermissions();
        return { canExport: can('reports:export'), isViewer: hasRole('viewer'), all: canAll(['users:read', 'reports:read']), canCreate: useCan('users:create') };
      },
      { wrapper },
    );
    expect(result.current).toEqual({ canExport: false, isViewer: true, all: true, canCreate: false });

    subject = { id: 'm', roles: ['manager'], features: ['pro'] };
    rerender();
    expect(result.current).toEqual({ canExport: true, isViewer: false, all: true, canCreate: true });
  });

  it('accepts a backend snapshot instead of a subject', () => {
    const snapshot = JSON.parse(JSON.stringify(kit.for({ id: 'm', roles: ['manager'], features: ['pro'] }).toSnapshot()));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <PermissionProvider permissions={kit} snapshot={snapshot}>
        {children}
      </PermissionProvider>
    );
    const { result } = renderHook(() => usePermissions(), { wrapper });
    expect(result.current.subject?.id).toBe('m');
    expect(result.current.can('reports:export')).toBe(true);
    expect(result.current.can('users:delete')).toBe(false);

    const both = { permissions: kit, subject: { id: 'x' }, snapshot } as unknown as PermissionProviderProps<typeof kit>;
    expect(() => render(<PermissionProvider {...both} />)).toThrow(/either `snapshot` or `subject`/);
  });

  it('throws a helpful error outside the provider', () => {
    expect(() => renderHook(() => usePermissions())).toThrow(/inside <PermissionProvider>/);
  });
});
