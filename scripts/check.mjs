import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXT_DIR = join(ROOT, 'bili2nlm');
const SCRIPTS_DIR = join(ROOT, 'scripts');

const MAX_BYTES = 90 * 1024;
const MAX_LINES = 1500;
const SIZE_EXTS = new Set(['.js', '.css', '.html']);

function walk(dir, { skipDirs = new Set() } = {}, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) {
        walk(join(dir, entry.name), { skipDirs }, out);
      }
    } else {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

// 1. Validate JSON files and version consistency
const manifest = JSON.parse(readFileSync(join(ROOT, 'bili2nlm/manifest.json'), 'utf8'));
JSON.parse(readFileSync(join(ROOT, 'bili2nlm/rules.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

if (manifest.version !== pkg.version) {
  console.error(`Version mismatch: bili2nlm/manifest.json (${manifest.version}) != package.json (${pkg.version})`);
  process.exit(1);
}

// 2. Check JS syntax across bili2nlm/ (excluding vendor/) and scripts/
const extFiles = walk(EXT_DIR, { skipDirs: new Set(['vendor']) });
const scriptFiles = walk(SCRIPTS_DIR).filter((f) => extname(f) === '.mjs');
const jsFiles = [
  ...extFiles.filter((f) => extname(f) === '.js'),
  ...scriptFiles,
];

for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

// 3. Check file size and line count limits in bili2nlm/
const violations = [];
for (const file of extFiles) {
  if (!SIZE_EXTS.has(extname(file))) continue;
  const content = readFileSync(file, 'utf8');
  const bytes = Buffer.byteLength(content, 'utf8');
  const lines = content.split(/\r?\n/).length;
  if (bytes > MAX_BYTES || lines > MAX_LINES) {
    violations.push({ rel: relative(ROOT, file), bytes, lines });
  }
}

if (violations.length > 0) {
  console.error(`File size check failed (limit: ${MAX_LINES} lines / ${Math.round(MAX_BYTES / 1024)} KB):`);
  for (const v of violations) {
    console.error(`  - ${v.rel}: ${v.lines} lines, ${(v.bytes / 1024).toFixed(1)} KB`);
  }
  process.exit(1);
}
