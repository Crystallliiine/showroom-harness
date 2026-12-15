#!/usr/bin/env node
/**
 * s3v4 Deterministic Agent-Native CLI Toolkit (0 Token / <0.1s)
 *
 * Subcommands:
 *   1. inspect-raw     --files <f1,f2,...> [--target-cjk <N>] [--json]
 *        Deterministic X-ray of messy raw inputs before Phase 1 thinking:
 *        file CJK/role breakdown, noisy-draft dominance warnings, verbatim quotes
 *        with translationese/length hints, ban/exclusion cues, entity counts, scene budget.
 *
 *   2. validate-intake <00_intake_and_skeleton.md> [--allow-override] [--json]
 *        Hard gate enforcing the 5 Bidirectional No-Go Redlines (NG-1..NG-5),
 *        Emperor approval (or explicit --allow-override), exclusions, legal-blank protection,
 *        and scene skeleton displacement & count sanity before Phase 3 may start.
 *
 *   3. audit-plan      <01_master_plan.md> [--intake <00_intake.md>] [--target-cjk <N>]
 *                      [--form <short|serial>] [--role <short_self_contained|serial_act|wenxi_master|wuxi_plug>]
 *                      [--ack <rule:reason>] [--json]
 *        Tool-in-the-Loop compiler/linter run BY the Step 3 director agent itself:
 *        restores strict baseline thickness gates (4200 / 3900 / 1050 / 3200),
 *        detects cross-section DRY duplication (8-char CJK shingles across §1-§6),
 *        catches skin/simile leaks, internal architecture jargon leaks, §1-§6 pink-elephant bans,
 *        missing subtext in key beats, beat-count drift, and locked-line conservation.
 *
 *   4. compile         --master <01_master_plan.md> --cut-sheet <cut_sheet.json>
 *                      --out-dir <dir> [--intake <00_intake.md>] [--target-cjk <N>] [--json]
 *        Lossless beat/lock remapping + verified [0槽安全] slice expansion + standard 3-section
 *        PPL3 card wrapping + restored strict audit + production slice_story_card.mjs --audit-strict
 *        + <s4_0_warm_preview.md> generation.
 *
 *   5. --self-test
 *        Fast deterministic self-test suite verifying all 4 subcommands.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  extractSlices,
  formatSlicesForWarmup,
  DEFAULT_WORKSPACE_ROOT
} from './slice_extractor.mjs';
import {
  SLICE_REGISTRY,
  parseMasterScriptPlan,
  compileSingleCard,
  compileAndVerifyDraw,
  remapBeatRefsInText
} from './s3v4_compiler.mjs';
import {
  sliceForWriter,
  sliceForEditor,
  extractAliasLine
} from '../../core-guards/slice_story_card.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = DEFAULT_WORKSPACE_ROOT || path.resolve(__dirname, '../../..');
const PROD_SLICER_PATH = path.resolve(__dirname, '../../core-guards/slice_story_card.mjs');

// Restored STRICT baseline caps (explicitly rolling back the undisclosed 7174d147 L846 widening 7500/5400/1350)
export const STRICT_CAPS = {
  shortHardCjk: 4200,
  shortWarnCjk: 3400,
  shortTargetRatioHard: 0.90,
  shortTargetRatioWarn: 0.72,
  shortMaxBeatsWarn: 9,
  shortMaxBeatsHard: 11,
  shortBgHardCjk: 1850,
  shortBgWarnCjk: 1400,
  serialActHardCjk: 3200,
  serialActWarnCjk: 2750,
  wenxiMasterHardCjk: 3900,
  wenxiMasterWarnCjk: 3450,
  wuxiPlugHardCjk: 1050,
  wuxiPlugWarnCjk: 850
};

export function countCjk(text) {
  return (String(text || '').match(/[\u4e00-\u9fff]/g) || []).length;
}

function makeCheck(id, ok, severity, evidence, repair, location = null) {
  return { id, ok: Boolean(ok), severity, location, evidence, repair };
}

function parseAcks(ackArgs = []) {
  const map = new Map();
  for (const raw of ackArgs) {
    const idx = raw.indexOf(':');
    if (idx > 0) {
      map.set(raw.slice(0, idx).trim(), raw.slice(idx + 1).trim());
    } else if (raw.trim()) {
      map.set(raw.trim(), 'acknowledged');
    }
  }
  return map;
}

function parseArgs(argv) {
  const cmd = argv[0] && !argv[0].startsWith('-') ? argv[0] : null;
  const startIdx = cmd ? 1 : 0;
  const positional = [];
  const flags = { ack: [], file: [] };
  for (let i = startIdx; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') flags.json = true;
    else if (a === '--self-test') flags.selfTest = true;
    else if (a === '--allow-override') flags.allowOverride = true;
    else if (a === '--files' && argv[i + 1]) flags.files = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--file' && argv[i + 1]) flags.file.push(argv[++i]);
    else if (a === '--target-cjk' && argv[i + 1]) flags.targetCjk = Number(argv[++i]);
    else if (a === '--intake' && argv[i + 1]) flags.intake = argv[++i];
    else if (a === '--form' && argv[i + 1]) flags.form = argv[++i];
    else if (a === '--role' && argv[i + 1]) flags.role = argv[++i];
    else if (a === '--master' && argv[i + 1]) flags.master = argv[++i];
    else if (a === '--cut-sheet' && argv[i + 1]) flags.cutSheet = argv[++i];
    else if (a === '--out-dir' && argv[i + 1]) flags.outDir = argv[++i];
    else if (a === '--case' && argv[i + 1]) flags.caseName = argv[++i];
    else if (a === '--ack' && argv[i + 1]) flags.ack.push(argv[++i]);
    else if (!a.startsWith('-')) positional.push(a);
  }
  return { cmd, positional, flags };
}

// ============================================================================
// 1. inspect-raw: Deterministic raw-material X-ray before Phase 1 thinking
// ============================================================================
export function inspectRawFiles(filePaths, { targetCjk = 0 } = {}) {
  const files = [];
  const quotedLines = [];
  const banAndExclusionCues = [];
  const latinFreq = new Map();
  const cjkTermFreq = new Map();
  let inferredTargetCjk = targetCjk || 0;

  const banRe = /(严禁|禁止|不准|不得|不要写|不要|别写|不能出现|不出现|绝不出现|绝不|排除|不含|删掉|去掉|别出现|禁出)/;
  const quoteRe = /[“「]([^”」\n]{2,140})[”」]/g;
  const targetNumRe = /(?:目标|总字数|篇幅|控制在|大约|约)\s*([0-9]{3,5}|[0-9]+(?:\.[0-9]+)?\s*[kK万])/g;

  for (const fp of filePaths) {
    const abs = path.resolve(fp);
    if (!fs.existsSync(abs)) {
      throw new Error(`Input file not found: ${abs}`);
    }
    const raw = fs.readFileSync(abs, 'utf8');
    const lines = raw.split(/\r?\n/);
    const cjk = countCjk(raw);
    const base = path.basename(abs);
    const lower = base.toLowerCase();

    // Heuristic role classification
    const nonEmptyLines = lines.filter(l => l.trim().length > 0);
    const avgLineCjk = nonEmptyLines.length ? Math.round(cjk / nonEmptyLines.length) : 0;
    let guessedRole = 'raw_outline_or_notes';
    if (/gt|creator|notes|brief|spec|consensus|批注|修改单|定调/.test(lower)) {
      guessedRole = 'creator_authority_notes';
    } else if (/prompt|chat|interview|qq|debate|对话|访谈/.test(lower)) {
      guessedRole = 'creator_dialogue_or_prompt';
    } else if (/outline|大纲|提纲/.test(lower)) {
      guessedRole = 'raw_outline';
    } else if (/raw|draft|初稿|一稿|ver[a-z]/i.test(lower) && avgLineCjk >= 45) {
      guessedRole = 'existing_draft_prose';
    }

    files.push({
      file: base,
      path: abs,
      lines: lines.length,
      cjk,
      avgLineCjk,
      guessedRole
    });

    // Infer target CJK if not supplied
    if (!inferredTargetCjk) {
      for (const m of raw.matchAll(targetNumRe)) {
        const token = m[1].trim();
        let val = 0;
        if (/[万]$/.test(token)) val = Math.round(parseFloat(token) * 10000);
        else if (/[kK]$/.test(token)) val = Math.round(parseFloat(token) * 1000);
        else val = parseInt(token, 10);
        if (val >= 800 && val <= 30000) {
          inferredTargetCjk = val;
          break;
        }
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNo = i + 1;

      const bm = line.match(banRe);
      if (bm) {
        const idx = bm.index || 0;
        const start = Math.max(0, idx - 30);
        const end = Math.min(line.length, idx + 90);
        banAndExclusionCues.push({
          file: base,
          line: lineNo,
          snippet: line.slice(start, end).trim()
        });
      }

      for (const qm of line.matchAll(quoteRe)) {
        const quote = qm[1].trim();
        const qCjk = countCjk(quote);
        if (qCjk < 2 && quote.length < 3) continue;
        const qFlags = [];
        if (qCjk > 50) qFlags.push('LONG_QUOTE_CHECK_SPLIT');
        if (/(?:的话|那个……|这样的事情|如此这般|也就是说|怎么说呢)/.test(quote)) {
          qFlags.push('POSSIBLE_TRANSLATIONESE_OR_FILLER');
        }
        quotedLines.push({
          file: base,
          line: lineNo,
          quote,
          cjk: qCjk,
          flags: qFlags
        });
      }

      // Track Latin names (Capitalized words >=3 chars)
      for (const lm of line.matchAll(/\b([A-Z][a-z]{2,15})\b/g)) {
        const w = lm[1];
        if (!/^(The|And|But|For|Not|You|She|His|Her|With|From|This|That|Step|Act|INT|EXT|POV|Line|File|Note|True|False)$/.test(w)) {
          latinFreq.set(w, (latinFreq.get(w) || 0) + 1);
        }
      }
      // Track speaker/entity patterns like `XX：` or `**XX**`
      for (const sm of line.matchAll(/(?:^|\*\*|[-•]\s*)([\u4e00-\u9fff]{2,4})(?:\*\*|[：:])/g)) {
        const term = sm[1];
        if (!/^(时间|地点|人物|背景|剧情|设定|大纲|备注|说明|注意|核心|重点|场景|对话|心理|动作|结语|总结|问题|回答)$/.test(term)) {
          cjkTermFreq.set(term, (cjkTermFreq.get(term) || 0) + 1);
        }
      }
    }
  }

  // Noise dominance detection: existing draft prose overpowering creator notes
  const draftFiles = files.filter(f => f.guessedRole === 'existing_draft_prose');
  const authorityFiles = files.filter(f => f.guessedRole !== 'existing_draft_prose');
  const draftCjk = draftFiles.reduce((s, f) => s + f.cjk, 0);
  const authCjk = authorityFiles.reduce((s, f) => s + f.cjk, 0);
  const noiseDominanceWarnings = [];
  if (draftFiles.length > 0 && authorityFiles.length > 0 && draftCjk >= Math.max(1500, authCjk)) {
    noiseDominanceWarnings.push(
      `旧稿/初稿体量 (${draftCjk} CJK: ${draftFiles.map(f => f.file).join(', ')}) 已超过或持平全部主创指令/笔记 (${authCjk} CJK)：` +
      `Phase 1 必须显式执行「主创定调/对话 > 旧稿正文」，仅从旧稿抽取生活细节矿，剥离其可能跑偏的说教/设定外壳！`
    );
  }

  const topLatin = [...latinFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([term, count]) => ({ term, count }));
  const topCjk = [...cjkTermFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([term, count]) => ({ term, count }));

  const effectiveTarget = inferredTargetCjk || (draftCjk > 0 ? draftCjk : 4500);
  const recommendedSceneBudget = {
    inferredTargetProseCjk: effectiveTarget,
    shortFictionScenes: effectiveTarget <= 6500 ? '6–8 场（硬预警 >9 场）' : '8–12 场',
    shortCardNonLockGoldenCjk: `${Math.round(effectiveTarget * 0.35)}–${Math.round(effectiveTarget * 0.65)} CJK`,
    shortCardHardCapCjk: Math.min(STRICT_CAPS.shortHardCjk, Math.round(effectiveTarget * STRICT_CAPS.shortTargetRatioHard))
  };

  return {
    tool: 's3v4_cli.inspect-raw',
    fileCount: files.length,
    totalCjk: files.reduce((s, f) => s + f.cjk, 0),
    files,
    noiseDominanceWarnings,
    quotedLineCount: quotedLines.length,
    flaggedQuotes: quotedLines.filter(q => q.flags.length > 0),
    quotedLinesSample: quotedLines.slice(0, 40),
    banAndExclusionCues,
    entityHints: { latin: topLatin, cjkMarkers: topCjk },
    recommendedSceneBudget
  };
}

// ============================================================================
// 2. validate-intake: Hard Early-Stop & Skeleton Gate before Phase 3
// ============================================================================
export function validateIntakeFile(filePath, { allowOverride = false, acks = new Map() } = {}) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    return {
      tool: 's3v4_cli.validate-intake',
      ok: false,
      exitCode: 1,
      checks: [makeCheck('intake.file-exists', false, 'blocking', `文件不存在: ${abs}`, '先在 Phase 1 落盘 00_intake_and_skeleton.md')]
    };
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const checks = [];

  // Parse frontmatter
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = {};
  if (fmMatch) {
    for (const line of fmMatch[1].split(/\r?\n/)) {
      const m = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+?)\s*$/);
      if (m) fm[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  checks.push(makeCheck(
    'intake.frontmatter',
    Boolean(fmMatch),
    'blocking',
    fmMatch ? `frontmatter 字段: ${Object.keys(fm).join(', ')}` : '缺少 YAML frontmatter',
    '在文件顶部补齐 frontmatter（含 form / target_prose_cjk / approval_status）'
  ));

  // Check NG-1..NG-5 explicit status
  const ngStatus = {};
  const noGoList = [];
  const overrideList = [];
  const missingNg = [];
  for (let n = 1; n <= 5; n++) {
    const code = `NG-${n}`;
    const re = new RegExp(`${code}[^\\n]*\\b(PASS|EXEMPT|NO_GO|PROVISIONAL_OVERRIDE)\\b`, 'i');
    const m = raw.match(re);
    if (!m) {
      missingNg.push(code);
    } else {
      const st = m[1].toUpperCase();
      ngStatus[code] = st;
      if (st === 'NO_GO') noGoList.push(code);
      if (st === 'PROVISIONAL_OVERRIDE') overrideList.push(code);
    }
  }

  checks.push(makeCheck(
    'intake.nogo-all-declared',
    missingNg.length === 0,
    'blocking',
    missingNg.length ? `缺少显式判定的红线项: ${missingNg.join(', ')}` : `NG-1..NG-5 全部已显式判定: ${JSON.stringify(ngStatus)}`,
    '逐项写明 NG-1 至 NG-5 的状态（PASS / EXEMPT(原因) / NO_GO(漏洞) / PROVISIONAL_OVERRIDE(假设)）'
  ));

  checks.push(makeCheck(
    'intake.nogo-early-stop-clear',
    noGoList.length === 0,
    'blocking',
    noGoList.length ? `存在未解除的 NO_GO 早停红线: ${noGoList.join(', ')}` : '无未解除的 NO_GO 红线',
    '立刻 Early Stop 调用 ask_question 请主创拍板解雷；严禁带 NO_GO 强行进入 Phase 3'
  ));

  if (overrideList.length > 0) {
    checks.push(makeCheck(
      'intake.override-authorized',
      allowOverride,
      'blocking',
      allowOverride
        ? `已获 --allow-override 授权暂行推进: ${overrideList.join(', ')}`
        : `出现未授权的 PROVISIONAL_OVERRIDE (${overrideList.join(', ')})，未传 --allow-override`,
      '仅在主创显式授权「去修道批奏折」或沙盒自动化回归传 --allow-override 时允许 PROVISIONAL_OVERRIDE'
    ));
  }

  // Approval check
  const approval = (fm.approval_status || '').toLowerCase();
  const approvedOk = approval === 'approved_by_emperor' || (allowOverride && approval === 'emperor_override');
  checks.push(makeCheck(
    'intake.emperor-approval',
    approvedOk,
    'blocking',
    `approval_status=${approval || '(empty)'}, allowOverride=${allowOverride}`,
    '将半页骨架通过 ask_question 呈主创点「准」后更新 approval_status: approved_by_emperor（或显式免请示传 --allow-override）'
  ));

  // Mandatory governance sections
  const hasExclusions = /已排除走向/.test(raw);
  const hasLegalBlanks = /合法(?:艺术)?留白/.test(raw);
  checks.push(makeCheck(
    'intake.exclusions-declared',
    hasExclusions,
    'blocking',
    hasExclusions ? '已单列「已排除走向」' : '缺少「已排除走向」声明',
    '明确写出本篇排除的旧线、跑偏风味或废方案（无则写「无」）'
  ));
  checks.push(makeCheck(
    'intake.legal-blanks-declared',
    hasLegalBlanks,
    'blocking',
    hasLegalBlanks ? '已单列「合法留白保护」' : '缺少「合法留白保护」清单',
    '写明哪些刻意留白必须保护、严禁写手或审稿擅自填死'
  ));

  // Parse scene skeleton rows (either markdown table rows starting with `| 场1` / `| 卡1` / `| 1` or bullet lines `- 场1｜`)
  const skeletonLines = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (/^\|\s*(?:场|卡|S)\d+\b/.test(t) || /^[-*]\s*(?:\*\*)?(?:场|卡|S)\d+\b/.test(t)) {
      skeletonLines.push(t);
    }
  }
  const sceneCount = skeletonLines.length;
  checks.push(makeCheck(
    'intake.skeleton-present',
    sceneCount >= 2,
    'blocking',
    `识别到 ${sceneCount} 条场次骨架行`,
    '用 `| 场1 | 档位 | 起手态 → 实质变化 → 落点态 |` 或 `- 场1｜档位｜起手 → 变化 → 落点` 写出全篇骨架'
  ));

  const missingArrow = skeletonLines.filter(l => !/(→|->)/.test(l));
  checks.push(makeCheck(
    'intake.skeleton-displacement',
    sceneCount > 0 && missingArrow.length === 0,
    'blocking',
    missingArrow.length ? `${missingArrow.length} 条骨架行缺少「起手 → 落点」位移箭头` : '全部骨架行均显式标明实质位移',
    '每场骨架必写 `起手态 → 实质变化 → 落点态`，无实质变化的废场请合并或删除'
  ));

  const form = (fm.form || '').toLowerCase();
  const targetProseCjk = Number(fm.target_prose_cjk || 0);
  const isShort = /short|短篇|中短篇/.test(form) || (/中短篇/.test(raw) && !/长篇连载/.test(raw));
  if (isShort && (targetProseCjk === 0 || targetProseCjk <= 6500)) {
    const acked = acks.has('intake.short-scene-budget');
    if (sceneCount > STRICT_CAPS.shortMaxBeatsHard && !acked) {
      checks.push(makeCheck(
        'intake.short-scene-budget',
        false,
        'blocking',
        `中短篇骨架场数过多 (${sceneCount} > ${STRICT_CAPS.shortMaxBeatsHard})，极易重演碎拍注水`,
        '将 4,000–6,000 字中短篇收敛至 6–8 个核心场次，或合并相邻碎拍'
      ));
    } else if (sceneCount > STRICT_CAPS.shortMaxBeatsWarn) {
      checks.push(makeCheck(
        'intake.short-scene-budget',
        acked,
        'advisory',
        `中短篇骨架场数偏多 (${sceneCount} > ${STRICT_CAPS.shortMaxBeatsWarn})${acked ? ` [ACK: ${acks.get('intake.short-scene-budget')}]` : ''}`,
        '建议收敛至 6–8 场，若确需拆细请用 --ack intake.short-scene-budget:<理由> 登记'
      ));
    }
  }

  const blockingFails = checks.filter(c => !c.ok && c.severity === 'blocking');
  const advisoryWarns = checks.filter(c => !c.ok && c.severity === 'advisory');
  return {
    tool: 's3v4_cli.validate-intake',
    file: abs,
    ok: blockingFails.length === 0,
    exitCode: blockingFails.length === 0 ? 0 : 1,
    meta: { form, targetProseCjk, approvalStatus: approval, sceneCount, ngStatus },
    blockingCount: blockingFails.length,
    advisoryCount: advisoryWarns.length,
    checks
  };
}

// ============================================================================
// 3. audit-plan: In-Loop Compiler/Linter run BY the Step 3 director agent
// ============================================================================
function splitMasterSections(raw) {
  const lines = raw.split(/\r?\n/);
  // Support both master plan (`## 一、...` .. `## 七、...`) and compiled card (`### 1.` .. `### 7.`)
  const secMap = { pre: [], s1: [], s2: [], s2_4: [], s3: [], s4: [], s5: [], s6: [], s7: [] };
  let cur = 'pre';
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const t = l.trim();
    if (/^#{2,3}\s*(?:一[、.\s]|1[.\s、])/.test(t)) cur = 's1';
    else if (/^#{2,3}\s*(?:二[、.\s]|2[.\s、])/.test(t)) cur = 's2';
    else if (/^#{3,4}\s*4[.\s、].*后台事实/.test(t)) cur = 's2_4';
    else if (/^#{2,3}\s*(?:三[、.\s]|3[.\s、])/.test(t)) cur = 's3';
    else if (/^#{2,3}\s*(?:四[、.\s]|4[.\s、])/.test(t)) cur = 's4';
    else if (/^#{2,3}\s*(?:五[、.\s]|5[.\s、])/.test(t)) cur = 's5';
    else if (/^#{2,3}\s*(?:六[、.\s]|6[.\s、])/.test(t)) cur = 's6';
    else if (/^#{2,3}\s*(?:【下段|七[、.\s]|7[.\s、])/.test(t)) cur = 's7';
    else if (/^#{2,3}\s*(?:八[、.\s]|8[.\s、])/.test(t)) cur = 's7';
    secMap[cur].push({ line: i + 1, text: l });
  }
  return secMap;
}

function extractCjkShingles(text, n = 8) {
  const clean = String(text || '').replace(/[^\u4e00-\u9fff]/g, '');
  const set = new Set();
  for (let i = 0; i + n <= clean.length; i++) {
    set.add(clean.slice(i, i + n));
  }
  return set;
}

function parseBeatsFromText(raw) {
  const lines = raw.split(/\r?\n/);
  const beats = [];
  let current = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const m = l.match(/^卡(\d+)｜([^｜\n]+)｜(.*)$/);
    if (m) {
      if (current) beats.push(current);
      current = {
        num: Number(m[1]),
        gear: m[2].trim(),
        head: m[3].trim(),
        startLine: i + 1,
        lines: [{ line: i + 1, text: l }]
      };
    } else if (current) {
      if (/^```/.test(l.trim()) || /^#{2,3}\s*/.test(l.trim())) {
        beats.push(current);
        current = null;
      } else {
        current.lines.push({ line: i + 1, text: l });
      }
    }
  }
  if (current) beats.push(current);
  return beats;
}

