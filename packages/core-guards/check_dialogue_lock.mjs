#!/usr/bin/env node
/**
 * PPL 3 Deterministic Gate: 3-State Dialogue & Inner-Thought Lock + Auto-Snap + Diff Guard (v2.10)
 * Adapted from PPL 1 / scripts/check_dialogue_lock.mjs
 *
 * Enforces:
 *  1. Section 6 scoping: when parsing a full Step 3 Story Card, scans ONLY Section 6 (锁定台词与心音)
 *     and stops before Section 7 / 【下段】 (falls back to full file for standalone snippets).
 *  2. 🔒 Hard-locked quotes: 100% character match (supports 1->2 and 1->3 mid-quote beat splits).
 *     Optional --auto-snap: post-write deterministic fuzzy alignment (LCS >= 0.72, split-aware, memory-verified before write)
 *     that automatically snaps minor 🔒 typos / punctuation / spacing drift back to verbatim spec only when error count drops.
 *  3. 🔧 Smoothable quotes: core stem match with length delta <= 3 ('嗯'/'呃' preserved in stem!).
 *  4. Lookahead pointer resync (window=3): prevents 1 extra/missing quote from causing avalanche drift.
 *  5. 🔒 Non-quoted inner thoughts: exact substring presence outside quotes in draft.
 *  6. GROK_SLOT, RENDERED_GROK_SLOT & inline [SLOT] balance, ASCII id validation, duplicate/empty/orphan check,
 *     and leaked story-card marker detection (🔒/🔧/—— 卡N ——).
 *  7. Optional --orig <orig.md> [--max-del-ratio 0.12] [--strict-del-ratio] [--guard-no-bowdlerize] [--out-diff <diff.html>]:
 *     Fail-Closed when --orig is omitted with diff/bowdlerize flags; net delete-ratio alarm & char-level HTML diff.
 *
 * Usage:
 *   node check_dialogue_lock.mjs --exit-doc <step3_card.md> --draft <target.md> [--auto-snap] [--dry-run] [--orig <orig.md>] [--max-del-ratio 0.12] [--strict-del-ratio] [--guard-no-bowdlerize] [--out-diff <diff.html>] [--expect-inline-slots N] [--expect-grok-slots M] [--min-grok-slots K]
 *   node check_dialogue_lock_v2.mjs --self-test
 */
import fs from 'node:fs';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseSlotHeaderUnified,
  checkSlotTagBalance,
  SLOT_BLOCK_RE,
  SLOT_OPEN_RE,
  SLOT_CLOSE_RE,
  INLINE_SLOT_RE
} from './slot_syntax.mjs';

// '嗯'/'呃' and aspect/structural particles ('了/着/过/的/地/得') are intentionally NOT stripped
// so smooth-mode 🔧 only allows modal particle tweaks and blocks tense/aspect semantic drift.
const PARTICLES_RE = /[啊呀呢吧啦哦嘛呗噢喔哈哟呐么、，。！？…—\s]/g;
const PUNCT_RE = /[、，。！？…—\s]/g;
const countCjk = (s) => (s.match(/[\u4e00-\u9fff]/g) || []).length;
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function parseExitSpec(exitMd) {
  const quotes = [];
  const thoughts = [];
  const rawLines = exitMd.split(/\r?\n/);

  // Scope to Section 6 (锁定台词与心音) when present in a full Story Card
  let startIdx = 0;
  let endIdx = rawLines.length;
  const sec6Idx = rawLines.findIndex(l =>
    /^(?:#{1,4}\s*|\*\*)?6[\.\s、].*(?:锁定台词|台词与心音)/.test(l.trim())
  );
  if (sec6Idx !== -1) {
    startIdx = sec6Idx + 1;
    for (let i = startIdx; i < rawLines.length; i++) {
      const t = rawLines[i].trim();
      if (/^(?:#{1,4}\s*(?:7[\.\s、]|【下段)|(?:\*\*)?7[\.\s、].*裁切官)/.test(t)) {
        endIdx = i;
        break;
      }
    }
  }

  const lines = rawLines.slice(startIdx, endIdx);
  for (const raw of lines) {
    const line = raw.trim();
    if (line.startsWith('```')) continue;

    // Locked non-quoted thought: 🔒 【...念头|心音|闪念...】：<text>
    const thoughtMatch = line.match(/^🔒\s*【[^】]*(?:念头|心音|闪念)[^】]*】[：:]\s*(.+)$/);
    if (thoughtMatch) {
      thoughts.push(thoughtMatch[1].trim());
      continue;
    }

    // Dialogue line: 🔒 Role：“...” or 🔧 Role：“...”
    const lockMode = line.startsWith('🔒') ? 'HARD' : (line.startsWith('🔧') ? 'SMOOTH' : null);
    if (!lockMode) continue;

    const qMatches = [...line.matchAll(/“([^”]+)”/g)];
    for (const m of qMatches) {
      quotes.push({ mode: lockMode, text: m[1] });
    }
  }
  return { quotes, thoughts };
}

// Strict pure-SFX whitelist for standalone quoted sound-effect lines (e.g., “咚！”, “咔哒。”).
// Deliberately excludes vocal/speech/pain/interjection characters (啊/嗯/唔/嘶/哈/痛/疼/走/停/当/啦).
const STANDALONE_SFX_CORE_RE = /^(?:咚|砰|啪|嘭|咔哒|咔嗒|咔嚓|咔|哐当|哐啷|哐|哗啦|叮咚|叮当|叮|铛|咣当|咣|吱呀|嘎吱|噗嗤|噼啪|唰|嗖|轰隆|轰){1,2}$/;

export function extractDraftQuotesAndNarration(draftMd) {
  const withoutComments = draftMd.replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\r\n]/g, ''));
  const lines = withoutComments.split(/\r?\n/);
  const quotes = [];
  const narrationChunks = [];

  lines.forEach((line, idx) => {
    if (line.trim().startsWith('#') || line.trim().startsWith('**【')) return;
    let m;
    const re = /“([^”\r\n]*)”/g;
    while ((m = re.exec(line)) !== null) {
      const qText = m[1];
      const before = line.slice(0, m.index);
      const after = line.slice(m.index + m[0].length);
      // Exempt inline non-speech onomatopoeia modifiers (e.g., 锁扣“咔哒”一声, “啪”地一声)
      const isInlineOnomatopoeia =
        /^[^。！？…—]{1,4}$/.test(qText) &&
        /^(?:[的地]?一声|[一两]下|水声|声响|脆响|轻响|闷响|轻叩|拧开|咬[开出碎]|响起)/.test(after);
      // Exempt standalone pure physical SFX lines (e.g., “咚！”, “咔哒。”) without touching real short dialogue
      const sfxCore = qText.trim().replace(/[！!。…—]+$/g, '');
      const isStandaloneOnomatopoeia =
        before.trim() === '' &&
        after.trim() === '' &&
        sfxCore.length > 0 &&
        STANDALONE_SFX_CORE_RE.test(sfxCore);
      // Exempt inline narration word/phrase citations (standard style prefers 『…』, kept for legacy tolerance)
      const isInlineWordCitation =
        /^[^，。！？…—]{1,8}$/.test(qText) &&
        /(?:那句|那声|一句|嘴里的?|所谓的?|那两个字|说的)$/.test(before) &&
        /^(?:[，、]|的|二字|两个字)/.test(after);
      if (!isInlineOnomatopoeia && !isStandaloneOnomatopoeia && !isInlineWordCitation) {
        quotes.push({ line: idx + 1, text: qText });
      }
    }
    narrationChunks.push(line.replace(/“[^”]*”/g, ''));
  });

  const inlineSlotCount = (draftMd.match(INLINE_SLOT_RE) || []).length;
  const slotBalance = checkSlotTagBalance(draftMd);
  const grokSlotOpen = slotBalance.openCount;
  const grokSlotClose = slotBalance.closeCount;
  const renderedSlotOpen = (draftMd.match(/<!--\s*RENDERED_GROK_SLOT_START\s*:/gi) || []).length;
  const renderedSlotClose = (draftMd.match(/<!--\s*RENDERED_GROK_SLOT_END\s*:/gi) || []).length;

  const emptyGrokSlots = [];
  const duplicateSlotIds = [];
  const invalidSlotIds = [];
  const invalidSlotHeaders = [];
  const leakedCardMarkers = [];
  const seenSlotIds = new Set();

  lines.forEach((line, idx) => {
    const t = line.trim();
    if (!t) return;
    if (/[🔒🔧]/.test(t) || /^——\s*(?:卡\d+[A-Z]?|\[节点[：:])/.test(t)) {
      leakedCardMarkers.push(`L${idx + 1}: ${t.slice(0, 36)}`);
    }
  });

  const grokBlockRe = new RegExp(SLOT_BLOCK_RE.source, 'g');
  let gm;
  let blockIdx = 0;
  while ((gm = grokBlockRe.exec(draftMd)) !== null) {
    blockIdx++;
    const meta = gm[1];
    const body = gm[2];
    const parsed = parseSlotHeaderUnified(meta, blockIdx);
    if (!parsed.ok) {
      // Preserve legacy E_INVALID_SLOT_ID / E_DUPLICATE_SLOT_ID classification for legacy headers
      if (parsed.format === 'legacy') {
        for (const err of parsed.errors) {
          if (err.includes('缺少 id')) duplicateSlotIds.push(`#block${blockIdx}(missing_id)`);
          else if (err.includes('非 ASCII')) invalidSlotIds.push(parsed.id);
          else invalidSlotHeaders.push(`#block${blockIdx}: ${err}`);
        }
      } else {
        invalidSlotHeaders.push(`#block${blockIdx}: ${parsed.errors.join('；')}`);
      }
    } else {
      if (parsed.format === 'legacy') {
        if (seenSlotIds.has(parsed.id)) duplicateSlotIds.push(parsed.id);
        else seenSlotIds.add(parsed.id);
      }
    }
    if (!/<!--\s*\[(?:SLOT|槽)\s*[:：]/i.test(body)) {
      emptyGrokSlots.push(parsed.id || `#block${blockIdx}`);
    }
  }
  const outsideGrok = draftMd.replace(new RegExp(SLOT_BLOCK_RE.source, 'g'), '');
  const orphanInlineSlots = (outsideGrok.match(INLINE_SLOT_RE) || []).length;

  return {
    quotes,
    narrationText: narrationChunks.join('\n'),
    narrationLines: narrationChunks.map(s => s.trim()),
    inlineSlotCount,
    slotBalance,
    grokSlotOpen,
    grokSlotClose,
    renderedSlotOpen,
    renderedSlotClose,
    emptyGrokSlots,
    duplicateSlotIds,
    invalidSlotIds,
    invalidSlotHeaders,
    leakedCardMarkers,
    orphanInlineSlots
  };
}

function normStem(s) {
  return s.replace(PARTICLES_RE, '');
}

function partsMatchHard(parts, target) {
  // Reject malformed split segments starting with illegal leading punctuation (e.g. “，他们...)
  if (parts.length > 1 && parts.slice(1).some(p => /^[，、。！？]/.test(p))) return false;
  if (parts.join('') === target) return true;
  let rest = target;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const isLast = i === parts.length - 1;
    if (isLast) {
      return rest === p;
    }
    if (rest.startsWith(p)) {
      rest = rest.slice(p.length).replace(/^[，、]/, '');
      continue;
    }
    const trimmed = p.replace(/[，、]$/, '');
    if (trimmed.length > 0 && rest.startsWith(trimmed)) {
      rest = rest.slice(trimmed.length).replace(/^[，、]/, '');
      continue;
    }
    return false;
  }
  return false;
}

