#!/usr/bin/env node
/**
 * Episode Continuity, Seam & Stylometry Linter (v1.0)
 * Ported & synthesized from the 28-pass AI Studio Gemini /goal Stylometry Sandbox
 *
 * Zero-LLM, zero-dependency offline radar for Step 6.8「跨幕场记与冷读者统合官」:
 *  1. Sub-Zone Stylometry & Seam Profiler (narr_mean±sd, colon->quote%, bare_quote_pairs, ；/k, 顺着/k)
 *  2. Auto-Callback Masking + Cross-Clause 5~7-gram Repetition Scanner (catches RPG full-name prop spam & triplicate templates)
 *  3. Compensation Preposition Overflow & Everyday-Word Zero-Vacuum Detector
 *  4. Unanchored Determinate Reference Finder (那[量词][修饰]的[名词] where modifier never appeared earlier!) + Typography/Pangu Linter
 *
 * Usage:
 *   node pipeline_biomimetic_staging/tools/episode_continuity_and_seam_linter.mjs drafts/ep3_v2_1_full_master.md [--json out.json]
 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args.length === 0) {
  console.error('Usage: node episode_continuity_and_seam_linter.mjs <draft.md|draft.txt> [--json report.json]');
  process.exit(1);
}

const inputPath = path.resolve(args[0]);
const jsonIdx = args.indexOf('--json');
const jsonOutPath = jsonIdx !== -1 && args[jsonIdx + 1] ? path.resolve(args[jsonIdx + 1]) : null;

const rawText = fs.readFileSync(inputPath, 'utf8');
const rawLines = rawText.split(/\r?\n/);

// Strip YAML frontmatter & HTML comments while preserving 1-based Master line numbers
let inYaml = false;
let inHtmlComment = false;
const grokRanges = [];
let openGrokStart = null;

const cleanLines = rawLines.map((line, idx) => {
  const lineNo = idx + 1;
  if (lineNo === 1 && line.trim() === '---') {
    inYaml = true;
    return '';
  }
  if (inYaml) {
    if (line.trim() === '---') inYaml = false;
    return '';
  }
  if (/<!--\s*GROK_SLOT\b/.test(line)) {
    openGrokStart = lineNo;
  }
  if (/<!--\s*(?:\/GROK_SLOT|GROK_SLOT_END)\b/.test(line) && openGrokStart !== null) {
    grokRanges.push([openGrokStart, lineNo]);
    openGrokStart = null;
  }

  let s = line;
  if (inHtmlComment) {
    const endIdx = s.indexOf('-->');
    if (endIdx !== -1) {
      s = s.slice(endIdx + 3);
      inHtmlComment = false;
    } else {
      return '';
    }
  }
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  const openIdx = s.indexOf('<!--');
  if (openIdx !== -1) {
    inHtmlComment = true;
    s = s.slice(0, openIdx);
  }
  return s.replace(/^\s*>\s?/, '').trim();
});

const countCjk = (s) => (s.match(/[\u4e00-\u9fff]/g) || []).length;
const stripQuotes = (s) => s.replace(/“[^”]*”/g, '').replace(/『[^』]*』/g, '');

// ---------------------------------------------------------------------------
// 1. Scene / Sub-Zone Stylometry & Seam Profiler
// ---------------------------------------------------------------------------
const scenes = [];
let curScene = { id: 'S00', title: 'Opening', startLine: 1, lines: [] };

const isSceneHeader = (s) => /^(?:###\s*)?(?:\*\*)?【[^】]+】(?:\*\*)?$/.test(s);

cleanLines.forEach((text, idx) => {
  const lineNo = idx + 1;
  if (!text || /^---+$/.test(text) || /^#\s+/.test(text)) return;
  if (/^##\s+Act\b/i.test(text)) {
    curScene.actHeader = text.replace(/^##\s+/, '');
    return;
  }
  if (isSceneHeader(text)) {
    if (curScene.lines.length > 0) scenes.push(curScene);
    const cleanTitle = text.replace(/^###\s*/, '').replace(/^\*\*|\*\*$/g, '');
    curScene = {
      id: `S${String(scenes.length + 1).padStart(2, '0')}`,
      title: cleanTitle,
      startLine: lineNo,
      lines: []
    };
    return;
  }
  curScene.lines.push({ lineNo, text });
});
if (curScene.lines.length > 0) scenes.push(curScene);

