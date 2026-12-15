#!/usr/bin/env node
/**
 * PPL 3 Deterministic Story Card Slicer & Non-Blocking Auditor (v1.4)
 * Physically isolates:
 *   - writer mode (default): Sections 1-6 (strips Section 7 / alias map & optional soft-cap)
 *   - editor mode (--mode editor): Sections 1-6 + Section 7.1-7.3 (strips soft-cap, tuning slices,
 *     seams path, and Section 7.4 alias map so Step 5 never hand-counts characters or leaks aliases)
 * Optional --audit (non-blocking by default, exit 0; pass --audit-strict to exit 1 on critical hits):
 *   - [AUDIT_CRITICAL_WARN]: tuning slice overlaps permanent blacklist ranges (incl. configurable blacklist ranges)
 *   - [AUDIT_WARN]: micro-action trigger wording in §1 slice notes, wenxi card missing human slice,
 *     or consecutive locked spoken lines in §6 missing speaker labels
 *
 * Usage:
 *   node slice_story_card.mjs <story_card.md> <out_card.md> [--strip-soft-cap] [--mode writer|editor] [--audit] [--audit-strict]
 *   node slice_story_card.mjs <story_card.md> --audit [--audit-strict]
 *   node slice_story_card.mjs --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

export function sliceForWriter(cardText, { stripSoftCap = false } = {}) {
  const lines = cardText.split(/\r?\n/);
  // Find Section 7 / 【下段 boundary regardless of Section 7 subtitle wording (Fail-Safe against alias leak!)
  let cutIdx = lines.findIndex(l => /^#{1,4}\s*(?:【下段|7[\.\s、])/.test(l.trim()));
  if (cutIdx === -1) cutIdx = lines.length;
  // Also trim trailing horizontal rule right before 【下段
  let end = cutIdx;
  while (end > 0 && (lines[end - 1].trim() === '' || lines[end - 1].trim() === '---')) {
    end--;
  }
  let sliced = lines.slice(0, end);
  // Strip YAML frontmatter and internal window banners so writer only sees clean story card content
  if (sliced[0]?.trim() === '---') {
    const closeYaml = sliced.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (closeYaml !== -1) sliced = sliced.slice(closeYaml + 1);
  }
  sliced = sliced
    .filter(l => {
      const t = l.trim();
      if (/^#{1,4}\s*【(?:上段|中段)/.test(t)) return false;
      if (/本场人物允许代称表/.test(t)) return false;
      if (stripSoftCap && /^-\s*\*\*体量软上限/.test(t)) return false;
      return true;
    })
    .map(l => (stripSoftCap ? l.replace(/、体量软上限/g, '') : l));
  return sliced.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function sliceForEditor(cardText) {
  let lines = cardText.split(/\r?\n/);
  if (lines[0]?.trim() === '---') {
    const closeYaml = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (closeYaml !== -1) lines = lines.slice(closeYaml + 1);
  }
  const out = [];
  let skipIndented = false;
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const t = rawLine.trim();
    if (skipIndented) {
      if (/^\s+(?:[-*]|\d+\.)\s/.test(rawLine)) continue;
      if (!t && i + 1 < lines.length && /^\s+(?:[-*]|\d+\.)\s/.test(lines[i + 1])) continue;
      skipIndented = false;
    }
    if (/^#{1,4}\s*【(?:上段|中段|下段)/.test(t)) continue;
    if (/^-\s*\*\*体量软上限/.test(t)) continue;
    if (/^-\s*\*\*只读接缝/.test(t)) {
      skipIndented = true;
      continue;
    }
    if (/^-\s*\*\*时空与接缝/.test(t)) {
      const cleaned = rawLine.replace(/[·•｜|]\s*[^·•｜|\n]*(?:接缝|seams)[^·•｜|\n]*/gi, '').replace(/时空与接缝/g, '时空').trimEnd();
      if (cleaned) out.push(cleaned);
      continue;
    }
    if (/^-\s*\*\*(?:本场调音参考切片|跨幕\s*Callback)/i.test(t)) {
      skipIndented = true;
      continue;
    }
    if (/本场人物允许代称表/.test(t)) {
      skipIndented = true;
      continue;
    }
    out.push(
      rawLine
        .replace(/、体量软上限/g, '')
        .replace(/与本场调音参考切片/g, '')
        .replace(/、接缝/g, '')
    );
  }
  return out.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function extractAliasLine(cardText) {
  const m = cardText.match(/本场人物允许代称表[^\n]*?[：:]\s*(.+)$/m);
  return m ? m[1].trim() : '';
}

