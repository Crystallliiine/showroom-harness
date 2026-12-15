#!/usr/bin/env node
/**
 * SHOWROOM Core Guard: Genre-Neutral Semantic Slot Comment Parser (v1.0)
 *
 * Pure syntax & balance verification for inline/block HTML slot annotations used in
 * modular rendering workflows. Supports both:
 *   1. Chinese 5-field semantic slot headers:
 *      <!-- 槽：角色｜焦点｜着装或状态｜环境条件｜轻扫/重头[｜补充焦点] --> ... <!-- 槽结束 -->
 *   2. English key-value attribute slot headers:
 *      <!-- RENDER_SLOT: id="..." chars="..." focus="..." mode="swap|closeup" --> ... <!-- RENDER_SLOT_END: id="..." -->
 *      (also accepts legacy GROK_SLOT / GROK_SLOT_END tags for backward compatibility)
 */
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SLOT_BLOCK_RE =
  /<!--\s*(?:(?:RENDER_SLOT|GROK_SLOT)\s*[:：]|槽\s*[:：])([\s\S]*?)-->([\s\S]*?)<!--\s*(?:(?:RENDER_SLOT_END|GROK_SLOT_END)(?:\s*[:：][^>]*?)?|槽结束(?:\s*[:：][^>]*?)?)\s*-->/g;
export const SLOT_OPEN_RE =
  /<!--\s*(?:(?:RENDER_SLOT|GROK_SLOT)\s*[:：]|槽\s*[:：])[\s\S]*?-->/g;
export const SLOT_CLOSE_RE =
  /<!--\s*(?:(?:RENDER_SLOT_END|GROK_SLOT_END)(?:\s*[:：][^>]*?)?|槽结束(?:\s*[:：][^>]*?)?)\s*-->/g;
export const INLINE_SLOT_RE = /<!--\s*\[(?:SLOT|槽)\s*[:：][^\]]*\]\s*-->/gi;

/**
 * Stack-based slot tag balance & nesting check (prevents silent cross-slot swallowing).
 */
export function checkSlotTagBalance(md) {
  const tokenRe =
    /<!--\s*(?:((?:RENDER_SLOT|GROK_SLOT)\s*[:：]|槽\s*[:：])[\s\S]*?|((?:RENDER_SLOT_END|GROK_SLOT_END)(?:\s*[:：][^>]*?)?|槽结束(?:\s*[:：][^>]*?)?)\s*)-->/g;
  let depth = 0;
  let openCount = 0;
  let closeCount = 0;
  let nested = false;
  let prematureClose = false;
  let m;
  while ((m = tokenRe.exec(md)) !== null) {
    if (m[1]) {
      openCount++;
      depth++;
      if (depth > 1) nested = true;
    } else {
      closeCount++;
      depth--;
      if (depth < 0) prematureClose = true;
    }
  }
  const matchedBlocks = (md.match(new RegExp(SLOT_BLOCK_RE.source, 'g')) || []).length;
  const ok =
    !nested &&
    !prematureClose &&
    depth === 0 &&
    openCount === closeCount &&
    matchedBlocks === openCount;
  return { ok, openCount, closeCount, matchedBlocks, nested, prematureClose };
}

/**
 * Fail-Closed slot header parser (genre-neutral).
 * Returns { ok, errors, format, id, chars, parts, attire, attireRaw, condition, mode, focus, tempo }
 */
