import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Use permission-kit's TypeScript sources directly; no prebuild needed.
    conditions: ['@permission-kit/source', ...defaultClientConditions],
  },
});
