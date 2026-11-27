import { useEffect, useState } from 'react';
import { pages } from 'virtual:docs/pages';
import { nav } from '../site.js';
import { Page } from './Page.js';
import { handleLinkClick, useRoute } from './router.js';
import { Search } from './Search.js';
import { ThemeToggle } from './ThemeToggle.js';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function App() {
  const route = useRoute();
  const page = pages[route];
  const isHome = route === '/';
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => setMenuOpen(false), [route]);

  useEffect(() => {
    document.title = !page
      ? 'Not found · permission-kit'
      : isHome
        ? 'permission-kit · Authorization, simplified'
        : `${page.meta.title} · permission-kit`;
    document.querySelector('meta[name="description"]')?.setAttribute('content', page?.meta.description ?? '');
  }, [page, isHome]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest('input, textarea, select');
      if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !typing)) {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`layout${isHome ? ' is-home' : ''}${menuOpen ? ' menu-open' : ''}`} onClick={handleLinkClick}>
      <header className="header">
        <div className="header-inner">
          {!isHome && (
            <button
              type="button"
              className="icon-button menu-button"
              aria-label="Toggle navigation"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          )}
          <a href="/" className="logo">
            <span className="logo-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18">
                <path
                  d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Zm-1.2 13.6-3.5-3.5 1.4-1.4 2.1 2.1 4.6-4.6 1.4 1.4-6 6Z"
                  fill="currentColor"
                />
              </svg>
            </span>
            permission-kit
            <span className="version">v{__PK_VERSION__}</span>
          </a>
          <button type="button" className="search-button" onClick={() => setSearchOpen(true)}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
              <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span className="search-label">Search docs</span>
            <kbd>{isMac ? '⌘' : 'Ctrl'} K</kbd>
          </button>
          <nav className="header-nav" aria-label="Main">
            <a href="/guide/introduction" className={route.startsWith('/guide') ? 'active' : ''}>
              Guide
            </a>
            <a href="/authorization/policies" className={route.startsWith('/authorization') ? 'active' : ''}>
              Authorization
            </a>
            <a
              href="/frontend/react"
              className={route.startsWith('/frontend') || route.startsWith('/backend') ? 'active' : ''}
            >
              Integrations
            </a>
            <a href="/reference/configuration" className={route.startsWith('/reference') ? 'active' : ''}>
              Reference
            </a>
          </nav>
          <ThemeToggle />
        </div>
      </header>

      {!isHome && (
        <aside className="sidebar" aria-label="Documentation">
          <nav>
            {nav.map((section) => (
              <div className="sidebar-section" key={section.title}>
                <p className="sidebar-title">{section.title}</p>
                <ul>
                  {section.items.map((item) => (
                    <li key={item}>
                      <a href={item} className={item === route ? 'active' : ''} aria-current={item === route ? 'page' : undefined}>
                        {pages[item]?.meta.title ?? item}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>
      )}
      {menuOpen && <div className="backdrop" onClick={() => setMenuOpen(false)} />}

      <main className="main">{page ? <Page key={route} page={page} isHome={isHome} /> : <NotFound />}</main>

      {searchOpen && <Search onClose={() => setSearchOpen(false)} />}
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <article className="content not-found">
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <p>This page does not exist (yet). Try the search, or start from the introduction.</p>
        <p>
          <a className="button primary" href="/guide/introduction">
            Read the introduction
          </a>
        </p>
      </article>
    </div>
  );
}
