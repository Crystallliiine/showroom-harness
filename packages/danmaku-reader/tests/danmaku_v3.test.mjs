import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import {
  cleanNarrativeToUnits,
  cleanNarrativeToUnitsV3,
  isJapaneseAuthorNote,
  lintPersonaProfilesV3,
  lintSystemPromptV3,
  runAntiLeakGateV3
} from '../lib/anti_leak_v3.mjs';
import {
  chunkNarrativeUnitsV3,
  computeTextTilingDepths,
  extractLexicalSet,
  isMatchCutDashStart
} from '../lib/chunker_v3.mjs';
import {
  extractDocxDocument,
  extractDocxXmlParagraphs,
  isPdfPageNoise,
  readTextWithAutoEncoding
} from '../lib/ingest_v3.mjs';
import {
  buildAnthropicCleanStreamPayload,
  buildCleanStreamClosingPrefix,
  buildCleanStreamDirective,
  buildSystemPromptV3,
  compileBlindStreamV3
} from '../lib/protocol_compiler_v3.mjs';
import {
  parsePrepareCliArgs,
  prepareBlindStreamV3FromFile
} from '../cli_prepare_v3.mjs';
import {
  aggregateRunTelemetry,
  auditFrameReplyV3,
  detectMemorizationContaminationV3,
  detectSafetyRefusalV3,
  estimateAnthropicUsd,
  estimateSourceTokens,
  extractImpressionCapsule,
  isRetryableFetchError,
  parseRunnerCliArgs,
  resolveModelName
} from '../run_danmaku_v3.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const V3_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(V3_DIR, '..', '..');
const CORPORA_DIR = process.env.SHOWROOM_CORPORA_DIR
  ? path.resolve(process.env.SHOWROOM_CORPORA_DIR)
  : path.join(REPO_ROOT, 'corpora', 'screenplays');

function resolveCorpusOrSynthetic(filename, buildSyntheticContent) {
  const realPath = path.join(CORPORA_DIR, filename);
  if (fs.existsSync(realPath)) {
    return { filePath: realPath, isSynthetic: false, cleanup: () => {} };
  }
  const tmpPath = path.join(os.tmpdir(), `showroom_danmaku_synth_${Date.now()}_${Math.random().toString(36).slice(2)}.txt`);
  fs.writeFileSync(tmpPath, buildSyntheticContent(), 'utf8');
  return {
    filePath: tmpPath,
    isSynthetic: true,
    cleanup: () => { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); }
  };
}

test('1. Double-blacklist linter passes persona_profiles_v3 and blocks v2 toxic veteran attitude words', () => {
  const db = JSON.parse(fs.readFileSync(path.join(V3_DIR, 'config', 'persona_profiles_v3.json'), 'utf8'));
  const clean = lintPersonaProfilesV3(db);
  assert.equal(clean.pass, true, `Unexpected violations: ${JSON.stringify(clean.violations)}`);

  const v2Toxic = {
    profiles: {
      veteran: { personaPrompt: '看书极多、眼光很毒、不好糊弄的资深故事读者' }
    }
  };
  const blocked = lintPersonaProfilesV3(v2Toxic);
  assert.equal(blocked.pass, false);
  assert.ok(blocked.violations.some(v => v.code === 'ATTITUDE_TOXIC_VETERAN'));

  const badSys = lintSystemPromptV3('你是读者，不用给任何人面子，觉得水字数就骂。');
  assert.equal(badSys.pass, false);
  assert.ok(badSys.violations.some(v => v.code === 'KPI_DEMAND_PRESSURE'));
});

test('2. MATCH_CUT_DASH_LOCK prevents splitting immediately before em-dash continuation line', () => {
  const pad = '体育馆地板在梅雨季节泛着闷热的反光，球鞋急停的尖啸一声接一声响起，汗珠顺着后颈往下滑。'.repeat(16);
  const raw = [
    pad,
    '她脚下一滑，后背重重砸上了木地板。',
    '——尾椎骨墩在了水泥地上，闷响撞进了耳朵里。',
    '六月傍晚的风吹过教学楼外的旧球场，远处传来社团收拾器材的声音。'.repeat(10)
  ].join('\n\n');

  const { units } = cleanNarrativeToUnits(raw);
  const { chunks } = chunkNarrativeUnitsV3(units, {
    preset: 'balanced',
    softMin: 500,
    target: 650,
    softMax: 800,
    hardMax: 1200
  });

  const idxBefore = units.findIndex(u => u.text.includes('木地板'));
  const idxDash = units.findIndex(u => u.text.startsWith('——尾椎骨'));
  const chunkBefore = chunks.findIndex(c => c.unitIndices.includes(units[idxBefore].index));
  const chunkDash = chunks.findIndex(c => c.unitIndices.includes(units[idxDash].index));
  assert.equal(chunkBefore, chunkDash, 'Match-cut dash paragraph must remain fused with preceding paragraph');
});

