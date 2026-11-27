declare module 'virtual:docs/pages' {
  export const pages: Readonly<Record<string, import('../site.js').DocsPage>>;
}

declare module 'virtual:docs/search' {
  const entries: readonly import('../site.js').SearchEntry[];
  export default entries;
}

/** permission-kit's version, injected by vite.config.ts. */
declare const __PK_VERSION__: string;
