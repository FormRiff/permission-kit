// Vite plugin that turns `content/**/*.md` into documentation pages at build time:
// - Markdown via `marked`, code highlighting via `shiki` (no highlighting code ships to the browser)
// - `::: code-group` tabs, GitHub-style alerts (`> [!NOTE]`), heading anchors and a table of contents
// - `<div data-demo="name"></div>` placeholders for interactive React components
// - fails the build on broken internal links/anchors, unknown demos, unknown code languages and
//   pages missing from (or unknown to) the sidebar in `site.ts`
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { Marked, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import { createHighlighter, type Highlighter } from 'shiki';
import { normalizePath, type Plugin } from 'vite';
import { demoNames, nav, type DemoName, type PageBody, type PageMeta, type PagePart, type SearchEntry, type TocHeading } from './site.js';

const PAGES_ID = 'virtual:docs/pages';
const SEARCH_ID = 'virtual:docs/search';
const LANGUAGES = ['typescript', 'tsx', 'javascript', 'json', 'shellscript', 'vue', 'svelte', 'html', 'yaml'];
const THEMES = { light: 'github-light', dark: 'github-dark' } as const;
const LANGUAGE_LABELS: Record<string, string> = {
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  js: 'JavaScript',
  javascript: 'JavaScript',
  json: 'JSON',
  sh: 'Terminal',
  bash: 'Terminal',
  shellscript: 'Terminal',
  vue: 'Vue',
  svelte: 'Svelte',
  html: 'HTML',
  yaml: 'YAML',
  text: 'Text',
};
const ALERTS: Record<string, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

interface CompiledPage {
  readonly file: string;
  readonly meta: PageMeta;
  readonly body: PageBody;
  readonly anchors: ReadonlySet<string>;
  readonly links: readonly string[];
  readonly demos: readonly string[];
  readonly search: readonly SearchEntry[];
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const decodeEntities = (value: string) =>
  value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');

/** Text of inline HTML (headings, links). */
const inlineText = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** Text of block HTML, with whitespace between blocks (search index). */
const blockText = (html: string) =>
  inlineText(html.replace(/<\/(p|li|h\d|pre|td|th|tr|div|blockquote)>|<br\s*\/?>/g, ' '));

/** GitHub-compatible heading slugs, so links written for GitHub keep working. */
const slugify = (text: string) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** Parses a fence info string such as `ts [permissions.ts]` into a language and an optional title. */
function parseInfo(info: string | undefined): { lang: string; title?: string } {
  // The title runs to the last `]`, so file names such as `app/[id]/route.ts` work.
  const match = /^([^\s[]+)?\s*(?:\[(.+)\])?\s*$/.exec((info ?? '').trim());
  if (!match) throw new Error(`invalid code fence info "${info}" (use: lang [title])`);
  return { lang: match[1] ?? 'text', ...(match[2] ? { title: match[2] } : {}) };
}

function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : entry.name.endsWith('.md') ? [normalizePath(path)] : [];
  });
}

function routeOf(contentDir: string, file: string): string {
  const path = normalizePath(relative(contentDir, file)).replace(/\.md$/, '');
  return path === 'index' ? '/' : `/${path.replace(/\/index$/, '')}`;
}