export function parseSlotHeaderUnified(rawHeader, slotIndex = 1) {
  const raw = String(rawHeader || '').trim();
  const isEnglishAttr = /\b(?:id|chars|attire|condition|mode|parts|focus|tempo)\s*=\s*["']/i.test(raw);

  if (isEnglishAttr) {
    const get = (k) => {
      const m = raw.match(new RegExp(`\\b${k}\\s*=\\s*["']([^"']+)["']`, 'i'));
      return m ? m[1].trim() : '';
    };
    const rawMode = (get('mode') || '').toLowerCase();
    const rawTempo = (get('tempo') || '').toLowerCase();
    const mode =
      rawMode === 'closeup' || rawMode === 'swap'
        ? rawMode
        : /heavy|slow|closeup|重音|重头/.test(rawTempo)
          ? 'closeup'
          : 'swap';
    const id = get('id');
    const errors = [];
    if (!id) errors.push('Slot header 缺少 id="..."');
    else if (!/^[a-zA-Z0-9_-]+$/.test(id)) errors.push(`Slot id 非 ASCII [a-zA-Z0-9_-]+: ${id}`);
    return {
      ok: errors.length === 0,
      errors,
      format: 'legacy',
      id: id || `slot_${String(slotIndex).padStart(2, '0')}`,
      chars: (get('chars') || '').split(',').map(s => s.trim()).filter(Boolean),
      parts: (get('parts') || '').split(',').map(s => s.trim()).filter(Boolean),
      attire: get('attire') || 'auto',
      attireRaw: get('attire') || 'auto',
      condition: get('condition') || 'default',
      mode,
      tempo: get('tempo'),
      focus: get('focus')
    };
  }

  // Chinese 5-field semantic format: 角色｜焦点｜着装或状态｜环境条件｜轻扫/重头[｜补充焦点]
  const fields = raw.split(/[｜|]/).map(s => s.trim());
  const errors = [];
  if (fields.length < 5) {
    return {
      ok: false,
      errors: [
        `Chinese semantic slot header requires >=5 pipe-delimited fields (got ${fields.length}: "${raw.slice(0, 50)}")`
      ],
      format: 'cn',
      id: `slot_${String(slotIndex).padStart(2, '0')}`,
      chars: [],
      parts: [],
      attire: 'auto',
      attireRaw: '',
      condition: 'default',
      mode: 'swap',
      tempo: '',
      focus: ''
    };
  }

  const [charField, partField, attireField, condField, modeField, ...focusRest] = fields;
  const chars = charField
    .split(/[、,，/]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (chars.length === 0 || /^[\s\d\p{P}]+$/u.test(charField)) {
    errors.push(`Missing valid character name in field 1: "${charField}"`);
  }
  const parts = partField
    .split(/[、,，/]+/)
    .map(s => s.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    errors.push('Missing focal element in field 2');
  }
  if (!attireField) {
    errors.push('Missing state/attire descriptor in field 3');
  }
  if (!condField) {
    errors.push('Missing condition descriptor in field 4');
  }

  let mode = 'swap';
  if (/重头|特写|closeup|heavy/i.test(modeField)) mode = 'closeup';
  else if (/轻扫|快切|swap|light/i.test(modeField)) mode = 'swap';
  else errors.push(`Unrecognized slot mode in field 5: "${modeField}" (expected 轻扫/重头 or swap/closeup)`);

  return {
    ok: errors.length === 0,
    errors,
    format: 'cn',
    id: `slot_${String(slotIndex).padStart(2, '0')}`,
    chars,
    parts,
    attire: attireField || 'auto',
    attireRaw: attireField || '',
    condition: condField || 'default',
    mode,
    tempo: modeField,
    focus: focusRest.join('｜').trim()
  };
}

function runSelfTest() {
  const good = '<!-- 槽：林岚｜手腕、伞柄｜雨衣｜暴雨｜轻扫｜抓握打滑 -->雨滴砸在伞面上<!-- [槽：强化湿滑质感] -->。<!-- 槽结束 -->';
  const bal = checkSlotTagBalance(good);
  assert.strictEqual(bal.ok, true);
  assert.strictEqual(bal.matchedBlocks, 1);

  const parsed = parseSlotHeaderUnified('林岚｜手腕、伞柄｜雨衣｜暴雨｜轻扫｜抓握打滑', 1);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.mode, 'swap');
  assert.deepStrictEqual(parsed.chars, ['林岚']);

  const parsedAttr = parseSlotHeaderUnified('id="rain_01" chars="LinLan" mode="closeup" focus="grip"', 2);
  assert.strictEqual(parsedAttr.ok, true);
  assert.strictEqual(parsedAttr.id, 'rain_01');
  assert.strictEqual(parsedAttr.mode, 'closeup');

  const nested = '<!-- 槽：甲｜手｜外套｜干燥｜轻扫 --><!-- 槽：乙｜肩｜外套｜干燥｜轻扫 -->x<!-- 槽结束 --><!-- 槽结束 -->';
  const balNested = checkSlotTagBalance(nested);
  assert.strictEqual(balNested.ok, false);
  assert.strictEqual(balNested.nested, true);

  console.log('[SELF-TEST PASS] slot_syntax.mjs verified (balanced, CN semantic, attr, nested-reject).');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv.includes('--self-test')) {
  runSelfTest();
}
