// Fails when any installed package, the pinned pnpm, or the Node.js runtime has a known vulnerability.
// Sources: `pnpm audit` (GitHub Advisory Database), OSV.dev and the Node.js release index.
// Usage: pnpm audit:security   (requires network access)
//        --dependencies-only   skip the Node.js runtime check (used before `pnpm install` provides the
//                              pinned runtime; only the lockfile is read, nothing needs to be installed)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const dependenciesOnly = process.argv.includes('--dependencies-only');
const problems = [];

function pnpmAudit() {
  try {
    execFileSync('pnpm', ['audit', '--audit-level', 'low'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    console.log('pnpm audit: no known vulnerabilities');
  } catch (error) {
    process.stdout.write(error.stdout ?? '');
    problems.push('pnpm audit reported vulnerabilities (see above)');
  }
}

function lockfilePackages() {
  const lockfile = readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8');
  const section = lockfile.split(/\npackages:\n/)[1]?.split(/\nsnapshots:\n/)[0] ?? '';
  const found = new Map();
  for (const match of section.matchAll(/^ {2}'?((?:@[^/@\s]+\/)?[^@\s']+)@(\d[^:'(\s]*)'?:/gm)) {
    found.set(`${match[1]}@${match[2]}`, { name: match[1], version: match[2] });
  }
  const manager = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).packageManager ?? '';
  const pnpmVersion = /^pnpm@(\d+\.\d+\.\d+)/.exec(manager)?.[1];
  if (pnpmVersion) found.set(`pnpm@${pnpmVersion}`, { name: 'pnpm', version: pnpmVersion });
  return [...found.values()];
}

async function osv() {
  const packages = lockfilePackages();
  const response = await fetch('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      queries: packages.map(({ name, version }) => ({ package: { name, ecosystem: 'npm' }, version })),
    }),
  });
  if (!response.ok) throw new Error(`OSV request failed: ${response.status}`);
  const { results } = await response.json();
  const hits = results.flatMap((result, i) =>
    result.vulns?.length ? [`${packages[i].name}@${packages[i].version}: ${result.vulns.map((v) => v.id).join(', ')}`] : [],
  );
  for (const hit of hits) problems.push(`OSV: ${hit}`);
  console.log(`OSV: checked ${packages.length} packages, ${hits.length} vulnerable`);
}

async function nodeRuntime() {
  const response = await fetch('https://nodejs.org/dist/index.json');
  if (!response.ok) throw new Error(`Node.js release index request failed: ${response.status}`);
  const releases = await response.json();
  const current = process.version;
  const major = current.split('.')[0];
  const newer = (a, b) => a.slice(1).split('.').map(Number).reduce((r, n, i) => r || n - b.slice(1).split('.').map(Number)[i], 0) > 0;
  const fixes = releases.filter((r) => r.security && r.version.startsWith(`${major}.`) && newer(r.version, current));
  if (fixes.length > 0) {
    problems.push(`Node.js ${current} is missing security releases: ${fixes.map((r) => r.version).join(', ')}`);
  }
  console.log(`Node.js ${current}: ${fixes.length === 0 ? 'up to date with security releases' : 'OUTDATED'}`);
}

pnpmAudit();
await osv();
if (!dependenciesOnly) await nodeRuntime();

if (problems.length > 0) {
  console.error(`\nSecurity audit failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Security audit passed.');
