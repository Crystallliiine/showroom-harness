#!/usr/bin/env node
/**
 * cli_prepare_v3.mjs
 * Offline compiler for Danmaku Reader v3 (Step 0):
 *   ingest_v3 -> clean & entity mask -> event_unit/balanced chunker_v3 -> protocol_compiler_v3 -> 7/7 Gate
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ingestFile } from './lib/ingest_v3.mjs';
import {
  cleanNarrativeToUnitsV3,
  applyEntityMask,
  lintPersonaProfilesV3,
  runAntiLeakGateV3
} from './lib/anti_leak_v3.mjs';
import { chunkNarrativeUnitsV3, CHUNKER_PRESETS_V3 } from './lib/chunker_v3.mjs';
import { compileBlindStreamV3 } from './lib/protocol_compiler_v3.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_PERSONAS_PATH = path.join(__dirname, 'config', 'persona_profiles_v3.json');

export async function prepareBlindStreamV3FromFile(inputPath, options = {}) {
  const {
    chapters = null,
    startPage = 1,
    endPage = null,
    maxPages = null,
    entityMapPath = null,
    personaId = 'acgn_drama_veteran',
    personasPath = DEFAULT_PERSONAS_PATH,
    arcMode = 'serial_episode',
    contextMode = 'clean_stream',
    preset = 'event_unit',
    lang = null,
    keepChapterTitles = false,
    stripSluglines = false,
    chunkOverrides = {}
  } = options;

  const personasDb = JSON.parse(fs.readFileSync(personasPath, 'utf8'));
  const personaLint = lintPersonaProfilesV3(personasDb);
  const persona = personasDb.profiles?.[personaId];
  if (!persona) throw new Error(`UNKNOWN_PERSONA_ID: ${personaId}`);
  const resolvedLang = lang || persona.lang || 'zh';

  const doc = await ingestFile(inputPath, { chapters, startPage, endPage, maxPages });
  if (!doc.playable) return { skipped: true, doc, reason: doc.reason };

  const isEnglishScreenplay = doc.corpusKind === 'narrative_en_screenplay';
  const fileStemHint = doc.fileName
    .replace(/\.[^.]+$/, '')
    .replace(/^\[[^\]]+\]/, '')
    .replace(/[《》]/g, '')
    .trim();
  const sourceTitleHints = fileStemHint.length >= 2 && !/^(?:第一章|第二章|第三章|第四章|第五章|第六章|第七章|第八章|第九章|第十章|Sample_B)$/i.test(fileStemHint)
    ? [fileStemHint]
    : [];

  const cleaned = cleanNarrativeToUnitsV3(doc.rawText, {
    keepChapterTitles,
    stripSluglines,
    isEnglishScreenplay,
    lang: resolvedLang,
    sourceTitleHints
  });

  let units = cleaned.units;
  let maskAudit = null;
  let forbiddenTitles = [];
  if (entityMapPath) {
    const maskSpec = JSON.parse(fs.readFileSync(entityMapPath, 'utf8'));
    const masked = applyEntityMask(units, maskSpec);
    units = masked.maskedUnits;
    maskAudit = masked.audit;
    if (maskSpec.sourceWork) forbiddenTitles.push(maskSpec.sourceWork);
  }

  for (const sm of cleaned.strippedMeta) {
    if (sm.kind === 'top_title' || sm.kind === 'h1_title') {
      const cleanedTitle = sm.text.replace(/^#\s+/, '').trim();
      const isCjkShort = /[\u4e00-\u9fff\u3040-\u30ff]/.test(cleanedTitle) && cleanedTitle.length >= 2;
      if (cleanedTitle.length >= 4 || isCjkShort) {
        forbiddenTitles.push(cleanedTitle);
      }
    }
  }

  const resolvedPreset = isEnglishScreenplay && preset === 'event_unit'
    ? 'event_unit_en'
    : (resolvedLang === 'ja' && preset === 'event_unit' ? 'event_unit_jp' : preset);
  const baseCfg = CHUNKER_PRESETS_V3[resolvedPreset] || CHUNKER_PRESETS_V3.event_unit;
  const chunkOpts = { ...baseCfg, ...chunkOverrides, preset: resolvedPreset, isEnglishScreenplay, lang: resolvedLang };
  const chunked = chunkNarrativeUnitsV3(units, chunkOpts);

  const compiled = compileBlindStreamV3(chunked.chunks, {
    persona,
    arcMode,
    contextMode,
    preset: resolvedPreset,
    lang: resolvedLang,
    sourceMeta: {
      fileName: doc.fileName,
      corpusKind: doc.corpusKind,
      encoding: doc.encoding,
      pdfMeta: doc.pdfMeta,
      sliceMeta: doc.sliceMeta,
      strippedMetaCount: cleaned.strippedMeta.length
    },
    maskAudit,
    chunkStats: chunked.stats
  });

  const gate = runAntiLeakGateV3(compiled, {
    sourceFileName: doc.fileName,
    forbiddenTitleStrings: forbiddenTitles,
    hardMaxLimit: chunkOpts.hardMax,
    isEnglishScreenplay,
    maskAudit,
    personaLint
  });

  return { skipped: false, doc, cleaned, chunked, compiled, gate };
}

export function renderPreviewV3(prep) {
  const { compiled, gate } = prep;
  const cs = compiled.chunkStats || {};
  const sm = compiled.sourceMeta || {};
  const lines = [
    `# Danmaku v3 离线编译预览｜${sm.fileName}`,
    '',
    `- **预设 / 模式**：\`preset=${compiled.preset}\` ｜ \`contextMode=${compiled.contextMode}\` ｜ \`arcMode=${compiled.arcMode}\``,
    `- **席位**：\`${compiled.persona.id}\` — ${compiled.persona.personaPrompt}`,
    `- **切分**：\`${cs.totalUnits}\` 段 → **\`${cs.totalChunks}\` 块**（均 \`${cs.avgSize}\` / Min \`${cs.minSize}\` / Max \`${cs.maxSize}\` ${cs.metric}｜中途脉冲 \`${cs.pulseCount}\` 次｜破折号锁 \`${cs.matchCutLocks || 0}\` 次）`,
    `- **旁路首因分叉点**：\`${compiled.primacyForkTemplate.triggerAfterFrame}\`（累计 \`${compiled.primacyForkTemplate.cumPrimarySize ?? compiled.primacyForkTemplate.cumNonWs}\` ${compiled.primacyForkTemplate.metric || 'nonWs'}）`,
    `- **7 项防透题/零表演门禁**：${gate.pass ? '**7/7 PASS**' : `**FAIL (${gate.passedCount}/${gate.totalChecks})**`}`,
    ''
  ];
  for (const c of gate.checks) {
    lines.push(`- [${c.pass ? 'PASS' : 'FAIL'}] \`${c.id}\`: ${c.detail}`);
  }
  lines.push('', '## System Prompt', '', '```text', compiled.systemPrompt, '```', '', '## 切块边界总览', '');
  for (const f of compiled.frames) {
    const head = f.pureNarrativeBlock.split('\n')[0].slice(0, 56);
    const tail = f.pureNarrativeBlock.split('\n').at(-1).slice(0, 56);
    lines.push(`- **${f.frameId}** (${f.startPid}–${f.endPid}, ${f.paraCount} 段 / ${f.primarySize} ${cs.metric}, cut=\`${f.cutReason}\`${f.probePulse ? ', PULSE' : ''})`);
    lines.push(`  - 首：${head}`);
    lines.push(`  - 尾：${tail}`);
  }
  return lines.join('\n');
}

function parseOptionalPositiveInt(val, flagName) {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n) || n < 1) throw new Error(`INVALID_${flagName.replace(/^--/, '').toUpperCase().replace(/-/g, '_')}: ${val}`);
  return n;
}

export function parsePrepareCliArgs(args) {
  const opts = {
    input: '',
    chapters: null,
    startPage: 1,
    endPage: null,
    maxPages: null,
    entityMapPath: null,
    personaId: 'acgn_drama_veteran',
    arcMode: 'serial_episode',
    contextMode: 'clean_stream',
    preset: 'event_unit',
    lang: null,
    keepChapterTitles: false,
    outDir: ''
  };

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--input' && args[i + 1]) opts.input = args[++i];
    if (args[i] === '--chapters' && args[i + 1]) opts.chapters = args[++i];
    if (args[i] === '--start-page' && args[i + 1]) opts.startPage = parseOptionalPositiveInt(args[++i], '--start-page');
    if (args[i] === '--end-page' && args[i + 1]) opts.endPage = parseOptionalPositiveInt(args[++i], '--end-page');
    if (args[i] === '--max-pages' && args[i + 1]) opts.maxPages = parseOptionalPositiveInt(args[++i], '--max-pages');
    if (args[i] === '--entity-map' && args[i + 1]) opts.entityMapPath = args[++i];
    if (args[i] === '--persona' && args[i + 1]) opts.personaId = args[++i];
    if (args[i] === '--arc-mode' && args[i + 1]) opts.arcMode = args[++i];
    if (args[i] === '--context-mode' && args[i + 1]) opts.contextMode = args[++i];
    if (args[i] === '--preset' && args[i + 1]) opts.preset = args[++i];
    if (args[i] === '--lang' && args[i + 1]) opts.lang = args[++i];
    if (args[i] === '--keep-chapter-titles') opts.keepChapterTitles = true;
    if (args[i] === '--out-dir' && args[i + 1]) opts.outDir = args[++i];
  }
  return opts;
}

async function runCli() {
  const opts = parsePrepareCliArgs(process.argv.slice(2));
  const {
    input, chapters, startPage, endPage, maxPages, entityMapPath,
    personaId, arcMode, contextMode, preset, lang, keepChapterTitles, outDir
  } = opts;
  if (!input) throw new Error('USAGE: --input <file> [--chapters <spec>] [--start-page <n>] [--end-page <n>] [--max-pages <n>] [--entity-map <json>] [--persona acgn_drama_veteran] [--preset event_unit|event_unit_jp|balanced] [--lang zh|ja] [--keep-chapter-titles] [--context-mode clean_stream|classic] [--arc-mode serial_episode|standalone_short] [--out-dir <dir>]');

  const prep = await prepareBlindStreamV3FromFile(input, {
    chapters, startPage, endPage, maxPages, entityMapPath, personaId, arcMode, contextMode, preset, lang, keepChapterTitles
  });
  if (prep.skipped) {
    console.log(JSON.stringify({ status: 'SKIPPED', reason: prep.reason }));
    return;
  }
  const dir = outDir ? path.resolve(outDir) : path.join(__dirname, 'reports', 'compiled');
  fs.mkdirSync(dir, { recursive: true });
  const stem = `${path.basename(input, path.extname(input)).replace(/[^\u4e00-\u9fffA-Za-z0-9_-]+/g, '_')}_${preset}_${contextMode}`;
  const jsonPath = path.join(dir, `${stem}.json`);
  const mdPath = path.join(dir, `${stem}_preview.md`);
  fs.writeFileSync(jsonPath, JSON.stringify({ ...prep.compiled, gate: prep.gate }, null, 2), 'utf8');
  fs.writeFileSync(mdPath, renderPreviewV3(prep), 'utf8');
  console.log(JSON.stringify({
    status: prep.gate.pass ? 'PASS' : 'FAIL',
    gate: `${prep.gate.passedCount}/${prep.gate.totalChecks}`,
    chunks: prep.chunked.stats.totalChunks,
    avgSize: prep.chunked.stats.avgSize,
    maxSize: prep.chunked.stats.maxSize,
    pulseCount: prep.chunked.stats.pulseCount,
    jsonPath,
    mdPath
  }, null, 2));
  if (!prep.gate.pass) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli().catch(err => {
    console.error('[V3_PREPARE_ERROR]', err.message || err);
    process.exit(1);
  });
}
