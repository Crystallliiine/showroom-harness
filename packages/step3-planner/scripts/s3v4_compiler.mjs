#!/usr/bin/env node
/**
 * s3v4 Standalone Deterministic Lossless Story Card Compiler
 *
 * Self-contained inside `s3v4/skill/scripts/` (zero dependency on s3v3 scripts or check_card_vnext.mjs).
 * Fixes inherited s3v3 compiler bugs discovered during s3v4 Stage 2 eye-audit:
 *   1. Double-remapping bug on `卡${localNum}` headers when `wenxi_master` has ≥10 beats with a mid-story slot
 *      (previously remapped `10→8→6` and `11→9→7`, emitting duplicate `卡6, 卡7, 卡6, 卡7`).
 *   2. Range/slash beat-reference half-remapping (`卡9–11` previously became `卡7–11`; `卡4/8` stayed `卡4/8`).
 *   3. Unremapped beat numbers inside `sec7_editor.alias_line` (e.g. `近藤（仅卡5台词提及）` in Act 2).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractSlices,
  formatSlicesForWarmup,
  DEFAULT_WORKSPACE_ROOT
} from './slice_extractor.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = DEFAULT_WORKSPACE_ROOT || path.resolve(__dirname, '../../..');

// Configurable short-ID tuning-fork registry (extend or override via SHOWROOM_SLICE_REGISTRY_JSON).
const DEFAULT_SLICE_REGISTRY = {
  SF_QUIET_DIALOGUE:
    '- `packages/step3-planner/examples/tuning_fork_excerpt.txt` `L1–12`（冷静室内对话留白与器物落点示例）',
  VN_WEEKLY_QUIET_61:
    '- `packages/step3-planner/examples/tuning_fork_excerpt.txt` `L1–12`（安静室内背景与简短对白留白示例；仅学节奏）',
  ACT_PHYSICAL_CHAIN:
    '- `packages/step3-planner/examples/tuning_fork_excerpt.txt` `L13–24`（连贯肢体受力与急停动作骨相示例）'
};

export const SLICE_REGISTRY = (() => {
  const customPath = process.env.SHOWROOM_SLICE_REGISTRY_JSON;
  if (customPath && fs.existsSync(customPath)) {
    return { ...DEFAULT_SLICE_REGISTRY, ...JSON.parse(fs.readFileSync(customPath, 'utf8')) };
  }
  return { ...DEFAULT_SLICE_REGISTRY };
})();

export const RAW_ANCHOR_CHECKS = {};

function sanitizeNonLockWriterText(s) {
  return String(s || '')
    .replace(/落地即收/g, '即刻停笔')
    .replace(/视线抓手[：:]/g, '视觉落点：')
    .replace(/门控/g, '知情边界')
    .replace(/将高潮与余韵彻底隔开/g, '高潮冲击与事后余温分拍呈现');
}

function stripOuterCodeFence(block) {
  const lines = String(block || '').trim().split(/\r?\n/);
  const out = [];
  for (const l of lines) {
    if (/^```/.test(l.trim())) continue;
    out.push(l);
  }
  return out.join('\n').trim();
}

export function parseMasterScriptPlan(mdText) {
  const clean = String(mdText || '').replace(/\r\n/g, '\n');
  const titleMatch = clean.match(/^#\s+(.+)$/m);
  const masterTitle = titleMatch ? titleMatch[1].trim() : '未命名分场构成总单';

  const secRegex = /^##\s+(?:([一二三四五六七八\d]+)[、.\s]+)?([^\n]+)$/gm;
  const headers = [...clean.matchAll(secRegex)];
  const sections = {};
  const numMap = { '一': 1, '1': 1, '二': 2, '2': 2, '三': 3, '3': 3, '四': 4, '4': 4, '五': 5, '5': 5, '六': 6, '6': 6, '七': 7, '7': 7, '八': 8, '8': 8 };
  for (let i = 0; i < headers.length; i++) {
    const h = headers[i];
    const start = h.index + h[0].length;
    const end = i + 1 < headers.length ? headers[i + 1].index : clean.length;
    const idxToken = (h[1] || '').trim();
    const title = h[2].trim();
    const body = clean.slice(start, end).trim();
    const n = numMap[idxToken] || 0;
    if (/推演备忘/.test(title) || n === 8) sections.sec8 = body;
    else if (/审校|附页|底线/.test(title) || n === 7) sections.sec7 = body;
    else if (/台词|心音|意象/.test(title) || n === 6) sections.sec6 = body;
    else if (/防演歪/.test(title) || n === 5) sections.sec5 = body;
    else if (/分拍/.test(title) || n === 4) sections.sec4 = body;
    else if (/视点|机位|镜头|心理节奏/.test(title) || n === 3) sections.sec3 = body;
    else if (/空间|器物|底账|外貌|穿戴/.test(title) || n === 2) sections.sec2 = body;
    else if (/定位|起止|单元/.test(title) || n === 1) sections.sec1 = body;
  }

  const sec4Inner = stripOuterCodeFence(sections.sec4 || '');
  const beatHeaderRe = /^卡\s*(\d+)\s*[｜|]\s*([^｜|\n]+?)\s*[｜|]\s*(.+)$/gm;
  const beatMatches = [...sec4Inner.matchAll(beatHeaderRe)];
  const beatsMap = new Map();
  for (let i = 0; i < beatMatches.length; i++) {
    const bm = beatMatches[i];
    const num = Number(bm[1]);
    const tier = bm[2].trim();
    const headRest = bm[3].trim();
    const bodyStart = bm.index + bm[0].length;
    const bodyEnd = i + 1 < beatMatches.length ? beatMatches[i + 1].index : sec4Inner.length;
    const bodyRaw = sec4Inner.slice(bodyStart, bodyEnd).replace(/^\n+|\s+$/g, '');
    beatsMap.set(num, { num, tier, headRest, bodyRaw });
  }

  const sec6Raw = sections.sec6 || '';
  const locksByBeat = new Map();
  const allLocks = [];
  const motifLines = [];
  let currentBeatNums = [];

  for (const line of sec6Raw.split('\n')) {
    const t = line.trim();
    if (!t || /^```/.test(t)) continue;
    const divMatch = t.match(/^——\s*卡\s*(\d+)(?:\s*[-–—~至、]\s*卡?\s*(\d+))?.*——$/);
    if (divMatch) {
      currentBeatNums = [Number(divMatch[1])];
      continue;
    }
    if (/^[🔒🔧]/.test(t)) {
      const targetBeat = currentBeatNums[0] || 1;
      if (!locksByBeat.has(targetBeat)) locksByBeat.set(targetBeat, []);
      locksByBeat.get(targetBeat).push(t);
      allLocks.push({ beat: targetBeat, line: t });
    } else if (/^[-*]\s+/.test(t) && !/若原材/.test(t)) {
      motifLines.push(t);
    }
  }

  const sec7Raw = sections.sec7 || '';
  const aliasMatch = sec7Raw.match(/(?:人物允许代称表?|允许代称表?)[^\n：:]*[：:]\s*(.+)$/m);
  const masterAliasLine = aliasMatch ? aliasMatch[1].trim().replace(/`/g, '') : '';

  return { masterTitle, sections, beatsMap, locksByBeat, allLocks, motifLines, masterAliasLine };
}

function parseJsonFromText(raw) {
  const trimmed = String(raw || '').trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  return JSON.parse(candidate);
}

/**
 * Single-pass, range-aware beat-reference remapper.
 * Correctly handles `卡9`, `卡9–11`, `卡9–卡11`, `卡4/8`, `卡1→卡2` without double-remapping.
 */