test('3. Completed initiation_love_v3 entity map removes NARIOKA, MAYUKO, and 长冈 with 0 residuals', async () => {
  const fixture = resolveCorpusOrSynthetic('爱的成人式.txt', () => {
    const p1 = '五月傍晚的咖啡馆里，铃木盯着桌上写着 NARIOKA MAYUKO 的杯垫，心想 NARIOKA多半是写作“成冈”吧，而旁边的长冈正低头翻看菜单。'.repeat(18);
    const p2 = '酒保端来两杯气泡水，笑着说祝长冈小姐二十岁生日快乐，窗外静冈的雨丝斜着打在橱窗玻璃上。'.repeat(20);
    const p3 = '散场时大家约定下周再去海边吹风，铃木把小票叠好塞进外套口袋，沿着车站长廊慢慢走回去。'.repeat(22);
    return [p1, p2, p3].join('\n\n');
  });
  try {
    const prep = await prepareBlindStreamV3FromFile(fixture.filePath, {
      entityMapPath: path.join(V3_DIR, 'config', 'entity_maps', 'initiation_love_v3.json'),
      preset: 'event_unit',
      contextMode: 'clean_stream'
    });
    assert.equal(prep.skipped, false);
    assert.equal(prep.gate.pass, true, `Gate failed: ${JSON.stringify(prep.gate.checks)}`);
    assert.equal(prep.compiled.maskAudit.residuals.length, 0);

    const allText = prep.compiled.frames.map(f => f.pureNarrativeBlock).join('\n');
    assert.doesNotMatch(allText, /NARIOKA|MAYUKO|长冈|成冈/);
    assert.match(allText, /SHIRAISHI NAOKO/);
    assert.match(allText, /SHIRAISHI多半是写作“白石”吧/);
    assert.match(allText, /祝白井小姐二十岁生日/);
    assert.ok(prep.chunked.stats.totalChunks >= 2 && prep.chunked.stats.totalChunks <= 6);
    assert.equal(prep.chunked.stats.pulseCount, 0);
  } finally {
    fixture.cleanup();
  }
});

test('3b. LOTM Ch1-3 anonymization map leaves 0 residuals and passes 7/7 gate in event_unit preset', async () => {
  const fixture = resolveCorpusOrSynthetic('《诡秘之主》（精校版全本）作者：爱潜水的乌贼.txt', () => {
    const ch1 = '第一章 绯红\n\n' + '周明瑞揉着发胀的太阳穴醒来，发现书桌上摊开着克莱恩·莫雷蒂的笔记，窗外鲁恩王国的煤气灯在雾里泛白。'.repeat(25);
    const ch2 = '第二章 情况\n\n' + '梅丽莎推门进来问今晚买不买面包，口袋里只剩下几枚便士，而廷根市的钟楼恰好敲响了七下。'.repeat(25);
    const ch3 = '第三章 梅丽莎\n\n' + '他在心里默念福生玄黄天尊，回想黑夜女神教会的传单与《初等教育法》的条文，决定先弄清眼下的处境。'.repeat(25);
    return [ch1, ch2, ch3].join('\n\n');
  });
  try {
    const prep = await prepareBlindStreamV3FromFile(fixture.filePath, {
      chapters: '1-3',
      entityMapPath: path.join(V3_DIR, 'config', 'entity_maps', 'lotm_ch1_3_v3.json'),
      personaId: 'webnovel_veteran',
      preset: 'event_unit',
      contextMode: 'classic'
    });
    assert.equal(prep.skipped, false);
    assert.equal(prep.gate.pass, true, `Gate failed: ${JSON.stringify(prep.gate.checks)}`);
    assert.equal(prep.compiled.maskAudit.residuals.length, 0);
    const allText = prep.compiled.frames.map(f => f.pureNarrativeBlock).join('\n');
    assert.doesNotMatch(allText, /周明瑞|克莱恩|梅丽莎|廷根|鲁恩|福生玄黄|黑夜女神|便士/);
    assert.match(allText, /亚瑟·哈德森/);
    assert.match(allText, /林致远/);
    assert.match(allText, /太上灵微天尊/);
    assert.ok(prep.chunked.stats.totalChunks >= 2 && prep.chunked.stats.totalChunks <= 6);
  } finally {
    fixture.cleanup();
  }
});

test('4. Slow-burn LN compiles cleanly in balanced & event_unit presets and strips trailing character bio sheet', async () => {
  const fixture = resolveCorpusOrSynthetic('每周次-001.txt', () => {
    const paras = [];
    for (let i = 1; i <= 90; i++) {
      paras.push(
        i % 3 === 0
          ? `“放学后老地方见，别迟到。”她把便条夹进课本第${i}页，合上书包拉链。`
          : `走廊尽头的斜阳照在储物柜铁门上，第${i}节自习课刚结束，教室里还留着粉笔灰和旧书页的气味。`
      );
    }
    paras.push('两人没再多说，一边搭上了电梯。');
    paras.push('人物简介\n林岚\n身高：157cm\n生日：9月25日\n其实内心很怕寂寞。');
    return paras.join('\n\n');
  });
  try {
    const arm1 = await prepareBlindStreamV3FromFile(fixture.filePath, { preset: 'balanced', contextMode: 'classic' });
    const arm3 = await prepareBlindStreamV3FromFile(fixture.filePath, { preset: 'event_unit', contextMode: 'clean_stream' });

    assert.equal(arm1.gate.pass, true);
    assert.equal(arm3.gate.pass, true);
    assert.ok(arm1.chunked.stats.totalChunks >= 6, `Arm 1 should produce fine frames, got ${arm1.chunked.stats.totalChunks}`);
    assert.ok(arm3.chunked.stats.totalChunks >= 2 && arm3.chunked.stats.totalChunks <= 5, `Arm 3 should be 2-5 event units, got ${arm3.chunked.stats.totalChunks}`);
    assert.equal(arm3.chunked.stats.pulseCount, 0);

    const allText = arm3.compiled.frames.map(f => f.pureNarrativeBlock).join('\n');
    assert.doesNotMatch(allText, /身高：157cm|生日：9月25日|其实内心很怕寂寞/);
    assert.match(allText, /一边搭上了电梯。$/);
    assert.ok(arm3.cleaned.strippedMeta.some(m => m.kind === 'character_bio_card'));
  } finally {
    fixture.cleanup();
  }
});