function compilePage(file: string, route: string, source: string, highlighter: Highlighter): CompiledPage {
  const headings: TocHeading[] = [];
  const anchors = new Set<string>();
  const links: string[] = [];
  const slugCounts = new Map<string, number>();
  const loaded = new Set(highlighter.getLoadedLanguages());
  let title = '';

  const uniqueSlug = (text: string) => {
    const base = slugify(text) || 'section';
    const count = slugCounts.get(base) ?? 0;
    slugCounts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };

  const highlight = (code: string, lang: string) => {
    if (lang !== 'text' && !loaded.has(lang)) {
      throw new Error(`unknown code language "${lang}" (add it to LANGUAGES in markdown.ts)`);
    }
    return highlighter.codeToHtml(code.replace(/\n$/, ''), { lang, themes: THEMES, defaultColor: false });
  };

  const codeBlock = (code: string, info: string | undefined) => {
    const { lang, title: label } = parseInfo(info);
    return (
      `<div class="code-block"><div class="code-header"><span class="code-title">` +
      `${escapeHtml(label ?? LANGUAGE_LABELS[lang] ?? lang)}</span>` +
      `<button type="button" class="copy-button" aria-label="Copy code">Copy</button></div>` +
      `${highlight(code, lang)}</div>\n`
    );
  };

  const codeGroup: TokenizerAndRendererExtension = {
    name: 'codeGroup',
    level: 'block',
    start: (src) => /^::: ?code-group/m.exec(src)?.index,
    tokenizer(src) {
      const match = /^::: ?code-group *\n([\s\S]*?)\n::: *(?:\n+|$)/.exec(src);
      if (!match) return undefined;
      return { type: 'codeGroup', raw: match[0], tokens: this.lexer.blockTokens(match[1] ?? '', []) };
    },
    renderer(token) {
      const children = (token.tokens ?? []).filter((child) => child.type !== 'space');
      const blocks = children.filter((child): child is Tokens.Code => child.type === 'code');
      if (blocks.length < 2 || blocks.length !== children.length) {
        throw new Error('a code-group must contain two or more fenced code blocks and nothing else');
      }
      const tabs = blocks.map((block, index) => {
        const { title: label } = parseInfo(block.lang);
        if (!label) throw new Error(`code-group block "${block.lang}" needs a [title]`);
        return (
          `<button type="button" role="tab" class="code-tab${index === 0 ? ' active' : ''}" ` +
          `data-index="${index}" aria-selected="${index === 0}">${escapeHtml(label)}</button>`
        );
      });
      const panels = blocks.map(
        (block, index) =>
          `<div class="code-panel${index === 0 ? ' active' : ''}" data-index="${index}" role="tabpanel">` +
          `${highlight(block.text, parseInfo(block.lang).lang)}</div>`,
      );
      return (
        `<div class="code-block code-group"><div class="code-header"><div class="code-tabs" role="tablist">` +
        `${tabs.join('')}</div><button type="button" class="copy-button" aria-label="Copy code">Copy</button>` +
        `</div>${panels.join('')}</div>\n`
      );
    },
  };

  const markdown = new Marked({ gfm: true }).use({
    extensions: [codeGroup],
    renderer: {
      heading({ tokens, depth }) {
        const inner = this.parser.parseInline(tokens);
        const text = inlineText(inner);
        if (depth === 1) {
          if (title) throw new Error('a page may only have one "# " heading');
          title = text;
          return `<h1>${inner}</h1>\n`;
        }
        const id = uniqueSlug(text);
        anchors.add(id);
        if (depth === 2 || depth === 3) headings.push({ depth, id, text });
        return (
          `<h${depth} id="${id}"><a class="heading-anchor" href="#${id}" aria-label="Link to this section">#</a>` +
          `${inner}</h${depth}>\n`
        );
      },
      code({ text, lang }) {
        return codeBlock(text, lang);
      },
      link({ href, title: linkTitle, tokens }) {
        const inner = this.parser.parseInline(tokens);
        const titleAttribute = linkTitle ? ` title="${escapeHtml(linkTitle)}"` : '';
        if (href.startsWith('/') || href.startsWith('#')) {
          links.push(href);
          return `<a href="${escapeHtml(href)}"${titleAttribute}>${inner}</a>`;
        }
        return `<a href="${escapeHtml(href)}"${titleAttribute} class="external" target="_blank" rel="noreferrer">${inner}</a>`;
      },
      blockquote({ tokens }) {
        const inner = this.parser.parse(tokens);
        const alert = /^<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(inner);
        if (!alert) return `<blockquote>${inner}</blockquote>\n`;
        const kind = (alert[1] ?? 'NOTE').toLowerCase();
        const rest = inner.slice(alert[0].length);
        const body = rest.startsWith('</p>') ? rest.slice(4) : `<p>${rest}`;
        return `<div class="callout callout-${kind}"><p class="callout-title">${ALERTS[kind]}</p>${body}</div>\n`;
      },
    },
  });

  const tokens = markdown.lexer(source);
  const html = markdown
    .parser(tokens)
    .replace(/<table>/g, '<div class="table-wrap"><table>')
    .replace(/<\/table>/g, '</table></div>');
  if (!title) throw new Error('a page needs a "# Title" heading');

  const titleIndex = tokens.findIndex((token) => token.type === 'heading' && token.depth === 1);
  const lead = tokens.slice(titleIndex + 1).find((token): token is Tokens.Paragraph => token.type === 'paragraph');
  const description = (lead?.text ?? '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const parts: PagePart[] = [];
  const demos: string[] = [];
  let cursor = 0;
  for (const match of html.matchAll(/<div data-demo="([^"]*)"><\/div>\n?/g)) {
    const before = html.slice(cursor, match.index);
    if (before.trim()) parts.push({ html: before });
    const demo = match[1] ?? '';
    demos.push(demo);
    // Unknown names are reported by validate(); the build fails before they can render.
    parts.push({ demo: demo as DemoName });
    cursor = match.index + match[0].length;
  }
  if (html.slice(cursor).trim()) parts.push({ html: html.slice(cursor) });

  const search: SearchEntry[] = [];
  const headingPattern = /<h([23]) id="([^"]+)">([\s\S]*?)<\/h\1>/g;
  let sectionStart = 0;
  let current = { id: '', title };
  const pushSection = (end: number) => {
    const text = blockText(html.slice(sectionStart, end).replace(/<h1>[\s\S]*?<\/h1>/, ''));
    if (text || current.id) search.push({ route, page: title, id: current.id, title: current.title, text });
  };
  for (const match of html.matchAll(headingPattern)) {
    pushSection(match.index);
    current = { id: match[2] ?? '', title: inlineText((match[3] ?? '').replace(/<a class="heading-anchor"[^>]*>#<\/a>/, '')) };
    sectionStart = match.index + match[0].length;
  }
  pushSection(html.length);

  return { file, meta: { route, title, description, headings }, body: { parts }, anchors, links, demos, search };
}

function validate(pages: ReadonlyMap<string, CompiledPage>): string[] {
  const errors: string[] = [];
  const navRoutes: string[] = nav.flatMap((section) => [...section.items]);
  const seen = new Set<string>();
  for (const route of navRoutes) {
    if (seen.has(route)) errors.push(`site.ts: "${route}" is listed twice in nav`);
    seen.add(route);
    if (!pages.has(route)) errors.push(`site.ts: nav entry "${route}" has no content file`);
  }
  for (const page of pages.values()) {
    const where = page.file;
    if (page.meta.route !== '/' && !seen.has(page.meta.route)) {
      errors.push(`${where}: page "${page.meta.route}" is missing from nav in site.ts`);
    }
    for (const link of page.links) {
      const [path = '', hash] = link.split('#');
      const target = path === '' ? page : pages.get(path.replace(/(.)\/$/, '$1'));
      if (!target) errors.push(`${where}: broken link "${link}" (no such page)`);
      else if (hash !== undefined && !target.anchors.has(hash)) {
        errors.push(`${where}: broken link "${link}" (no heading "#${hash}" on ${target.meta.route})`);
      }
    }
    for (const demo of page.demos) {
      if (!(demoNames as readonly string[]).includes(demo)) errors.push(`${where}: unknown demo "${demo}"`);
    }
  }
  return errors;
}

/** Compiles the documentation in `<root>/content` and serves it through `virtual:docs/*` modules. */
export function docsContent(): Plugin {
  let contentDir = '';
  let isBuild = false;
  let highlighter: Highlighter | undefined;
  let pages = new Map<string, CompiledPage>();
  let errors: string[] = [];

  async function compileAll() {
    highlighter ??= await createHighlighter({ themes: [THEMES.light, THEMES.dark], langs: LANGUAGES });
    const next = new Map<string, CompiledPage>();
    const problems: string[] = [];
    for (const file of walk(contentDir).sort()) {
      const route = routeOf(contentDir, file);
      try {
        next.set(route, compilePage(file, route, readFileSync(file, 'utf8'), highlighter));
      } catch (error) {
        problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    problems.push(...validate(next));
    pages = next;
    errors = problems;
  }

  const report = () => `Documentation errors:\n- ${errors.join('\n- ')}`;

  return {
    name: 'permission-kit-docs',
    enforce: 'pre',
    configResolved(config) {
      contentDir = normalizePath(resolve(config.root, 'content'));
      isBuild = config.command === 'build';
    },
    async buildStart() {
      await compileAll();
      if (errors.length > 0) {
        if (isBuild) this.error(report());
        else this.warn(report());
      }
    },
    resolveId(id) {
      return id === PAGES_ID || id === SEARCH_ID ? `\0${id}` : undefined;
    },
    load(id) {
      if (id === `\0${PAGES_ID}`) {
        const entries = [...pages.values()].map(
          (page) =>
            `${JSON.stringify(page.meta.route)}: { meta: ${JSON.stringify(page.meta)}, ` +
            `load: () => import(${JSON.stringify(`/${normalizePath(relative(resolve(contentDir, '..'), page.file))}`)}) }`,
        );
        return { code: `export const pages = {\n${entries.join(',\n')}\n};`, moduleType: 'js' };
      }
      if (id === `\0${SEARCH_ID}`) {
        const entries = [...pages.values()].flatMap((page) => page.search);
        return { code: `export default ${JSON.stringify(entries)};`, moduleType: 'js' };
      }
      const file = id.split('?')[0] ?? '';
      if (!file.startsWith(`${contentDir}/`) || !file.endsWith('.md')) return undefined;
      const page = [...pages.values()].find((candidate) => candidate.file === file);
      if (!page) this.error(`${file} could not be compiled:\n${report()}`);
      return { code: `export default ${JSON.stringify(page.body)};`, moduleType: 'js' };
    },
    configureServer(server) {
      const onChange = async (path: string) => {
        const file = normalizePath(path);
        if (!file.startsWith(`${contentDir}/`) || !file.endsWith('.md')) return;
        await compileAll();
        server.environments.client.moduleGraph.invalidateAll();
        if (errors.length > 0) {
          server.config.logger.error(report());
          server.ws.send({ type: 'error', err: { message: report(), stack: '' } });
        } else {
          server.ws.send({ type: 'full-reload' });
        }
      };
      server.watcher.on('change', onChange);
      server.watcher.on('add', onChange);
      server.watcher.on('unlink', onChange);
    },
    hotUpdate({ file }) {
      // Markdown changes are handled above with a full reload.
      if (normalizePath(file).startsWith(`${contentDir}/`)) return [];
      return undefined;
    },
  };
}

