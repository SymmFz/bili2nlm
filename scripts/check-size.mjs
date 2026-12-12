import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const TARGET_DIR = join(ROOT, 'bili2nlm');
const MAX_BYTES = 35 * 1024;
const MAX_LINES = 750;
const EXTS = new Set(['.js', '.css', '.html']);
const TEMP_EXEMPT = new Set();

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name === 'vendor') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (EXTS.has(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

const violations = [];
for (const file of walk(TARGET_DIR)) {
  const rel = relative(ROOT, file);
  if (TEMP_EXEMPT.has(rel)) continue;
  const content = readFileSync(file, 'utf8');
  const bytes = Buffer.byteLength(content, 'utf8');
  const lines = content.split(/\r?\n/).length;
  if (bytes > MAX_BYTES || lines > MAX_LINES) {
    violations.push({ rel, bytes, lines });
  }
}

if (violations.length > 0) {
  console.error(`File size check failed (limit: ${MAX_LINES} lines / 35 KB):`);
  for (const v of violations) {
    console.error(`  - ${v.rel}: ${v.lines} lines, ${(v.bytes / 1024).toFixed(1)} KB`);
  }
  process.exit(1);
}