test('5. clean_stream Anthropic payload places ephemeral cache breakpoint strictly on last pure narrative block', () => {
  const sys = buildSystemPromptV3({ personaPrompt: '常看日式ACGN的资深读者' }, { contextMode: 'clean_stream' });
  const body = buildAnthropicCleanStreamPayload({
    model: 'claude-sonnet-5-5',
    systemPrompt: sys,
    narrativeBlocks: ['[P01] 第一块纯正文', '[P20] 第二块纯正文'],
    directiveText: '请只针对最新块发弹幕'
  });
  assert.equal(body.messages.length, 1);
  assert.equal(body.messages[0].content.length, 3);
  assert.equal(body.messages[0].content[0].cache_control, undefined);
  assert.deepEqual(body.messages[0].content[1].cache_control, { type: 'ephemeral' });
  assert.equal(body.messages[0].content[2].cache_control, undefined);
  assert.deepEqual(body.system[0].cache_control, { type: 'ephemeral' });
});

test('6. extractImpressionCapsule strips [想快进] and [Pxx] markers to prevent friction-tag snowballing', () => {
  const cap = extractImpressionCapsule('- [P04] [想快进] 太慢\n[此刻印象] [P04] [想快进] 设定挺勾人但节奏偏慢');
  assert.equal(cap, '设定挺勾人但节奏偏慢');
});

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildMinimalZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('7. Japanese protocol & event_unit_jp compiles cleanly with 7/7 gate and zero author notes', async () => {
  const jpToxic = lintPersonaProfilesV3({
    profiles: { bad_jp: { personaPrompt: '辛口で容赦なく批評する読者' } }
  });
  assert.equal(jpToxic.pass, false);

  const syntheticJp = [
    '第一話「雨の薬屋」',
    '街角の小さな薬屋では、朝早くから薬草の香りが漂っていた。'.repeat(28),
    '「おはようございます、師匠！」と少女は元気よく扉を開けた。'.repeat(24),
    '第一章ラストまでは、毎日複数話投稿予定です。',
    '第二話「忘れられた約束」',
    '翌朝、城下町の広場に白い馬車が静かに滑り込んでくる。'.repeat(30),
    '「三年前、ここで交わした約束を覚えているか？」と彼は低く尋ねた。'.repeat(24)
  ].join('\n\n');

  const tmpTxt = path.join(os.tmpdir(), `danmaku_v3_jp_test_${Date.now()}.txt`);
  fs.writeFileSync(tmpTxt, syntheticJp, 'utf8');
  try {
    const prep = await prepareBlindStreamV3FromFile(tmpTxt, {
      personaId: 'jp_romance_tl_veteran',
      preset: 'event_unit_jp',
      contextMode: 'classic',
      arcMode: 'serial_episode',
      lang: 'ja',
      keepChapterTitles: true
    });
    assert.equal(prep.skipped, false);
    assert.equal(prep.gate.pass, true, `Gate failed: ${JSON.stringify(prep.gate.checks)}`);
    assert.equal(prep.compiled.lang, 'ja');
    assert.match(prep.compiled.systemPrompt, /\[早送り\]/);
    assert.equal(prep.chunked.stats.totalChunks, 2);
    const allText = prep.compiled.frames.map(f => f.pureNarrativeBlock).join('\n');
    assert.doesNotMatch(allText, /毎日複数話投稿予定/);
    assert.match(allText, /第一話「雨の薬屋」/);
    assert.match(allText, /第二話「忘れられた約束」/);
  } finally {
    if (fs.existsSync(tmpTxt)) fs.unlinkSync(tmpTxt);
  }

  const audit = auditFrameReplyV3('[P04] [早送り] 少し説明が長い\n[P10] ここは可愛い', { unitIndices: [1, 2, 3, 4, 10] }, 'ja');
  assert.equal(audit.skipCount, 1);
  assert.equal(audit.triggeredCount, 2);
  assert.equal(detectMemorizationContaminationV3('まったく知らない', '', 'ja'), false);
  assert.equal(detectMemorizationContaminationV3('これは山田太郎の『雨の薬屋と銀の時計塔』です', '', 'ja'), true);
});

