import { copyFile, mkdir } from 'node:fs/promises';
import { nav } from './site.ts';

const output = new URL('./dist/', import.meta.url);
const index = new URL('index.html', output);

// Serve the app shell at each docs URL so refreshes and shared links work on GitHub Pages.
for (const route of nav.flatMap(({ items }) => items)) {
  const directory = new URL(`.${route}/`, output);
  await mkdir(directory, { recursive: true });
  await copyFile(index, new URL('index.html', directory));
}
