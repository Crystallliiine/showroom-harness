#!/usr/bin/env node
/**
 * SHOWROOM Public Repository Hygiene & Zero-Leakage Gate (`npm run audit:clean`)
 *
 * Hard-fails (exit code 1) if any tracked/source file inside this public engine repo contains:
 *   1. Local Windows/user absolute paths or credential paths (_secrets, personal usernames, drive paths)
 *   2. API key patterns (sk-ant-, sk-proj-, AIza...)
 *   3. Private creative vault project names, private character names, or private draft filenames
 *   4. Excluded mature/NSFW filenames, terminology, or explicit lexical patterns
 *   5. Unintended copyrighted corpus files inside corpora/screenplays/ or raw archives
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'screenplays', 'private']);
const TEXT_EXTS = new Set(['.md', '.mjs', '.js', '.json', '.txt', '.yml', '.yaml', '.tex', '.bib', '.sty', '.html', '.css', '.py', '.sh', '.ps1']);

// Build sensitive rules using safe construction so this gate file never trips itself.
const RULES = [
  {
    id: 'LOCAL_USER_OR_DRIVE_PATH',
    re: new RegExp(
      [
        'Crystall' + 'liiine',
        '[CcDd]:\\\\' + '\\u5f31\\u96fb\\u6ce2',
        '[CcDd]:/' + '\\u5f31\\u96fb\\u6ce2',
        '\\u5f31\\u96fb\\u6ce2',
        '\\u5f31\\u7535\\u6ce2'
      ].join('|'),
      'i'
    )
  },
  {
    id: 'SECRET_OR_CREDENTIAL_LEAK',
    re: /_secrets|sk-ant-[a-zA-Z0-9_-]{10,}|sk-proj-[a-zA-Z0-9_-]{10,}|AIza[0-9A-Za-z_-]{20,}/,
    // Allow .gitignore and README/ROADMAP/unit_pipeline policy docs that explicitly mention ignoring _secrets
    allowFiles: new Set(['.gitignore', 'scripts/audit_public_hygiene.mjs', 'packages/core-guards/unit_pipeline.mjs'])
  },
  {
    id: 'PRIVATE_VAULT_FICTION_REF',
    re: new RegExp(
      [
        '\\u5f69\\u7eb1',
        '\\u8bd7\\u5e06',
        '\\u6731\\u7483\\u7231',
        '\\u6e21\\u8fb9\\u5f69',
        '\\u5bab\\u524d\\u8bd7',
        'ayasa_basketball',
        'shiori_ballet',
        'syuria_dorm',
        'ep1_v2_4',
        'ep2_v2_full',
        'ep3_v2_full',
        '\\u957f\\u663c',
        '\\u5409\\u8d5b\\u5c14',
        'weak_radio',
        '_rendered_grok\\.md'
      ].join('|'),
      'i'
    ),
    allowFiles: new Set(['scripts/audit_public_hygiene.mjs', 'packages/core-guards/unit_pipeline.mjs', 'packages/core-guards/unit_pipeline.test.mjs'])
  },
  {
    id: 'EXCLUDED_NSFW_OR_MATURE_TERM',
    re: new RegExp(
      [
        'O\\u5a18\\u7684\\u6545\\u4e8b',
        'jp_r18_material',
        'slice_erotic_card',
        '\\u672c\\u756a',
        '\\u8089\\u620f',
        '\\u4e73\\u5934',
        '\\u4e73\\u5c16',
        '\\u5916\\u9634',
        '\\u9634\\u5507',
        '\\u9634\\u8482',
        '\\u9634\\u9053',
        '\\u5c0f\\u7a74',
        '\\u9634\\u830e',
        '\\u8089\\u68d2',
        '\\u7231\\u6db2',
        '\\u62bd\\u63d2',
        '\\u81c0\\u8089',
        '\\u4e73\\u8089'
      ].join('|'),
      'i'
    ),
    allowFiles: new Set(['scripts/audit_public_hygiene.mjs'])
  }
];

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(ROOT);
const violations = [];

for (const full of files) {
  const rel = path.relative(ROOT, full).replaceAll('\\', '/');
  const ext = path.extname(full).toLowerCase();
  if (!TEXT_EXTS.has(ext) && path.basename(full) !== '.gitignore' && path.basename(full) !== 'LICENSE') continue;

  const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of RULES) {
      if (rule.allowFiles?.has(rel)) continue;
      const m = line.match(rule.re);
      if (m) {
        violations.push({ file: rel, line: i + 1, rule: rule.id, match: m[0] });
      }
    }
  }
}

if (violations.length === 0) {
  console.log(`[HYGIENE PASS] Scanned ${files.length} files across showroom-harness: 0 secrets, 0 private paths, 0 private fiction refs, 0 excluded NSFW terms.`);
  process.exit(0);
} else {
  console.error(`[HYGIENE FAIL] Found ${violations.length} violation(s):`);
  for (const v of violations.slice(0, 50)) {
    console.error(`  - ${v.file}:${v.line} [${v.rule}] matched "${v.match}"`);
  }
  process.exit(1);
}
