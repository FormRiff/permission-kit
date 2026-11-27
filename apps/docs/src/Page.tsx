import { useEffect, useState } from 'react';
import { pages } from 'virtual:docs/pages';
import { nav, type DocsPage, type PageBody, type TocHeading } from '../site.js';
import { demos } from './demos/index.js';
import { scrollToHash } from './router.js';

const order: readonly string[] = nav.flatMap((section) => [...section.items]);

export function Page({ page, isHome }: { page: DocsPage; isHome: boolean }) {
  const [body, setBody] = useState<PageBody | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    page.load().then(
      (module) => active && setBody(module.default),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [page]);

  useEffect(() => {
    if (body) scrollToHash(window.location.hash);
  }, [body]);

  const index = order.indexOf(page.meta.route);
  const previous = index > 0 ? order[index - 1] : undefined;
  const next = index >= 0 ? order[index + 1] : undefined;

  return (
    <div className={`page${isHome ? ' home' : ''}`}>
      <article className="content" onClick={handleContentClick}>
        {failed && <p className="callout callout-caution">This page could not be loaded. Reload to try again.</p>}
        {!body && !failed && <div className="skeleton" aria-busy="true" />}
        {body?.parts.map((part, i) => {
          if ('html' in part) return <div key={i} className="md" dangerouslySetInnerHTML={{ __html: part.html }} />;
          const Demo = demos[part.demo];
          return <Demo key={i} />;
        })}
        {body && !isHome && (
          <nav className="pager" aria-label="Pagination">
            {previous ? <PagerLink route={previous} label="Previous" /> : <span />}
            {next ? <PagerLink route={next} label="Next" align="end" /> : <span />}
          </nav>
        )}
      </article>
      {!isHome && <Toc headings={page.meta.headings} ready={body !== null} />}
    </div>
  );
}

function PagerLink({ route, label, align }: { route: string; label: string; align?: 'end' }) {
  return (
    <a href={route} className={`pager-link${align === 'end' ? ' end' : ''}`}>
      <span className="pager-label">{label}</span>
      <span className="pager-title">{pages[route]?.meta.title ?? route}</span>
    </a>
  );
}

function Toc({ headings, ready }: { headings: readonly TocHeading[]; ready: boolean }) {
  const [active, setActive] = useState('');

  useEffect(() => {
    if (!ready) return;
    const elements = headings.flatMap((heading) => document.getElementById(heading.id) ?? []);
    const update = () => {
      let current = '';
      for (const element of elements) {
        if (element.getBoundingClientRect().top > 110) break;
        current = element.id;
      }
      setActive(current);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [headings, ready]);

  if (headings.length === 0) return <aside className="toc" />;
  return (
    <aside className="toc" aria-label="On this page">
      <p className="toc-title">On this page</p>
      <ul>
        {headings.map((heading) => (
          <li key={heading.id} className={`depth-${heading.depth}`}>
            <a href={`#${heading.id}`} className={heading.id === active ? 'active' : ''}>
              {heading.text}
            </a>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** Copy buttons and code-group tabs in the pre-rendered Markdown (event delegation). */
function handleContentClick(event: React.MouseEvent) {
  const target = event.target as Element;

  const tab = target.closest('.code-tab');
  if (tab) {
    const label = tab.textContent;
    // Keep every group on the page on the same tab (e.g. "Vue" everywhere).
    for (const group of document.querySelectorAll('.code-group')) {
      const match = [...group.querySelectorAll('.code-tab')].find((candidate) => candidate.textContent === label);
      if (match || group === tab.closest('.code-group')) {
        activateTab(group, (match ?? tab).getAttribute('data-index'));
      }
    }
    return;
  }

  const button = target.closest<HTMLButtonElement>('.copy-button');
  if (button) {
    const block = button.closest('.code-block');
    const pre = block?.querySelector('.code-panel.active pre') ?? block?.querySelector('pre');
    if (!pre) return;
    void navigator.clipboard.writeText(pre.textContent ?? '').then(
      () => flash(button, 'Copied!'),
      () => flash(button, 'Press Ctrl+C'),
    );
  }
}

function activateTab(group: Element, index: string | null) {
  for (const element of group.querySelectorAll('.code-tab, .code-panel')) {
    const active = element.getAttribute('data-index') === index;
    element.classList.toggle('active', active);
    if (element.classList.contains('code-tab')) element.setAttribute('aria-selected', String(active));
  }
}

function flash(button: HTMLButtonElement, text: string) {
  button.textContent = text;
  button.classList.add('copied');
  window.setTimeout(() => {
    button.textContent = 'Copy';
    button.classList.remove('copied');
  }, 1600);
}
