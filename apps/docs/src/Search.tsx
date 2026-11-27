import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { SearchEntry } from '../site.js';
import { navigate } from './router.js';

interface Result {
  readonly entry: SearchEntry;
  readonly score: number;
}

function rank(entries: readonly SearchEntry[], query: string): Result[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const results: Result[] = [];
  for (const entry of entries) {
    const title = entry.title.toLowerCase();
    const page = entry.page.toLowerCase();
    const text = entry.text.toLowerCase();
    let score = 0;
    let matchesAll = true;
    for (const term of terms) {
      const inTitle = title.includes(term);
      const inPage = page.includes(term);
      const inText = text.includes(term);
      if (!inTitle && !inPage && !inText) {
        matchesAll = false;
        break;
      }
      score += (inTitle ? 10 : 0) + (inPage ? 3 : 0) + (inText ? 1 : 0);
    }
    if (!matchesAll) continue;
    if (title.startsWith(query.toLowerCase())) score += 5;
    if (entry.id === '') score += 2;
    results.push({ entry, score });
  }
  return results.sort((a, b) => b.score - a.score).slice(0, 25);
}

function snippet(text: string, query: string): string {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  const first = Math.min(...terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0));
  if (!Number.isFinite(first)) return text.slice(0, 140);
  const start = Math.max(0, first - 50);
  return `${start > 0 ? '… ' : ''}${text.slice(start, start + 160)}${start + 160 < text.length ? ' …' : ''}`;
}

function Highlight({ text, query }: { text: string; query: string }) {
  const terms = query
    .split(/\s+/)
    .filter(Boolean)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (terms.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(${terms.join('|')})`, 'gi');
  return (
    <>
      {text.split(pattern).map((part, i) =>
        i % 2 === 1 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>,
      )}
    </>
  );
}

export function Search({ onClose }: { onClose: () => void }) {
  const [entries, setEntries] = useState<readonly SearchEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    void import('virtual:docs/search').then((module) => setEntries(module.default));
    input.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const results = useMemo(() => (entries ? rank(entries, query.trim()) : []), [entries, query]);

  useEffect(() => setSelected(0), [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const open = (result: Result | undefined) => {
    if (!result) return;
    onClose();
    navigate(`${result.entry.route}${result.entry.id ? `#${result.entry.id}` : ''}`);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') onClose();
    else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((index) => Math.min(index + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      open(results[selected]);
    }
  };

  return (
    <div className="search-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="search-dialog" role="dialog" aria-modal="true" aria-label="Search documentation">
        <div className="search-input">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
            <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search: tenancy, outranks, snapshot, 403…"
            aria-label="Search"
            aria-controls="search-results"
            aria-activedescendant={results[selected] ? `search-result-${selected}` : undefined}
          />
          <kbd onClick={onClose}>Esc</kbd>
        </div>
        <ul className="search-results" id="search-results" role="listbox" ref={list}>
          {!entries && <li className="search-empty">Loading index…</li>}
          {entries && query.trim() !== '' && results.length === 0 && (
            <li className="search-empty">No results for “{query}”</li>
          )}
          {entries && query.trim() === '' && (
            <li className="search-empty">Type to search {new Set(entries.map((entry) => entry.route)).size} pages.</li>
          )}
          {results.map((result, index) => (
            <li
              key={`${result.entry.route}#${result.entry.id}`}
              id={`search-result-${index}`}
              role="option"
              aria-selected={index === selected}
              onMouseEnter={() => setSelected(index)}
              onClick={() => open(result)}
            >
              <span className="search-result-page">{result.entry.page}</span>
              <span className="search-result-title">
                <Highlight text={result.entry.title} query={query.trim()} />
              </span>
              <span className="search-result-text">
                <Highlight text={snippet(result.entry.text, query.trim())} query={query.trim()} />
              </span>
            </li>
          ))}
        </ul>
        <div className="search-footer">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> to navigate
          </span>
          <span>
            <kbd>↵</kbd> to open
          </span>
        </div>
      </div>
    </div>
  );
}
