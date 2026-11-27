// Shared by the Vite plugin (build time) and the app (browser). Keep it free of Node.js and DOM APIs.

/** Sidebar order. Every page in `content/` (except the home page) must appear exactly once. */
export const nav = [
  {
    title: 'Getting started',
    items: ['/guide/introduction', '/guide/getting-started', '/guide/core-concepts', '/guide/checking-access'],
  },
  {
    title: 'Authorization',
    items: [
      '/authorization/policies',
      '/authorization/features',
      '/authorization/multi-tenancy',
      '/authorization/super-admin',
      '/authorization/admin-hierarchy',
      '/authorization/snapshots',
      '/authorization/decision-logging',
    ],
  },
  {
    title: 'Frontend',
    items: ['/frontend/react', '/frontend/vue', '/frontend/angular', '/frontend/other'],
  },
  {
    title: 'Backend',
    items: [
      '/backend/overview',
      '/backend/express',
      '/backend/nextjs',
      '/backend/fastify-koa-hono',
      '/backend/nestjs',
      '/backend/other',
    ],
  },
  {
    title: 'Reference',
    items: ['/reference/configuration', '/reference/evaluation', '/reference/typescript', '/reference/security'],
  },
  {
    title: 'Project',
    items: ['/project/local-development'],
  },
] as const;

/** Interactive components that pages embed with `<div data-demo="name"></div>`. */
export const demoNames = [
  'hero',
  'architecture',
  'request-flow',
  'rule-tester',
  'decision-explorer',
  'react-preview',
  'admin-hierarchy',
  'snapshot',
] as const;

export type DemoName = (typeof demoNames)[number];

export interface TocHeading {
  readonly depth: 2 | 3;
  readonly id: string;
  readonly text: string;
}

export interface PageMeta {
  readonly route: string;
  readonly title: string;
  readonly description: string;
  readonly headings: readonly TocHeading[];
}

export type PagePart = { readonly html: string } | { readonly demo: DemoName };

export interface PageBody {
  readonly parts: readonly PagePart[];
}

export interface DocsPage {
  readonly meta: PageMeta;
  readonly load: () => Promise<{ readonly default: PageBody }>;
}

export interface SearchEntry {
  readonly route: string;
  /** Page title. */
  readonly page: string;
  /** Heading id, or `''` for the page introduction. */
  readonly id: string;
  readonly title: string;
  readonly text: string;
}