export const DEFAULT_SLICE_BLACKLIST = [
  { fileRe: /sample_poison_a/i, start: 60, end: 60, reason: 'sample_poison_a L60 (empirical cross-scene scent contamination line)' },
  { fileRe: /sample_poison_b/i, start: 1079, end: 1079, reason: 'sample_poison_b L1079 (empirical 7/7 verbatim-echo poison line)' },
  { fileRe: /带上她的眼[睛晴]/i, start: 81, end: 85, reason: 'With Her Eyes L81-85 (OCR glue & section-divider poison range)' }
];

export function loadBlacklistRules(blacklistPath) {
  if (!blacklistPath) return DEFAULT_SLICE_BLACKLIST;
  const raw = JSON.parse(fs.readFileSync(blacklistPath, 'utf8'));
  return (Array.isArray(raw) ? raw : []).map(r => ({
    fileRe: new RegExp(r.filePattern, 'i'),
    start: Number(r.start),
    end: Number(r.end),
    reason: String(r.reason || 'custom blacklist rule')
  }));
}

const MICRO_ACTION_NOTE_RE = /(眼睫|眨动|眨了眨|耳根发热|耳根红|指节泛白|攥紧|拳头|睫毛|发颤|轻颤)/;

export function auditStoryCard(cardText, { blacklist = DEFAULT_SLICE_BLACKLIST } = {}) {
  const lines = cardText.split(/\r?\n/);
  const criticalWarnings = [];
  const warnings = [];

  // 1. Extract tuning-slice lines in Section 1 (before Section 2 / 【中段)
  let inSliceBlock = false;
  const sliceEntries = [];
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
        sliceEntries.push({ line: i + 1, text: t });
      }
    }
  }

  // 1a. Permanent blacklist line-range overlap check -> CRITICAL_WARN (non-blocking by default)
  let hasHumanSlice = false;
  for (const entry of sliceEntries) {
    if (/screenplays[\\/]/i.test(entry.text)) hasHumanSlice = true;
    const rangeMatches = [...entry.text.matchAll(/L(\d+)(?:\s*[-–—~]\s*L?(\d+))?/gi)];
    for (const rule of blacklist) {
      if (!rule.fileRe.test(entry.text)) continue;
      for (const rm of rangeMatches) {
        const a = Number(rm[1]);
        const b = rm[2] ? Number(rm[2]) : a;
        if (a <= rule.end && b >= rule.start) {
          criticalWarnings.push(`L${entry.line}: 调音切片区间 L${a}${b !== a ? `–${b}` : ''} 命中永久黑名单 ${rule.reason}（如属特殊需求可忽略，否则请切避该行）`);
        }
      }
    }
    // 1b. Parenthetical micro-action note check -> WARN
    const noteMatches = [...entry.text.matchAll(/[（(]([^）)]+)[）)]/g)];
    for (const nm of noteMatches) {
      const m = nm[1].match(MICRO_ACTION_NOTE_RE);
      if (m) {
        warnings.push(`L${entry.line}: 切片备注含具体微动作词「${m[1]}」，易诱发写手原样复制；建议改写为节奏/呼吸功能描述`);
      }
    }
  }

  // 1c. Daily / wenxi card missing human benchmark slice -> WARN
  const isBTier = /B\s*档|Track\s*B|高烈度动作|重头槽|<!--\s*槽：|RENDER_SLOT|GROK_SLOT/i.test(cardText);
  if (sliceEntries.length > 0 && !isBTier && !hasHumanSlice) {
    warnings.push('§1 调音切片：日常/文戏场当前未挂载人类白话切片（screenplays/），建议至少挂 1 段防 AI 套话漂变');
  }

  // 2. Section 6 consecutive spoken locked quotes missing speaker labels -> WARN
  let inSec6 = false;
  let unlabeledStreak = [];
  const flushStreak = () => {
    if (unlabeledStreak.length >= 2) {
      warnings.push(`§6 锁定台词 L${unlabeledStreak[0]}–L${unlabeledStreak.at(-1)}: 连续 ${unlabeledStreak.length} 句锁词未标说话人，请确认对话归属无歧义`);
    }
    unlabeledStreak = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^#{1,4}\s*6[\.\s、]/.test(t)) { inSec6 = true; continue; }
    if (inSec6 && /^#{1,4}\s*(?:【下段|7[\.\s、])/.test(t)) { flushStreak(); break; }
    if (!inSec6) continue;
    if (/^[🔒🔧]/.test(t)) {
      if (/^[🔒🔧]\s*【/.test(t)) { flushStreak(); continue; } // inner thought
      const hasSpeaker = /^[🔒🔧]\s*[^“”"：:]{1,16}[：:]\s*[“"]/.test(t);
      if (hasSpeaker) flushStreak();
      else unlabeledStreak.push(i + 1);
    } else if (/^——/.test(t)) {
      flushStreak();
    }
  }
  flushStreak();

  return { criticalWarnings, warnings };
}