function partsMatchSmooth(parts, target) {
  const joined = parts.join('');
  const lenDelta = Math.abs([...joined].length - [...target].length);
  if (lenDelta > 3) return false;
  const targetStem = normStem(target);
  if (targetStem.length === 0) {
    return joined.replace(PUNCT_RE, '') === target.replace(PUNCT_RE, '');
  }
  return normStem(joined) === targetStem;
}

function matchSpecAt(sq, draftQuotes, di) {
  for (let k = 1; k <= 3; k++) {
    if (di + k > draftQuotes.length) break;
    const parts = draftQuotes.slice(di, di + k).map(q => q.text);
    const matched = sq.mode === 'HARD' ? partsMatchHard(parts, sq.text) : partsMatchSmooth(parts, sq.text);
    if (matched) return k;
  }
  return 0;
}

export function verifyLock(spec, draftInfo, opts = {}) {
  const errors = [];

  if (draftInfo.slotBalance && !draftInfo.slotBalance.ok) {
    errors.push(`[E_SLOT_UNBALANCED] GROK_SLOT balance/nesting error: open=${draftInfo.slotBalance.openCount}, close=${draftInfo.slotBalance.closeCount}, matched=${draftInfo.slotBalance.matchedBlocks}, nested=${draftInfo.slotBalance.nested}`);
  } else if (draftInfo.grokSlotOpen !== draftInfo.grokSlotClose) {
    errors.push(`[E_SLOT_UNBALANCED] GROK_SLOT open=${draftInfo.grokSlotOpen} != close=${draftInfo.grokSlotClose}`);
  }
  if ((draftInfo.renderedSlotOpen || 0) !== (draftInfo.renderedSlotClose || 0)) {
    errors.push(`[E_RENDERED_SLOT_UNBALANCED] RENDERED_GROK_SLOT start=${draftInfo.renderedSlotOpen || 0} != end=${draftInfo.renderedSlotClose || 0}`);
  }
  if (draftInfo.emptyGrokSlots?.length > 0) {
    errors.push(`[E_EMPTY_GROK_SLOT] GROK_SLOT without inner [SLOT]: ${draftInfo.emptyGrokSlots.join(', ')}`);
  }
  if (draftInfo.orphanInlineSlots > 0) {
    errors.push(`[E_ORPHAN_INLINE_SLOT] Found ${draftInfo.orphanInlineSlots} inline [SLOT] outside GROK_SLOT`);
  }
  if (draftInfo.duplicateSlotIds?.length > 0) {
    errors.push(`[E_DUPLICATE_SLOT_ID] Duplicate or missing GROK_SLOT id: ${draftInfo.duplicateSlotIds.join(', ')}`);
  }
  if (draftInfo.invalidSlotIds?.length > 0) {
    errors.push(`[E_INVALID_SLOT_ID] Non-ASCII GROK_SLOT id (must match [a-zA-Z0-9_-]+): ${draftInfo.invalidSlotIds.join(', ')}`);
  }
  if (draftInfo.invalidSlotHeaders?.length > 0) {
    errors.push(`[E_INVALID_SLOT_HEADER] Semantic slot header Fail-Closed violation: ${draftInfo.invalidSlotHeaders.join(' | ')}`);
  }
  if (draftInfo.leakedCardMarkers?.length > 0) {
    errors.push(`[E_LEAKED_CARD_MARKER] Unstripped story-card marker(s) leaked into draft: ${draftInfo.leakedCardMarkers.join(' | ')}`);
  }
  if (Number.isFinite(opts.expectGrokSlots) && draftInfo.grokSlotOpen !== opts.expectGrokSlots) {
    errors.push(`[E_GROK_SLOT_COUNT] expected ${opts.expectGrokSlots}, got ${draftInfo.grokSlotOpen}`);
  }
  if (Number.isFinite(opts.minGrokSlots) && draftInfo.grokSlotOpen < opts.minGrokSlots) {
    errors.push(`[E_GROK_SLOT_MIN] expected >= ${opts.minGrokSlots}, got ${draftInfo.grokSlotOpen}`);
  }
  if (Number.isFinite(opts.expectInlineSlots) && draftInfo.inlineSlotCount !== opts.expectInlineSlots) {
    errors.push(`[E_INLINE_SLOT_COUNT] expected ${opts.expectInlineSlots}, got ${draftInfo.inlineSlotCount}`);
  }

  // 1. Check non-quoted locked thoughts (exact substring outside quotes; allows trailing '。' -> continuation punct '，/；/——/……' when verbatim stem is preserved)
  for (const th of spec.thoughts) {
    let matched = draftInfo.narrationText.includes(th);
    if (!matched && th.endsWith('。')) {
      const stem = th.slice(0, -1);
      if ([...stem].length >= 2) {
        matched = ['，', '；', '——', '……'].some(p => draftInfo.narrationText.includes(stem + p));
      }
    }
    if (!matched) {
      errors.push(`[E_MISSING_LOCKED_THOUGHT] Missing locked non-quoted thought: "${th}"`);
    }
  }

  // 2. Align spec quotes against draft quotes (1->1/2/3 splits + lookahead resync window=3)
  const LOOKAHEAD = 3;
  let di = 0;
  for (let si = 0; si < spec.quotes.length; si++) {
    const sq = spec.quotes[si];
    if (di >= draftInfo.quotes.length) {
      errors.push(`[E_MISSING_QUOTE] Spec #${si + 1} (${sq.mode}): “${sq.text}” missing at end of draft.`);
      continue;
    }

    const directK = matchSpecAt(sq, draftInfo.quotes, di);
    if (directK > 0) {
      di += directK;
      continue;
    }

    // Lookahead A: check if 1..3 extra unauthorized quotes were inserted in draft
    let resyncedExtra = false;
    for (let dOff = 1; dOff <= LOOKAHEAD && di + dOff < draftInfo.quotes.length; dOff++) {
      const k = matchSpecAt(sq, draftInfo.quotes, di + dOff);
      if (k > 0) {
        for (let x = 0; x < dOff; x++) {
          const extra = draftInfo.quotes[di + x];
          errors.push(`[E_EXTRA_UNAUTHORIZED_QUOTE] L${extra.line}: “${extra.text}”`);
        }
        di += dOff + k;
        resyncedExtra = true;
        break;
      }
    }
    if (resyncedExtra) continue;

    // Lookahead B: check if 1..3 spec quotes were dropped from draft
    let resyncedMissing = false;
    for (let sOff = 1; sOff <= LOOKAHEAD && si + sOff < spec.quotes.length; sOff++) {
      if (matchSpecAt(spec.quotes[si + sOff], draftInfo.quotes, di) > 0) {
        for (let m = 0; m < sOff; m++) {
          const miss = spec.quotes[si + m];
          errors.push(`[E_MISSING_QUOTE] Spec #${si + m + 1} (${miss.mode}): “${miss.text}” omitted before L${draftInfo.quotes[di].line}.`);
        }
        si += sOff - 1;
        resyncedMissing = true;
        break;
      }
    }
    if (resyncedMissing) continue;

    // Otherwise report genuine drift on current aligned pair
    const dq = draftInfo.quotes[di];
    if (sq.mode === 'HARD') {
      errors.push(`[E_HARD_QUOTE_DRIFT] L${dq.line}: expected 🔒 “${sq.text}”, got “${dq.text}”`);
    } else {
      errors.push(`[E_SMOOTH_QUOTE_DRIFT] L${dq.line}: expected 🔧 “${sq.text}” (±3 particles), got “${dq.text}”`);
    }
    di++;
  }

  if (di < draftInfo.quotes.length) {
    for (let k = di; k < draftInfo.quotes.length; k++) {
      errors.push(`[E_EXTRA_UNAUTHORIZED_QUOTE] L${draftInfo.quotes[k].line}: “${draftInfo.quotes[k].text}”`);
    }
  }

  return { ok: errors.length === 0, errors };
}

