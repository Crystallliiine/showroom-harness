#!/usr/bin/env node
/**
 * Sandbox Tuning-Slice Extractor Primitive (VER-001 P0-1)
 * - Strictly READ-ONLY against core-guards/slice_story_card.mjs
 * - Parses §1 `- **本场调音参考切片**` declarations from a Step 3 Story Card,
 *   enforces permanent blacklist fail-closed checks, verifies pure-text disk files
 *   & exact line bounds, and extracts verbatim text blocks for Step 4.0 warmup.
 *
 * Usage:
 *   node slice_extractor.mjs --self-test
 *   node slice_extractor.mjs <story_card.md> [--out <warmup_slices.md>]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { auditStoryCard, DEFAULT_SLICE_BLACKLIST } from '../../core-guards/slice_story_card.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_WORKSPACE_ROOT = process.env.SHOWROOM_ROOT ? path.resolve(process.env.SHOWROOM_ROOT) : path.resolve(__dirname, '../../..');

export const SLICE_BLACKLIST = DEFAULT_SLICE_BLACKLIST;

export const SLICE_CONTENT_POISON_RULES = [
  { re: /※/, reason: '检出「※」特殊分节符（实证会污染写手生成分布、打碎自然段长）' },
  { re: /(?:^|\n)\s*(?:\*\s*\*\s*\*|＊\s*＊\s*＊)\s*(?:$|\n)/, reason: '检出「* * *」星号分节符（防写手复刻碎节拍）' }
];

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

export function resolveWorkspacePath(rawPath, workspaceRoot = DEFAULT_WORKSPACE_ROOT) {
  const cleaned = String(rawPath || '').trim().replace(/^`|`$/g, '');
  if (!cleaned) return '';
  if (/^[a-zA-Z]:[\\/]/.test(cleaned) || path.isAbsolute(cleaned)) {
    return path.normalize(cleaned);
  }
  return path.resolve(workspaceRoot, cleaned);
}

/**
 * Parse §1 tuning-slice entries and extract verbatim text from disk.
 * Fail-closed on missing files, .pdf paths, out-of-bounds lines, or blacklist overlap.
 */
