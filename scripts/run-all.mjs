// Runs everything in one shot: preflight, a vulnerability audit of the lockfile BEFORE anything is
// installed, a frozen install, then every step of `pnpm check` (audit, typecheck, tests, build +
// publint, docs build, smoke). Stops at the first failure and prints a summary.
//
// Usage: pnpm all [--pack] [--dev] [--docs]      (or: node scripts/run-all.mjs [...])
//   --pack   also write the publishable tarball to artifacts/ to try it in another app
//   --dev    start the Permission Playground (http://localhost:5173) when everything passed
//   --docs   start the documentation site (http://localhost:5174) when everything passed
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const args = new Set(process.argv.slice(2));
const known = new Set(['--pack', '--dev', '--docs', '--help', '-h']);

if (args.has('--help') || args.has('-h')) {
  console.log(readFileSync(import.meta.filename, 'utf8').split('\nimport ')[0].replace(/^\/\/ ?/gm, ''));
  process.exit(0);
}
const unknown = [...args].filter((arg) => !known.has(arg));
if (unknown.length > 0) {
  console.error(`Unknown option(s): ${unknown.join(', ')}. Run with --help.`);
  process.exit(2);
}

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = paint('1');
const green = paint('32');
const red = paint('31');
const dim = paint('2');

const results = [];
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

function printSummary() {
  console.log(`\n${bold('Summary')}`);
  for (const { label, ok, ms } of results) {
    console.log(`  ${ok ? green('✔') : red('✖')} ${label.padEnd(44)} ${dim(seconds(ms))}`);
  }
}

function fail(message, hint) {
  printSummary();
  console.error(`\n${red(bold('✖ ' + message))}`);
  if (hint) console.error(hint);
  process.exit(1);
}

/** Runs a command with inherited output; the label and rerun hint are shown in the summary. */
function step(label, command, commandArgs, rerun = [command, ...commandArgs].join(' ')) {
  console.log(`\n${bold(`▶ ${label}`)} ${dim(`(${rerun})`)}`);
  const start = Date.now();
  const { status, error } = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32', // pnpm is a .cmd shim on Windows
  });
  const ok = status === 0 && !error;
  results.push({ label, ok, ms: Date.now() - start });
  if (!ok) fail(`${label} failed.`, `Fix it, then re-run this step alone with: ${rerun}`);
}

// 1. Preflight: the orchestrator itself only needs Node.js 22+ and pnpm; pnpm switches to the pinned
//    version from `packageManager`, and `pnpm install` provides the pinned Node.js for every script.
const [major] = process.versions.node.split('.').map(Number);
if (major < 22) fail(`Node.js 22+ is required (found ${process.version}).`, 'Install it, e.g.: nvm install 24');
const pnpmVersion = spawnSync('pnpm', ['--version'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
if (pnpmVersion.status !== 0) {
  fail('pnpm was not found.', 'Install it with: corepack enable pnpm   (or: npm i -g pnpm@10.34.9)');
}
console.log(`${bold('permission-kit: run everything')} ${dim(`(node ${process.version}, pnpm ${pnpmVersion.stdout.trim()})`)}`);

// 2. Audit the exact locked versions before installing them, so a known-vulnerable package is never
//    downloaded. The Node.js runtime is checked by the full audit after the install provides it.
step('Audit lockfile before install', 'node', ['scripts/security-audit.mjs', '--dependencies-only']);

// 3. Install exactly what the lockfile says (never resolves new versions; see pnpm-workspace.yaml).
step('Install (frozen lockfile)', 'pnpm', ['install', '--frozen-lockfile']);

// 4. Every step of `pnpm check`, read from package.json so this script never drifts from it.
const labels = {
  'audit:security': 'Security audit (deps, pnpm, Node.js)',
  typecheck: 'Typecheck (package, type tests, apps)',
  test: 'Tests',
  'lint:package': 'Build + publint',
  'docs:build': 'Docs build (links, anchors, code)',
  smoke: 'Smoke test (packed tarball)',
};
const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts;
for (const part of scripts.check.split('&&').map((command) => command.trim())) {
  const script = /^pnpm (?:run )?([\w:-]+)$/.exec(part)?.[1];
  if (!script) fail(`Unsupported step in the "check" script: ${part}`, 'Use the form "pnpm <script>".');
  step(labels[script] ?? `pnpm ${script}`, 'pnpm', ['run', script], `pnpm ${script}`);
}

// 5. Optional extras.
if (args.has('--pack')) {
  const artifacts = join(root, 'artifacts');
  mkdirSync(artifacts, { recursive: true });
  step('Pack tarball', 'pnpm', ['--dir', 'packages/permission-kit', 'pack', '--pack-destination', artifacts]);
  // pnpm names the tarball after the package: @scope/name@1.0.0 -> scope-name-1.0.0.tgz
  const { name, version } = JSON.parse(readFileSync(join(root, 'packages/permission-kit/package.json'), 'utf8'));
  const tarball = `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
  if (readdirSync(artifacts).includes(tarball)) {
    console.log(`\nTry it in another app: ${bold(`pnpm add ${join(artifacts, tarball)}`)}`);
  }
}

printSummary();
console.log(`\n${green(bold('✔ Everything passed.'))}`);

// 6. Optional dev servers. With both flags they run side by side; Ctrl+C stops them together.
const servers = [
  args.has('--dev') && { script: 'dev', name: 'Permission Playground', url: 'http://localhost:5173' },
  args.has('--docs') && { script: 'docs:dev', name: 'documentation', url: 'http://localhost:5174' },
].filter(Boolean);
if (servers.length > 0) {
  for (const { name, url } of servers) console.log(`\n${bold(`▶ Starting the ${name}`)} ${dim(`(${url})`)}`);
  console.log(dim('Ctrl+C to stop'));
  const exits = servers.map(
    ({ script }) =>
      new Promise((resolveExit) => {
        // `pnpm run` never falls back to a built-in command of the same name.
        const child = spawn('pnpm', ['run', script], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
        child.on('error', () => resolveExit(1));
        child.on('exit', (code) => resolveExit(code ?? 0));
      }),
  );
  const codes = await Promise.all(exits);
  process.exit(codes.find((code) => code !== 0) ?? 0);
}