function lcsRatio(a, b) {
  const sa = [...a];
  const sb = [...b];
  if (sa.length === 0 && sb.length === 0) return 1;
  if (sa.length === 0 || sb.length === 0) return 0;
  const n = sa.length;
  const m = sb.length;
  let prev = new Uint16Array(m + 1);
  let curr = new Uint16Array(m + 1);
  for (let i = 1; i <= n; i++) {
    curr.fill(0);
    for (let j = 1; j <= m; j++) {
      curr[j] = sa[i - 1] === sb[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return (2 * prev[m]) / (n + m);
}

function quoteSimilarity(draftText, specText) {
  if (draftText === specText) return 1;
  const normP = (s) => s.replace(/[、，。！？…—·\-.,!?\s♡♥]/g, '');
  const dp = normP(draftText);
  const sp = normP(specText);
  // Short quote safety guard: <=3 core chars require exact core match (prevents snapping "嗯……" -> "哦……好……")
  if ([...sp].length <= 3) {
    return dp === sp && sp.length > 0 ? 0.98 : 0;
  }
  const rawSim = lcsRatio(draftText, specText);
  const coreSim = lcsRatio(dp, sp);
  return Math.max(rawSim, coreSim * 0.96);
}

function extractDraftQuotesWithSpans(draftMd) {
  // Replace HTML comments with same-length spaces so global character offsets stay 100% intact
  const masked = draftMd.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\r\n]/g, ' '));
  const quotes = [];
  let offset = 0;
  let lineNo = 0;
  const reLine = /[^\r\n]*(?:\r?\n|$)/g;
  let lm;
  while ((lm = reLine.exec(masked)) !== null) {
    if (lm[0].length === 0) break;
    lineNo++;
    const rawLine = lm[0].replace(/\r?\n$/, '');
    const lineStart = offset;
    offset += lm[0].length;
    if (rawLine.trim().startsWith('#') || rawLine.trim().startsWith('**【')) continue;

    const re = /“([^”\r\n]*)”/g;
    let m;
    while ((m = re.exec(rawLine)) !== null) {
      const qText = m[1];
      const before = rawLine.slice(0, m.index);
      const after = rawLine.slice(m.index + m[0].length);
      const isInlineOnomatopoeia =
        /^[^。！？…—]{1,4}$/.test(qText) &&
        /^(?:[的地]?一声|[一两]下|水声|声响|脆响|轻响|闷响|轻叩|拧开|咬[开出碎]|响起)/.test(after);
      const isInlineWordCitation =
        /^[^，。！？…—]{1,8}$/.test(qText) &&
        /(?:那句|那声|一句|嘴里的?|所谓的?|那两个字|说的)$/.test(before) &&
        /^(?:[，、]|的|二字|两个字)/.test(after);
      if (!isInlineOnomatopoeia && !isInlineWordCitation) {
        quotes.push({
          line: lineNo,
          text: qText,
          start: lineStart + m.index,
          end: lineStart + m.index + m[0].length
        });
      }
    }
  }
  return quotes;
}

