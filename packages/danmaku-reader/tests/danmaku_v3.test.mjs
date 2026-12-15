import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { lintPersonaProfilesV3, lintSystemPromptV3, cleanNarrativeToUnits } from '../lib/anti_leak_v3.mjs';
import { chunkNarrativeUnitsV3 } from '../lib/chunker_v3.mjs';
import {
  buildAnthropicCleanStreamPayload,
  buildSystemPromptV3
} from '../lib/protocol_compiler_v3.mjs';
import { prepareBlindStreamV3FromFile } from '../cli_prepare_v3.mjs';
import {
  extractImpressionCapsule,
  auditFrameReplyV3,
  detectMemorizationContaminationV3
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

test('4. Slow-burn LN benchmark compiles cleanly in both balanced (Arm1) and event_unit (Arm2/Arm3) presets', async () => {
  const fixture = resolveCorpusOrSynthetic('每周次-001.txt', () => {
    const paras = [];
    for (let i = 1; i <= 90; i++) {
      paras.push(
        i % 3 === 0
          ? `“放学后老地方见，别迟到。”她把便条夹进课本第${i}页，合上书包拉链。`
          : `走廊尽头的斜阳照在储物柜铁门上，第${i}节自习课刚结束，教室里还留着粉笔灰和旧书页的气味。`
      );
    }
    return paras.join('\n\n');
  });

  try {
    const arm1 = await prepareBlindStreamV3FromFile(fixture.filePath, { preset: 'balanced', contextMode: 'classic' });
    const arm3 = await prepareBlindStreamV3FromFile(fixture.filePath, { preset: 'event_unit', contextMode: 'clean_stream' });

    assert.equal(arm1.gate.pass, true);
    assert.equal(arm3.gate.pass, true);
    assert.ok(arm1.chunked.stats.totalChunks >= 6, `Arm 1 should produce fine-grained frames, got ${arm1.chunked.stats.totalChunks}`);
    assert.ok(arm3.chunked.stats.totalChunks >= 2 && arm3.chunked.stats.totalChunks <= 5, `Arm 3 should produce 2-5 event units, got ${arm3.chunked.stats.totalChunks}`);
    assert.ok(arm1.chunked.stats.totalChunks > arm3.chunked.stats.totalChunks, 'balanced preset must split finer than event_unit');
    assert.equal(arm3.chunked.stats.pulseCount, 0);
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

test('9. Self-containment audit: zero runtime imports from archived danmaku_v2', () => {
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
      offenders.push(path.relative(V3_DIR, f));
    }
  }
  assert.deepEqual(offenders, [], `Found forbidden danmaku_v2 imports in: ${offenders.join(', ')}`);
});