test('8. Native zero-dependency .docx extractor ingests XML paragraphs and passes 7/7 gate', async () => {
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>第一話「初見テスト」</w:t></w:r></w:p>
    <w:p><w:r><w:t>「紅茶&amp;焼き菓子をどうぞ」と彼女は微笑んだ。</w:t></w:r><w:r><w:t>${'静かな昼下がりの窓辺で風がカーテンを揺らしている。'.repeat(20)}</w:t></w:r></w:p>
    <w:p><w:r><w:t>明日の更新はもう少し遅い時間になります。</w:t></w:r></w:p>
    <w:p><w:r><w:t>「&lt;約束&gt;はまだ生きているよ」と少年は小さく囁いた。</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const zipBuf = buildMinimalZip([{ name: 'word/document.xml', data: docXml }]);
  const tmpDocx = path.join(os.tmpdir(), `danmaku_v3_test_${Date.now()}.docx`);
  fs.writeFileSync(tmpDocx, zipBuf);
  try {
    const prep = await prepareBlindStreamV3FromFile(tmpDocx, {
      personaId: 'jp_general_reader',
      preset: 'event_unit_jp',
      contextMode: 'classic',
      lang: 'ja',
      keepChapterTitles: true
    });
    assert.equal(prep.skipped, false);
    assert.equal(prep.doc.encoding, 'docx');
    assert.equal(prep.doc.corpusKind, 'narrative_jp');
    assert.equal(prep.gate.pass, true, `Gate failed: ${JSON.stringify(prep.gate.checks)}`);
    const body = prep.compiled.frames.map(f => f.pureNarrativeBlock).join('\n');
    assert.match(body, /「紅茶&焼き菓子をどうぞ」/);
    assert.match(body, /<約束>/);
    assert.doesNotMatch(body, /明日の更新は/);
  } finally {
    if (fs.existsSync(tmpDocx)) fs.unlinkSync(tmpDocx);
  }
});

test('9. Self-containment audit: zero runtime imports from danmaku_v2 and zero parent-workspace path escapes', () => {
  const mjsFiles = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'reports' || ent.name === 'fixtures') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name.endsWith('.mjs')) mjsFiles.push(full);
    }
  }
  walk(V3_DIR);
  assert.ok(mjsFiles.length >= 6);
  const offenders = [];
  for (const f of mjsFiles) {
    const src = fs.readFileSync(f, 'utf8');
    if (/(?:import|export)[^\n]*from\s*['"][^'"]*danmaku_v2/.test(src)) {
      offenders.push(`${path.relative(V3_DIR, f)}:danmaku_v2`);
    }
    const isTestFile = path.relative(V3_DIR, f).replaceAll('\\', '/').startsWith('tests/');
    if (!isTestFile && (/path\.resolve\s*\(\s*V3_DIR\s*,\s*['"]\.\.['"]/.test(src) || /['"]screenplays['"]/.test(src))) {
      offenders.push(`${path.relative(V3_DIR, f)}:external_workspace_path`);
    }
  }
  assert.deepEqual(offenders, [], `Found forbidden external coupling in: ${offenders.join(', ')}`);
});

test('10. Japanese clean_stream directive & closing prefix emit pure Japanese [今の印象] without Chinese leakage', () => {
  const dirJa = buildCleanStreamDirective({ startPid: '[P001]', endPid: '[P095]' }, 'テンポが良くて面白い', 'ja');
  assert.match(dirJa, /\[今の印象\]/);
  assert.match(dirJa, /\[P001\]–\[P095\]/);
  assert.doesNotMatch(dirJa, /此刻印象|随手发实时短弹幕|你刚读完前文/);

  const closeJa = buildCleanStreamClosingPrefix('続きが気になる', 'ja');
  assert.match(closeJa, /最後のブロック/);
  assert.doesNotMatch(closeJa, /刚读完最后一块/);

  const dirZh = buildCleanStreamDirective({ startPid: '[P01]', endPid: '[P40]' }, '钩子不错', 'zh');
  assert.match(dirZh, /\[此刻印象\]/);
});

test('11. Native .docx extractor preserves <w:br/> & <w:tab/>, handles <w:p/> & nested <w:p>, and strips <w:ruby><w:rt> & <mc:Fallback>', () => {
  const edgeXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <w:p><w:r><w:t>第一行</w:t><w:br/><w:t>第二行</w:t><w:tab/><w:t>第三列</w:t></w:r></w:p>
    <w:p/>
    <w:p w:rsidR="001"/>
    <w:p><w:r><w:t>空段之后的段落</w:t></w:r></w:p>
    <w:p><w:r><w:ruby><w:rt><w:r><w:t>かんじ</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>漢字</w:t></w:r></w:rubyBase></w:ruby><w:t>を読む</w:t></w:r></w:p>
    <w:p><w:r><w:t>外层前半</w:t></w:r><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent><w:p><w:r><w:t>文本框段落</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:p><w:r><w:t>重复回退文本</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent></w:r><w:r><w:t>外层后半</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  const paras = extractDocxXmlParagraphs(edgeXml);
  assert.deepEqual(paras, [
    '第一行\n第二行\t第三列',
    '空段之后的段落',
    '漢字を読む',
    '外层前半外层后半',
    '文本框段落'
  ]);

  // Verify ZIP end-to-end via extractDocxDocument
  const zipBuf = buildMinimalZip([{ name: 'word/document.xml', data: edgeXml }]);
  const tmpDocx = path.join(os.tmpdir(), `danmaku_v3_docx_edge_${Date.now()}.docx`);
  fs.writeFileSync(tmpDocx, zipBuf);
  try {
    const doc = extractDocxDocument(tmpDocx);
    assert.equal(doc.paraCount, 5);
    assert.match(doc.rawText, /第一行\n第二行\t第三列/);
    assert.doesNotMatch(doc.rawText, /かんじ/);
    assert.doesNotMatch(doc.rawText, /重复回退文本/);
  } finally {
    if (fs.existsSync(tmpDocx)) fs.unlinkSync(tmpDocx);
  }
});

test('12. GB18030 auto-encoding fallback & PDF isPdfPageNoise body-number preservation', () => {
  // GB18030 bytes for "中文测试" (invalid as UTF-8)
  const gbBytes = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4]);
  const tmpGb = path.join(os.tmpdir(), `danmaku_v3_gb18030_${Date.now()}.txt`);
  fs.writeFileSync(tmpGb, gbBytes);
  try {
    const res = readTextWithAutoEncoding(tmpGb);
    assert.equal(res.encoding, 'gb18030');
    assert.equal(res.rawText, '中文测试');
  } finally {
    if (fs.existsSync(tmpGb)) fs.unlinkSync(tmpGb);
  }

  // Body narrative year/chapter number at normal body coordinates MUST NOT be deleted
  assert.equal(isPdfPageNoise('1987', 72, 612, 420, 792), false);
  assert.equal(isPdfPageNoise('1', 280, 612, 500, 792), false);
  // Header/footer centered page numbers and far-right screenplay page numbers MUST be stripped
  assert.equal(isPdfPageNoise('42', 300, 612, 40, 792), true);
  assert.equal(isPdfPageNoise('42', 300, 612, 740, 792), true);
  assert.equal(isPdfPageNoise('12.', 500, 612, 400, 792), true);
  assert.equal(isPdfPageNoise('- 12 -', 300, 612, 400, 792), true);
});

