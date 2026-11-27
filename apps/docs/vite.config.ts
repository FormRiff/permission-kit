import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';
import { docsContent } from './markdown.js';

const { version } = JSON.parse(
  readFileSync(new URL('../../packages/permission-kit/package.json', import.meta.url), 'utf8'),
) as { version: string };

export default defineConfig({
  plugins: [docsContent(), react()],
  define: { __PK_VERSION__: JSON.stringify(version) },
  resolve: {
    // Use permission-kit's TypeScript sources directly; no prebuild needed.
    conditions: ['@permission-kit/source', ...defaultClientConditions],
  },
});