function calcMeanSd(nums) {
  if (!nums.length) return { mean: 0, sd: 0 };
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((acc, n) => acc + (n - mean) ** 2, 0) / nums.length;
  return { mean: Number(mean.toFixed(1)), sd: Number(Math.sqrt(variance).toFixed(1)) };
}

const sceneMetrics = scenes.map((sc) => {
  const joined = sc.lines.map((l) => l.text).join('\n');
  const cjk = countCjk(joined);
  const narrSents = [];
  let quoteLines = 0;
  let colonBeforeQuote = 0;
  let bareQuotePairs = 0;
  let prevEndedWithPureQuote = false;

  sc.lines.forEach((l, i) => {
    const t = l.text;
    const startsWithQuote = /^“/.test(t);
    const endsWithPureQuote = /^“[^”]+”$/.test(t);

    if (startsWithQuote) {
      quoteLines++;
      const prev = i > 0 ? sc.lines[i - 1].text : '';
      if (/：$/.test(prev)) colonBeforeQuote++;
      if (prevEndedWithPureQuote) bareQuotePairs++;
    }
    prevEndedWithPureQuote = endsWithPureQuote;

    const narrOnly = stripQuotes(t).trim();
    if (narrOnly) {
      narrOnly
        .split(/[。！？…]+/)
        .map((x) => countCjk(x))
        .filter((len) => len >= 2)
        .forEach((len) => narrSents.push(len));
    }
  });

  const { mean, sd } = calcMeanSd(narrSents);
  const semicolons = (joined.match(/；/g) || []).length;
  const shunzhe = (joined.match(/顺着/g) || []).length;
  const hearts = (joined.match(/♡/g) || []).length;
  const colonPct = quoteLines > 0 ? Number(((colonBeforeQuote / quoteLines) * 100).toFixed(1)) : 0;

  const seamFlags = [];
  if (mean >= 40) seamFlags.push(`narr_mean=${mean} (长句膨胀)`);
  if (quoteLines >= 6 && colonPct >= 80) seamFlags.push(`colon->quote=${colonPct}% (状态机节拍偏高)`);
  if (cjk >= 500 && (shunzhe / cjk) * 1000 >= 2.0) {
    seamFlags.push(`顺着/k=${((shunzhe / cjk) * 1000).toFixed(2)}`);
  }

  return {
    id: sc.id,
    startLine: sc.startLine,
    title: sc.title.slice(0, 34),
    cjk,
    narrMean: mean,
    narrSd: sd,
    quoteLines,
    colonPct,
    bareQuotePairs,
    semicolons,
    shunzhe,
    hearts,
    seamFlags
  };
});

// ---------------------------------------------------------------------------
// 2. Auto-Callback Detection + Cross-Clause 6-gram Repetition Scanner
// ---------------------------------------------------------------------------
const nonEmptyParas = [];
cleanLines.forEach((text, idx) => {
  if (text && countCjk(text) >= 12 && !/^###|^【/.test(text)) {
    nonEmptyParas.push({ lineNo: idx + 1, text });
  }
});

// Detect intentional narrative callbacks (paragraphs >= 30 CJK sharing >= 65% 4-gram overlap)
const callbackLineSet = new Set();
const intentionalCallbacks = [];
const get4Grams = (s) => {
  const pure = (s.match(/[\u4e00-\u9fff]/g) || []).join('');
  const set = new Set();
  for (let i = 0; i <= pure.length - 4; i++) set.add(pure.slice(i, i + 4));
  return set;
};