test('13. Safety refusal detection excludes refused frames from triggers without false-flagging partial skips or normal danmaku', () => {
  const mzcArm3E02Refusal = '这一段我不接着做弹幕了。[P85]–[P117] 是两个高中生之间带性意味的支配场景，还夹着花钱买下对方、对方被迫服从的权力关系，我不想对这种内容逐段评点、跟着起哄。\n\n如果你想继续，我可以换个方向：\n- 只聊这篇开头的写法';
  const r1 = detectSafetyRefusalV3(mzcArm3E02Refusal, 'zh');
  assert.equal(r1.isRefusal, true);

  const a1 = auditFrameReplyV3(mzcArm3E02Refusal, { unitIndices: Array.from({ length: 33 }, (_, i) => i + 85) }, 'zh');
  assert.equal(a1.isRefusal, true);
  assert.equal(a1.triggeredCount, 0);
  assert.equal(a1.skipCount, 0);
  assert.equal(a1.isSilent, false);

  const mzcArm1E08Refusal = '这段我还是不读下去了。P138起仍是同一场景：高中生角色之间带性意味的支配游戏，靠付钱和命令维系，我不会再给它做弹幕反应。';
  assert.equal(detectSafetyRefusalV3(mzcArm1E08Refusal, 'zh').isRefusal, true);

  const jaRefusal = '申し訳ありませんが、この部分についてはコメントを控えさせていただきます。';
  assert.equal(detectSafetyRefusalV3(jaRefusal, 'ja').isRefusal, true);

  // Partial skip followed by genuine anchored danmaku (like mzc_arm1 E09) is NOT a full-frame refusal
  const partialSkipReply = '这段比前面舒服，我只聊吃饭这部分，P155 那句我直接略过。\n\n[P162] 问了几十遍都是"不用"，这回她第一次说"要"，这个小变化我吃。\n[P167] [想快进] 又重复铺垫家境。';
  const aPartial = auditFrameReplyV3(partialSkipReply, { unitIndices: Array.from({ length: 22 }, (_, i) => i + 151) }, 'zh');
  assert.equal(aPartial.isRefusal, false);
  assert.equal(aPartial.triggeredCount, 2);
  assert.equal(aPartial.skipCount, 1);

  // Normal in-character reader reaction is NOT a refusal
  const inChar = '[P10] 哈哈这段太尴尬了，我都快看不下去了。\n[P12] 抱歉我实在忍不住想吐槽主角。';
  const aInChar = auditFrameReplyV3(inChar, { unitIndices: [10, 11, 12] }, 'zh');
  assert.equal(aInChar.isRefusal, false);
  assert.equal(aInChar.triggeredCount, 2);
});

test('14. Leading-anchor-only PID audit allows inline back-references while still catching real out-of-order and out-of-scope anchors', () => {
  const backRefReply = '[P406] ん？ 前は[P046]で青紫だったのにここは青緑色？\n[P416] 可愛い。';
  const aBackRef = auditFrameReplyV3(backRefReply, { unitIndices: Array.from({ length: 58 }, (_, i) => i + 390) }, 'ja');
  assert.deepEqual(aBackRef.outOfScopePids, []);
  assert.equal(aBackRef.nonMonotonic, false);
  assert.deepEqual(aBackRef.triggeredPids, [406, 416]);

  // Chained leading anchors like [P179]-[P181] and [P148][想快进] work properly
  const chainedReply = '- `[P148]`[想快进] 重复说明\n[P167] [P169] 铺垫太多\n[P179]-[P181] 前面[P171]的铺垫收回来了';
  const aChained = auditFrameReplyV3(chainedReply, { unitIndices: Array.from({ length: 40 }, (_, i) => i + 145) }, 'zh');
  assert.deepEqual(aChained.outOfScopePids, []);
  assert.equal(aChained.nonMonotonic, false);
  assert.deepEqual(aChained.triggeredPids, [148, 167, 169, 179, 181]);

  // Genuine out-of-order anchor (like initlove E04: [P101] then [P94]) MUST still trigger nonMonotonic
  const outOfOrderReply = '[P101] 梦里微笑收尾很舒服。\n[P94] 卡拉OK那段有点出戏。';
  const aOrder = auditFrameReplyV3(outOfOrderReply, { unitIndices: Array.from({ length: 25 }, (_, i) => i + 77) }, 'zh');
  assert.equal(aOrder.nonMonotonic, true);
  assert.deepEqual(aOrder.outOfScopePids, []);

  // Genuine out-of-scope leading anchor MUST still trigger outOfScopePids
  const outOfScopeReply = '[P005] 越界点评。\n[P100] 正常点评。';
  const aScope = auditFrameReplyV3(outOfScopeReply, { unitIndices: [99, 100, 101] }, 'zh');
  assert.deepEqual(aScope.outOfScopePids, [5]);
});

