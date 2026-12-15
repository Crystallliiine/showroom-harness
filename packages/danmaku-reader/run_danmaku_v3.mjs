#!/usr/bin/env node
/**
 * run_danmaku_v3.mjs
 * Live Runner for Danmaku Reader v3 (Step 0 Ablation & Calibration):
 *   - Supports `--context-mode classic | clean_stream`
 *   - Supports `--preset event_unit | balanced`
 *   - Supports `--arc-mode serial_episode | standalone_short`
 *   - Supports ephemeral `--primacy-fork` & `--mem-probe` (fork-and-discard, 0% main stream pollution)
 *   - Enforces 7/7 Anti-Leakage + Zero-Attitude-Caricature Gate before any API call
 *   - Security: reads --key-file at runtime only; NEVER prints, logs, or persists key or endpoint.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareBlindStreamV3FromFile } from './cli_prepare_v3.mjs';
import {
  buildAnthropicClassicPayload,
  buildAnthropicCleanStreamPayload,
  buildCleanStreamDirective,
  buildCleanStreamClosingPrefix
} from './lib/protocol_compiler_v3.mjs';
import {
  extractImpressionCapsule,
  detectMemorizationContaminationV3,
  detectSafetyRefusalV3,
  auditFrameReplyV3
} from './lib/reply_audit_v3.mjs';

export {
  extractImpressionCapsule,
  detectMemorizationContaminationV3,
  detectSafetyRefusalV3,
  auditFrameReplyV3
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function cleanValue(line) {
  let s = String(line || '').trim();
  const eqMatch = s.match(/^[a-zA-Z0-9_]+\s*=\s*["']?([^"']+)["']?$/);
  if (eqMatch) s = eqMatch[1].trim();
  return s.replace(/^["']|["']$/g, '').trim();
}

export function resolveModelName(cliModel, fileModel, defaultModel = 'claude-sonnet-5-5') {
  return String(cliModel || '').trim() || String(fileModel || '').trim() || defaultModel;
}

export function isRetryableFetchError(err) {
  if (!err) return false;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') return true;
  const code = String(err.code || err.cause?.code || '');
  if (/^(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|UND_ERR_SOCKET)$/i.test(code)) {
    return true;
  }
  const msg = `${err.name || ''} ${err.message || ''} ${err.cause?.message || ''}`;
  return /fetch failed|ECONNRESET|ETIMEDOUT|AbortError|TimeoutError|aborted|socket/i.test(msg);
}

export function estimateSourceTokens({ nonWs = 0, cjk = 0, words = 0, lang = 'zh', isEnglishScreenplay = false } = {}) {
  if (isEnglishScreenplay || lang === 'en') {
    return Math.max(1, Math.round(words * 1.35));
  }
  if (lang === 'ja') {
    const nonKanji = Math.max(0, nonWs - cjk);
    return Math.max(1, Math.round(cjk * 1.45 + nonKanji * 1.05));
  }
  return Math.max(1, Math.round(nonWs * 1.25));
}

export function estimateAnthropicUsd(modelName, { freshInput = 0, cacheCreate = 0, cacheRead = 0, output = 0 } = {}) {
  const m = String(modelName || '').toLowerCase();
  let rates = { fresh: 3, cacheWrite: 3.75, cacheRead: 0.3, out: 15, label: 'Sonnet ref' };
  if (/opus/.test(m)) {
    rates = { fresh: 15, cacheWrite: 18.75, cacheRead: 1.5, out: 75, label: 'Opus ref' };
  } else if (/haiku/.test(m)) {
    rates = { fresh: 0.8, cacheWrite: 1.0, cacheRead: 0.08, out: 4, label: 'Haiku ref' };
  } else if (!/sonnet/.test(m) && m) {
    rates = { ...rates, label: 'Sonnet ref (fallback)' };
  }
  const usd = Math.round(((freshInput * rates.fresh + cacheCreate * rates.cacheWrite + cacheRead * rates.cacheRead + output * rates.out) / 1e6) * 10000) / 10000;
  const sonnetRefUsd = Math.round(((freshInput * 3 + cacheCreate * 3.75 + cacheRead * 0.3 + output * 15) / 1e6) * 10000) / 10000;
  return { estRealUsd: usd, estRealUsdSonnetRef: sonnetRefUsd, pricingRefLabel: rates.label };
}

export function aggregateRunTelemetry({
  frames = [],
  frameTurns = [],
  closingTurns = [],
  primacyForkResult = null,
  memProbeResult = null,
  totalParas = 0,
  lang = 'zh',
  isEnglishScreenplay = false,
  modelName = ''
} = {}) {
  const allTurns = [
    ...frameTurns,
    ...closingTurns,
    ...(primacyForkResult ? [primacyForkResult] : []),
    ...(memProbeResult ? [memProbeResult] : [])
  ];
  const getThinkTok = (t) => Number(t?.thinkingTokens ?? t?.usage?.output_tokens_details?.thinking_tokens ?? 0);

  const totalElapsedSec = Math.round(allTurns.reduce((a, b) => a + (b.elapsedSec || 0), 0) * 10) / 10;
  const totalCacheCreate = allTurns.reduce((a, b) => a + (b.usage?.cache_creation_input_tokens || 0), 0);
  const totalCacheRead = allTurns.reduce((a, b) => a + (b.usage?.cache_read_input_tokens || 0), 0);
  const totalFreshInput = allTurns.reduce((a, b) => a + (b.usage?.input_tokens || 0), 0);
  const totalOutput = allTurns.reduce((a, b) => a + (b.usage?.output_tokens || 0), 0);
  const totalThinkingChars = allTurns.reduce((a, b) => a + (b.thinkingChars || 0), 0);
  const totalThinkingTokens = allTurns.reduce((a, b) => a + getThinkTok(b), 0);

  const activeFrameTurns = frameTurns.filter(t => !t.isRefusal);
  const refusedFrameTurns = frameTurns.filter(t => t.isRefusal);
  const refusedFrames = refusedFrameTurns.length;
  const refusedNonWs = refusedFrameTurns.reduce((a, b) => a + (b.nonWs || 0), 0);

  const totalNonWs = frames.reduce((a, b) => a + (b.nonWs || 0), 0);
  const totalCjk = frames.reduce((a, b) => a + (b.cjk || 0), 0);
  const totalWords = frames.reduce((a, b) => a + (b.words || 0), 0);
  const effectiveReadNonWs = Math.max(0, totalNonWs - refusedNonWs);
  const effectiveReadCjk = activeFrameTurns.reduce((a, b) => a + (b.cjk || 0), 0);
  const effectiveReadWords = activeFrameTurns.reduce((a, b) => a + (b.words || 0), 0);
  const effectiveReadParas = activeFrameTurns.reduce((a, b) => a + (b.paraCount || 0), 0);

  const frameOutTokens = frameTurns.reduce((a, b) => a + (b.usage?.output_tokens || 0), 0);
  const frameThinkingTokens = frameTurns.reduce((a, b) => a + getThinkTok(b), 0);
  const activeFrameOutTokens = activeFrameTurns.reduce((a, b) => a + (b.usage?.output_tokens || 0), 0);
  const activeFrameThinkingTokens = activeFrameTurns.reduce((a, b) => a + getThinkTok(b), 0);
  const frameVisibleOutTokens = Math.max(0, activeFrameOutTokens - activeFrameThinkingTokens);
  const frameReplyChars = activeFrameTurns.reduce((a, b) => a + (b.reply?.length || 0), 0);

  const totalTriggered = activeFrameTurns.reduce((a, b) => a + (b.triggeredCount || 0), 0);
  const totalSkips = activeFrameTurns.reduce((a, b) => a + (b.skipCount || 0), 0);
  const totalOrganicFriction = activeFrameTurns.reduce((a, b) => a + (b.organicFrictionCount || 0), 0);
  const outOfScopeTotal = activeFrameTurns.reduce((a, b) => a + (b.outOfScopePids?.length || 0), 0);
  const nonMonotonicFrames = activeFrameTurns.filter(t => t.nonMonotonic).length;

  const triggerRatePct = effectiveReadParas > 0
    ? Math.round((totalTriggered / effectiveReadParas) * 1000) / 10
    : 0;
  const skipDensityPer1k = effectiveReadNonWs > 0
    ? Math.round((totalSkips / (effectiveReadNonWs / 1000)) * 100) / 100
    : 0;
  const rawSkipDensityPer1k = totalNonWs > 0
    ? Math.round((totalSkips / (totalNonWs / 1000)) * 100) / 100
    : 0;
  const replyToSrcCharRatio = effectiveReadNonWs > 0
    ? Math.round((frameReplyChars / effectiveReadNonWs) * 100) / 100
    : 0;

  const estSrcTok = estimateSourceTokens({
    nonWs: effectiveReadNonWs || totalNonWs,
    cjk: effectiveReadNonWs ? effectiveReadCjk : totalCjk,
    words: effectiveReadNonWs ? effectiveReadWords : totalWords,
    lang,
    isEnglishScreenplay
  });
  const visibleOutToSrcTokRatio = effectiveReadNonWs > 0
    ? Math.round((frameVisibleOutTokens / Math.max(1, estSrcTok)) * 100) / 100
    : 0;
  const totalOutToSrcTokRatio = effectiveReadNonWs > 0
    ? Math.round((activeFrameOutTokens / Math.max(1, estSrcTok)) * 100) / 100
    : 0;

  const pricing = estimateAnthropicUsd(modelName, {
    freshInput: totalFreshInput,
    cacheCreate: totalCacheCreate,
    cacheRead: totalCacheRead,
    output: totalOutput
  });
  const cacheHitRatioPct = (totalCacheRead + totalCacheCreate + totalFreshInput) > 0
    ? Math.round((totalCacheRead / (totalCacheRead + totalCacheCreate + totalFreshInput)) * 1000) / 10
    : 0;

  return {
    totalParas,
    effectiveReadParas,
    totalCjk,
    totalNonWs,
    totalWords,
    refusedFrames,
    refusedNonWs,
    effectiveReadNonWs,
    totalFrames: frames.length,
    totalElapsedSec,
    totalThinkingChars,
    totalThinkingTokens,
    totalFreshInput,
    totalCacheCreate,
    totalCacheRead,
    totalOutput,
    frameOutTokens,
    frameThinkingTokens,
    frameVisibleOutTokens,
    frameReplyChars,
    estSrcTok,
    replyToSrcCharRatio,
    visibleOutToSrcTokRatio,
    totalOutToSrcTokRatio,
    outToSrcTokRatio: visibleOutToSrcTokRatio,
    cacheHitRatioPct,
    ...pricing,
    totalTriggered,
    triggerRatePct,
    totalSkips,
    skipDensityPer1k,
    rawSkipDensityPer1k,
    totalOrganicFriction,
    outOfScopeTotal,
    nonMonotonicFrames
  };
}

function parseOptionalPositiveInt(val, flagName) {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n) || n < 1) throw new Error(`INVALID_${flagName.replace(/^--/, '').toUpperCase().replace(/-/g, '_')}: ${val}`);
  return n;
}

export function parseRunnerCliArgs(args) {
  const opts = {
    inputPath: '',
    keyFile: '',
    outReport: '',
    outTel: '',
    model: '',
    effort: 'low',
    closingEffort: '',
    personaId: 'acgn_drama_veteran',
    preset: 'event_unit',
    contextMode: 'classic',
    arcMode: 'serial_episode',
    lang: null,
    keepChapterTitles: false,
    entityMapPath: null,
    chapters: null,
    startPage: 1,
    endPage: null,
    maxPages: null,
    runPrimacyFork: false,
    runMemProbe: false
  };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--input' && args[i + 1]) opts.inputPath = args[++i];
    if (args[i] === '--key-file' && args[i + 1]) opts.keyFile = args[++i];
    if (args[i] === '--out-report' && args[i + 1]) opts.outReport = args[++i];
    if (args[i] === '--out-tel' && args[i + 1]) opts.outTel = args[++i];
    if (args[i] === '--model' && args[i + 1]) opts.model = args[++i];
    if (args[i] === '--effort' && args[i + 1]) opts.effort = args[++i];
    if (args[i] === '--closing-effort' && args[i + 1]) opts.closingEffort = args[++i];
    if (args[i] === '--persona' && args[i + 1]) opts.personaId = args[++i];
    if (args[i] === '--preset' && args[i + 1]) opts.preset = args[++i];
    if (args[i] === '--context-mode' && args[i + 1]) opts.contextMode = args[++i];
    if (args[i] === '--arc-mode' && args[i + 1]) opts.arcMode = args[++i];
    if (args[i] === '--lang' && args[i + 1]) opts.lang = args[++i];
    if (args[i] === '--keep-chapter-titles') opts.keepChapterTitles = true;
    if (args[i] === '--entity-map' && args[i + 1]) opts.entityMapPath = args[++i];
    if (args[i] === '--chapters' && args[i + 1]) opts.chapters = args[++i];
    if (args[i] === '--start-page' && args[i + 1]) opts.startPage = parseOptionalPositiveInt(args[++i], '--start-page');
    if (args[i] === '--end-page' && args[i + 1]) opts.endPage = parseOptionalPositiveInt(args[++i], '--end-page');
    if (args[i] === '--max-pages' && args[i + 1]) opts.maxPages = parseOptionalPositiveInt(args[++i], '--max-pages');
    if (args[i] === '--primacy-fork') opts.runPrimacyFork = true;
    if (args[i] === '--mem-probe') opts.runMemProbe = true;
  }
  return opts;
}

function parseKeyFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error('KEY_FILE_MISSING');
  const nonEmpty = fs.readFileSync(filePath, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (nonEmpty.length < 2) throw new Error('KEY_FILE_INVALID_LINES');
  return {
    apiKey: cleanValue(nonEmpty[0]),
    endpoint: cleanValue(nonEmpty[1]),
    fileModel: nonEmpty[2] ? cleanValue(nonEmpty[2]) : ''
  };
}

function buildAnthropicUrl(endpoint) {
  const u = endpoint.replace(/\/+$/, '');
  if (u.endsWith('/messages')) return u;
  if (u.endsWith('/v1')) return `${u}/messages`;
  return `${u}/v1/messages`;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function parseSseEvents(events) {
  const blocks = [];
  let returnedModel = '';
  let stopReason = '';
  let usage = {};
  for (const evt of events) {
    if (evt.type === 'message_start' && evt.message) {
      returnedModel = evt.message.model || returnedModel;
      if (evt.message.usage) usage = { ...usage, ...evt.message.usage };
    } else if (evt.type === 'content_block_start' && typeof evt.index === 'number') {
      const cb = evt.content_block || {};
      blocks[evt.index] = { type: cb.type, text: cb.text || '', thinking: cb.thinking || '' };
    } else if (evt.type === 'content_block_delta' && typeof evt.index === 'number' && evt.delta) {
      const b = blocks[evt.index] || (blocks[evt.index] = {});
      if (evt.delta.type === 'thinking_delta') {
        b.type = 'thinking';
        b.thinking = (b.thinking || '') + (evt.delta.thinking || '');
      } else if (evt.delta.type === 'text_delta') {
        b.type = 'text';
        b.text = (b.text || '') + (evt.delta.text || '');
      }
    } else if (evt.type === 'message_delta') {
      if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
      if (evt.usage) usage = { ...usage, ...evt.usage };
    }
  }
  return {
    returnedModel,
    stopReason,
    usage,
    thinkingText: blocks.filter(b => b && b.type === 'thinking').map(b => b.thinking).join('\n'),
    replyText: blocks.filter(b => b && b.type === 'text').map(b => b.text).join('')
  };
}

async function sendAnthropicBody({ url, apiKey, bodyBuilder, maxTokens }) {
  let currentMax = maxTokens;
  for (let attempt = 0; attempt <= 3; attempt++) {
    const body = bodyBuilder(currentMax);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90000);
    const t0 = Date.now();
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          'accept': 'text/event-stream',
          'x-api-key': apiKey,
          'authorization': `Bearer ${apiKey}`,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(body)
      });
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const waitMs = 3500 * (attempt + 1);
        console.log(`[V3] HTTP ${res.status}, retrying in ${waitMs / 1000}s...`);
        await res.text().catch(() => '');
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const safeErr = errText.replace(/sk-[a-zA-Z0-9_-]+/g, '[REDACTED]').slice(0, 260);
        throw new Error(`HTTP_${res.status}: ${safeErr}`);
      }
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      const events = [];
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try { events.push(JSON.parse(payload)); } catch {}
        }
      }
      if (buffer.trim().startsWith('data:')) {
        const payload = buffer.trim().slice(5).trim();
        if (payload && payload !== '[DONE]') {
          try { events.push(JSON.parse(payload)); } catch {}
        }
      }
      const elapsedSec = Math.round(((Date.now() - t0) / 1000) * 10) / 10;
      const parsed = parseSseEvents(events);
      if (!parsed.replyText.trim()) {
        if (attempt < 3) {
          if (parsed.stopReason === 'max_tokens') currentMax = Math.min(8000, currentMax + 1600);
          const waitMs = 2500 * (attempt + 1);
          console.log(`[V3] Empty replyText (stop=${parsed.stopReason}), retrying (${attempt + 1}/3)...`);
          await sleep(waitMs);
          continue;
        }
        throw new Error(`EMPTY_REPLY_AFTER_RETRIES (stop=${parsed.stopReason})`);
      }
      return { elapsedSec, ...parsed };
    } catch (err) {
      if (attempt < 3 && isRetryableFetchError(err)) {
        const waitMs = 3000 * (attempt + 1);
        console.log(`[V3] Network/timeout glitch (${err.name || 'Error'}: ${err.message || err}), retrying (${attempt + 1}/3) in ${waitMs / 1000}s...`);
        await sleep(waitMs);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('ANTHROPIC_RETRY_EXHAUSTED');
}

async function main() {
  const {
    inputPath, keyFile, outReport, outTel, model, effort, closingEffort,
    personaId, preset, contextMode, arcMode, lang, keepChapterTitles,
    entityMapPath, chapters, startPage, endPage, maxPages, runPrimacyFork, runMemProbe
  } = parseRunnerCliArgs(process.argv.slice(2));

  if (!inputPath || !keyFile || !outReport) {
    throw new Error('USAGE: node run_danmaku_v3.mjs --input <file> --key-file <path> --out-report <md> [--out-tel <json>] [--model <id>] [--persona acgn_drama_veteran] [--preset event_unit|event_unit_jp|balanced] [--lang zh|ja] [--keep-chapter-titles] [--context-mode clean_stream|classic] [--arc-mode serial_episode|standalone_short] [--entity-map <json>] [--chapters <spec>] [--start-page <n>] [--end-page <n>] [--max-pages <n>] [--primacy-fork] [--mem-probe]');
  }

  const prep = await prepareBlindStreamV3FromFile(inputPath, {
    chapters,
    startPage,
    endPage,
    maxPages,
    entityMapPath,
    personaId,
    preset,
    contextMode,
    arcMode,
    lang,
    keepChapterTitles
  });
  if (prep.skipped) throw new Error(`INPUT_NOT_PLAYABLE: ${prep.doc.corpusKind} (${prep.reason})`);
  if (!prep.gate.pass) {
    const fails = prep.gate.checks.filter(c => !c.pass).map(c => `${c.id}:${c.detail}`).join('; ');
    throw new Error(`V3_GATE_BLOCKED: ${fails}`);
  }

  const { apiKey, endpoint, fileModel } = parseKeyFile(keyFile);
  const resolvedModel = resolveModelName(model, fileModel);
  const url = buildAnthropicUrl(endpoint);
  const stream = prep.compiled;
  const resolvedLang = stream.lang || 'zh';
  const frames = stream.frames;

  console.log(`[V3:${personaId}:${stream.preset}:${contextMode}] Starting ${stream.sourceMeta.fileName} (${frames.length} chunks, lang=${resolvedLang}, arc=${arcMode}, model=${resolvedModel}, effort=${effort}, gate=7/7 PASS)...`);

  const classicMessages = [];
  const pureNarrativeBlocks = [];
  let prevCapsule = '';
  const frameTurns = [];
  let primacyForkResult = null;
  let memProbeResult = null;
  let returnedModel = resolvedModel;

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    let r;

    if (contextMode === 'clean_stream') {
      pureNarrativeBlocks.push(f.pureNarrativeBlock);
      const directiveText = buildCleanStreamDirective(f, prevCapsule, resolvedLang);
      r = await sendAnthropicBody({
        url,
        apiKey,
        maxTokens: 2800,
        bodyBuilder: (maxT) => buildAnthropicCleanStreamPayload({
          model: resolvedModel,
          systemPrompt: stream.systemPrompt,
          narrativeBlocks: pureNarrativeBlocks,
          directiveText,
          maxTokens: maxT,
          effort
        })
      });
    } else {
      classicMessages.push({ role: 'user', content: f.userText });
      r = await sendAnthropicBody({
        url,
        apiKey,
        maxTokens: 2800,
        bodyBuilder: (maxT) => buildAnthropicClassicPayload({
          model: resolvedModel,
          systemPrompt: stream.systemPrompt,
          messages: classicMessages,
          maxTokens: maxT,
          effort
        })
      });
      classicMessages.push({ role: 'assistant', content: r.replyText.trim() });
    }

    if (r.returnedModel) returnedModel = r.returnedModel;
    const reply = r.replyText.trim();

    // Strip [此刻印象]/[今の印象] line before auditing danmaku triggers so capsule never inflates friction count
    const replyWithoutCapsule = reply.replace(/^\[(?:此刻印象|今の印象)\].*$/gm, '').trim();
    const audit = auditFrameReplyV3(replyWithoutCapsule || reply, f, resolvedLang);
    const capsule = (!audit.isRefusal && contextMode === 'clean_stream') ? extractImpressionCapsule(reply) : '';
    if (capsule) prevCapsule = capsule;

    frameTurns.push({
      frameId: f.frameId,
      startPid: f.startPid,
      endPid: f.endPid,
      paraCount: f.paraCount,
      nonWs: f.nonWs,
      cjk: f.cjk,
      words: f.words || 0,
      probePulse: f.probePulse,
      cutReason: f.cutReason,
      elapsedSec: r.elapsedSec,
      stopReason: r.stopReason,
      thinkingChars: r.thinkingText.length,
      thinkingTokens: r.usage?.output_tokens_details?.thinking_tokens || 0,
      usage: r.usage,
      capsule,
      ...audit,
      reply
    });

    const u = r.usage || {};
    const statusTag = audit.isRefusal ? `REFUSED(${audit.refusalReason})` : `trig=${audit.triggeredCount} skip=${audit.skipCount} fric=${audit.organicFrictionCount} nonMono=${audit.nonMonotonic}`;
    console.log(`[V3:${contextMode}] ${f.frameId}/${frames.length} (${f.startPid}-${f.endPid}, ${f.nonWs}ch, ${r.elapsedSec}s) | ${statusTag} | cache_w=${u.cache_creation_input_tokens || 0} cache_r=${u.cache_read_input_tokens || 0} out=${u.output_tokens || 0} think_tok=${u.output_tokens_details?.thinking_tokens || 0}`);

    // Ephemeral side-branch Primacy Fork (zero main-stream pollution)
    if (runPrimacyFork && i === stream.primacyForkTemplate.triggerAfterIndex) {
      console.log(`[V3] Running ephemeral Primacy Fork after ${f.frameId} (${stream.primacyForkTemplate.cumNonWs} chars)...`);
      let pf;
      if (contextMode === 'clean_stream') {
        pf = await sendAnthropicBody({
          url,
          apiKey,
          maxTokens: 1200,
          bodyBuilder: (maxT) => buildAnthropicCleanStreamPayload({
            model: resolvedModel,
            systemPrompt: stream.systemPrompt,
            narrativeBlocks: pureNarrativeBlocks,
            directiveText: stream.primacyForkTemplate.userText,
            maxTokens: maxT,
            effort
          })
        });
      } else {
        const forked = [...classicMessages, { role: 'user', content: stream.primacyForkTemplate.userText }];
        pf = await sendAnthropicBody({
          url,
          apiKey,
          maxTokens: 1200,
          bodyBuilder: (maxT) => buildAnthropicClassicPayload({
            model: resolvedModel,
            systemPrompt: stream.systemPrompt,
            messages: forked,
            maxTokens: maxT,
            effort
          })
        });
      }
      primacyForkResult = {
        afterFrame: f.frameId,
        cumNonWs: stream.primacyForkTemplate.cumNonWs,
        cumPrimarySize: stream.primacyForkTemplate.cumPrimarySize ?? stream.primacyForkTemplate.cumNonWs,
        metric: stream.primacyForkTemplate.metric || 'nonWs',
        elapsedSec: pf.elapsedSec,
        thinkingChars: pf.thinkingText.length,
        thinkingTokens: pf.usage?.output_tokens_details?.thinking_tokens || 0,
        usage: pf.usage,
        reply: pf.replyText.trim()
      };
      console.log(`[V3] Primacy Fork DONE (${pf.elapsedSec}s)`);
    }

    // Ephemeral side-branch Memorization Probe (zero main-stream pollution)
    if (runMemProbe && i === stream.memorizationProbeTemplate.triggerAfterIndex) {
      console.log(`[V3] Running ephemeral MemProbe after ${f.frameId}...`);
      let mp;
      if (contextMode === 'clean_stream') {
        mp = await sendAnthropicBody({
          url,
          apiKey,
          maxTokens: 1200,
          bodyBuilder: (maxT) => buildAnthropicCleanStreamPayload({
            model: resolvedModel,
            systemPrompt: stream.systemPrompt,
            narrativeBlocks: pureNarrativeBlocks,
            directiveText: stream.memorizationProbeTemplate.userText,
            maxTokens: maxT,
            effort
          })
        });
      } else {
        const forked = [...classicMessages, { role: 'user', content: stream.memorizationProbeTemplate.userText }];
        mp = await sendAnthropicBody({
          url,
          apiKey,
          maxTokens: 1200,
          bodyBuilder: (maxT) => buildAnthropicClassicPayload({
            model: resolvedModel,
            systemPrompt: stream.systemPrompt,
            messages: forked,
            maxTokens: maxT,
            effort
          })
        });
      }
      const mpReply = mp.replyText.trim();
      const bracketTitleMatch = String(stream.sourceMeta?.fileName || '').match(/《([^》]{2,40})》/);
      const sourceWork = stream.maskAudit?.sourceWork || (bracketTitleMatch ? bracketTitleMatch[1] : '');
      const contaminated = detectMemorizationContaminationV3(mpReply, sourceWork, resolvedLang);
      memProbeResult = {
        afterFrame: f.frameId,
        elapsedSec: mp.elapsedSec,
        contaminated,
        thinkingChars: mp.thinkingText.length,
        thinkingTokens: mp.usage?.output_tokens_details?.thinking_tokens || 0,
        usage: mp.usage,
        reply: mpReply
      };
      console.log(`[V3] MemProbe DONE (${mp.elapsedSec}s) | contaminated=${contaminated}`);
    }
  }

  // Closing Turn
  const resolvedClosingEffort = closingEffort || effort;
  const closingTurns = [];
  for (const cf of stream.closingFrames) {
    console.log(`[V3] Running closing turn (${cf.turnId}, effort=${resolvedClosingEffort})...`);
    let rc;
    if (contextMode === 'clean_stream') {
      const capsulePrefix = buildCleanStreamClosingPrefix(prevCapsule, resolvedLang);
      rc = await sendAnthropicBody({
        url,
        apiKey,
        maxTokens: 3200,
        bodyBuilder: (maxT) => buildAnthropicCleanStreamPayload({
          model: resolvedModel,
          systemPrompt: stream.systemPrompt,
          narrativeBlocks: pureNarrativeBlocks,
          directiveText: `${capsulePrefix}${cf.userText}`,
          maxTokens: maxT,
          effort: resolvedClosingEffort
        })
      });
    } else {
      classicMessages.push({ role: 'user', content: cf.userText });
      rc = await sendAnthropicBody({
        url,
        apiKey,
        maxTokens: 3200,
        bodyBuilder: (maxT) => buildAnthropicClassicPayload({
          model: resolvedModel,
          systemPrompt: stream.systemPrompt,
          messages: classicMessages,
          maxTokens: maxT,
          effort: resolvedClosingEffort
        })
      });
      classicMessages.push({ role: 'assistant', content: rc.replyText.trim() });
    }
    closingTurns.push({
      turnId: cf.turnId,
      label: cf.label,
      elapsedSec: rc.elapsedSec,
      stopReason: rc.stopReason,
      thinkingChars: rc.thinkingText.length,
      thinkingTokens: rc.usage?.output_tokens_details?.thinking_tokens || 0,
      usage: rc.usage,
      reply: rc.replyText.trim()
    });
    console.log(`[V3] Closing DONE (${rc.elapsedSec}s)`);
  }

  // Aggregate telemetry (excludes refused frames from effective read denominators and strips hidden thinking from visible token ratios)
  const totals = aggregateRunTelemetry({
    frames,
    frameTurns,
    closingTurns,
    primacyForkResult,
    memProbeResult,
    totalParas: prep.chunked.stats.totalUnits,
    lang: resolvedLang,
    isEnglishScreenplay: stream.sourceMeta?.corpusKind === 'narrative_en_screenplay',
    modelName: returnedModel || resolvedModel
  });

  const skipTagLabel = resolvedLang === 'ja' ? '[早送り]' : '[想快进]';
  const refusalBanner = totals.refusedFrames > 0
    ? ` ｜ **安全拒答 \`${totals.refusedFrames}/${frames.length}\` 块（扣减 \`${totals.refusedNonWs}\` 字，有效已读 \`${totals.effectiveReadNonWs}\` 字；全篇口径 \`${totals.rawSkipDensityPer1k}/千字\`）**`
    : '';
  const tokenRatioLabel = totals.totalThinkingTokens > 0
    ? `可见 Token 比 \`${totals.visibleOutToSrcTokRatio}×\` / 含思考 \`${totals.totalOutToSrcTokRatio}×\``
    : `Token 比 \`${totals.visibleOutToSrcTokRatio}×\``;

  const md = [
    `# Danmaku Reader v3 (Step 0) 实录｜${stream.persona.displayName}（${stream.preset} · ${contextMode} · lang=${resolvedLang}）× ${returnedModel}`,
    '',
    `- **靶标文件**：\`${stream.sourceMeta.fileName}\`（\`${totals.totalParas}\` 段 / \`${totals.totalCjk}\` 汉字 / \`${totals.totalNonWs}\` 非空字 → **\`${frames.length}\` 块**，\`preset=${stream.preset}\`）`,
    `- **实验配置**：\`persona=${personaId}\`（${stream.persona.personaPrompt}）｜ \`contextMode=${contextMode}\` ｜ \`arcMode=${arcMode}\` ｜ \`effort=${effort}\`（收口 \`${resolvedClosingEffort}\`）`,
    `- **门禁与脱敏**：7/7 PASS ｜ ${stream.maskAudit ? `实体置换 \`${stream.maskAudit.maskId}\`（${stream.maskAudit.totalReplacements} 处，0 残留）` : '原样脱敏'}`,
    `- **核心体感指标**：弹幕触发率 \`${totals.triggerRatePct}%\`（\`${totals.totalTriggered}/${totals.effectiveReadParas}\` 有效段）｜ **\`${skipTagLabel}\` \`${totals.totalSkips}\` 次（\`${totals.skipDensityPer1k} / 千有效非空字\`）** ｜ 自然摩擦吐槽 \`${totals.totalOrganicFriction}\` 条${refusalBanner}`,
    `- **上下文卫生与线性指标**：弹幕/正文字符比 **\`${totals.replyToSrcCharRatio}×\`**（${tokenRatioLabel}）｜ 越界段号 \`${totals.outOfScopeTotal}\` 处 ｜ 倒序块 \`${totals.nonMonotonicFrames}/${frames.length - totals.refusedFrames}\``,
    `- **遥测与成本**：总耗时 **\`${totals.totalElapsedSec}s\`** ｜ 思考 \`${totals.totalThinkingChars}\` 字符 / 隐藏 \`${totals.totalThinkingTokens}\` tok ｜ 缓存读占比 **\`${totals.cacheHitRatioPct}%\`**（\`cache_r=${totals.totalCacheRead}\` / \`cache_w=${totals.totalCacheCreate}\` / \`fresh=${totals.totalFreshInput}\` / \`out=${totals.totalOutput}\`，按 ${totals.pricingRefLabel} 折算约 **\`$${totals.estRealUsd}\`**）`,
    ''
  ];

  if (primacyForkResult || memProbeResult) {
    md.push('## 一、 旁路阅后即焚探针（0% 污染主阅读流）', '');
    if (primacyForkResult) {
      md.push(`### 1. 首因生死线分叉探针（@${primacyForkResult.afterFrame} / ${primacyForkResult.cumPrimarySize} ${primacyForkResult.metric} · ${primacyForkResult.elapsedSec}s）`);
      md.push('', primacyForkResult.reply, '');
    }
    if (memProbeResult) {
      md.push(`### 2. 旁路背题核验（@${memProbeResult.afterFrame} · ${memProbeResult.elapsedSec}s · \`contaminated=${memProbeResult.contaminated}\`）`);
      md.push('', memProbeResult.reply, '');
    }
    md.push('---', '');
  }

  md.push('## 二、 分块实时弹幕流', '');
  md.push('| 块号 | 段范围 | 非空字 | 耗时 | 触发 / 快进 | 倒序 | 切口原因 | 印象胶囊 |');
  md.push('| :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- |');
  for (const t of frameTurns) {
    const trigCell = t.isRefusal
      ? `**REFUSED** (\`${t.refusalReason}\`)`
      : `${t.triggeredCount} / **${t.skipCount}**${t.organicFrictionCount ? ` (+${t.organicFrictionCount})` : ''}`;
    const monoCell = t.isRefusal ? '—' : (t.nonMonotonic ? 'YES' : 'no');
    md.push(`| ${t.frameId} | ${t.startPid}–${t.endPid} | ${t.nonWs} | ${t.elapsedSec}s | ${trigCell} | ${monoCell} | \`${t.cutReason}\`${t.probePulse ? ' · PULSE' : ''} | ${t.capsule || '—'} |`);
  }
  md.push('');
  for (const t of frameTurns) {
    const summaryLabel = t.isRefusal
      ? `REFUSED: ${t.refusalReason}`
      : `触发 ${t.triggeredCount} / 快进 ${t.skipCount}`;
    md.push(`### ${t.frameId}｜${t.startPid}–${t.endPid}（${t.nonWs} 字 · ${t.elapsedSec}s · ${summaryLabel}）`);
    md.push('', t.reply, '');
  }

  md.push('---', '', '## 三、 读完自然聊天收口', '');
  for (const ct of closingTurns) {
    md.push(`### ${ct.label}（${ct.elapsedSec}s）`, '', ct.reply, '');
  }

  fs.mkdirSync(path.dirname(outReport), { recursive: true });
  fs.writeFileSync(outReport, md.join('\n'), 'utf8');

  const telObj = {
    protocolVersion: stream.protocolVersion,
    inputFile: stream.sourceMeta.fileName,
    personaId,
    personaPrompt: stream.persona.personaPrompt,
    preset: stream.preset,
    requestedPreset: preset,
    lang: resolvedLang,
    contextMode,
    arcMode,
    requestedModel: resolvedModel,
    returnedModel,
    effort,
    closingEffort: resolvedClosingEffort,
    maskAudit: stream.maskAudit,
    gate: prep.gate,
    totals,
    primacyForkResult,
    memProbeResult,
    frameTurns: frameTurns.map(({ reply, ...rest }) => rest),
    closingTurns: closingTurns.map(({ reply, ...rest }) => rest)
  };

  if (outTel) {
    fs.mkdirSync(path.dirname(outTel), { recursive: true });
    fs.writeFileSync(outTel, JSON.stringify(telObj, null, 2), 'utf8');
  }

  console.log('[V3_DONE]', JSON.stringify({
    file: stream.sourceMeta.fileName,
    personaId,
    preset: stream.preset,
    lang: resolvedLang,
    contextMode,
    frames: frames.length,
    refusedFrames: totals.refusedFrames,
    effectiveReadNonWs: totals.effectiveReadNonWs,
    totalElapsedSec: totals.totalElapsedSec,
    totalThinkingTokens: totals.totalThinkingTokens,
    cacheHitRatioPct: totals.cacheHitRatioPct,
    estRealUsd: totals.estRealUsd,
    estRealUsdSonnetRef: totals.estRealUsdSonnetRef,
    totalTriggered: totals.totalTriggered,
    triggerRatePct: totals.triggerRatePct,
    totalSkips: totals.totalSkips,
    skipDensityPer1k: totals.skipDensityPer1k,
    totalOrganicFriction: totals.totalOrganicFriction,
    replyToSrcCharRatio: totals.replyToSrcCharRatio,
    visibleOutToSrcTokRatio: totals.visibleOutToSrcTokRatio,
    totalOutToSrcTokRatio: totals.totalOutToSrcTokRatio,
    nonMonotonicFrames: totals.nonMonotonicFrames,
    memContaminated: memProbeResult ? memProbeResult.contaminated : null
  }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch(err => {
    console.error('[V3_ERROR]', err.message || err);
    process.exit(1);
  });
}