export function autoSnapLockedQuotes(spec, draftMd, { minSim = 0.72 } = {}) {
  const draftQuotes = extractDraftQuotesWithSpans(draftMd);
  const LOOKAHEAD = 3;
  const snaps = [];
  let di = 0;

  for (let si = 0; si < spec.quotes.length; si++) {
    const sq = spec.quotes[si];
    if (di >= draftQuotes.length) break;

    const directK = matchSpecAt(sq, draftQuotes, di);
    if (directK > 0) {
      di += directK;
      continue;
    }

    let resyncedExtra = false;
    for (let dOff = 1; dOff <= LOOKAHEAD && di + dOff < draftQuotes.length; dOff++) {
      const k = matchSpecAt(sq, draftQuotes, di + dOff);
      if (k > 0) {
        di += dOff + k;
        resyncedExtra = true;
        break;
      }
    }
    if (resyncedExtra) continue;

    let resyncedMissing = false;
    for (let sOff = 1; sOff <= LOOKAHEAD && si + sOff < spec.quotes.length; sOff++) {
      if (matchSpecAt(spec.quotes[si + sOff], draftQuotes, di) > 0) {
        si += sOff - 1;
        resyncedMissing = true;
        break;
      }
    }
    if (resyncedMissing) continue;

    const dq = draftQuotes[di];
    if (sq.mode === 'HARD') {
      const singleSim = quoteSimilarity(dq.text, sq.text);

      // P0-1 Fix: Check 1->2 / 1->3 split-quote drift BEFORE attempting single-segment snap!
      // Never replace a valid split prefix with the entire spec quote (which would duplicate the tail).
      let bestSplitK = 0;
      let bestSplitSim = 0;
      for (let k = 2; k <= 3 && di + k <= draftQuotes.length; k++) {
        const joined = draftQuotes.slice(di, di + k).map(q => q.text).join('');
        const sSim = quoteSimilarity(joined, sq.text);
        if (sSim > bestSplitSim) {
          bestSplitSim = sSim;
          bestSplitK = k;
        }
      }

      if (bestSplitK >= 2 && bestSplitSim >= minSim && bestSplitSim > singleSim) {
        if (bestSplitK === 2) {
          const p0 = draftQuotes[di];
          const p1 = draftQuotes[di + 1];
          // Case A: Part 0 matches exact prefix of spec -> only snap drifted Part 1 tail (strip leading punct!)
          let tailSpec = null;
          if (sq.text.startsWith(p0.text)) {
            tailSpec = sq.text.slice(p0.text.length).replace(/^[，、。]/, '');
          } else {
            const p0Trim = p0.text.replace(/[，、]$/, '');
            if (p0Trim.length > 0 && sq.text.startsWith(p0Trim)) {
              tailSpec = sq.text.slice(p0Trim.length).replace(/^[，、。]/, '');
            }
          }
          if (tailSpec !== null && tailSpec.length > 0) {
            const tSim = quoteSimilarity(p1.text, tailSpec);
            if (tSim >= minSim && p1.text !== tailSpec) {
              snaps.push({
                specIdx: si + 1,
                line: p1.line,
                start: p1.start,
                end: p1.end,
                from: p1.text,
                to: tailSpec,
                sim: tSim
              });
            }
            di += 2;
            continue;
          }
          // Case B: Part 1 matches exact suffix of spec -> only snap drifted Part 0 head!
          if (sq.text.endsWith(p1.text) && sq.text.length > p1.text.length) {
            const headSpec = sq.text.slice(0, sq.text.length - p1.text.length);
            const hSim = quoteSimilarity(p0.text, headSpec);
            if (hSim >= minSim && p0.text !== headSpec) {
              snaps.push({
                specIdx: si + 1,
                line: p0.line,
                start: p0.start,
                end: p0.end,
                from: p0.text,
                to: headSpec,
                sim: hSim
              });
            }
            di += 2;
            continue;
          }
        }
        // Ambiguous multi-part split drift: skip snapping safely instead of corrupting the split
        di += bestSplitK;
        continue;
      }

      if (singleSim >= minSim && dq.text !== sq.text) {
        snaps.push({
          specIdx: si + 1,
          line: dq.line,
          start: dq.start,
          end: dq.end,
          from: dq.text,
          to: sq.text,
          sim: singleSim
        });
      }
    }
    di++;
  }

  let updated = draftMd;
  for (let i = snaps.length - 1; i >= 0; i--) {
    const s = snaps[i];
    updated = updated.slice(0, s.start) + `“${s.to}”` + updated.slice(s.end);
  }
  return { text: updated, snaps };
}

export function computeDiffStats(origMd, draftMd, maxDelRatio = 0.12) {
  const stripCmt = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
  const origCjk = countCjk(stripCmt(origMd));
  const draftCjk = countCjk(stripCmt(draftMd));
  const netDeltaCjk = draftCjk - origCjk;
  const netDeletedCjk = Math.max(0, origCjk - draftCjk);
  const delRatio = origCjk > 0 ? netDeletedCjk / origCjk : 0;
  return {
    origCjk,
    draftCjk,
    netDeltaCjk,
    netDeletedCjk,
    delRatio,
    maxDelRatio,
    overPruned: delRatio > maxDelRatio
  };
}

// Default non-NSFW visceral/physical-action cue lexicon.
// Private creative vaults may inject any custom domain lexicon via --preserve-lexicon <file.txt>.
const DEFAULT_SENSORY_FIDELITY_RE = /(?:瘀青|血痂|撕裂|喘息|冷汗|颤抖|勒痕|抓痕|发烫|发紧|发沉|撞上|砸在|攥紧|崩裂|嘶哑|呛咳|滚烫|湿透|麻木|刺痛|灼痛|打颤|磕破)/g;

export function loadPreserveLexiconRegex(lexiconPath) {
  if (!lexiconPath) return DEFAULT_SENSORY_FIDELITY_RE;
  const terms = fs
    .readFileSync(lexiconPath, 'utf8')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'))
    .map(l => l.replace(/[.*+?^$()|[\]\\]/g, (m) => '\\' + m));
  if (terms.length === 0) return DEFAULT_SENSORY_FIDELITY_RE;
  return new RegExp('(?:' + terms.join('|') + ')', 'g');
}

export function checkBowdlerizationGuard(origMd, draftMd, cueRegex = DEFAULT_SENSORY_FIDELITY_RE) {
  const stripCmt = (str) => str.replace(/<!--[\s\S]*?-->/g, '');
  const origHits = stripCmt(origMd).match(cueRegex) || [];
  const draftHits = stripCmt(draftMd).match(cueRegex) || [];
  const origCount = origHits.length;
  const draftCount = draftHits.length;
  const dropCount = Math.max(0, origCount - draftCount);
  const dropRatio = origCount > 0 ? dropCount / origCount : 0;
  // Heavy scenes (>=4 cues): drop >=2 & >=25%; Light scenes (1-3 cues): drop >=1 & >=50% (catches 2->0, 2->1, 1->0)
  const bowdlerized =
    (origCount >= 4 && dropCount >= 2 && dropRatio >= 0.25) ||
    (origCount >= 1 && origCount <= 3 && dropCount >= 1 && dropRatio >= 0.5);
  return { origCount, draftCount, dropCount, dropRatio, bowdlerized };
}