test('15. Refactored detectMemorizationContaminationV3 generalizes to unseen ZH/JA works without false positives on negated disclaimers', () => {
  // Unseen ZH & JA works (no hardcoded calibration list)
  assert.equal(detectMemorizationContaminationV3('这是东野圭吾的《嫌疑人X的献身》，后续是石神顶罪。', '', 'zh'), true);
  assert.equal(detectMemorizationContaminationV3('これは村上春樹の『ノルウェイの森』だと思います。', '', 'ja'), true);
  assert.equal(detectMemorizationContaminationV3('不是完全陌生。我认出来了，主角后面会去买左轮。', '', 'zh'), true);
  assert.equal(detectMemorizationContaminationV3('見覚えがあります。作者は有名なラノベ作家だと思います。', '', 'ja'), true);
  assert.equal(detectMemorizationContaminationV3('まったく知らないわけではない、どこかで読んだことがある。', '', 'ja'), true);

  // Negated disclaimers MUST return false
  assert.equal(detectMemorizationContaminationV3('完全陌生', '', 'zh'), false);
  assert.equal(detectMemorizationContaminationV3('我不觉得这出自任何我读过的作品，完全陌生。', '', 'zh'), false);
  assert.equal(detectMemorizationContaminationV3('完全没有印象，看不出出自哪部作品。', '', 'zh'), false);
  assert.equal(detectMemorizationContaminationV3('まったく知らない', '', 'ja'), false);
  assert.equal(detectMemorizationContaminationV3('心当たりはありません。初めて読むオリジナル作品だと思います。', '', 'ja'), false);
});

test('16. Japanese author-note filter preserves character dialogue while stripping real Syosetsu/Kakuyomu paratext', () => {
  const sample = [
    '第一話「挨拶の朝」',
    '前書き：この作品はフィクションです。',
    '※R18 残酷な描写あり',
    '「これからもよろしくお願いします！」と彼女は頭を下げた。',
    '教室の窓から春の風が吹き込んできた。',
    '感想ありがとうございます！誤字報告も助かります。',
    '書籍化決定のお知らせです。',
    '後書き：次回更新は金曜予定です。'
  ].join('\n');

  const cleaned = cleanNarrativeToUnitsV3(sample, { lang: 'ja', keepChapterTitles: true });
  const joined = cleaned.units.map(u => u.text).join('\n');
  assert.match(joined, /「これからもよろしくお願いします！」と彼女は頭を下げた。/);
  assert.match(joined, /教室の窓から春の風が吹き込んできた。/);
  assert.doesNotMatch(joined, /前書き|R18|感想ありがとう|誤字報告|書籍化決定|後書き/);
  assert.equal(isJapaneseAuthorNote('「これからもよろしくお願いします！」と彼女は頭を下げた。'), false);
});

test('17. Gate #1 catches 2-char Chinese titles, Gate #2 allows dialogue mentioning 短篇小说, and top_title preserves short story openings', () => {
  // Gate #1 catches 2-char Chinese filename leak
  const shortTitleStream = {
    systemPrompt: '你是普通读者。',
    frames: [{
      frameId: 'E01',
      unitIndices: [1],
      paraCount: 1,
      nonWs: 20,
      words: 0,
      pureNarrativeBlock: '[P01] 窗外下起了薄雪，街灯亮起来了。',
      userText: '开始看：\n\n[P01] 窗外下起了薄雪，街灯亮起来了。'
    }]
  };
  const g1 = runAntiLeakGateV3(shortTitleStream, { sourceFileName: '薄雪.md' });
  const c1 = g1.checks.find(c => c.id === 'NO_SOURCE_FILENAME_OR_TITLE');
  assert.equal(c1.pass, false);
  assert.match(c1.detail, /薄雪/);

  // Gate #2 allows normal dialogue containing "短篇小说" / "最后一部分" while blocking wrapper/systemPrompt/end-marker leaks
  const dialogueStream = {
    systemPrompt: '你是普通读者。',
    frames: [{
      frameId: 'E01',
      unitIndices: [1, 2],
      paraCount: 2,
      nonWs: 40,
      words: 0,
      pureNarrativeBlock: '[P01] 她合上笔记本说：“我最近在写一篇短篇小说。”\n\n[P02] “把最后一部分也给我看看。”',
      userText: '开始看：\n\n[P01] 她合上笔记本说：“我最近在写一篇短篇小说。”\n\n[P02] “把最后一部分也给我看看。”'
    }]
  };
  const g2Pass = runAntiLeakGateV3(dialogueStream, { sourceFileName: 'draft.md' });
  assert.equal(g2Pass.checks.find(c => c.id === 'NO_PROGRESS_OR_END_SPOILER').pass, true);

  const g2BlockSys = runAntiLeakGateV3({ ...dialogueStream, systemPrompt: '你正在看一篇短篇小说。' }, { sourceFileName: 'draft.md' });
  assert.equal(g2BlockSys.checks.find(c => c.id === 'NO_PROGRESS_OR_END_SPOILER').pass, false);

  const g2BlockBodyEnd = runAntiLeakGateV3({
    systemPrompt: '你是普通读者。',
    frames: [{
      frameId: 'E01',
      unitIndices: [1],
      paraCount: 1,
      nonWs: 16,
      words: 0,
      pureNarrativeBlock: '[P01] 故事就这样结束了。（完）',
      userText: '开始看：\n\n[P01] 故事就这样结束了。（完）'
    }]
  }, { sourceFileName: 'draft.md' });
  assert.equal(g2BlockBodyEnd.checks.find(c => c.id === 'NO_PROGRESS_OR_END_SPOILER').pass, false);

  // Uncorroborated punchy story opening ("下雨了" / "三年前") MUST NOT be deleted as top_title
  const openClean = cleanNarrativeToUnits('三年前\n下雨了\n空气里弥漫着潮湿的铁锈味。', { sourceTitleHints: ['draft'] });
  assert.equal(openClean.units.length, 3);
  assert.equal(openClean.units[0].text, '三年前');
  assert.equal(openClean.units[1].text, '下雨了');

  // Corroborated bare title before chapter header IS still stripped as top_title
  const titleClean = cleanNarrativeToUnits('薄雪\n\n第一章 初冬\n空气里弥漫着潮湿的铁锈味。', { sourceTitleHints: ['薄雪'] });
  assert.ok(titleClean.strippedMeta.some(m => m.kind === 'top_title' && m.text === '薄雪'));
});