export function extractSlices(cardText, { workspaceRoot = DEFAULT_WORKSPACE_ROOT, allowBlacklist = false } = {}) {
  const lines = String(cardText || '').split(/\r?\n/);

  // Cross-check with production auditStoryCard for permanent blacklist consistency
  if (!allowBlacklist) {
    const prodAudit = auditStoryCard(cardText);
    if (prodAudit.criticalWarnings.length > 0) {
      throw new Error(`SLICE_BLACKLIST_VIOLATION (prod audit): ${prodAudit.criticalWarnings.join(' ; ')}`);
    }
  }

  let inSliceBlock = false;
  const rawEntries = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (/^#{1,4}\s*(?:【中段|2[\.\s、])/.test(t)) break;
    if (/^-\s*\*\*本场调音参考切片/.test(t)) {
      inSliceBlock = true;
      continue;
    }
    if (inSliceBlock) {
      if (/^-\s*\*\*/.test(t) || /^---+$/.test(t)) {
        inSliceBlock = false;
        continue;
      }
      if (/^\s+(?:[-*]|\d+\.)\s/.test(raw)) {
        rawEntries.push({ cardLine: i + 1, rawLine: t });
      }
    }
  }

  if (rawEntries.length === 0) {
    throw new Error('SLICE_EXTRACT_EMPTY: §1 未解析到任何 `- **本场调音参考切片**` 列表项');
  }

  const results = [];
  for (const entry of rawEntries) {
    const pathMatch = entry.rawLine.match(/`([^`\n]+?\.(?:md|txt|pdf))`/i);
    if (!pathMatch) {
      throw new Error(`SLICE_PATH_MISSING (card L${entry.cardLine}): ${entry.rawLine}`);
    }
    const rawPath = pathMatch[1].trim();
    if (/\.pdf$/i.test(rawPath)) {
      throw new Error(`SLICE_PDF_FORBIDDEN (card L${entry.cardLine}): 须先抽为纯文本 .txt/.md -> ${rawPath}`);
    }
    const resolvedPath = resolveWorkspacePath(rawPath, workspaceRoot);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`SLICE_FILE_NOT_FOUND (card L${entry.cardLine}): ${resolvedPath}`);
    }

    const afterPath = entry.rawLine.slice((pathMatch.index || 0) + pathMatch[0].length);
    const rangeZone = afterPath.replace(/[（(][^）)]*[）)]/g, ' ');
    const rangeMatches = [...rangeZone.matchAll(/L(\d+)(?:\s*[-–—~]\s*L?(\d+))?/gi)];
    if (rangeMatches.length === 0) {
      throw new Error(`SLICE_RANGE_MISSING (card L${entry.cardLine}): ${entry.rawLine}`);
    }

    // Extract trailing note in full-width or half-width parentheses (last parenthetical after ranges)
    const parenMatches = [...entry.rawLine.matchAll(/[（(]([^）)]+)[）)]/g)];
    const note = parenMatches.length > 0 ? parenMatches.at(-1)[1].trim() : '';

    const fileLines = fs.readFileSync(resolvedPath, 'utf8').split(/\r?\n/);

    for (const rm of rangeMatches) {
      const start = Number(rm[1]);
      const end = rm[2] ? Number(rm[2]) : start;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > fileLines.length) {
        throw new Error(
          `SLICE_RANGE_OUT_OF_BOUNDS (card L${entry.cardLine}): L${start}–${end} not in 1..${fileLines.length} for ${resolvedPath}`
        );
      }

      if (!allowBlacklist) {
        for (const rule of SLICE_BLACKLIST) {
          if (rule.fileRe.test(rawPath) || rule.fileRe.test(resolvedPath)) {
            if (start <= rule.end && end >= rule.start) {
              throw new Error(
                `SLICE_BLACKLIST_VIOLATION (card L${entry.cardLine}): L${start}–${end} overlaps ${rule.reason}`
              );
            }
          }
        }
      }

      const text = fileLines.slice(start - 1, end).join('\n');
      if (!text.trim()) {
        throw new Error(`SLICE_TEXT_EMPTY (card L${entry.cardLine}): ${resolvedPath} L${start}–${end}`);
      }

      if (!allowBlacklist) {
        for (const poison of SLICE_CONTENT_POISON_RULES) {
          if (poison.re.test(text)) {
            throw new Error(
              `SLICE_CONTENT_POISON_DETECTED (card L${entry.cardLine}, ${path.basename(resolvedPath)} L${start}–${end}): ${poison.reason}`
            );
          }
        }
      }

      results.push({
        index: results.length + 1,
        cardLine: entry.cardLine,
        rawPath,
        resolvedPath,
        basename: path.basename(resolvedPath),
        start,
        end,
        lineCount: end - start + 1,
        note,
        text,
        sha256: sha256(text)
      });
    }
  }

  return results;
}

export function formatSlicesForWarmup(slices) {
  return slices
    .map(s => {
      const notePart = s.note ? `（${s.note}）` : '';
      return `#### 选段 ${s.index}｜\`${s.basename}\` \`L${s.start}–${s.end}\`${notePart}\n\n${s.text.trim()}`;
    })
    .join('\n\n---\n\n');
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'showroom_slice_ext_'));
  try {
    const cleanFile = path.join(tmpDir, 'clean_fork.txt');
    fs.writeFileSync(cleanFile, Array.from({ length: 20 }, (_, i) => `第${i + 1}行：窗外的雨声落在旧屋檐上，屋里只剩水壶微响。`).join('\n'), 'utf8');
    const poisonFile = path.join(tmpDir, 'divider_poison.txt');
    fs.writeFileSync(poisonFile, ['第一行正常。', '第二行正常。', '※ ※ ※', '第四行正常。'].join('\n'), 'utf8');
    const blFile = path.join(tmpDir, 'sample_poison_a.md');
    fs.writeFileSync(blFile, Array.from({ length: 70 }, (_, i) => `L${i + 1}: 样本句`).join('\n'), 'utf8');

    // 1. Clean extraction
    const goodCard = [
      '# 《切片抽取自测》',
      '### 1. 场次与调音切片',
      '- **本场调音参考切片**：',
      `  - \`${cleanFile}\` \`L1–10\`（冷静留白节拍）`,
      '## 【中段】'
    ].join('\n');
    const extracted = extractSlices(goodCard, { workspaceRoot: tmpDir });
    assert.strictEqual(extracted.length, 1);
    assert.strictEqual(extracted[0].lineCount, 10);

    // 2. Blacklist fail-closed rejection (sample_poison_a L60)
    const poisonedCard = [
      '# 《黑名单自测》',
      '### 1. 场次',
      '- **本场调音参考切片**：',
      `  - \`${blFile}\` \`L55–65\`（撞 L60 禁区）`,
      '## 【中段】'
    ].join('\n');
    let blocked = false;
    try { extractSlices(poisonedCard, { workspaceRoot: tmpDir }); } catch (e) { blocked = /SLICE_BLACKLIST_VIOLATION/.test(e.message); }
    assert.ok(blocked, 'Must fail-closed on blacklisted slice range L60');

    // 3. ※ divider poison fail-closed rejection
    const dividerCard = [
      '# 《分隔符毒丸自测》',
      '### 1. 场次',
      '- **本场调音参考切片**：',
      `  - \`${poisonFile}\` \`L1–4\`（含特殊分节符）`,
      '## 【中段】'
    ].join('\n');
    let divBlocked = false;
    try { extractSlices(dividerCard, { workspaceRoot: tmpDir }); } catch (e) { divBlocked = /SLICE_CONTENT_POISON_DETECTED/.test(e.message); }
    assert.ok(divBlocked, 'Must fail-closed on ※ divider poison');

    // 4. PDF rejection
    const pdfCard = [
      '# 《PDF自测》',
      '### 1. 场次',
      '- **本场调音参考切片**：',
      '  - `examples/book.pdf` `L1–10`',
      '## 【中段】'
    ].join('\n');
    let pdfBlocked = false;
    try { extractSlices(pdfCard, { workspaceRoot: tmpDir }); } catch (e) { pdfBlocked = /SLICE_PDF_FORBIDDEN/.test(e.message); }
    assert.ok(pdfBlocked, 'Must fail-closed on .pdf slice path');

    console.log('[SELF-TEST PASS] slice_extractor.mjs verified (clean extract + blacklist + ※ poison fail-closed + pdf guard).');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  const args = process.argv.slice(2);
  let cardPath = '';
  let outPath = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) outPath = args[++i];
    else if (!args[i].startsWith('--') && !cardPath) cardPath = args[i];
  }
  if (!cardPath) {
    console.error('Usage: node slice_extractor_sandbox.mjs <story_card.md> [--out <warmup_slices.md>]');
    process.exit(2);
  }
  const raw = fs.readFileSync(path.resolve(cardPath), 'utf8');
  const slices = extractSlices(raw);
  const formatted = formatSlicesForWarmup(slices);
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(path.resolve(outPath), formatted + '\n', 'utf8');
  }
  console.log(
    JSON.stringify(
      {
        card: path.basename(cardPath),
        sliceCount: slices.length,
        totalLines: slices.reduce((a, b) => a + b.lineCount, 0),
        slices: slices.map(s => ({
          index: s.index,
          basename: s.basename,
          range: `L${s.start}–${s.end}`,
          lineCount: s.lineCount,
          note: s.note,
          sha256: s.sha256.slice(0, 12)
        }))
      },
      null,
      2
    )
  );
}