export function remapBeatRefsInText(text, masterToLocal) {
  const mapNum = n => (masterToLocal.has(n) ? masterToLocal.get(n) : n);
  return String(text || '').replace(
    /卡\s*(\d+)(\s*[-–—~至/、]\s*(?:卡\s*)?(\d+))?/g,
    (full, aStr, tail, bStr) => {
      const a = mapNum(Number(aStr));
      if (!tail) return `卡${a}`;
      const sep = tail.slice(0, tail.length - bStr.length);
      const b = mapNum(Number(bStr));
      return `卡${a}${sep}${b}`;
    }
  );
}

export function compileSingleCard(master, cardSpec, cardIdx = 1) {
  const errors = [];
  const rawIds = [...new Set(cardSpec.slice_ids || [])];
  const filteredIds = rawIds.filter(
    id => !(id === 'VN_WEEKLY_WALK_221' && rawIds.includes('VN_WEEKLY_BANTER_213'))
  );
  const sliceLines = [];
  for (const sid of filteredIds) {
    if (!SLICE_REGISTRY[sid]) {
      errors.push(`未知调音切片短 ID: ${sid}（只准使用注册表中的短 ID）`);
    } else {
      sliceLines.push(`  ${SLICE_REGISTRY[sid]}`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`Card ${cardSpec.filename} slice ID error:\n` + errors.join('\n'));
  }

  const beatSeq =
    Array.isArray(cardSpec.beat_sequence) && cardSpec.beat_sequence.length > 0
      ? cardSpec.beat_sequence
      : [...master.beatsMap.keys()].sort((a, b) => a - b);

  const masterToLocal = new Map();
  let nextLocal = 1;
  for (const item of beatSeq) {
    if (typeof item === 'number') {
      if (!master.beatsMap.has(item)) {
        throw new Error(`Card ${cardSpec.filename} 引用了总单不存在的拍号: 卡${item}`);
      }
      masterToLocal.set(item, nextLocal++);
    }
  }

  const renderedBeats = [];
  if (cardSpec.plug_header_note && cardSpec.plug_header_note.trim()) {
    renderedBeats.push(`【插槽接驳基准】：${sanitizeNonLockWriterText(cardSpec.plug_header_note.trim())}`);
  }
  for (const item of beatSeq) {
    if (typeof item === 'number') {
      const b = master.beatsMap.get(item);
      const localNum = masterToLocal.get(item);
      // CRITICAL FIX: NEVER feed already-remapped `卡${localNum}` back into remapBeatRefsInText!
      const head = sanitizeNonLockWriterText(
        `卡${localNum}｜${b.tier}｜${remapBeatRefsInText(b.headRest, masterToLocal)}`
      );
      const body = b.bodyRaw
        ? '\n' + sanitizeNonLockWriterText(remapBeatRefsInText(b.bodyRaw, masterToLocal))
        : '';
      renderedBeats.push(head + body);
    } else if (item && typeof item === 'object' && item.slot_id) {
      const slotLine = sanitizeNonLockWriterText(
        `【武戏插槽 #${item.slot_id}｜接出态：${item.out_state || ''} → 接入态：${item.in_state || ''}（正文在此处单独输出一行占位标记并直接跳接下一拍）】`
      );
      renderedBeats.push(slotLine);
    }
  }

  const sec6Blocks = [];
  const usedLocks = [];
  for (const [mNum, lNum] of masterToLocal.entries()) {
    const locks = master.locksByBeat.get(mNum) || [];
    if (locks.length > 0) {
      sec6Blocks.push(`—— 卡${lNum} ——`);
      for (const lk of locks) {
        sec6Blocks.push(lk);
        usedLocks.push(lk);
      }
    }
  }

  let sec6Content = '';
  if (sec6Blocks.length > 0) {
    sec6Content = '```text\n' + sec6Blocks.join('\n') + '\n```';
  } else if (cardSpec.use_master_sections_verbatim && master.motifLines.length > 0) {
    sec6Content = master.motifLines.map(sanitizeNonLockWriterText).join('\n');
  } else if (master.allLocks.length === 0 && master.motifLines.length > 0) {
    sec6Content = master.motifLines.map(sanitizeNonLockWriterText).join('\n');
  } else {
    sec6Content = '（本场为纯动作对抗或无原生硬锁台词段落，零硬锁句，按场上局势自然呈现极短促气口即可。）';
  }

  const useVerbatim = Boolean(cardSpec.use_master_sections_verbatim);

  const sec2Body = useVerbatim || !(cardSpec.sec2_facts && cardSpec.sec2_facts.length)
    ? sanitizeNonLockWriterText(remapBeatRefsInText(master.sections.sec2 || '', masterToLocal))
        .replace(/^###\s+/gm, '#### ')
    : cardSpec.sec2_facts.map(x => sanitizeNonLockWriterText(remapBeatRefsInText(x, masterToLocal))).join('\n');

  const sec3Body = useVerbatim || !(cardSpec.sec3_pov && cardSpec.sec3_pov.length)
    ? sanitizeNonLockWriterText(remapBeatRefsInText(master.sections.sec3 || '', masterToLocal))
    : cardSpec.sec3_pov.map(x => sanitizeNonLockWriterText(remapBeatRefsInText(x, masterToLocal))).join('\n');

  const sec5Body = useVerbatim || !(cardSpec.sec5_guardrails && cardSpec.sec5_guardrails.length)
    ? sanitizeNonLockWriterText(remapBeatRefsInText(master.sections.sec5 || '', masterToLocal))
    : cardSpec.sec5_guardrails.map(x => sanitizeNonLockWriterText(remapBeatRefsInText(x, masterToLocal))).join('\n');

  let sec7Body = '';
  if (useVerbatim && !(cardSpec.sec7_editor && cardSpec.sec7_editor.hard_bans && cardSpec.sec7_editor.hard_bans.length)) {
    const lines7 = (master.sections.sec7 || '').split('\n');
    const kept7 = [];
    let skippingAliasSublist = false;
    for (const l of lines7) {
      if (/^\s*4[\.\s、].*允许代称/.test(l) || /允许代称/.test(l)) {
        skippingAliasSublist = true;
        continue;
      }
      if (skippingAliasSublist && /^\s+[-*]/.test(l)) continue;
      skippingAliasSublist = false;
      kept7.push(l);
    }
    const strippedSec7 = kept7.join('\n').trim();
    const aliasLine = remapBeatRefsInText(
      ((cardSpec.sec7_editor && cardSpec.sec7_editor.alias_line) || master.masterAliasLine || '主角→她').replace(/`/g, '').trim(),
      masterToLocal
    );
    sec7Body = `${remapBeatRefsInText(strippedSec7, masterToLocal)}\n4. **本场人物允许代称表**：${aliasLine}`;
  } else {
    const ed = cardSpec.sec7_editor || {};
    const p1 = (ed.dont_expose || []).map(s => `   - ${remapBeatRefsInText(s, masterToLocal)}`).join('\n') || '   - 严禁把水下潜台词直接写成第三人称心理学剖析结论。';
    const p2 = (ed.stet || []).map(s => `   - ${remapBeatRefsInText(s, masterToLocal)}`).join('\n') || '   - 关键留白停顿、器物动作锚点与全部锁定台词心音。';
    const p3 = (ed.hard_bans || []).map(s => `   - ${remapBeatRefsInText(s, masterToLocal)}`).join('\n') || `   - 感官槽严格保持 ${cardSpec.sensory_slot || '0 槽'}；核查空间动线与道具归位物理闭合。`;
    const alias = remapBeatRefsInText(
      (ed.alias_line || master.masterAliasLine || '').replace(/`/g, '').trim(),
      masterToLocal
    );
    sec7Body = [
      `1. **不准点破**：\n${p1}`,
      `2. **免删（\`STET\`）**：\n${p2}`,
      `3. **硬禁令与物理闭合核查**：\n${p3}`,
      `4. **本场人物允许代称表**：${alias}`
    ].join('\n');
  }

  const yamlId = `S3V4-CARD-${String(cardIdx).padStart(2, '0')}-${path.basename(cardSpec.filename, '.md').toUpperCase().replace(/[^A-Z0-9]+/g, '-')}`;
  const titleClean = sanitizeNonLockWriterText(cardSpec.title || master.masterTitle);
  const profileLine = cardSpec.profile_line || (cardSpec.genre === 'sf_lit' ? '中短篇（自闭环 · 开放呼吸拍）' : '长篇连载（分幕衔接 · 快慢变奏拍）');
  const sensorySlot = cardSpec.sensory_slot || '0 槽';

  const markdown = `---
id: "${yamlId}"
title: "${titleClean.replace(/"/g, "'")}"
type: "step3-story-card"
role: "${cardSpec.role || 'serial_act'}"
genre: "${cardSpec.genre || 'vn_campus'}"
status: "s3v4-compiled"
---

# ${titleClean}

## 【上段 · 只给写手看】

### 1. 场次、接缝与本场调音参考切片
- **体裁档与节拍尺度**：${profileLine}
- **感官槽**：${sensorySlot}
- **时空**：${sanitizeNonLockWriterText(cardSpec.spacetime || '见分拍起手场景')}
- **只读接缝**：${sanitizeNonLockWriterText(cardSpec.seam_note || '独立成篇，无外部接缝')}
- **进场 → 收场**：${sanitizeNonLockWriterText(cardSpec.entry_to_exit || '')}
- **本场调音参考切片**：
${sliceLines.join('\n')}

---

## 【中段 · 写手与裁切官共看】

### 2. 人物、空间与器物事实（按需取用，非必全写清单；同一特征只在首次出场写 1 次）
${sec2Body}

### 3. 视点与镜头原则
${sec3Body}

### 4. 分拍卡片

\`\`\`text
${renderedBeats.join('\n\n')}
\`\`\`

### 5. 防演歪提醒
${sec5Body}

### 6. 锁定台词与心音

${sec6Content}

---

## 【下段 · 只给裁切官看（写手不可见）】

### 7. 裁切官附页与审校元信息
${sec7Body}
`;

  return { filename: cardSpec.filename, markdown, usedLocks, beatCount: masterToLocal.size };
}

export function compileAndVerifyDraw({ masterPath, cutSheetPath, outDir, caseId = '' }) {
  const masterRaw = fs.readFileSync(masterPath, 'utf8');
  const cutSheet = parseJsonFromText(fs.readFileSync(cutSheetPath, 'utf8'));
  const master = parseMasterScriptPlan(masterRaw);

  fs.mkdirSync(outDir, { recursive: true });
  const previewDir = path.join(outDir, 'warm_previews');
  fs.mkdirSync(previewDir, { recursive: true });

  const cardResults = [];
  const allCompiledTexts = [];
  const usedLockSet = new Set();

  for (let i = 0; i < (cutSheet.cards || []).length; i++) {
    const spec = cutSheet.cards[i];
    const compiled = compileSingleCard(master, spec, i + 1);
    const cardPath = path.join(outDir, compiled.filename);
    fs.writeFileSync(cardPath, compiled.markdown, 'utf8');
    allCompiledTexts.push(compiled.markdown);
    for (const lk of compiled.usedLocks) usedLockSet.add(lk);

    const slices = extractSlices(compiled.markdown, { workspaceRoot: WORKSPACE_ROOT });
    const previewText = formatSlicesForWarmup(slices, {
      headerNote: `Step 4.0 Warmup Preview for ${compiled.filename} (${slices.length} slices)`
    });
    const previewPath = path.join(previewDir, `${path.basename(compiled.filename, '.md')}.s4_0_warm_preview.md`);
    fs.writeFileSync(previewPath, previewText, 'utf8');

    cardResults.push({
      file: compiled.filename,
      role: spec.role,
      genre: spec.genre,
      beatCount: compiled.beatCount,
      previewPath: path.relative(WORKSPACE_ROOT, previewPath),
      errors: []
    });
  }

  const droppedMasterLocks = master.allLocks.map(x => x.line).filter(l => !usedLockSet.has(l));
  const combinedText = allCompiledTexts.join('\n\n');
  const missingRawAnchors = [];
  if (caseId && RAW_ANCHOR_CHECKS[caseId]) {
    for (const anch of RAW_ANCHOR_CHECKS[caseId]) {
      if (!anch.re.test(combinedText)) missingRawAnchors.push(anch.id);
    }
  }

  return {
    schema: 's3v4-compiler-base-v1',
    timestamp: new Date().toISOString(),
    caseId: caseId || 'custom',
    targetMode: cutSheet.target_mode || 'unknown',
    masterBeatCount: master.beatsMap.size,
    masterLockCount: master.allLocks.length,
    droppedMasterLocks,
    missingRawAnchors,
    cards: cardResults
  };
}