export function formatAuditReport(audit) {
  const out = [];
  for (const c of audit.criticalWarnings) out.push(`[AUDIT_CRITICAL_WARN] ${c}`);
  for (const w of audit.warnings) out.push(`[AUDIT_WARN] ${w}`);
  if (out.length === 0) out.push('[AUDIT_CLEAN] 0 critical warnings, 0 warnings');
  return out.join('\n');
}

function runSelfTest() {
  const sample = [
    '---',
    'id: "TEST"',
    '---',
    '# 《测试卡》',
    '## 【上段 · 只给写手看】',
    '### 1. 场次、接缝、体量软上限与本场调音参考切片',
    '- **体量软上限**：约 ≤1,500 字',
    '- **只读接缝**：seams.md',
    '- **时空**：大堂',
    '- **本场调音参考切片（70 行）**：',
    '  - `examples/sample_scene.md` `L30–59`',
    '---',
    '## 【中段 · 写手与裁切官共看】',
    '### 6. 锁定台词与心音',
    '🔒 A：“你好。”',
    '---',
    '## 【下段 · 只给裁切官看（写手不可见）】',
    '### 7. 裁切官附页',
    '1. **免删（STET）**：锁定心音。',
    '4. **本场人物允许代称表（写手不可见）**：林岚→女孩；苏晴→女孩、大小姐。'
  ].join('\n');

  const out = sliceForWriter(sample, { stripSoftCap: true });
  assert.ok(out.includes('🔒 A：“你好。”'), 'Must preserve locked dialogue');
  assert.ok(!out.includes('裁切官'), 'Must physically strip Section 7');
  assert.ok(!out.includes('大小姐'), 'Must NOT leak alias map to writer');
  assert.ok(!out.includes('体量软上限'), 'Must strip soft-cap when requested');
  assert.ok(!out.includes('上段'), 'Must strip internal window banner');

  const ed = sliceForEditor(sample);
  assert.ok(ed.includes('### 7. 裁切官附页'), 'Editor mode must preserve Section 7');
  assert.ok(ed.includes('免删（STET）'), 'Editor mode must preserve STET');
  assert.ok(!ed.includes('体量软上限'), 'Editor mode must strip soft-cap');
  assert.ok(!ed.includes('1,500'), 'Editor mode must strip word count number');
  assert.ok(!ed.includes('调音参考切片'), 'Editor mode must strip tuning slices');
  assert.ok(!ed.includes('seams.md'), 'Editor mode must strip seams path');
  assert.ok(!ed.includes('大小姐'), 'Editor mode must strip alias map');

  assert.strictEqual(extractAliasLine(sample), '林岚→女孩；苏晴→女孩、大小姐。');

  // Test 2 (Red-Team 9d8073a0 + d7baa8a5): parenthesized soft-cap stripped, multi-line alias stripped, 時空 kept while seams stripped
  const edgeCard = [
    '# 《边缘卡》',
    '### 1. 场次',
    '- **时空与接缝**：INT. 大堂 · seams_readonly.md',
    '- **体量软上限（选填，仅主控内部参考）**：约 ≤1,500 字',
    '- **跨幕 Callback 原景切片**：',
    '  1. `examples/sample_scene.md` `L10–20`',
    '### 6. 锁定台词与心音',
    '🔒 A：“好。”',
    '### 7. 审校元信息',
    '4. **本场人物允许代称表**：',
    '  - 苏晴→大小姐。'
  ].join('\n');
  const wEdge = sliceForWriter(edgeCard, { stripSoftCap: true });
  assert.ok(!wEdge.includes('审校元信息') && !wEdge.includes('大小姐') && !wEdge.includes('1,500'), 'Writer must strip Sec7, alias & parenthesized soft-cap!');
  const eEdge = sliceForEditor(edgeCard);
  assert.ok(eEdge.includes('INT. 大堂') && !eEdge.includes('seams_readonly.md') && !eEdge.includes('Callback') && !eEdge.includes('1,500') && !eEdge.includes('大小姐'), 'Editor must keep scene header while stripping seams/Callback/soft-cap/multi-line alias!');

  console.log('[SELF-TEST PASS] slice_story_card v1.4 slicing verified.');

  // Test 3 (v1.4 --audit): clean card passes with 0 warnings; poisoned card catches blacklist, micro-action note, missing human slice & unlabeled quotes
  const cleanCard = [
    '# 《干净文戏卡》',
    '### 1. 场次与调音切片',
    '- **本场调音参考切片**：',
    '  - `screenplays/每周一次买下同班同学.md` `L36–51`（快切对话节奏）',
    '  - `examples/sample_poison_a.md` `L30–59`（第三人称日常留白）',
    '### 6. 锁定台词与心音',
    '🔒 林岚：“你好。”',
    '🔒 陈默：“嗯。”'
  ].join('\n');
  const aClean = auditStoryCard(cleanCard);
  assert.strictEqual(aClean.criticalWarnings.length, 0, 'Clean card should have 0 critical warnings');
  assert.strictEqual(aClean.warnings.length, 0, 'Clean card should have 0 warnings');

  const dirtyCard = [
    '# 《污染文戏卡》',
    '### 1. 场次与调音切片',
    '- **本场调音参考切片**：',
    '  - `examples/sample_poison_a.md` `L50–64`（耳根发热与贴近）',
    '  - `examples/sample_poison_b.md` `L1066–1094`（眼睫飞快眨动）',
    '### 6. 锁定台词与心音',
    '🔒 “第一句没说话人。”',
    '🔒 “第二句也没说话人。”'
  ].join('\n');
  const aDirty = auditStoryCard(dirtyCard);
  assert.strictEqual(aDirty.criticalWarnings.length, 2, `Expected 2 critical blacklist hits (sample_poison_a L60 + sample_poison_b L1079), got ${aDirty.criticalWarnings.length}`);
  assert.strictEqual(aDirty.warnings.length, 4, `Expected 4 soft warnings (2 micro-action notes + missing human slice + unlabeled streak), got ${aDirty.warnings.length}`);
  console.log('[SELF-TEST PASS] slice_story_card v1.4 audit verified (blacklist critical warn + soft heuristics, non-blocking by default).');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  const args = process.argv.slice(2);
  const stripSoftCap = args.includes('--strip-soft-cap');
  const doAudit = args.includes('--audit') || args.includes('--audit-strict');
  const auditStrict = args.includes('--audit-strict');
  const modeIdx = args.indexOf('--mode');
  const mode = modeIdx !== -1 ? args[modeIdx + 1] : 'writer';
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--mode') { i++; continue; }
    if (args[i].startsWith('--')) continue;
    pos.push(args[i]);
  }
  if (doAudit && pos.length === 1) {
    const raw = fs.readFileSync(path.resolve(pos[0]), 'utf8');
    const res = auditStoryCard(raw);
    console.log(formatAuditReport(res));
    process.exit(auditStrict && res.criticalWarnings.length > 0 ? 1 : 0);
  }
  if (pos.length < 2) {
    console.error('Usage: node slice_story_card.mjs <story_card.md> <out_card.md> [--strip-soft-cap] [--mode writer|editor] [--audit] [--audit-strict]');
    console.error('   or: node slice_story_card.mjs <story_card.md> --audit [--audit-strict]');
    process.exit(2);
  }
  const raw = fs.readFileSync(path.resolve(pos[0]), 'utf8');
  let strictFail = false;
  if (doAudit) {
    const res = auditStoryCard(raw);
    console.log(formatAuditReport(res));
    if (auditStrict && res.criticalWarnings.length > 0) strictFail = true;
  }
  const out = mode === 'editor' ? sliceForEditor(raw) : sliceForWriter(raw, { stripSoftCap });
  fs.mkdirSync(path.dirname(path.resolve(pos[1])), { recursive: true });
  fs.writeFileSync(path.resolve(pos[1]), out, 'utf8');
  console.log(`[SLICED:${mode}] ${pos[1]} (${out.split(/\r?\n/).length} lines)`);
  if (strictFail) process.exit(1);
}