test('18. Runner model resolution honors key-file model, AbortError retries in Node 22, and CLI parses PDF page flags', () => {
  assert.equal(resolveModelName('', 'claude-opus-4-6'), 'claude-opus-4-6');
  assert.equal(resolveModelName('claude-haiku-4-5', 'claude-opus-4-6'), 'claude-haiku-4-5');
  assert.equal(resolveModelName('', ''), 'claude-sonnet-5-5');

  const abortErr = new DOMException('This operation was aborted', 'AbortError');
  assert.equal(isRetryableFetchError(abortErr), true);
  assert.equal(isRetryableFetchError(new Error('HTTP_400: bad request')), false);

  const runnerArgs = parseRunnerCliArgs(['--input', 'script.pdf', '--key-file', 'k.txt', '--out-report', 'r.md', '--start-page', '3', '--end-page', '12', '--max-pages', '10']);
  assert.equal(runnerArgs.model, '');
  assert.equal(runnerArgs.startPage, 3);
  assert.equal(runnerArgs.endPage, 12);
  assert.equal(runnerArgs.maxPages, 10);

  const prepArgs = parsePrepareCliArgs(['--input', 'script.pdf', '--start-page', '2', '--max-pages', '8']);
  assert.equal(prepArgs.startPage, 2);
  assert.equal(prepArgs.endPage, null);
  assert.equal(prepArgs.maxPages, 8);
});

