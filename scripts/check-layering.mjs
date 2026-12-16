import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const layers = new Set(['core', 'features', 'storage', 'shared', 'entry']);
const coreAliases = new Set(['@hmclash/clash-core']);
const featureAliases = new Set([
  '@hmclash/clash-core',
  '@hmclash/storage',
  '@hmclash/shared',
]);
const skipDirs = new Set([
  'node_modules',
  'oh_modules',
  '.git',
  '.hvigor',
  'build',
  'dist',
  'coverage',
  '.tmp',
]);

const violations = [];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    if (entry.name === 'hvigorfile.ts') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|ets)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function rel(file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function layerOf(file) {
  const first = rel(file).split('/')[0];
  return layers.has(first) ? first : null;
}

function isTestFile(file) {
  const r = rel(file);
  return r.includes('/test/') || r.includes('/tests/') || /\.test\.(ts|tsx|ets)$/.test(r);
}

function add(file, line, message) {
  violations.push(`${rel(file)}:${line} ${message}`);
}

const files = walk(root);
const specPattern = /(?:from\s+|import\s*\(?\s*)['"]([^'"]+)['"]/g;

for (const file of files) {
  const layer = layerOf(file);
  if (!layer) continue;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

  lines.forEach((line, index) => {
    specPattern.lastIndex = 0;
    let match;
    while ((match = specPattern.exec(line)) !== null) {
      const spec = match[1];
      const lineNo = index + 1;

      if (layer === 'core') {
        if (spec.startsWith('@ohos') || spec.startsWith('@kit')) {
          add(file, lineNo, `core 不得 import 平台 API (${spec})`);
          continue;
        }
        if (spec.startsWith('.')) {
          const target = rel(path.resolve(path.dirname(file), spec));
          if (!target.startsWith('core/')) {
            add(file, lineNo, `core 不得 import core 之外的代码 (${spec})`);
          }
          continue;
        }
        if (spec.startsWith('@hmclash/')) {
          if (!coreAliases.has(spec)) add(file, lineNo, `core 只能 import core 包 (${spec})`);
          continue;
        }
        if (isTestFile(file) && (spec === 'vitest' || spec.startsWith('@vitest/'))) continue;
        add(file, lineNo, `core 源码不得 import 外部包 (${spec})`);
        continue;
      }

      if (layer === 'shared') {
        if (
          spec.startsWith('@ohos') ||
          spec.startsWith('@kit') ||
          spec.startsWith('@hmclash/')
        ) {
          add(file, lineNo, `shared 必须保持纯 TS (${spec})`);
          continue;
        }
      }

      if (layer === 'storage') {
        if (spec.startsWith('@ohos') || spec.startsWith('@kit')) {
          add(file, lineNo, `storage 端口层不得 import 平台 API (${spec})`);
          continue;
        }
        if (spec.startsWith('@hmclash/') && !coreAliases.has(spec)) {
          add(file, lineNo, `storage 只能 import core (${spec})`);
          continue;
        }
      }

      if (layer === 'features') {
        if (spec.startsWith('@ohos') || spec.startsWith('@kit')) continue;
        if (spec.startsWith('@hmclash/')) {
          if (!featureAliases.has(spec)) {
            add(file, lineNo, `feature 不得 import 其它 feature (${spec})`);
          }
          continue;
        }
        if (spec.startsWith('.')) {
          const target = rel(path.resolve(path.dirname(file), spec));
          if (target.startsWith('features/')) {
            const currentFeature = rel(file).split('/')[1];
            const targetFeature = target.split('/')[1];
            if (currentFeature && targetFeature && currentFeature !== targetFeature) {
              add(file, lineNo, `features 不得互相 import (${target})`);
            }
          }
        }
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`[layering] ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}

console.log(`[layering] OK: ${files.length} source file(s), 0 violations`);