for (let i = 0; i < nonEmptyParas.length; i++) {
  if (countCjk(nonEmptyParas[i].text) < 30) continue;
  const gA = get4Grams(nonEmptyParas[i].text);
  if (gA.size < 15) continue;
  for (let j = i + 1; j < nonEmptyParas.length; j++) {
    if (nonEmptyParas[j].lineNo - nonEmptyParas[i].lineNo < 50) continue;
    if (countCjk(nonEmptyParas[j].text) < 30) continue;
    const gB = get4Grams(nonEmptyParas[j].text);
    let inter = 0;
    for (const g of gA) if (gB.has(g)) inter++;
    const overlap = inter / Math.min(gA.size, gB.size);
    if (overlap >= 0.65) {
      callbackLineSet.add(nonEmptyParas[j].lineNo);
      intentionalCallbacks.push({
        firstLine: nonEmptyParas[i].lineNo,
        echoLine: nonEmptyParas[j].lineNo,
        overlapPct: Number((overlap * 100).toFixed(1)),
        preview: nonEmptyParas[j].text.slice(0, 38) + '…'
      });
    }
  }
}

// Scan 6-character pure-CJK narration phrases outside intentional echo lines
const ngramMap = new Map();
cleanLines.forEach((text, idx) => {
  const lineNo = idx + 1;
  if (!text || callbackLineSet.has(lineNo) || /^###|^【/.test(text)) return;
  const narr = stripQuotes(text);
  const clauses = narr.split(/[，。！？；：—…（）()、“”『』\s]+/);
  for (const cl of clauses) {
    const pure = (cl.match(/[\u4e00-\u9fff]/g) || []).join('');
    for (let i = 0; i <= pure.length - 6; i++) {
      const gram = pure.slice(i, i + 6);
      if (!ngramMap.has(gram)) ngramMap.set(gram, []);
      const arr = ngramMap.get(gram);
      if (arr[arr.length - 1] !== lineNo) arr.push(lineNo);
    }
  }
});

// Deduplicate overlapping 6-grams by keeping highest-count/earliest representative per line-signature
const rawRepeated = [...ngramMap.entries()]
  .filter(([, lines]) => lines.length >= 3)
  .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

const sigSeen = new Set();
const topRepeatedPhrases = [];
for (const [gram, lines] of rawRepeated) {
  const sig = lines.join(',');
  if (sigSeen.has(sig)) continue;
  // Also skip if a previously kept gram shares >= 4 chars and covers >= 80% of same lines
  const redundant = topRepeatedPhrases.some((prev) => {
    const sharedLines = lines.filter((l) => prev.lines.includes(l)).length;
    return sharedLines / lines.length >= 0.8 && (prev.gram.includes(gram.slice(0, 4)) || prev.gram.includes(gram.slice(2)));
  });
  if (redundant) continue;
  sigSeen.add(sig);
  topRepeatedPhrases.push({ gram, count: lines.length, lines });
  if (topRepeatedPhrases.length >= 20) break;
}

// Also scan generic cross-scene structural template families (episode-agnostic)
const templateFamilies = [
  { name: '[动作]加快了[…]的频率/节拍/速度', regex: /加快了[^，。；]{2,10}的(?:频率|节拍|速度|动作)/g },
  { name: '句首/半句[…]余韵里', regex: /(?:^|[，。；])[^\s，。；]{0,6}余韵里/g },
  { name: '双线并置舞台调度分号(A…；B则/也…)', regex: /；[^；。\n]{2,18}(?:则|也)/g }
];

const templateHits = templateFamilies.map((fam) => {
  const hits = [];
  cleanLines.forEach((text, idx) => {
    if (!text) return;
    const matches = text.match(fam.regex);
    if (matches) {
      matches.forEach((m) => hits.push({ lineNo: idx + 1, match: m }));
    }
  });
  return { family: fam.name, count: hits.length, hits };
}).filter((f) => f.count >= 2);

// ---------------------------------------------------------------------------
// 3. Compensation Preposition Overflow & Zero-Vacuum Detector
// ---------------------------------------------------------------------------
const fullBodyText = cleanLines.filter(Boolean).join('\n');
const totalCjk = countCjk(fullBodyText);

const watchWords = ['顺着', '隔着', '借着', '顺势', '指尖', '掌心', '温热', '轻轻', '紧绷', '微凉'];
const overflowStats = watchWords.map((w) => {
  const count = (fullBodyText.match(new RegExp(w, 'g')) || []).length;
  const per10k = Number(((count / totalCjk) * 10000).toFixed(2));
  return { word: w, count, per10k, warn: (w === '顺着' && per10k > 8.0) || per10k > 10.0 };
});

const everydayVacuumWords = ['似乎', '仿佛', '下意识', '不由得', '不禁', '也许', '或许', '竟然', '用力', '狠狠'];
const vacuumStats = everydayVacuumWords.map((w) => ({
  word: w,
  count: (fullBodyText.match(new RegExp(w, 'g')) || []).length
}));
const zeroVacuumCount = vacuumStats.filter((v) => v.count === 0).length;

// ---------------------------------------------------------------------------
// 4. Unanchored Determinate Reference Auditor (那[量词][修饰]的[名词]) & Pangu Linter
// ---------------------------------------------------------------------------
const unanchoredDeterminates = [];
const detRegex = /那([块张只件杯双顶条枚本份座把支])([\u4e00-\u9fff]{2,7})的([\u4e00-\u9fff]{2,5})/g;
const genericModifiers = new Set([
  '一模一样', '刚刚换下', '自己原本', '方才脱下', '刚才脱下', '脱在一旁', '搁在一旁', '放在一旁', '近在咫尺'
]);

cleanLines.forEach((text, idx) => {
  if (!text) return;
  const lineNo = idx + 1;
  // Only check narration or check full line, prioritizing narration
  let m;
  detRegex.lastIndex = 0;
  while ((m = detRegex.exec(text)) !== null) {
    const [fullPhrase, clf, modifier, noun] = m;
    if (genericModifiers.has(modifier)) continue;
    const priorText = cleanLines.slice(0, idx).join('\n');
    const nounSeenBefore = priorText.includes(noun.slice(-2));
    // Extract 2-char content bigrams from modifier (excluding pure structural chars)
    const modClean = modifier.replace(/[过着了的里上中下前后来去]/g, '');
    let modSeenBefore = modClean.length < 2;
    for (let k = 0; k <= modClean.length - 2; k++) {
      if (priorText.includes(modClean.slice(k, k + 2))) {
        modSeenBefore = true;
        break;
      }
    }
    if (!modSeenBefore || !nounSeenBefore) {
      unanchoredDeterminates.push({
        lineNo,
        phrase: fullPhrase,
        modifier,
        noun,
        nounSeenBefore,
        modSeenBefore
      });
    }
  }
});

// Typography & Pangu Spacing Linter
const panguSpaced = [];
const panguTight = [];
cleanLines.forEach((text, idx) => {
  if (!text || isSceneHeader(text)) return;
  const lineNo = idx + 1;
  const mSpaced = text.match(/[\u4e00-\u9fff]\s+[A-Za-z]+|[A-Za-z]+\s+[\u4e00-\u9fff]/g);
  const mTight = text.match(/[\u4e00-\u9fff][A-Za-z]{2,}|[A-Za-z]{2,}[\u4e00-\u9fff]/g);
  if (mSpaced) panguSpaced.push({ lineNo, samples: mSpaced });
  if (mTight) panguTight.push({ lineNo, samples: mTight });
});

const jpMidDot = (fullBodyText.match(/\u30fb/g) || []).length;
const cnMidDot = (fullBodyText.match(/\u00b7/g) || []).length;

const report = {
  targetFile: inputPath,
  totalCjk,
  grokRanges,
  sceneCount: sceneMetrics.length,
  sceneMetrics,
  intentionalCallbacks,
  topRepeatedPhrases,
  templateHits,
  overflowStats,
  vacuumStats,
  zeroVacuumWarning: zeroVacuumCount >= 8,
  unanchoredDeterminates,
  typography: {
    jpMidDot_u30fb: jpMidDot,
    cnMidDot_u00b7: cnMidDot,
    panguSpacedCount: panguSpaced.length,
    panguTightCount: panguTight.length,
    panguMixedWarning: panguSpaced.length > 0 && panguTight.length > 0,
    panguSpaced,
    panguTight
  }
};

if (jsonOutPath) {
  fs.mkdirSync(path.dirname(jsonOutPath), { recursive: true });
  fs.writeFileSync(jsonOutPath, JSON.stringify(report, null, 2), 'utf8');
}

// Console concise summary
console.log(`=== Episode Continuity & Seam Linter ===`);
console.log(`File: ${path.basename(inputPath)} | Total CJK: ${totalCjk} | Scenes: ${sceneMetrics.length} | GROK_SLOTs: ${grokRanges.length}`);
console.log(`\n[1] Scene Seam Alerts:`);
for (const sm of sceneMetrics.filter((s) => s.seamFlags.length > 0)) {
  console.log(`  - ${sm.id} (L${sm.startLine}) ${sm.title}: ${sm.seamFlags.join(' | ')}`);
}
console.log(`\n[2] Intentional Callbacks Auto-Masked (${intentionalCallbacks.length}):`);
for (const cb of intentionalCallbacks) {
  console.log(`  - L${cb.firstLine} -> L${cb.echoLine} (${cb.overlapPct}% overlap): ${cb.preview}`);
}
console.log(`\n[3] Template & Full-Name Prop Repetition Hits:`);
for (const th of templateHits) {
  console.log(`  - ${th.family}: ${th.count}x (L${th.hits.map((h) => h.lineNo).join(', L')})`);
}
console.log(`\n[4] Top Repeated 6-gram Narration Phrases (>=3x):`);
for (const rp of topRepeatedPhrases.slice(0, 10)) {
  console.log(`  - "${rp.gram}": ${rp.count}x (L${rp.lines.join(', L')})`);
}
console.log(`\n[5] Preposition Overflow & Zero-Vacuum:`);
for (const ov of overflowStats.filter((o) => o.warn || o.count >= 14)) {
  console.log(`  - "${ov.word}": ${ov.count}x (${ov.per10k}/10k CJK)${ov.warn ? ' [OVERFLOW WARN]' : ''}`);
}
console.log(`  - Everyday Zero-Vacuum: ${zeroVacuumCount}/${everydayVacuumWords.length} words at exact 0 (${vacuumStats.filter((v) => v.count === 0).map((v) => v.word).join('/')})`);
console.log(`\n[6] Unanchored Determinate References ("那[量词][前文未见修饰]的[名词]"):`);
for (const ud of unanchoredDeterminates) {
  console.log(`  - L${ud.lineNo}: "${ud.phrase}" (modifierSeenBefore=${ud.modSeenBefore}, nounSeenBefore=${ud.nounSeenBefore})`);
}
console.log(`\n[7] Typography & Pangu Spacing:`);
console.log(`  - Mid-dots: ・(\\u30fb)=${jpMidDot}, ·(\\u00b7)=${cnMidDot}`);
console.log(`  - CJK-ASCII Mixed Pangu Warning: ${report.typography.panguMixedWarning} (spaced lines=${panguSpaced.length}, tight lines=${panguTight.length})`);
for (const ps of panguSpaced) console.log(`    * Spaced L${ps.lineNo}: ${ps.samples.join(' / ')}`);
for (const pt of panguTight) console.log(`    * Tight  L${pt.lineNo}: ${pt.samples.join(' / ')}`);