export function auditPlanFile(planPath, { intakePath = null, targetCjk = 0, form = '', role = '', acks = new Map() } = {}) {
  const abs = path.resolve(planPath);
  if (!fs.existsSync(abs)) {
    return {
      tool: 's3v4_cli.audit-plan',
      ok: false,
      exitCode: 1,
      checks: [makeCheck('plan.file-exists', false, 'blocking', `文件不存在: ${abs}`, '先写出 01_master_plan.md')]
    };
  }
  const raw = fs.readFileSync(abs, 'utf8');
  const sec = splitMasterSections(raw);
  const checks = [];

  // Writer-visible text = s1..s6 (excluding YAML frontmatter & §7 editor-only)
  const writerLines = [...sec.s1, ...sec.s2, ...sec.s2_4, ...sec.s3, ...sec.s4, ...sec.s5, ...sec.s6];
  const writerText = writerLines.map(x => x.text).join('\n');
  const writerTotalCjk = countCjk(writerText);

  // Locked dialogue CJK in §6
  const lockedLines = sec.s6.filter(x => /^\s*🔒/.test(x.text));
  const lockedCjk = lockedLines.reduce((s, x) => s + countCjk(x.text), 0);
  const writerNonLockCjk = Math.max(0, writerTotalCjk - lockedCjk);

  // Background CJK (§1 + §2 + §2.4 + §3 + §5 + §6 non-lock)
  const bgLines = [...sec.s1, ...sec.s2, ...sec.s2_4, ...sec.s3, ...sec.s5, ...sec.s6.filter(x => !/^\s*[🔒🔧]/.test(x.text))];
  const bgCjk = bgLines.reduce((s, x) => s + countCjk(x.text), 0);

  // Determine effective form, role, targetCjk from intake or frontmatter/text
  let effectiveForm = form.toLowerCase();
  let effectiveRole = role.toLowerCase();
  let effectiveTarget = targetCjk || 0;
  let intakeSkeletonCount = 0;
  let intakeLockAnchors = [];

  if (!effectiveRole) {
    const rm = raw.match(/^\s*role\s*:\s*["']?([a-zA-Z0-9_-]+)["']?/m);
    if (rm) effectiveRole = rm[1].toLowerCase();
  }
  if (!effectiveForm) {
    if (/中短篇/.test(sec.s1.map(x => x.text).join('\n'))) effectiveForm = 'short';
    else if (/长篇连载/.test(sec.s1.map(x => x.text).join('\n'))) effectiveForm = 'serial';
  }
  if (intakePath && fs.existsSync(path.resolve(intakePath))) {
    const intakeRaw = fs.readFileSync(path.resolve(intakePath), 'utf8');
    const tfm = intakeRaw.match(/^\s*target_prose_cjk\s*:\s*(\d+)/m);
    if (!effectiveTarget && tfm) effectiveTarget = Number(tfm[1]);
    const ffm = intakeRaw.match(/^\s*form\s*:\s*["']?([^\n"']+)["']?/m);
    if (!effectiveForm && ffm) effectiveForm = ffm[1].toLowerCase();
    for (const l of intakeRaw.split(/\r?\n/)) {
      const t = l.trim();
      if (/^\|\s*(?:场|卡|S)\d+\b/.test(t) || /^[-*]\s*(?:\*\*)?(?:场|卡|S)\d+\b/.test(t)) intakeSkeletonCount++;
      const lm = t.match(/🔒[^“「]*[“「]([^”」]{4,100})[”」]/);
      if (lm) intakeLockAnchors.push(lm[1].trim());
    }
  }

  const isShort = /short|短篇|中短篇/.test(effectiveForm) || effectiveRole === 'short_self_contained';
  const beats = parseBeatsFromText(sec.s4.map(x => x.text).join('\n'));
  const beatStartOffset = sec.s4.length ? sec.s4[0].line - 1 : 0;
  for (const b of beats) {
    b.absStartLine = b.startLine + beatStartOffset;
    b.cjk = countCjk(b.lines.map(x => x.text).join('\n'));
  }

  // CHECK 1: Restored STRICT thickness / anatomical-inversion gates
  if (isShort) {
    const ratioHard = effectiveTarget > 0 ? Math.round(effectiveTarget * STRICT_CAPS.shortTargetRatioHard) : STRICT_CAPS.shortHardCjk;
    const hardCap = Math.min(STRICT_CAPS.shortHardCjk, ratioHard);
    const ratioWarn = effectiveTarget > 0 ? Math.round(effectiveTarget * STRICT_CAPS.shortTargetRatioWarn) : STRICT_CAPS.shortWarnCjk;
    const warnCap = Math.min(STRICT_CAPS.shortWarnCjk, ratioWarn);

    if (writerNonLockCjk > hardCap) {
      checks.push(makeCheck(
        'plan.thickness-inversion',
        false,
        'blocking',
        `中短篇写手非锁词区严重倒挂 (${writerNonLockCjk} CJK > 严格红线 ${hardCap} CJK${effectiveTarget ? `，目标正文 ${effectiveTarget} CJK 的 ${Math.round((writerNonLockCjk / effectiveTarget) * 100)}%` : ''})`,
        '请立即对照下方跨栏重复与过厚分拍定位，用 edit_file 砍掉跨栏复述与替写正文的冗余描述，压回目标正文 35%–65% 干爽区间'
      ));
    } else if (writerNonLockCjk > warnCap) {
      const acked = acks.has('plan.thickness-warn');
      checks.push(makeCheck(
        'plan.thickness-warn',
        acked,
        'advisory',
        `中短篇写手非锁词区偏厚 (${writerNonLockCjk} CJK > ${warnCap} CJK)${acked ? ` [ACK: ${acks.get('plan.thickness-warn')}]` : ''}`,
        '核查是否可进一步抽水；若确有充分信息量，用 --ack plan.thickness-warn:<理由> 显式放行'
      ));
    } else {
      checks.push(makeCheck(
        'plan.thickness-ok',
        true,
        'blocking',
        `中短篇写手非锁词区体量健康 (${writerNonLockCjk} CJK <= ${hardCap} CJK)`,
        ''
      ));
    }

    // Background bloat check (specifically catches the Changzhou 3,000-CJK background problem!)
    if (bgCjk > STRICT_CAPS.shortBgHardCjk) {
      checks.push(makeCheck(
        'plan.background-bloat',
        false,
        'blocking',
        `中短篇非分拍背景说明区（§1+§2+§3+§5+§6非锁词）过度臃肿 (${bgCjk} CJK > ${STRICT_CAPS.shortBgHardCjk} CJK，占写手区 ${Math.round((bgCjk / Math.max(1, writerNonLockCjk)) * 100)}%)`,
        '按单一定义律（DRY）删掉 §1/§3/§5/§6 里对 §2 人物、道具弧与后台事实的重复转述，每条核心事实全卡只留一处'
      ));
    } else if (bgCjk > STRICT_CAPS.shortBgWarnCjk) {
      const acked = acks.has('plan.background-bloat-warn');
      checks.push(makeCheck(
        'plan.background-bloat-warn',
        acked,
        'advisory',
        `中短篇背景说明区偏胖 (${bgCjk} CJK > ${STRICT_CAPS.shortBgWarnCjk} CJK)${acked ? ` [ACK: ${acks.get('plan.background-bloat-warn')}]` : ''}`,
        '检查 §3/§5/§6 是否复述了 §2 已写过的设定或底牌'
      ));
    }
  } else if (effectiveRole === 'wuxi_plug') {
    checks.push(makeCheck(
      'plan.wuxi-plug-cap',
      writerNonLockCjk <= STRICT_CAPS.wuxiPlugHardCjk,
      'blocking',
      `纯武戏短卡写手区 ${writerNonLockCjk} CJK (严格红线 <= ${STRICT_CAPS.wuxiPlugHardCjk} CJK)`,
      '抽干纯武戏卡的修辞皮肉与慢镜头流水账，只留物理关节链与急刹'
    ));
  } else if (effectiveRole === 'wenxi_master') {
    checks.push(makeCheck(
      'plan.wenxi-master-cap',
      writerNonLockCjk <= STRICT_CAPS.wenxiMasterHardCjk,
      'blocking',
      `全篇文戏母卡（扣锁词）${writerNonLockCjk} CJK (严格红线 <= ${STRICT_CAPS.wenxiMasterHardCjk} CJK，锚定 20_wenxi 封板带 3,669 CJK)`,
      '删去跨栏重复解释与非核心过场注水，把母卡压回 3,900 CJK 以内'
    ));
  } else if (effectiveRole === 'serial_act') {
    checks.push(makeCheck(
      'plan.serial-act-cap',
      writerNonLockCjk <= STRICT_CAPS.serialActHardCjk,
      'blocking',
      `连载单幕写手区（扣锁词）${writerNonLockCjk} CJK (严格红线 <= ${STRICT_CAPS.serialActHardCjk} CJK)`,
      '按单处落户去重，避免单幕卡逼近或超过单幕正文体量'
    ));
  } else if (!isShort && effectiveTarget > 0) {
    const serialMasterHard = Math.min(5000, Math.round(effectiveTarget * STRICT_CAPS.shortTargetRatioHard));
    checks.push(makeCheck(
      'plan.serial-master-cap',
      writerNonLockCjk <= serialMasterHard,
      'blocking',
      `连载全篇总单（扣锁词）${writerNonLockCjk} CJK (严格红线 <= ${serialMasterHard} CJK，目标全篇正文 ${effectiveTarget} CJK 的 ${Math.round((writerNonLockCjk / effectiveTarget) * 100)}%)`,
      '删去跨栏重复与过场注水，避免后续编译为 wenxi_master / 分幕卡时超厚倒挂'
    ));
  }

  // CHECK 2: Cross-section DRY duplication across background sections (§1, §2, §2.4, §3, §5, §6 non-lock)
  const bgBuckets = [
    ['§1定位', sec.s1.map(x => x.text).join('\n')],
    ['§2底账', sec.s2.map(x => x.text).join('\n')],
    ['§2.4后台', sec.s2_4.map(x => x.text).join('\n')],
    ['§3视点', sec.s3.map(x => x.text).join('\n')],
    ['§5防演歪', sec.s5.map(x => x.text).join('\n')],
    ['§6非锁词', sec.s6.filter(x => !/^\s*[🔒🔧]/.test(x.text)).map(x => x.text).join('\n')]
  ];
  const shingleToBuckets = new Map();
  for (const [bName, bText] of bgBuckets) {
    for (const sh of extractCjkShingles(bText, 5)) {
      if (!shingleToBuckets.has(sh)) shingleToBuckets.set(sh, new Set());
      shingleToBuckets.get(sh).add(bName);
    }
  }
  const repeated3Plus = [];
  const repeatedPairs = new Map();
  for (const [sh, bSet] of shingleToBuckets.entries()) {
    if (bSet.size >= 4) {
      repeated3Plus.push({ phrase: sh, sections: [...bSet] });
    } else if (bSet.size === 2) {
      const pairKey = [...bSet].sort().join(' ↔ ');
      repeatedPairs.set(pairKey, (repeatedPairs.get(pairKey) || 0) + 1);
    }
  }
  // Collapse overlapping 5-grams into representative hits
  const topMultiHits = [];
  for (const h of repeated3Plus) {
    if (!topMultiHits.some(prev => prev.phrase.includes(h.phrase.slice(0, 3)) || h.phrase.includes(prev.phrase.slice(0, 3)))) {
      topMultiHits.push(h);
    }
  }
  const heavyPairs = [...repeatedPairs.entries()].filter(([, cnt]) => cnt >= 35).sort((a, b) => b[1] - a[1]);

  if (topMultiHits.length >= 2 || heavyPairs.length >= 2) {
    checks.push(makeCheck(
      'plan.cross-section-dry',
      false,
      'blocking',
      `检出跨栏车轱辘复读：${topMultiHits.length} 处核心短语跨越 ≥4 节（例：${topMultiHits.slice(0, 4).map(h => `「${h.phrase}」@${h.sections.join('/')}`).join('；') || '无'}）；高频双节重合：${heavyPairs.slice(0, 3).map(([k, v]) => `${k}(${v}块)`).join('，') || '无'}`,
      '严格执行 DRY 单处落户：同一背景事实/道具弧/反转底牌只保留在 §2 或 §3 唯一位置，删掉 §1/§5/§6 里的同义复述'
    ));
  } else {
    checks.push(makeCheck(
      'plan.cross-section-dry',
      true,
      'blocking',
      `跨栏重复检测通过（4 节以上复读 ${topMultiHits.length} 处，高频重合对 ${heavyPairs.length} 组）`,
      ''
    ));
  }

  // CHECK 3: Skin/Simile leak inside §4 beats
  const simileHits = [];
  const simileRe = /(像[^，。\n]{2,14}(?:一样|似的|般|的(?:一道|一片|一只|一把|一团|一层))|犹如|宛若|仿佛|宛如)/g;
  for (const x of sec.s4) {
    // Skip any quoted literal dialogue inside beat line
    const cleaned = x.text.replace(/[“「][^”」]*[”」]/g, '');
    for (const m of cleaned.matchAll(simileRe)) {
      simileHits.push(`L${x.line}:「${m[0]}」`);
    }
  }
  checks.push(makeCheck(
    'plan.no-skin-similes',
    simileHits.length === 0,
    'blocking',
    simileHits.length ? `§4 分拍区偷写了文学比喻皮肉: ${simileHits.slice(0, 6).join(', ')}` : '§4 分拍区零文学比喻皮肉泄露',
    '删除 §4 中的比喻修辞，改为不可逆动作与物理结果，把修辞生长权 100% 留给 Step 4 写手'
  ));

  // CHECK 4: Internal architecture jargon leak into writer-visible §1-§6
  const jargonRe = /(骨血皮|骨\/血\/皮|镜头\s*20\/80|20\/80\s*理论|缺肢效应|可见发动机|Early\s*Stop|NO-GO|契约审计|欠条逾期|低熵坍缩|读感约束|白熊效应|解剖倒挂)/i;
  const jargonHits = [];
  for (const x of writerLines) {
    const m = x.text.match(jargonRe);
    if (m) jargonHits.push(`L${x.line}:「${m[0]}」`);
  }
  checks.push(makeCheck(
    'plan.no-internal-jargon',
    jargonHits.length === 0,
    'blocking',
    jargonHits.length ? `写手可见区 (§1-§6) 渗入内部架构黑话: ${jargonHits.join(', ')}` : '写手可见区零内部架构黑话泄露',
    '立刻从 §1-§6 删除上述内部管线术语，改用纯故事/剧作白话表达'
  ));

  // CHECK 5: Pink-elephant ban phrasing leaked into §1-§6 (must live ONLY in §7.3!)
  const pinkRe = /(?:全文|正文|叙述)?(?:严禁|绝不|严防|禁)出现[“「"'`][^”」"'`\n]{1,12}[”」"'`]|禁出[“「"'`][^”」"'`\n]{1,12}[”」"'`]/;
  const pinkHits = [];
  for (const x of writerLines) {
    if (/叙述层禁出“我”/.test(x.text)) continue; // Allowed standard slice registry note in §1
    const m = x.text.match(pinkRe);
    if (m) pinkHits.push(`L${x.line}:「${m[0]}」`);
  }
  checks.push(makeCheck(
    'plan.no-pink-elephant-in-writer-view',
    pinkHits.length === 0,
    'blocking',
    pinkHits.length ? `写手可见区 (§1-§6) 出现禁用词粉红大象提示: ${pinkHits.join(', ')}` : '写手可见区零禁用词粉红大象泄露',
    '把所有“全文严禁出现某词”红线整体移至「七、审校底线」第 3 条（写手不可见区）'
  ));

  // CHECK 6: 重音 beats MUST have subtext (unless 【心理撤场】); 锤点/停留 missing subtext is advisory (allows pure physical/external-camera punch!)
  const missingAccentSubtext = [];
  const missingSoftSubtext = [];
  for (const b of beats) {
    const body = b.lines.map(x => x.text).join('\n');
    const isAccent = /^重音/.test(b.gear);
    const isPunchOrPause = /^(锤点|停留)/.test(b.gear);
    const isExempt = /【心理撤场】/.test(body);
    const hasSubtext = /水下动机|心理动线/.test(body);
    if (isAccent && !isExempt && !hasSubtext) {
      missingAccentSubtext.push(`卡${b.num}(${b.gear})@L${b.absStartLine}`);
    } else if (isPunchOrPause && !isExempt && !hasSubtext) {
      missingSoftSubtext.push(`卡${b.num}(${b.gear})@L${b.absStartLine}`);
    }
  }
  checks.push(makeCheck(
    'plan.key-beats-subtext',
    missingAccentSubtext.length === 0,
    'blocking',
    missingAccentSubtext.length ? `重音拍缺失水下动机（且未标【心理撤场】）: ${missingAccentSubtext.join(', ')}` : `全部重音拍均具备水下动机或【心理撤场】声明（共 ${beats.length} 拍）`,
    '为上述重音拍补齐在场人物的口语水下动机（嘴上 vs 水下真要什么），纯高速对抗高潮则标 心理动线：【心理撤场】'
  ));
  if (missingSoftSubtext.length > 0) {
    const acked = acks.has('plan.punch-pause-subtext');
    checks.push(makeCheck(
      'plan.punch-pause-subtext',
      acked,
      'advisory',
      `锤点/停留拍未挂水下动机（若属纯外部镜头或物理冷开场可豁免）: ${missingSoftSubtext.join(', ')}${acked ? ` [ACK: ${acks.get('plan.punch-pause-subtext')}]` : ''}`,
      '确认是否刻意纯外部白描，若是则保留或用 --ack plan.punch-pause-subtext:<理由> 登记'
    ));
  }

  // CHECK 7: Scene count alignment with approved skeleton & short-fiction fragmentation guard
  if (isShort && beats.length > STRICT_CAPS.shortMaxBeatsHard) {
    const acked = acks.has('plan.short-beat-fragmentation');
    checks.push(makeCheck(
      'plan.short-beat-fragmentation',
      acked,
      'blocking',
      `中短篇分拍过碎 (${beats.length} 拍 > ${STRICT_CAPS.shortMaxBeatsHard} 拍上限)`,
      '将短篇相邻微拍合并回 6–8 个有呼吸感的核心场次，避免把短篇写成 13 拍流水账'
    ));
  } else if (intakeSkeletonCount > 0 && Math.abs(beats.length - intakeSkeletonCount) > 2) {
    const acked = acks.has('plan.skeleton-beat-drift');
    checks.push(makeCheck(
      'plan.skeleton-beat-drift',
      acked,
      'advisory',
      `总单拍数 (${beats.length}) 偏离已批准骨架场数 (${intakeSkeletonCount}) 超过 2 场${acked ? ` [ACK: ${acks.get('plan.skeleton-beat-drift')}]` : ''}`,
      '核对是否违背皇帝批准的骨架结构，或用 --ack plan.skeleton-beat-drift:<理由> 说明微调原因'
    ));
  }

  // CHECK 7b: Strict sequential beat numbering (1..N with zero duplicates or gaps — catches double-remap bugs!)
  const beatNums = beats.map(b => b.num);
  const expectedSeq = beats.map((_, i) => i + 1);
  const seqOk = beats.length > 0 && beatNums.every((n, i) => n === expectedSeq[i]);
  checks.push(makeCheck(
    'plan.beat-numbering-sequential',
    seqOk,
    'blocking',
    seqOk
      ? `§4 分拍编号严格连续（卡1–卡${beats.length}，无跳号无重号）`
      : `§4 分拍编号异常（实际：[${beatNums.map(n => `卡${n}`).join(', ')}]，应严格为卡1..卡${beats.length}）`,
    '修正 §4 分拍序号（或排查编译器重映射逻辑）使其严格为 卡1..卡N 连续递增'
  ));

  // CHECK 8: Locked line conservation against intake anchors
  if (intakeLockAnchors.length > 0) {
    const missingLocks = intakeLockAnchors.filter(q => !raw.includes(q));
    checks.push(makeCheck(
      'plan.lock-conservation',
      missingLocks.length === 0,
      'blocking',
      missingLocks.length ? `缺失 ${missingLocks.length}/${intakeLockAnchors.length} 条骨架登记的锁定原话: ${missingLocks.slice(0, 3).join(' | ')}` : `${intakeLockAnchors.length}/${intakeLockAnchors.length} 条骨架锁定原话 100% 守恒`,
      '将缺失的主创原话原字归位到 §6 锁定台词区'
    ));
  }

  const blockingFails = checks.filter(c => !c.ok && c.severity === 'blocking');
  const advisoryWarns = checks.filter(c => !c.ok && c.severity === 'advisory');
  return {
    tool: 's3v4_cli.audit-plan',
    file: abs,
    ok: blockingFails.length === 0,
    exitCode: blockingFails.length === 0 ? 0 : 1,
    metrics: {
      form: effectiveForm || 'unspecified',
      role: effectiveRole || 'master_plan',
      targetProseCjk: effectiveTarget || null,
      writerTotalCjk,
      lockedCjk,
      writerNonLockCjk,
      backgroundCjk: bgCjk,
      beatCount: beats.length,
      maxBeatCjk: beats.reduce((m, b) => Math.max(m, b.cjk), 0)
    },
    blockingCount: blockingFails.length,
    advisoryCount: advisoryWarns.length,
    checks
  };
}

// ============================================================================
// 4. compile: Lossless compilation + STRICT audit + prod slicer verification
// ============================================================================
export function compileAndVerifyStrict({ masterPath, cutSheetPath, outDir, intakePath = null, targetCjk = 0, caseName = '', acks = new Map() }) {
  const absOut = path.resolve(outDir);
  const rawCutText = fs.readFileSync(path.resolve(cutSheetPath), 'utf8');
  const cutJsonMatch = rawCutText.match(/```json\s*([\s\S]*?)```/i);
  const cutSpecObj = JSON.parse((cutJsonMatch ? cutJsonMatch[1] : rawCutText).trim());
  const cutSheetErrorsByFile = new Map();

  // Hard cut-sheet discipline checks (catches lazy flash_lite verbatim dump & cross-pool slice pollution)
  const isMultiCard = (cutSpecObj.cards || []).length > 1 || (cutSpecObj.target_mode && cutSpecObj.target_mode !== 'short_single');
  for (const spec of cutSpecObj.cards || []) {
    const errs = [];
    if (isMultiCard && spec.use_master_sections_verbatim === true) {
      errs.push(`多卡分卷模式 (${cutSpecObj.target_mode}) 严禁设置 use_master_sections_verbatim: true，必须按本卡实际在场范围裁剪 sec2_facts/sec3_pov/sec5_guardrails/sec7_editor 以防剧透与背景超厚`);
    }
    if (isMultiCard && (!Array.isArray(spec.sec2_facts) || spec.sec2_facts.length === 0)) {
      errs.push(`多卡分卷模式必须裁剪填写非空 sec2_facts`);
    }
    if (isMultiCard && (!spec.sec7_editor || !spec.sec7_editor.alias_line)) {
      errs.push(`多卡分卷模式必须填写本卡单行 sec7_editor.alias_line`);
    }
    const sids = Array.isArray(spec.slice_ids) ? [...new Set(spec.slice_ids)] : [];
    if (sids.length < 1 || sids.length > 3) {
      errs.push(`每张卡 slice_ids 须精选 1–3 个短 ID（当前 ${sids.length} 个），严禁把整池短 ID 全部堆入`);
    }
    if (spec.genre === 'vn_action' && sids.some(id => !id.startsWith('ACT_'))) {
      errs.push(`纯武戏/动作卡 (genre=vn_action) 只准选 ACT_* 短 ID，当前混入非动作池: ${sids.filter(id => !id.startsWith('ACT_')).join(', ')}`);
    }
    if (spec.genre === 'vn_campus' && !sids.some(id => id.startsWith('VN_WEEKLY_') || id.startsWith('VN_ADULT_'))) {
      errs.push(`文戏卡 (genre=vn_campus) 须至少含 1 个外部人类白话短 ID (VN_WEEKLY_* 或 VN_ADULT_*)`);
    }
    cutSheetErrorsByFile.set(spec.filename, errs);
  }

  // Reuse proven lossless compiler from compile_s3v3.mjs to generate wrapped cards + warm previews
  const baseRes = compileAndVerifyDraw({
    masterPath: path.resolve(masterPath),
    cutSheetPath: path.resolve(cutSheetPath),
    outDir: absOut,
    caseId: caseName || ''
  });

  const strictCardResults = [];
  let allStrictPass = baseRes.droppedMasterLocks.length === 0 && baseRes.missingRawAnchors.length === 0;

  for (const c of baseRes.cards) {
    const outPath = path.join(absOut, c.file);
    const warmPreviewPath = path.resolve(WORKSPACE_ROOT, c.previewPath || '');
    // Do not pass full-episode intakePath when auditing individual split sub-cards (prevents false skeleton-beat-drift on 2-beat/4-beat sub-cards)
    const cardAudit = auditPlanFile(outPath, {
      intakePath: isMultiCard ? null : intakePath,
      targetCjk: c.role === 'short_self_contained' ? targetCjk : 0,
      role: c.role,
      acks
    });

    // Run production slice_story_card.mjs --audit-strict and verify physical isolation
    let prodExit = 0;
    let prodOutput = '';
    try {
      prodOutput = execFileSync(process.execPath, [PROD_SLICER_PATH, outPath, '--audit-strict'], { encoding: 'utf8' }).trim();
    } catch (e) {
      prodExit = e.status || 1;
      prodOutput = `${e.stdout || ''}\n${e.stderr || ''}`.trim();
    }

    const cardRaw = fs.readFileSync(outPath, 'utf8');
    const wView = sliceForWriter(cardRaw);
    const eView = sliceForEditor(cardRaw);
    const aliasLine = extractAliasLine(cardRaw);
    const isolationErrors = [];
    if (/本场人物允许代称表|裁切官附页/.test(wView)) isolationErrors.push('WRITER_VIEW_LEAKED_SEC7');
    if (/本场人物允许代称表|本场调音参考切片/.test(eView)) isolationErrors.push('EDITOR_VIEW_LEAKED_SLICE_OR_ALIAS');
    if (!aliasLine) isolationErrors.push('MISSING_SINGLE_LINE_ALIAS_MAP');

    // Verify slices resolve cleanly with 0 errors
    const slices = extractSlices(cardRaw, { workspaceRoot: WORKSPACE_ROOT });
    if (!Array.isArray(slices) || slices.length === 0) {
      isolationErrors.push('SLICE_EXTRACTOR_EMPTY');
    } else {
      const badSlices = slices.filter(s => s.error || !s.text);
      if (badSlices.length) isolationErrors.push(`SLICE_EXTRACTOR_FAIL: ${badSlices.map(s => s.error || s.path).join('; ')}`);
    }

    const cutErrs = cutSheetErrorsByFile.get(c.file) || [];
    const cardErrors = [...(c.errors || []), ...cutErrs];
    const cardPass = cardErrors.length === 0 && cardAudit.ok && prodExit === 0 && isolationErrors.length === 0;
    if (!cardPass) allStrictPass = false;

    strictCardResults.push({
      filename: c.file,
      outPath,
      warmPreviewPath,
      role: c.role,
      genre: c.genre,
      strictPass: cardPass,
      metrics: cardAudit.metrics,
      compilerErrors: cardErrors,
      strictBlocking: cardAudit.checks.filter(x => !x.ok && x.severity === 'blocking'),
      strictAdvisory: cardAudit.checks.filter(x => !x.ok && x.severity === 'advisory'),
      isolationErrors,
      prodSlicerExit: prodExit,
      prodSlicerOutput: prodOutput
    });
  }

  const manifest = {
    tool: 's3v4_cli.compile',
    ok: allStrictPass,
    exitCode: allStrictPass ? 0 : 1,
    masterPath: path.resolve(masterPath),
    cutSheetPath: path.resolve(cutSheetPath),
    outDir: absOut,
    droppedLocks: baseRes.droppedMasterLocks,
    missingAnchors: baseRes.missingRawAnchors,
    cards: strictCardResults
  };
  fs.writeFileSync(path.join(absOut, 's3v4_verification_manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

// ============================================================================
// 5. Built-in Self-Test (--self-test)
// ============================================================================
function runSelfTest() {
  const tmpDir = path.join(path.resolve(__dirname, '../..'), '_selftest_tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    // Test 1: inspect-raw catches noisy draft dominance, quotes, and ban cues
    const fAuth = path.join(tmpDir, 'creator_notes.md');
    const fDraft = path.join(tmpDir, 'raw_draft.txt');
    fs.writeFileSync(fAuth, '目标字数：4500字。\n核心：轻设定重感情。\n严禁出现“系统”二字。\nIris：“我记得这件事。”\n', 'utf8');
    fs.writeFileSync(fDraft, '这是一段很长的旧稿正文。'.repeat(180) + '\nJulian：“你是在开玩笑吧？”\n', 'utf8');
    const rInspect = inspectRawFiles([fAuth, fDraft]);
    assert(rInspect.noiseDominanceWarnings.length === 1, 'Expected noise dominance warning');
    assert(rInspect.banAndExclusionCues.length >= 1, 'Expected ban cue capture');
    assert(rInspect.quotedLineCount >= 2, 'Expected >=2 quoted lines');

    // Test 2: validate-intake blocks NO_GO and unapproved draft, passes approved draft
    const fIntakeBad = path.join(tmpDir, '00_intake_bad.md');
    fs.writeFileSync(fIntakeBad, [
      '---',
      'form: short',
      'target_prose_cjk: 4500',
      'approval_status: pending',
      '---',
      '- NG-1: NO_GO(心理动线缺失)',
      '- NG-2: PASS',
      '- NG-3: PASS',
      '- NG-4: PASS',
      '- NG-5: EXEMPT(无硬锁台词)',
      '## 已排除走向\n- 排除重哲学辩论',
      '## 合法留白保护\n- 保护终局悬置',
      '| 场1 | 停留 | 起点 → 终点 |',
      '| 场2 | 淡出 | 起点 → 终点 |'
    ].join('\n'), 'utf8');
    const rBadIntake = validateIntakeFile(fIntakeBad);
    assert(!rBadIntake.ok && rBadIntake.exitCode === 1, 'NO_GO + unapproved must hard-fail');

    const fIntakeOk = path.join(tmpDir, '00_intake_ok.md');
    fs.writeFileSync(fIntakeOk, [
      '---',
      'form: short',
      'target_prose_cjk: 4500',
      'approval_status: approved_by_emperor',
      '---',
      '- NG-1: PASS',
      '- NG-2: PASS',
      '- NG-3: PASS',
      '- NG-4: PASS',
      '- NG-5: EXEMPT(无硬锁台词)',
      '## 已排除走向\n- 排除重哲学辩论',
      '## 合法留白保护\n- 保护终局悬置',
      '| 场1 | 停留 | 档案室平复常态 → 发现自己被列观察 |',
      '| 场2 | 重音 | 站台试探 → 拍下不安声响 |',
      '| 场3 | 淡出 | 重听残片微酸 → 放回终端归怀 |'
    ].join('\n'), 'utf8');
    const rOkIntake = validateIntakeFile(fIntakeOk);
    assert(rOkIntake.ok && rOkIntake.exitCode === 0, `Expected valid intake to pass, got: ${JSON.stringify(rOkIntake.checks)}`);

    // Test 3: audit-plan catches simile, jargon, pink elephant, and 3-section DRY repetition
    const fPlanBad = path.join(tmpDir, '01_plan_bad.md');
    const dupPhrase = '她同样被隔夜温和抹平了尖锐痛感并且记不清细节';
    fs.writeFileSync(fPlanBad, [
      '# 《自测》全篇分场构成总单',
      '## 一、 单元定位与起止位移',
      `- 体裁与节拍尺度：中短篇（${dupPhrase}）`,
      '## 二、 人物、空间与核心器物底账',
      '### 4. 后台事实（正文不交代）',
      `- ${dupPhrase}；严禁出现“系统”二字。`,
      '## 三、 视点机位与心理节奏原则',
      `- 运用骨血皮与缺肢效应原则；${dupPhrase}。`,
      '## 四、 全篇分拍构成',
      '```text',
      '卡1｜重音｜客厅里灯光柔和得像水面上合拢的一道涟漪。',
      '  → 他放回杯子。',
      '```',
      '## 五、 防演歪提醒',
      `- ${dupPhrase}。`,
      '## 六、 原生锁定台词与心音',
      '- 无',
      '## 七、 审校底线与人物代称',
      '4. 人物允许代称：甲→甲'
    ].join('\n'), 'utf8');
    const rPlanBad = auditPlanFile(fPlanBad, { intakePath: fIntakeOk, targetCjk: 4500 });
    assert(!rPlanBad.ok, 'Expected bad plan to fail audit');
    const failedIds = new Set(rPlanBad.checks.filter(c => !c.ok).map(c => c.id));
    for (const mustCatch of [
      'plan.no-skin-similes',
      'plan.no-internal-jargon',
      'plan.no-pink-elephant-in-writer-view',
      'plan.key-beats-subtext'
    ]) {
      assert(failedIds.has(mustCatch), `Expected audit-plan to catch ${mustCatch}, got: ${[...failedIds]}`);
    }

    // Test 4: Compiler wenxi_master slot-renumbering regression test (no double-remap 卡10→卡8→卡6!)
    const mockMasterMd = [
      '# 《回归自测》全篇分场构成总单',
      '## 一、 单元定位',
      '- 长篇连载',
      '## 二、 底账',
      '- 人物',
      '## 三、 视点',
      '- 卡9–11 边界',
      '## 四、 全篇分拍构成',
      '```text',
      ...Array.from({ length: 11 }, (_, i) => `卡${i + 1}｜停留｜第${i + 1}拍内容（承接卡${i + 1}）。\n  水下动机：\n    甲：测试。`),
      '```',
      '## 五、 防演歪',
      '- 基调',
      '## 六、 锁定台词',
      '- 无',
      '## 七、 审校底线',
      '4. 人物允许代称：甲（仅卡9提及）→甲'
    ].join('\n');
    const parsedMock = parseMasterScriptPlan(mockMasterMd);
    const compiledMock = compileSingleCard(parsedMock, {
      filename: 'wenxi_test.md',
      title: '《回归自测》',
      role: 'wenxi_master',
      genre: 'vn_campus',
      slice_ids: ['VN_WEEKLY_QUIET_61'],
      use_master_sections_verbatim: false,
      beat_sequence: [1, 2, 3, 4, 5, { slot_id: 1, replaced_beats: [6, 7], out_state: 'out', in_state: 'in' }, 8, 9, 10, 11],
      sec2_facts: ['- 角色（卡4/8出场；卡9–10处理）'],
      sec3_pov: ['- 卡9–11白帘边界'],
      sec5_guardrails: ['- 基调'],
      sec7_editor: { dont_expose: ['a'], stet: ['b'], hard_bans: ['c'], alias_line: '甲（仅卡9提及）→甲' }
    });
    const compiledHeaders = [...compiledMock.markdown.matchAll(/^卡(\d+)｜/gm)].map(m => Number(m[1]));
    assert.deepStrictEqual(compiledHeaders, [1, 2, 3, 4, 5, 6, 7, 8, 9], `Expected sequential 1..9 beats, got ${compiledHeaders}`);
    assert(compiledMock.markdown.includes('卡4/6出场；卡7–8处理'), 'Expected range/slash remap 卡4/8 -> 卡4/6 and 卡9–10 -> 卡7–8');
    assert(compiledMock.markdown.includes('卡7–9白帘边界'), 'Expected range remap 卡9–11 -> 卡7–9');
    assert(compiledMock.markdown.includes('甲（仅卡7提及）→甲'), 'Expected alias_line remap 卡9 -> 卡7');

    console.log('[S3V4_CLI_SELFTEST_PASS] inspect-raw, validate-intake, audit-plan, and standalone compiler remap all verified (strict gates active).');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ============================================================================
// CLI Entry
// ============================================================================
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  const { cmd, positional, flags } = parseArgs(process.argv.slice(2));
  try {
    if (flags.selfTest || cmd === 'self-test') {
      runSelfTest();
      process.exit(0);
    }
    const acks = parseAcks(flags.ack);
    if (cmd === 'inspect-raw') {
      const files = [...(flags.files || []), ...(flags.file || []), ...positional];
      if (!files.length) throw new Error('Usage: s3v4_cli.mjs inspect-raw --files <f1,f2,...> [--target-cjk <N>] [--json]');
      const res = inspectRawFiles(files, { targetCjk: flags.targetCjk || 0 });
      console.log(JSON.stringify(res, null, 2));
      process.exit(0);
    } else if (cmd === 'validate-intake') {
      const target = positional[0] || flags.intake;
      if (!target) throw new Error('Usage: s3v4_cli.mjs validate-intake <00_intake_and_skeleton.md> [--allow-override] [--json]');
      const res = validateIntakeFile(target, { allowOverride: Boolean(flags.allowOverride), acks });
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.exitCode);
    } else if (cmd === 'audit-plan') {
      const target = positional[0] || flags.master;
      if (!target) throw new Error('Usage: s3v4_cli.mjs audit-plan <01_master_plan.md> [--intake <00_intake.md>] [--target-cjk <N>] [--json]');
      const res = auditPlanFile(target, {
        intakePath: flags.intake || null,
        targetCjk: flags.targetCjk || 0,
        form: flags.form || '',
        role: flags.role || '',
        acks
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.exitCode);
    } else if (cmd === 'compile') {
      if (!flags.master || !flags.cutSheet || !flags.outDir) {
        throw new Error('Usage: s3v4_cli.mjs compile --master <01_master_plan.md> --cut-sheet <cut_sheet.json> --out-dir <dir> [--json]');
      }
      const res = compileAndVerifyStrict({
        masterPath: flags.master,
        cutSheetPath: flags.cutSheet,
        outDir: flags.outDir,
        intakePath: flags.intake || null,
        targetCjk: flags.targetCjk || 0,
        caseName: flags.caseName || '',
        acks
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.exitCode);
    } else {
      console.error('Usage: node s3v4_cli.mjs <inspect-raw|validate-intake|audit-plan|compile|--self-test> [options]');
      process.exit(2);
    }
  } catch (err) {
    console.error(`[S3V4_CLI_ERROR] ${err.message}`);
    process.exit(2);
  }
}