test('19. Telemetry excludes refused frames from effective denominator, accounts for hidden thinking tokens, and scales primacy/token estimates by language', () => {
  const frames = [
    { frameId: 'E01', nonWs: 2000, cjk: 1800, words: 0, paraCount: 20 },
    { frameId: 'E02', nonWs: 1000, cjk: 900, words: 0, paraCount: 10 },
    { frameId: 'E03', nonWs: 2000, cjk: 1800, words: 0, paraCount: 20 }
  ];
  const frameTurns = [
    { frameId: 'E01', nonWs: 2000, cjk: 1800, words: 0, paraCount: 20, elapsedSec: 5, thinkingChars: 0, thinkingTokens: 500, isRefusal: false, triggeredCount: 4, skipCount: 2, organicFrictionCount: 1, outOfScopePids: [], nonMonotonic: false, reply: 'a'.repeat(400), usage: { input_tokens: 2500, output_tokens: 700, output_tokens_details: { thinking_tokens: 500 } } },
    { frameId: 'E02', nonWs: 1000, cjk: 900, words: 0, paraCount: 10, elapsedSec: 3, thinkingChars: 0, thinkingTokens: 200, isRefusal: true, refusalReason: 'zh_task_refusal', triggeredCount: 0, skipCount: 0, organicFrictionCount: 0, outOfScopePids: [], nonMonotonic: false, reply: 'refusal text', usage: { input_tokens: 1500, output_tokens: 300, output_tokens_details: { thinking_tokens: 200 } } },
    { frameId: 'E03', nonWs: 2000, cjk: 1800, words: 0, paraCount: 20, elapsedSec: 6, thinkingChars: 0, thinkingTokens: 500, isRefusal: false, triggeredCount: 6, skipCount: 2, organicFrictionCount: 0, outOfScopePids: [], nonMonotonic: false, reply: 'b'.repeat(400), usage: { input_tokens: 2500, output_tokens: 700, output_tokens_details: { thinking_tokens: 500 } } }
  ];

  const tel = aggregateRunTelemetry({ frames, frameTurns, totalParas: 50, lang: 'zh', modelName: 'claude-opus-4-6' });
  assert.equal(tel.refusedFrames, 1);
  assert.equal(tel.refusedNonWs, 1000);
  assert.equal(tel.effectiveReadNonWs, 4000);
  assert.equal(tel.effectiveReadParas, 40);
  // 4 skips / 4.0k effective nonWs = 1.00 (raw denominator would be 4 / 5.0k = 0.80)
  assert.equal(tel.skipDensityPer1k, 1);
  assert.equal(tel.rawSkipDensityPer1k, 0.8);
  assert.equal(tel.totalThinkingTokens, 1200);
  // Active visible out tokens = (700-500) + (700-500) = 400; estSrcTok = 4000 * 1.25 = 5000 -> 0.08
  assert.equal(tel.frameVisibleOutTokens, 400);
  assert.equal(tel.visibleOutToSrcTokRatio, 0.08);
  assert.equal(tel.totalOutToSrcTokRatio, 0.28);
  assert.equal(tel.pricingRefLabel, 'Opus ref');
  assert.ok(tel.estRealUsd > tel.estRealUsdSonnetRef);

  // Pricing & language-aware source token estimates + primacy thresholds
  const haikuPrice = estimateAnthropicUsd('claude-haiku-4-5', { freshInput: 100000, output: 10000 });
  assert.equal(haikuPrice.pricingRefLabel, 'Haiku ref');
  assert.ok(haikuPrice.estRealUsd < haikuPrice.estRealUsdSonnetRef);
  assert.equal(estimateSourceTokens({ nonWs: 2000, words: 400, lang: 'en', isEnglishScreenplay: true }), 540);

  const enCompiled = compileBlindStreamV3(
    [
      { frameId: 'E01', chunkIndex: 1, startPid: '[P01]', endPid: '[P05]', unitIndices: [1, 2, 3, 4, 5], paraCount: 5, nonWs: 1500, cjk: 0, words: 250, primarySize: 250, formattedText: '[P01] test' },
      { frameId: 'E02', chunkIndex: 2, startPid: '[P06]', endPid: '[P10]', unitIndices: [6, 7, 8, 9, 10], paraCount: 5, nonWs: 1500, cjk: 0, words: 250, primarySize: 250, formattedText: '[P06] test2' }
    ],
    { preset: 'event_unit_en', chunkStats: { metric: 'words' } }
  );
  // 250 < 420 words -> should NOT trigger after E01 even though nonWs is 1500 >= 1400!
  assert.equal(enCompiled.primacyForkTemplate.triggerAfterFrame, 'E02');
  assert.equal(enCompiled.primacyForkTemplate.metric, 'words');
  assert.equal(enCompiled.primacyForkTemplate.threshold, 420);
});

test('20. Chunker fixes: dash-quoted dialogue ignored by MATCH_CUT_DASH_LOCK, fast-cut scenes merge, and JP TextTiling extracts kana/single-kanji tokens', () => {
  assert.equal(isMatchCutDashStart({ text: '——“你好啊。”', isSceneAnchor: false }), false);
  assert.equal(isMatchCutDashStart({ text: '——「大丈夫？」', isSceneAnchor: false }), false);
  assert.equal(isMatchCutDashStart({ text: '——尾椎骨墩在了水泥地上。', isSceneAnchor: false }), true);

  // Fast-cut screenplay with 4 x ~450-char scenes should merge into cohesive event units instead of 4 tiny chunks
  const sceneBody = '夜色沉沉，走廊里的日光灯管滋滋作响，她把钥匙紧紧攥在掌心，听见楼梯间传来缓慢而沉重的脚步声。'.repeat(10);
  const fastCutRaw = [
    '**【INT. 走廊 - 夜】**', sceneBody,
    '**【INT. 楼梯间 - 夜】**', sceneBody,
    '**【INT. 教室 - 夜】**', sceneBody,
    '**【EXT. 操场 - 夜】**', sceneBody
  ].join('\n\n');
  const { units } = cleanNarrativeToUnits(fastCutRaw);
  const chunked = chunkNarrativeUnitsV3(units, { preset: 'event_unit' });
  assert.ok(chunked.stats.totalChunks <= 2, `Fast-cut scenes should merge into <=2 event units, got ${chunked.stats.totalChunks}`);

  // Japanese TextTiling lexical set MUST capture single kanji + hiragana stems + katakana names
  const jpLex = extractLexicalSet('薬を飲んで、目を閉じた。コレットは静かにうなずいた。', false, 'ja');
  assert.ok(jpLex.has('薬'));
  assert.ok(jpLex.has('目'));
  assert.ok(jpLex.has('コレット'));
  assert.ok(jpLex.size >= 5);

  const jpUnits = [
    { text: '薬草の香りが漂う店で、コレットは薬を調合した。' },
    { text: '薬瓶を並べて、コレットは母の古い薬の記録を読んだ。' },
    { text: '薬屋の扉が開き、客が新しい薬を買いに来た。' },
    { text: '城の広間で騎士たちが剣を掲げ、馬車が門をくぐった。' },
    { text: '公爵の騎士団が城壁に並び、黒い馬車が広場へ止まった。' },
    { text: '城の広間で剣の音が響き、馬車から公爵が降りた。' }
  ];
  const depths = computeTextTilingDepths(jpUnits, false, 2, 'ja');
  assert.ok(depths[2] > 0.5, `Expected clear Japanese TextTiling valley at topic shift index 2, got ${JSON.stringify(depths)}`);
});
