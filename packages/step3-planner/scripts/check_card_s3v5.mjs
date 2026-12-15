#!/usr/bin/env node
/**
 * s3v5.1 Deterministic Story Card Gate & Historical Baseline Scorer (Zero-Token)
 * - Strictly READ-ONLY against production ppl3_runtime/slice_story_card.mjs
 * - Enforces:
 *   1. slice_story_card.mjs --audit-strict + Section 7 + single-line alias map
 *   2. Pink-elephant isolation (banned words = 0 in writer view; soft-cap cleanly stripped)
 *   3. 1:1 Beat Count lock against 02_outline.md (when --outline provided)
 *   4. Expansion headroom ceiling: writerNonLockCjk / targetCjk <= maxRatio (default 0.45)
 *   5. Register decoupling & hygiene: 0 meta-jargon tags, 0 §4 parentheticals,
 *      no repeated garbage tics (>=3x), arrow-based construction syntax check
 *   6. Optional post-draft non-lock >=12-char verbatim copy scanner (--draft)
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sliceForWriter } from '../../core-guards/slice_story_card.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..', '..');
const PROD_SLICER = path.resolve(__dirname, '../../core-guards/slice_story_card.mjs');

const countCjk = (s) => (String(s || '').match(/[\u4e00-\u9fff]/g) || []).length;

function parseArgs(argv) {
  const out = { targetCjk: 4500, maxRatio: 0.45, bannedWords: ['系统'], selfTest: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--card') out.card = argv[++i];
    else if (a === '--outline') out.outline = argv[++i];
    else if (a === '--draft') out.draft = argv[++i];
    else if (a === '--target-cjk') out.targetCjk = Number(argv[++i]);
    else if (a === '--max-ratio') out.maxRatio = Number(argv[++i]);
    else if (a === '--banned-words') out.bannedWords = argv[++i].split(/[,，]/).map(s => s.trim()).filter(Boolean);
    else if (a === '--self-test') out.selfTest = true;
  }
  return out;
}

function extractSections(md) {
  const lines = md.split(/\r?\n/);
  const sec = { sec1: [], sec2: [], sec3: [], sec4: [], sec5: [], sec6: [], sec7: [] };
  let cur = null;
  for (const l of lines) {
    const t = l.trim();
    if (/^#{1,4}\s*1[\.\s、]/.test(t)) cur = 'sec1';
    else if (/^#{1,4}\s*2[\.\s、]/.test(t)) cur = 'sec2';
    else if (/^#{1,4}\s*3[\.\s、]/.test(t)) cur = 'sec3';
    else if (/^#{1,4}\s*4[\.\s、]/.test(t)) cur = 'sec4';
    else if (/^#{1,4}\s*5[\.\s、]/.test(t)) cur = 'sec5';
    else if (/^#{1,4}\s*6[\.\s、]/.test(t)) cur = 'sec6';
    else if (/^#{1,4}\s*(?:7[\.\s、]|【下段)/.test(t)) cur = 'sec7';
    if (cur) sec[cur].push(l);
  }
  return Object.fromEntries(Object.entries(sec).map(([k, v]) => [k, v.join('\n')]));
}

function parseOutlineSectionCount(outlineMd) {
  // Count distinct section numbers in summary/detail table rows like | **第 1 节** | or | 第1节 |
  const nums = new Set();
  for (const m of outlineMd.matchAll(/\|\s*\*{0,2}第\s*(\d+)\s*节\*{0,2}\s*\|/g)) {
    nums.add(Number(m[1]));
  }
  if (nums.size > 0) return nums.size;
  for (const m of outlineMd.matchAll(/^#{1,4}\s*第\s*(\d+)\s*节/gm)) {
    nums.add(Number(m[1]));
  }
  return nums.size;
}

function extractLockedStrings(sec6Text) {
  const locked = [];
  for (const line of sec6Text.split(/\r?\n/)) {
    if (!line.includes('🔒')) continue;
    for (const m of line.matchAll(/[“「『"]([^”」』"]+)[”」』"]/g)) {
      const cjk = (m[1].match(/[\u4e00-\u9fff]/g) || []).join('');
      if (cjk.length >= 4) locked.push(cjk);
    }
  }
  return locked;
}

function measureVerbatimCopy(writerText, sec6Text, draftText, minRun = 12) {
  const locked = extractLockedStrings(sec6Text);
  let cardCjk = (writerText.match(/[\u4e00-\u9fff]/g) || []).join('');
  let draftCjk = (draftText.match(/[\u4e00-\u9fff]/g) || []).join('');
  for (const lk of locked) {
    cardCjk = cardCjk.split(lk).join('｜');
    draftCjk = draftCjk.split(lk).join('｜');
  }
  const index = new Set();
  for (let i = 0; i <= cardCjk.length - minRun; i++) {
    const sub = cardCjk.slice(i, i + minRun);
    if (!sub.includes('｜')) index.add(sub);
  }
  const marked = new Uint8Array(draftCjk.length);
  for (let i = 0; i <= draftCjk.length - minRun; i++) {
    const sub = draftCjk.slice(i, i + minRun);
    if (!sub.includes('｜') && index.has(sub)) {
      for (let j = i; j < i + minRun; j++) marked[j] = 1;
    }
  }
  let copiedChars = 0, runs = 0, maxRun = 0, curRun = 0;
  for (let i = 0; i < marked.length; i++) {
    if (marked[i]) {
      copiedChars++;
      curRun++;
      if (curRun > maxRun) maxRun = curRun;
    } else if (curRun > 0) {
      runs++;
      curRun = 0;
    }
  }
  if (curRun > 0) runs++;
  const denom = Math.max(1, draftCjk.replace(/｜/g, '').length);
  return {
    minRun,
    copiedChars,
    draftNonLockCjk: denom,
    copyRatioPct: +(copiedChars * 100 / denom).toFixed(2),
    runCount: runs,
    maxRun
  };
}

export function evaluateCard({ cardPath, cardText, outlineText = '', targetCjk = 4500, maxRatio = 0.45, bannedWords = ['系统'], draftText = '' }) {
  const raw = cardText ?? fs.readFileSync(cardPath, 'utf8');
  const writerStripped = sliceForWriter(raw, { stripSoftCap: true });
  const secs = extractSections(raw);
  const writerSecs = extractSections(writerStripped);

  // 1. Run production slice_story_card.mjs --audit-strict if file exists on disk
  let strictAuditOk = true;
  let strictAuditOut = 'skipped(in-memory)';
  if (cardPath && fs.existsSync(cardPath)) {
    const res = spawnSync(process.execPath, [PROD_SLICER, cardPath, '--audit-strict'], { encoding: 'utf8' });
    strictAuditOk = res.status === 0;
    strictAuditOut = (res.stdout + res.stderr).trim();
  }
  const hasSec7 = /#{1,4}\s*(?:7[\.\s、]|【下段)/.test(raw);
  const aliasLine = raw.split(/\r?\n/).find(l => /本场人物允许代称表/.test(l)) || '';
  const hasAliasLine = aliasLine.includes('→') || aliasLine.includes('->');

  // 2. Pink elephant & soft-cap strip
  const bannedHits = {};
  for (const w of bannedWords) {
    const n = (writerStripped.match(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
    if (n > 0) bannedHits[w] = n;
  }
  const metaBanLeak = /(?:严禁|禁止|绝不)(?:出现|使用).{0,8}(?:系统|禁词)/.test(writerStripped);
  const softCapLeak = /目标体量\s*\d|体量软上限|\d[,\d]{2,}\s*[–—\-~～]\s*\d[,\d]{2,}\s*字/.test(writerSecs.sec1);

  // 3. Beat count & 1:1 outline lock
  const sec4Body = writerSecs.sec4
    .split(/\r?\n/)
    .filter(l => !/^#{1,4}\s*4[\.\s、]/.test(l.trim()) && !/^>\s*档位界定/.test(l.trim()) && !/^```/.test(l.trim()))
    .join('\n');
  const beatMatches = [...sec4Body.matchAll(/^卡\s*(\d+)\s*[｜|]\s*([^｜|\n]+)[｜|]/gm)];
  const beatCount = beatMatches.length;
  const beatGears = beatMatches.map(m => ({ beat: Number(m[1]), gear: m[2].trim() }));
  const outlineSections = outlineText ? parseOutlineSectionCount(outlineText) : null;
  const beatLockOk = outlineSections ? beatCount === outlineSections : beatCount > 0;

  // 4. Expansion headroom (writerNonLockCjk = §1 non-slice + §2 + §3 + §4 + §5)
  const sec1NoSlices = writerSecs.sec1
    .split(/\r?\n/)
    .filter(l => !/^\s*-\s*`?[A-Za-z]:\\/.test(l))
    .join('\n');
  const sec1Cjk = countCjk(sec1NoSlices);
  const sec2Cjk = countCjk(writerSecs.sec2);
  const sec3Cjk = countCjk(writerSecs.sec3);
  const sec4Cjk = countCjk(sec4Body);
  const sec5Cjk = countCjk(writerSecs.sec5);
  const sec6Cjk = countCjk(writerSecs.sec6);
  const writerNonLockCjk = sec1Cjk + sec2Cjk + sec3Cjk + sec4Cjk + sec5Cjk;
  const maxAllowedCjk = Math.round(targetCjk * maxRatio);
  const ratio = +(writerNonLockCjk / Math.max(1, targetCjk)).toFixed(3);
  const headroomOk = writerNonLockCjk <= maxAllowedCjk;

  // 5. Register decoupling & garbage-tic hygiene
  const jargonRe = /〔硬〕|〔软〕|【心理撤场】|催化性失常|三板斧|骨血皮|行为副题|门控|品类自定|外观自定|动作与听感自定/g;
  const jargonHits = writerStripped.match(jargonRe) || [];

  const sec4Parens = [...sec4Body.matchAll(/（[^）]{4,}）/g)].map(m => m[0]);

  const tics = ['半拍', '微微', '轻轻', '缓缓', '随即', '实打实', '顺理成章', '不由得', '下意识'];
  const ticScope = writerSecs.sec2 + '\n' + writerSecs.sec3 + '\n' + sec4Body + '\n' + writerSecs.sec5;
  const ticCounts = {};
  const ticOverflows = [];
  for (const t of tics) {
    const n = (ticScope.match(new RegExp(t, 'g')) || []).length;
    if (n > 0) ticCounts[t] = n;
    if (n >= 3) ticOverflows.push(`${t}×${n}`);
  }

  const arrowCount = (sec4Body.match(/->|→/g) || []).length;
  // Detect prose-ready long lyrical clauses inside §4 (>=38 CJK between structural breaks/periods/arrows)
  const proseSpans = [];
  for (const line of sec4Body.split(/\r?\n/)) {
    const cleaned = line.replace(/^卡\s*\d+\s*[｜|][^｜|]+[｜|]/, '').trim();
    if (!cleaned) continue;
    for (const seg of cleaned.split(/[。！？；]|->|→/)) {
      const n = countCjk(seg);
      if (n >= 40) proseSpans.push({ cjk: n, sample: seg.trim().slice(0, 36) + '…' });
    }
  }

  // 6. Optional draft verbatim copy check
  const copyStats = draftText ? measureVerbatimCopy(writerStripped, writerSecs.sec6, draftText, 12) : null;

  const failures = [];
  if (!strictAuditOk) failures.push(`PROD_AUDIT_STRICT_FAIL: ${strictAuditOut}`);
  if (!hasSec7) failures.push('MISSING_SEC7_ISOLATION');
  if (!hasAliasLine) failures.push('MISSING_SINGLE_LINE_ALIAS');
  if (Object.keys(bannedHits).length > 0) failures.push(`BANNED_WORD_IN_WRITER_VIEW: ${JSON.stringify(bannedHits)}`);
  if (metaBanLeak) failures.push('PINK_ELEPHANT_META_BAN_IN_WRITER_VIEW');
  if (softCapLeak) failures.push('SOFT_CAP_NOT_STRIPPED_FROM_SEC1');
  if (!beatLockOk) failures.push(`BEAT_LOCK_MISMATCH: card=${beatCount} vs outline=${outlineSections}`);
  if (!headroomOk) failures.push(`CARD_TOO_FAT: writerNonLockCjk=${writerNonLockCjk} > max=${maxAllowedCjk} (ratio=${ratio} > ${maxRatio})`);
  if (jargonHits.length > 0) failures.push(`META_JARGON_LEAK: ${[...new Set(jargonHits)].join(', ')}`);
  if (sec4Parens.length > 0) failures.push(`SEC4_PARENTHETICAL_LEAK (${sec4Parens.length}): ${sec4Parens.slice(0, 3).join(' | ')}`);
  if (ticOverflows.length > 0) failures.push(`GARBAGE_TIC_OVERFLOW: ${ticOverflows.join(', ')}`);
  if (proseSpans.length >= 3) failures.push(`PROSE_READY_SYNTAX_RISK: ${proseSpans.length} clauses >=40 CJK without structural arrows`);
  if (copyStats && copyStats.copyRatioPct > 15) failures.push(`DRAFT_VERBATIM_COPY_FAIL: ${copyStats.copyRatioPct}% (>15%)`);

  const warnings = [];
  if (beatCount > 0 && arrowCount < beatCount) warnings.push(`LOW_ARROW_DENSITY: arrows=${arrowCount} < beats=${beatCount}`);
  if (proseSpans.length > 0 && proseSpans.length < 3) warnings.push(`LONG_CLAUSE_WARN: ${proseSpans.length} clause(s) >=40 CJK`);
  if (copyStats && copyStats.copyRatioPct > 10 && copyStats.copyRatioPct <= 15) warnings.push(`DRAFT_VERBATIM_COPY_WARN: ${copyStats.copyRatioPct}%`);

  return {
    pass: failures.length === 0,
    cardPath: cardPath || '(in-memory)',
    targetCjk,
    maxRatio,
    maxAllowedCjk,
    metrics: {
      writerNonLockCjk,
      ratio,
      bySection: { sec1Cjk, sec2Cjk, sec3Cjk, sec4Cjk, sec5Cjk, sec6Cjk },
      beatCount,
      outlineSections,
      beatGears,
      arrowCount,
      sec4ParensCount: sec4Parens.length,
      jargonCount: jargonHits.length,
      ticCounts,
      longClauseCount: proseSpans.length,
      strictAuditOk,
      hasSec7,
      hasAliasLine,
      softCapLeak
    },
    copyStats,
    failures,
    warnings
  };
}

function runSelfTest() {
  const goodCard = `# 《测试》Step 3 故事卡
## 【上段 · 只给写手看】
### 1. 场次、接缝与本场调音参考切片
- **时空**：雾港旧站台与小厨房，第一人称回忆体。
- **体量软上限**：4,000–5,000 字。
- **只读接缝**：独立成篇，无外部接缝。
- **本场调音参考切片**：
  - \`packages/step3-planner/examples/tuning_fork_excerpt.txt\` \`L1–15\`（取克制留白）
## 【中段 · 写手与裁切官共看】
### 2. 人物、空间与贯穿道具事实（按需取用，非必全写清单）
- **人物**：甲、乙。
### 3. 视点与镜头原则
贴甲视角，禁写乙内心。
### 4. 分拍卡片
\`\`\`text
卡1｜停留｜[动作物件链] 甲看曲线 -> 记时间 -> 关窗看黄昏。
  水下动因：习惯存证。
  停笔落点：锁屏入兜。
卡2｜重音｜[动作物件链] 乙蹲身托旧碗 -> 放回地砖 -> 抱甲 -> 甲追问 -> 乙手抖语断。
  水下动因：真情撞破防线。
  停笔落点：按停终端。
\`\`\`
### 5. 防演歪提醒
- 克制白描。
### 6. 锁定台词与心音
\`\`\`text
—— 卡1 ——
🔒 甲：“总要有一个人记得。”
\`\`\`
## 【下段 · 只给裁切官看（写手不可见）】
### 7. 裁切官附页与审校元信息
1. 严禁出现“系统”二字。
4. 本场人物允许代称表：甲→我；乙→他。
`;
  const outline = `| 节号 | 节题 |\n| :---: | :--- |\n| **第 1 节** | 一 |\n| **第 2 节** | 二 |`;
  const rGood = evaluateCard({ cardText: goodCard, outlineText: outline, targetCjk: 4500 });
  assert.strictEqual(rGood.pass, true, `Expected good card PASS, got: ${JSON.stringify(rGood.failures)}`);

  const badCard = goodCard.replace('卡1｜停留｜', '卡1｜停留｜严禁出现系统。（这是括号解说）半拍半拍半拍〔硬〕');
  const rBad = evaluateCard({ cardText: badCard, outlineText: outline, targetCjk: 4500 });
  assert.strictEqual(rBad.pass, false);
  assert.ok(rBad.failures.some(f => f.startsWith('BANNED_WORD_IN_WRITER_VIEW')));
  assert.ok(rBad.failures.some(f => f.startsWith('SEC4_PARENTHETICAL_LEAK')));
  assert.ok(rBad.failures.some(f => f.startsWith('META_JARGON_LEAK')));
  assert.ok(rBad.failures.some(f => f.startsWith('GARBAGE_TIC_OVERFLOW')));
  console.log('[SELF_TEST_PASS] All assertions verified cleanly.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = parseArgs(process.argv.slice(2));
  if (args.selfTest) {
    runSelfTest();
    process.exit(0);
  }
  if (!args.card) {
    console.error('Usage: node check_card_s3v5.mjs --card <card.md> [--outline <outline.md>] [--target-cjk 4500] [--max-ratio 0.45] [--draft <draft.md>]');
    process.exit(2);
  }
  const outlineText = args.outline ? fs.readFileSync(args.outline, 'utf8') : '';
  const draftText = args.draft ? fs.readFileSync(args.draft, 'utf8') : '';
  const res = evaluateCard({
    cardPath: args.card,
    outlineText,
    targetCjk: args.targetCjk,
    maxRatio: args.maxRatio,
    bannedWords: args.bannedWords,
    draftText
  });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.pass ? 0 : 1);
}
