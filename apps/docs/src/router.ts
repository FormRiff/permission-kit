import { useSyncExternalStore } from 'react';

const NAVIGATE_EVENT = 'docs:navigate';

function subscribe(onChange: () => void) {
  window.addEventListener('popstate', onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

const currentPath = () => normalizeRoute(window.location.pathname);

export function normalizeRoute(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/** The current route (pathname without a trailing slash). */
export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath, () => '/');
}

export function scrollToHash(hash: string, behavior: ScrollBehavior = 'auto') {
  const id = decodeURIComponent(hash.replace(/^#/, ''));
  const target = id ? document.getElementById(id) : null;
  if (target) target.scrollIntoView({ behavior, block: 'start' });
  else if (!id) window.scrollTo({ top: 0, behavior });
}

export function navigate(href: string) {
  const url = new URL(href, window.location.href);
  const samePage = normalizeRoute(url.pathname) === currentPath();
  if (samePage && url.hash) {
    history.pushState(null, '', url.pathname + url.search + url.hash);
    scrollToHash(url.hash, 'smooth');
    return;
  }
  history.pushState(null, '', url.pathname + url.search + url.hash);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

/** Click handler for any container: turns same-origin links into client-side navigations. */
export function handleLinkClick(event: React.MouseEvent | MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return;
  }
  const anchor = (event.target as Element | null)?.closest?.('a');
  if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
  const href = anchor.getAttribute('href');
  if (!href || !(href.startsWith('/') || href.startsWith('#'))) return;
  event.preventDefault();
  navigate(href);
}