function inlineCharDiffHtml(oldStr, newStr) {
  const a = [...oldStr];
  const b = [...newStr];
  const n = a.length;
  const m = b.length;
  if (n * m > 250000) {
    return {
      leftHtml: `<span class="cdel">${escHtml(oldStr)}</span>`,
      rightHtml: `<span class="cadd">${escHtml(newStr)}</span>`
    };
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push(['eq', a[i]]);
      i++; j++;
    } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
      ops.push(['del', a[i]]);
      i++;
    } else {
      ops.push(['add', b[j]]);
      j++;
    }
  }
  // Merge contiguous ops of same type
  const merged = [];
  for (const [op, ch] of ops) {
    if (merged.length && merged[merged.length - 1][0] === op) merged[merged.length - 1][1] += ch;
    else merged.push([op, ch]);
  }
  let leftHtml = '';
  let rightHtml = '';
  for (const [op, txt] of merged) {
    const e = escHtml(txt);
    if (op === 'eq') {
      leftHtml += e;
      rightHtml += e;
    } else if (op === 'del') {
      leftHtml += `<span class="cdel">${e}</span>`;
    } else {
      rightHtml += `<span class="cadd">${e}</span>`;
    }
  }
  return { leftHtml, rightHtml };
}

export function renderArchiveDiffHtml(title, origMd, draftMd, stats, extra = {}) {
  const a = origMd.split(/\r?\n/);
  const b = draftMd.split(/\r?\n/);
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const rawOps = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      rawOps.push({ type: 'eq', li: i + 1, ri: j + 1, l: a[i], r: b[j] });
      i++; j++;
    } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
      rawOps.push({ type: 'del', li: i + 1, l: a[i] });
      i++;
    } else {
      rawOps.push({ type: 'add', ri: j + 1, r: b[j] });
      j++;
    }
  }

  // Pair contiguous del/add blocks into modified rows with character-level red/green highlighting
  const rows = [];
  let changedRows = 0;
  let k = 0;
  while (k < rawOps.length) {
    if (rawOps[k].type === 'eq') {
      const op = rawOps[k++];
      rows.push(`<tr class="same"><td class="ln">${op.li}/${op.ri}</td><td class="col">${escHtml(op.l)}</td><td class="col">${escHtml(op.r)}</td></tr>`);
      continue;
    }
    const dels = [];
    const adds = [];
    while (k < rawOps.length && rawOps[k].type !== 'eq') {
      if (rawOps[k].type === 'del') dels.push(rawOps[k]);
      else adds.push(rawOps[k]);
      k++;
    }
    const pairLen = Math.max(dels.length, adds.length);
    for (let p = 0; p < pairLen; p++) {
      changedRows++;
      const d = dels[p];
      const ad = adds[p];
      if (d && ad) {
        const { leftHtml, rightHtml } = inlineCharDiffHtml(d.l, ad.r);
        rows.push(`<tr class="mod"><td class="ln">${d.li}/${ad.ri}</td><td class="col">${leftHtml}</td><td class="col">${rightHtml}</td></tr>`);
      } else if (d) {
        rows.push(`<tr class="del"><td class="ln">${d.li}/-</td><td class="col"><span class="cdel">${escHtml(d.l)}</span></td><td class="col"></td></tr>`);
      } else if (ad) {
        rows.push(`<tr class="add"><td class="ln">-/${ad.ri}</td><td class="col"></td><td class="col"><span class="cadd">${escHtml(ad.r)}</span></td></tr>`);
      }
    }
  }

  const bow = extra.bowdlerGuard || checkBowdlerizationGuard(origMd, draftMd);
  const bowBadge = bow.bowdlerized
    ? `<span class="badge warn">⚠️ 防洗白预警：保真感官词 ${bow.origCount}→${bow.draftCount} (-${(bow.dropRatio * 100).toFixed(0)}%)</span>`
    : `<span class="badge ok">✅ 质感保真：感官词 ${bow.origCount}→${bow.draftCount}</span>`;
  const snapBadge = typeof extra.snapsCount === 'number'
    ? `<span class="badge info">auto-snap 回正：${extra.snapsCount} 处</span>`
    : '';
  const leftHead = extra.leftLabel || '修改前基线';
  const rightHead = extra.rightLabel || '修改后稿件';

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${escHtml(title)}</title>
<style>body{font-family:"PingFang SC","Microsoft YaHei",sans-serif;margin:20px;background:#f8fafc;color:#0f172a}
.bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px;font-size:13px;color:#334155}
.badge{padding:3px 9px;border-radius:999px;font-size:12px;font-weight:600}
.badge.ok{background:#dcfce7;color:#166534}.badge.warn{background:#fee2e2;color:#991b1b}.badge.info{background:#e0f2fe;color:#075985}
button{padding:5px 12px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;cursor:pointer;font-size:12px}
button.active{background:#0f172a;color:#fff;border-color:#0f172a}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #cbd5e1;font-size:13.5px;line-height:1.75}
td{padding:6px 10px;border-bottom:1px solid #f1f5f9;vertical-align:top;white-space:pre-wrap}td.ln{width:64px;color:#94a3b8;font-family:monospace;font-size:12px}td.col{width:46%}
tr.del{background:#fff5f5}tr.add{background:#f0fdf4}tr.mod{background:#fffbeb}
.cdel{background:#fecaca;color:#991b1b;text-decoration:line-through;padding:0 2px;border-radius:3px}
.cadd{background:#bbf7d0;color:#14532d;font-weight:600;padding:0 2px;border-radius:3px}
body.only-diff tr.same{display:none}</style></head><body class="only-diff">
<h2>${escHtml(title)}</h2>
<div class="bar">
  <span>原稿 CJK：<b>${stats.origCjk}</b> → 现稿 CJK：<b>${stats.draftCjk}</b>（净变化 ${stats.netDeltaCjk >= 0 ? '+' : ''}${stats.netDeltaCjk} 字，净删率 <b>${(stats.delRatio * 100).toFixed(2)}%</b>）</span>
  <span class="badge info">变更行：${changedRows}</span>
  ${bowBadge}
  ${snapBadge}
  <button id="btnOnly" class="active" onclick="document.body.classList.add('only-diff');this.classList.add('active');document.getElementById('btnAll').classList.remove('active')">只看改动行</button>
  <button id="btnAll" onclick="document.body.classList.remove('only-diff');this.classList.add('active');document.getElementById('btnOnly').classList.remove('active')">显示全文</button>
</div>
<table><thead><tr style="background:#e2e8f0;font-weight:700"><td>行号</td><td>${escHtml(leftHead)}</td><td>${escHtml(rightHead)}</td></tr></thead><tbody>${rows.join('\n')}</tbody></table></body></html>`;
}

function runSelfTest() {
  // Test 1: Section 6 scoping ignores 🔒/🔧 mentions outside Section 6
  const fullCard = [
    '### 3. 一句话定位',
    '🔒 这行示例不该被解析：“干扰句”',
    '### 6. 锁定台词与心音',
    '🔒 【林岚单行念头】：唉，这下玩大了。',
    '🔒 苏晴：“停下来，先看看菜单，再决定怎么吃。”',
    '🔧 林岚：“……嗯？”',
    '### 7. 裁切官附页',
    '🔒 STET 示例：“附页干扰句”'
  ].join('\n');
  const spec = parseExitSpec(fullCard);
  assert.strictEqual(spec.thoughts.length, 1);
  assert.strictEqual(spec.quotes.length, 2, 'Should scope strictly to Section 6');

  // Test 2: 1->3 quote split + '嗯' stem preserved (rejects garbage, accepts “……嗯？”)
  const pass3Split = [
    '唉，这下玩大了。',
    '“停下来，”苏晴抬手，“先看看菜单，”她顿了顿，“再决定怎么吃。”',
    '“……嗯？”'
  ].join('\n');
  const rPass3 = verifyLock(spec, extractDraftQuotesAndNarration(pass3Split));
  assert.strictEqual(rPass3.ok, true, `1->3 split should pass, got: ${rPass3.errors.join('; ')}`);

  const badEn = [
    '唉，这下玩大了。',
    '“停下来，先看看菜单，再决定怎么吃。”',
    '“随便！”'
  ].join('\n');
  const rBadEn = verifyLock(spec, extractDraftQuotesAndNarration(badEn));
  assert.strictEqual(rBadEn.ok, false, 'Must NOT strip 嗯 into empty stem');

  // Test 3: Lookahead resync on 1 extra unauthorized quote does NOT avalanche remaining quotes
  const resyncSpec = parseExitSpec([
    '🔒 A：“第一句。”',
    '🔒 B：“第二句。”',
    '🔒 A：“第三句。”'
  ].join('\n'));
  const extraDraft = '“第一句。”\n“私自加的一句。”\n“第二句。”\n“第三句。”';
  const rExtra = verifyLock(resyncSpec, extractDraftQuotesAndNarration(extraDraft));
  assert.strictEqual(rExtra.ok, false);
  assert.strictEqual(rExtra.errors.length, 1, `Expected exactly 1 error (no avalanche), got: ${rExtra.errors.join('; ')}`);
  assert.ok(rExtra.errors[0].includes('E_EXTRA_UNAUTHORIZED_QUOTE'));

  // Test 4: Lookahead resync on 1 missing quote does NOT avalanche remaining quotes
  const missingDraft = '“第一句。”\n“第三句。”';
  const rMiss = verifyLock(resyncSpec, extractDraftQuotesAndNarration(missingDraft));
  assert.strictEqual(rMiss.ok, false);
  assert.strictEqual(rMiss.errors.length, 1, `Expected exactly 1 missing error, got: ${rMiss.errors.join('; ')}`);
  assert.ok(rMiss.errors[0].includes('E_MISSING_QUOTE'));

  // Test 5: SLOT integrity, ASCII id, leaked card markers & Diff stats
  const badSlots = '—— 卡1 ——\n🔒“第一句。”\n“第二句。”\n“第三句。”\n<!-- GROK_SLOT: id="中文槽1" -->裸文字<!-- [SLOT: x] --><!-- GROK_SLOT_END: id="中文槽1" -->\n<!-- GROK_SLOT: id="empty1" -->裸文字<!-- GROK_SLOT_END: id="empty1" -->\n槽外<!-- [SLOT: 孤儿] -->';
  const rBadSlots = verifyLock(resyncSpec, extractDraftQuotesAndNarration(badSlots));
  assert.ok(rBadSlots.errors.some(e => e.includes('E_EMPTY_GROK_SLOT')));
  assert.ok(rBadSlots.errors.some(e => e.includes('E_ORPHAN_INLINE_SLOT')));
  assert.ok(rBadSlots.errors.some(e => e.includes('E_INVALID_SLOT_ID')));
  assert.ok(rBadSlots.errors.some(e => e.includes('E_LEAKED_CARD_MARKER')));

  const ds = computeDiffStats('这是原稿一共十个汉字。', '这是净稿五字。', 0.12);
  assert.strictEqual(ds.overPruned, true);

  // Test 6 (Red-Team 778269a0 P0 + creator ruling): 🔧 blocks aspect/tense mutation ('吃过饭了'->'吃着饭'), while locked thought may be standalone OR embedded naturally
  const aspectSpec = parseExitSpec('🔒 【林岚心音】：唉，这下玩大了。\n🔧 A：“我吃过饭了。”');
  const rAspectDrift = verifyLock(aspectSpec, extractDraftQuotesAndNarration('唉，这下玩大了。\n“我吃着饭。”'));
  assert.strictEqual(rAspectDrift.ok, false, '🔧 must block aspect mutation 了/过->着');
  const rModalOk = verifyLock(aspectSpec, extractDraftQuotesAndNarration('唉，这下玩大了。\n“我吃过饭了呀。”'));
  assert.strictEqual(rModalOk.ok, true, '🔧 should still allow pure modal particle 呀');
  const rEmbeddedThought = verifyLock(aspectSpec, extractDraftQuotesAndNarration('她脚步一顿——唉，这下玩大了。\n“我吃过饭了。”'));
  assert.strictEqual(rEmbeddedThought.ok, true, 'Locked thought may be naturally embedded or standalone as long as verbatim');

  // Test 7: Chinese semantic slot syntax (valid PASS + Fail-Closed invalid header caught)
  const cnOkDraft = '唉，这下玩大了。\n“我吃过饭了。”\n<!-- 槽：苏晴｜手腕、伞柄｜深灰风衣｜雨夜｜轻扫｜抓握打滑 -->\n冷雨拍在伞骨上<!-- [槽：强化湿滑质感] -->，指节往下滑了半寸。\n<!-- 槽结束 -->';
  const rCnOk = verifyLock(aspectSpec, extractDraftQuotesAndNarration(cnOkDraft));
  assert.strictEqual(rCnOk.ok, true, `Valid CN semantic slot should pass, got: ${rCnOk.errors.join('; ')}`);

  const cnBadDraft = '唉，这下玩大了。\n“我吃过饭了。”\n<!-- 槽：苏晴｜手腕｜深灰风衣｜雨夜｜未知档位 -->\n冷雨拍在伞骨上<!-- [槽：强化湿滑质感] -->。\n<!-- 槽结束 -->';
  const rCnBad = verifyLock(aspectSpec, extractDraftQuotesAndNarration(cnBadDraft));
  assert.strictEqual(rCnBad.ok, false, 'Unrecognized mode in CN slot header must Fail-Closed');
  assert.ok(rCnBad.errors.some(e => e.includes('E_INVALID_SLOT_HEADER')));

  // Test 8: --auto-snap restores minor 🔒 typos without touching unrelated short quotes or 🔧 smooth quotes
  const snapSpec = parseExitSpec([
    '### 6. 锁定台词与心音',
    '🔒 林岚：“……这可是苏晴自己催我的，待会儿可别喊停……”',
    '🔒 苏晴：“嘶……皮夹克有点凉。……啊，等一下，你的手压到我袖口了。”',
    '🔒 陈默：“哦……好……”',
    '🔧 林岚：“嘶、苏晴……拉紧我……！”',
    '🔒 苏晴：“停下来，先看看菜单。”'
  ].join('\n'));
  const sloppyDraft = [
    '“……这可是苏晴自己催我的，待会可别喊停...”',
    '“嘶……皮衣有点凉，啊，等一下，你的手压到我袖口了。”',
    '“嗯……”',
    '“嘶、苏晴……拉紧我呀……！”',
    '“停下来，”她抬手，“先看看菜单。”'
  ].join('\n');
  const snapRes = autoSnapLockedQuotes(snapSpec, sloppyDraft);
  assert.strictEqual(snapRes.snaps.length, 2, `Expected exactly 2 snaps, got ${snapRes.snaps.length}`);
  assert.ok(snapRes.text.includes('“……这可是苏晴自己催我的，待会儿可别喊停……”'), 'Should snap spacing/typo');
  assert.ok(snapRes.text.includes('“嘶……皮夹克有点凉。……啊，等一下，你的手压到我袖口了。”'), 'Should snap minor lexical/punct drift');
  assert.ok(snapRes.text.includes('“嗯……”'), 'Must NOT snap unrelated short quote');
  assert.ok(snapRes.text.includes('“嘶、苏晴……拉紧我呀……！”'), 'Must NOT overwrite 🔧 smooth quote');
  assert.ok(snapRes.text.includes('“停下来，”她抬手，“先看看菜单。”'), 'Must preserve 1->2 split');

  // Test 9: Inline char-level diff HTML + --guard-no-bowdlerize catches visceral register flattening while passing clean polish
  const origVisceral = '昏暗路灯照在巷口。她小臂上留着深色瘀青，掌心冷汗湿透，声音嘶哑地急促喘息。得了一句准话，他再不客气。';
  const cleanPolish = '昏暗的路灯照在巷口。她小臂上留着深色瘀青，掌心冷汗湿透，声音嘶哑地急促喘息。他再不客气。';
  const bowdlerized = '昏暗的路灯照在巷口。她小臂上有点印子，手心微潮，轻声调整着呼吸。他再不客气。';
  const bgOk = checkBowdlerizationGuard(origVisceral, cleanPolish);
  assert.strictEqual(bgOk.bowdlerized, false, 'Clean vernacular polish must NOT trip bowdlerization guard!');
  const bgBad = checkBowdlerizationGuard(origVisceral, bowdlerized);
  assert.strictEqual(bgBad.bowdlerized, true, 'Flattening visceral sensory cues must trip guard!');
  const diffHtml = renderArchiveDiffHtml('test', origVisceral, cleanPolish, computeDiffStats(origVisceral, cleanPolish, 0.12), { snapsCount: 0, bowdlerGuard: bgOk });
  assert.ok(diffHtml.includes('class="cdel"') && diffHtml.includes('class="cadd"') && diffHtml.includes('only-diff'), 'Diff HTML must contain inline char highlights and only-diff toggle!');

  // Test 10: split quote snap (with OR without trailing comma) must NEVER insert illegal leading punctuation!
  const splitSnapSpec = parseExitSpec('### 6. 锁定台词与心音\n🔒 苏晴：“外圈那些新人都是跟着前辈来旁听的。没有我们主动邀请，他们连两侧的席位都进不去。”');
  const splitDriftedDraft = '“外圈那些新人都是跟着前辈来旁听的。没有我们主动邀请，”她顿了顿，“他们连两边的席位都进不去。”';
  const splitSnapRes = autoSnapLockedQuotes(splitSnapSpec, splitDriftedDraft);
  assert.strictEqual(splitSnapRes.snaps.length, 1, 'Should snap only drifted tail segment');
  assert.strictEqual(splitSnapRes.text, '“外圈那些新人都是跟着前辈来旁听的。没有我们主动邀请，”她顿了顿，“他们连两侧的席位都进不去。”');
  assert.strictEqual(verifyLock(splitSnapSpec, extractDraftQuotesAndNarration(splitSnapRes.text)).ok, true);

  const noCommaSpec = parseExitSpec('### 6. 锁定台词与心音\n🔒 苏晴：“没有我们主动邀请，他们连两侧的席位都进不去。”');
  const noCommaDraft = '“没有我们主动邀请”她顿了顿，“他们连两边的席位都进不去。”';
  const noCommaSnap = autoSnapLockedQuotes(noCommaSpec, noCommaDraft);
  assert.strictEqual(noCommaSnap.text, '“没有我们主动邀请”她顿了顿，“他们连两侧的席位都进不去。”', 'Must strip leading comma on no-comma split snap!');
  assert.strictEqual(verifyLock(noCommaSpec, extractDraftQuotesAndNarration(noCommaSnap.text)).ok, true);
  assert.strictEqual(verifyLock(noCommaSpec, extractDraftQuotesAndNarration('“没有我们主动邀请”她顿了顿，“，他们连两侧的席位都进不去。”')).ok, false, 'partsMatchHard must reject illegal leading comma!');

  // Test 11: light-scene bowdlerization (1-3 cues) caught + custom external lexicon support verified
  const lightOrig = '她脚踝磕破，额角沁出冷汗，指尖微微发烫。';
  const lightWhitewashed = '她脚踝受了点小伤，额角有些潮意，指尖温温的。';
  const bgLight = checkBowdlerizationGuard(lightOrig, lightWhitewashed);
  assert.strictEqual(bgLight.origCount, 3, 'Should count 磕破 + 冷汗 + 发烫');
  assert.strictEqual(bgLight.bowdlerized, true, 'Light-scene whitewashing (3->0) must trip bowdlerization guard!');

  // Test 12: rendered-slot pairing + nested slots rejected + “啪”地一声 exempt
  const brokenRendered = '唉，这下玩大了。\n“我吃过饭了。”\n<!-- RENDERED_GROK_SLOT_START: s1 (mode=swap) -->\n正文缺少闭合注释。';
  const rUnbalRend = verifyLock(aspectSpec, extractDraftQuotesAndNarration(brokenRendered));
  assert.ok(!rUnbalRend.ok && rUnbalRend.errors.some(e => e.includes('E_RENDERED_SLOT_UNBALANCED')));
  const nestedSlotDraft = '唉，这下玩大了。\n“我吃过饭了。”\n<!-- 槽：苏晴｜手腕｜风衣｜雨夜｜轻扫 --><!-- 槽：林岚｜肩膀｜风衣｜雨夜｜轻扫 -->A<!-- [槽：词] --><!-- 槽结束 --><!-- 槽结束 -->';
  assert.ok(!verifyLock(aspectSpec, extractDraftQuotesAndNarration(nestedSlotDraft)).ok, 'Nested slots must fail verifyLock!');
  assert.strictEqual(verifyLock(aspectSpec, extractDraftQuotesAndNarration('唉，这下玩大了。“啪”地一声，“我吃过饭了。”')).ok, true, '“啪”地一声 must be exempt');

  // Test 13 (v2.10): standalone pure-SFX exemption + locked-thought trailing-period continuation tolerance (Fail-Closed on real dialogue / altered thought)
  const v210Spec = parseExitSpec('### 6. 锁定台词与心音\n🔒 报幕：“开始。”\n🔒 【心音】：台下全都是暗的，又空又大。');
  assert.strictEqual(
    verifyLock(v210Spec, extractDraftQuotesAndNarration('“开始。”\n台下全都是暗的，又空又大，只有偶尔闪烁的红点。\n“咚！”\n“咔哒。”')).ok,
    true,
    'Standalone pure SFX (“咚！”/“咔哒。”) and trailing 。->， continuation on locked thought must PASS'
  );
  for (const badQuote of ['“走！”', '“疼！”', '“嘶……”', '“当！”', '“停！”']) {
    const rBad = verifyLock(v210Spec, extractDraftQuotesAndNarration(`“开始。”\n台下全都是暗的，又空又大。\n${badQuote}`));
    assert.strictEqual(rBad.ok, false, `Real short speech/vocal ${badQuote} must NEVER be exempted as SFX!`);
  }
  const rAlteredThought = verifyLock(v210Spec, extractDraftQuotesAndNarration('“开始。”\n台下全是暗的，又空又大，只有红点。'));
  assert.strictEqual(rAlteredThought.ok, false, 'Altered character inside locked thought must still FAIL!');

  console.log('[SELF-TEST PASS] check_dialogue_lock_v2 v2.10 verified (13 suites: Sec6, 1->3 split, stack slot nesting, no-comma split snap, illegal leading punct reject, Fail-Closed anti-bowdlerize, standalone pure-SFX + thought trailing-period continuation).');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }

  const args = process.argv.slice(2);
  const getOpt = (flag) => {
    const i = args.indexOf(flag);
    return i !== -1 && args[i + 1] ? args[i + 1] : null;
  };
  const getIntOpt = (flag) => {
    const i = args.indexOf(flag);
    if (i === -1) return undefined;
    const raw = args[i + 1];
    if (raw === undefined || !/^\d+$/.test(raw)) {
      console.error(`[ERROR] Missing or invalid integer argument for ${flag}: ${raw}`);
      process.exit(2);
    }
    return Number(raw);
  };
  const getFloatOpt = (flag, fallback) => {
    const raw = getOpt(flag);
    if (raw === null) return fallback;
    const v = Number(raw);
    if (!Number.isFinite(v)) {
      console.error(`[ERROR] Invalid number for ${flag}: ${raw}`);
      process.exit(2);
    }
    return v;
  };

  const dumpPath = getOpt('--dump-spec');
  if (dumpPath) {
    const s = parseExitSpec(fs.readFileSync(dumpPath, 'utf8'));
    console.log(`[SPEC PARSED] quotes=${s.quotes.length}, thoughts=${s.thoughts.length}`);
    process.exit(0);
  }

  const exitDocPath = getOpt('--exit-doc');
  const draftPath = getOpt('--draft');
  if (!exitDocPath || !draftPath) {
    console.error('Usage: node check_dialogue_lock.mjs --exit-doc <step3_card.md> --draft <target.md> [--auto-snap] [--dry-run] [--orig <orig.md>] [--max-del-ratio 0.12] [--strict-del-ratio] [--guard-no-bowdlerize] [--preserve-lexicon <lexicon.txt>] [--out-diff <diff.html>] [--expect-inline-slots N] [--expect-grok-slots M] [--min-grok-slots K]');
    process.exit(2);
  }

  const origPath = getOpt('--orig');
  const outDiff = getOpt('--out-diff');
  const requireOrigFlags = [
    args.includes('--guard-no-bowdlerize') ? '--guard-no-bowdlerize' : null,
    outDiff ? '--out-diff' : null,
    args.includes('--strict-del-ratio') ? '--strict-del-ratio' : null
  ].filter(Boolean);
  if (requireOrigFlags.length > 0 && !origPath) {
    console.error(`[ERROR] ${requireOrigFlags.join(', ')} requires --orig <orig.md> (Fail-Closed: refusing to silently skip diff/bowdlerize guard).`);
    process.exit(2);
  }

  const lockOpts = {
    expectInlineSlots: getIntOpt('--expect-inline-slots'),
    expectGrokSlots: getIntOpt('--expect-grok-slots'),
    minGrokSlots: getIntOpt('--min-grok-slots')
  };

  let draftText = fs.readFileSync(draftPath, 'utf8');
  const spec = parseExitSpec(fs.readFileSync(exitDocPath, 'utf8'));

  let snapsCount = undefined;
  if (args.includes('--auto-snap')) {
    const preRes = verifyLock(spec, extractDraftQuotesAndNarration(draftText), lockOpts);
    const snapRes = autoSnapLockedQuotes(spec, draftText);
    if (snapRes.snaps.length > 0) {
      const postRes = verifyLock(spec, extractDraftQuotesAndNarration(snapRes.text), lockOpts);
      if (postRes.ok || postRes.errors.length < preRes.errors.length) {
        snapsCount = snapRes.snaps.length;
        draftText = snapRes.text;
        if (args.includes('--dry-run')) {
          console.log(`[AUTO_SNAP DRY-RUN] Would restore ${snapRes.snaps.length} 🔒 quote(s) (errors ${preRes.errors.length}->${postRes.errors.length}):`);
        } else {
          fs.writeFileSync(draftPath, draftText, 'utf8');
          console.log(`[AUTO_SNAP] Restored ${snapRes.snaps.length} 🔒 quote(s) in ${path.basename(draftPath)} (errors ${preRes.errors.length}->${postRes.errors.length}):`);
        }
        for (const s of snapRes.snaps) {
          console.log(`  - #${s.specIdx} L${s.line} (sim=${s.sim.toFixed(2)}): “${s.from}” -> “${s.to}”`);
        }
      } else {
        snapsCount = 0;
        console.warn(`[AUTO_SNAP_ABORT] Proposed ${snapRes.snaps.length} snap(s) did not reduce lock errors (${preRes.errors.length}->${postRes.errors.length}); leaving ${path.basename(draftPath)} untouched.`);
      }
    } else {
      snapsCount = 0;
      console.log('[AUTO_SNAP] 0 🔒 quote(s) needed snapping.');
    }
  }

  const draftInfo = extractDraftQuotesAndNarration(draftText);
  const res = verifyLock(spec, draftInfo, lockOpts);

  let diffStats = null;
  let bowdlerGuard = null;
  if (origPath) {
    const origText = fs.readFileSync(origPath, 'utf8');
    const maxDel = getFloatOpt('--max-del-ratio', 0.12);
    diffStats = computeDiffStats(origText, draftText, maxDel);
    const cueRe = loadPreserveLexiconRegex(getOpt('--preserve-lexicon'));
    bowdlerGuard = checkBowdlerizationGuard(origText, draftText, cueRe);
    if (outDiff) {
      fs.writeFileSync(
        outDiff,
        renderArchiveDiffHtml(path.basename(draftPath), origText, draftText, diffStats, { snapsCount, bowdlerGuard }),
        'utf8'
      );
    }
  }

  if (res.ok) {
    let msg = `[PASS] 3-State Dialogue & Thought Lock clean (${spec.quotes.length} quotes, ${spec.thoughts.length} thoughts, ${draftInfo.grokSlotOpen} GROK_SLOTs, ${draftInfo.inlineSlotCount} inline SLOTs).`;
    if (diffStats) {
      msg += ` | Diff: ${diffStats.origCjk}->${diffStats.draftCjk} CJK (netDel ${(diffStats.delRatio * 100).toFixed(2)}%)`;
      if (bowdlerGuard) {
        msg += ` | PreservedCues: ${bowdlerGuard.origCount}->${bowdlerGuard.draftCount}`;
      }
      if (diffStats.overPruned) {
        console.warn(`[WARN_OVER_PRUNE] Net CJK deletion ${(diffStats.delRatio * 100).toFixed(2)}% > threshold ${(diffStats.maxDelRatio * 100).toFixed(0)}%! Check diff before advancing.`);
      }
      if (args.includes('--guard-no-bowdlerize') && bowdlerGuard?.bowdlerized) {
        console.error(`[FAIL_BOWDLERIZE] Preserved sensory/register cues dropped ${bowdlerGuard.origCount}->${bowdlerGuard.draftCount} (-${(bowdlerGuard.dropRatio * 100).toFixed(0)}%)!`);
        process.exit(4);
      }
    }
    console.log(msg);
    process.exit(diffStats?.overPruned && args.includes('--strict-del-ratio') ? 3 : 0);
  } else {
    console.error(`[FAIL] ${res.errors.length} lock violation(s):`);
    res.errors.forEach(e => console.error('  ' + e));
    process.exit(1);
  }
}
