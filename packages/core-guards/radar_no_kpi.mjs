#!/usr/bin/env node
/**
 * PPL 3 Anti-Goodhart Read-Only Coordinate Radar (v2.3 · Zero Numeric KPI Output)
 *
 * Outputs ONLY line-number roadsigns for Step 6A (Table-Read Proofreader) & Step 6B (Continuity):
 *  - [WEILIANG_CLUSTER] (Feature Flag): '微凉' & '微+X' semi-classical clusters (incl. inside RENDER_SLOT / GROK_SLOT)
 *  - [COLON_STREAK]: 3+ consecutive dialogue turns preceded by '：'
 *  - [DEFAULT_CLICHE_PROP]: unverified LLM default scents/props ('雪松', '玫瑰木', '白檀', '琥珀木香')
 *  - [HARD_SCALE_LEAK]: non-subjective measurements ('毫米/厘米/寸/秒/角度/半步/两步/三步/漫长的几息')
 *    * Fixed v2.0: NO false positive on everyday '一度/二度/三度' or '片刻'!
 *  - [UNANCHORED_DET]: '那[量词][前文未见修饰]的[名词]' unanchored determinate reference (supports --seams; v2.1 truncates downstream seams!)
 *  - [REPEATED_6GRAM]: cross-clause 6-char CJK narration phrase repeated >= 3 lines (RPG prop spam)
 *  - [TYPOGRAPHY_PANGU]: mixed CJK-ASCII Pangu spacing or mixed mid-dots (・ vs ·)
 *  - [TEMPLATE_CLICHE]: structural cliché templates & classic net-novel cliché coordinates
 *  - Fixed v2.1: YAML frontmatter & multiline HTML comment state machine (no inline prose swallowing when sandwiched by comments).
 *
 * Strictly NEVER outputs sentence-length averages, PPL scores, percentages, or per-10k ratios!
 *
 * Usage:
 *   node radar_no_kpi.mjs <draft.md> [--seams <seams_readonly.md>] [--disable-weiliang-flag]
 *   node radar_no_kpi.mjs --self-test
 */
import fs from 'node:fs';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEIX_RE = /微[微凉顿红颤启松蹙扬怔湿汗滞热乱张]/g;
const SCALE_RE = /(?:[一二两三四五六七八九十\d]+(?:毫米|厘米|寸|秒钟?)|(?:\d+|[一二三四五六七八九]?十[一二三四五六七八九]?)度|(?:倾斜|偏了?|转了?|抬了?|弯了?)[一二三四五六七八九十\d]+度|半寸|半步|(?<![挪走退迈跨进移]了?)(?<![挪走退迈跨进移])两步|三步|漫长的几息)/g;
const DEFAULT_PROP_RE = /(?:雪松|玫瑰木|白檀|琥珀木香)/g;
const CLICHE_RE = /(?:加快了[^，。；]{2,10}的(?:频率|节拍|速度|动作)|(?:^|[，。；])[^\s，。；]{0,6}余韵里|指节泛白|浑身一僵|敛裾欠身|眼里有光|眼底闪过|漏跳[半一]拍)/g;
const DET_RE = /[这那]([块张只件杯双顶条枚本份座把支])([\u4e00-\u9fff]{2,7})的([\u4e00-\u9fff]{2,8})/g;
const GENERIC_MODIFIERS = new Set([
  '一模一样', '刚刚换下', '自己原本', '方才脱下', '刚才脱下', '脱在一旁', '搁在一旁', '放在一旁', '近在咫尺'
]);

const isSceneHeader = (s) => /^(?:###\s*)?(?:\*\*)?【[^】]+】(?:\*\*)?$/.test(s.trim());
const stripQuotes = (s) => s.replace(/“[^”]*”/g, '').replace(/『[^』]*』/g, '');

export function extractUpstreamSeams(seamsText = '') {
  if (!seamsText) return '';
  const downIdx = seamsText.search(/^#{1,4}\s*(?:【)?下游接缝/m);
  return downIdx === -1 ? seamsText : seamsText.slice(0, downIdx);
}

export function scanCoordinates(markdown, { enableWeiliang = true, seamsText = '' } = {}) {
  const rawLines = markdown.split(/\r?\n/);
  const roadsigns = [];
  const weixHits = [];
  let colonStreak = [];
  const upstreamSeams = extractUpstreamSeams(seamsText);

  let inYaml = rawLines[0]?.trim() === '---';
  let inHtmlComment = false;
  const cleanLines = rawLines.map((raw, i) => {
    if (i === 0 && inYaml) return '';
    if (inYaml) {
      if (raw.trim() === '---') inYaml = false;
      return '';
    }
    let s = raw;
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
    return s;
  });

  const ngramMap = new Map();
  const panguSpaced = [];
  const panguTight = [];
  const jpMidDotLines = [];
  const cnMidDotLines = [];

  cleanLines.forEach((clean, idx) => {
    const ln = idx + 1;
    if (!clean.trim()) return;
    const narrOnly = stripQuotes(clean);

    // 1. Weiliang / 微X
    if (enableWeiliang) {
      for (const m of narrOnly.matchAll(WEIX_RE)) {
        weixHits.push({ line: ln, token: m[0] });
      }
    }

    // 2. Hard scale measurements (zero false positive on 一度/片刻)
    for (const m of narrOnly.matchAll(SCALE_RE)) {
      roadsigns.push(`[HARD_SCALE_LEAK] L${ln}: 发现禁区刻度词「${m[0]}」`);
    }

    // 3. Default LLM cliché props
    for (const m of clean.matchAll(DEFAULT_PROP_RE)) {
      roadsigns.push(`[DEFAULT_CLICHE_PROP] L${ln}: 发现疑似模型默认套路词「${m[0]}」（若未建卡请标示核查）`);
    }

    // 4. Template & net-novel cliché coordinates
    for (const m of narrOnly.matchAll(CLICHE_RE)) {
      const hit = m[0].replace(/^[，。；]/, '');
      roadsigns.push(`[TEMPLATE_CLICHE] L${ln}: 套话/模板路标「${hit}」（非峰值或扎眼处建议改白话）`);
    }

    // 5. Colon streak
    if (/：[“"]|：\s*$/.test(clean)) {
      colonStreak.push(ln);
    } else if (!clean.trim().startsWith('“')) {
      if (colonStreak.length >= 3) {
        roadsigns.push(`[COLON_STREAK] L${colonStreak[0]}–L${colonStreak.at(-1)}: 连续冒号导语路标`);
      }
      colonStreak = [];
    }

    // 6. Unanchored determinate references (这/那[量词][修饰]的[名词], narration-only so spoken dialogue is exempt!)
    if (!isSceneHeader(clean) && !clean.trim().startsWith('>')) {
      DET_RE.lastIndex = 0;
      let dm;
      while ((dm = DET_RE.exec(narrOnly)) !== null) {
        const [fullPhrase, , modifier, rawNoun] = dm;
        if (GENERIC_MODIFIERS.has(modifier)) continue;
        const nounStem = rawNoun.replace(/[了着过在是正被把让给往向从已都也就却还又才仍别不没].*$/, '') || rawNoun;
        const displayPhrase = fullPhrase.slice(0, fullPhrase.length - rawNoun.length) + nounStem;
        const priorText = upstreamSeams + '\n' + cleanLines.slice(0, idx).join('\n');
        const fullNounExact = nounStem.length >= 4 && priorText.includes(nounStem);
        const nounSeen = nounStem.length >= 2 && priorText.includes(nounStem.slice(-2));
        const modClean = modifier.replace(/[过着了的里上中下前后来去]/g, '');
        let modSeen = modClean.length < 2;
        for (let k = 0; k <= modClean.length - 2; k++) {
          if (priorText.includes(modClean.slice(k, k + 2))) {
            modSeen = true;
            break;
          }
        }
        if (!fullNounExact && (!modSeen || !nounSeen)) {
          roadsigns.push(`[UNANCHORED_DET] L${ln}: 定指短语「${displayPhrase}」前文/上游接缝未见铺垫（供 6B D4 核查）`);
        }
      }
    }

    // 7. 6-gram narration repetition collector
    if (!isSceneHeader(clean) && !clean.trim().startsWith('#') && !clean.trim().startsWith('>')) {
      const clauses = narrOnly.split(/[，。！？；：—…（）()、“”『』\s]+/);
      for (const cl of clauses) {
        const pure = (cl.match(/[\u4e00-\u9fff]/g) || []).join('');
        for (let i = 0; i <= pure.length - 6; i++) {
          const gram = pure.slice(i, i + 6);
          if (!ngramMap.has(gram)) ngramMap.set(gram, []);
          const arr = ngramMap.get(gram);
          if (arr[arr.length - 1] !== ln) arr.push(ln);
        }
      }
    }

    // 8. Typography / Pangu spacing & mid-dots
    if (!isSceneHeader(clean) && !clean.trim().startsWith('#') && !clean.trim().startsWith('>')) {
      const mSpaced = clean.match(/[\u4e00-\u9fff]\s+[A-Za-z]+|[A-Za-z]+\s+[\u4e00-\u9fff]/g);
      const mTight = clean.match(/[\u4e00-\u9fff][A-Za-z]{2,}|[A-Za-z]{2,}[\u4e00-\u9fff]/g);
      if (mSpaced) panguSpaced.push(`L${ln}(${mSpaced[0]})`);
      if (mTight) panguTight.push(`L${ln}(${mTight[0]})`);
      if (clean.includes('\u30fb')) jpMidDotLines.push(`L${ln}`);
      if (clean.includes('\u00b7')) cnMidDotLines.push(`L${ln}`);
    }
  });

  if (colonStreak.length >= 3) {
    roadsigns.push(`[COLON_STREAK] L${colonStreak[0]}–L${colonStreak.at(-1)}: 连续冒号导语路标`);
  }

  // Emit Weiliang clusters
  if (enableWeiliang && weixHits.length >= 2) {
    const flaggedLines = new Set();
    for (let i = 0; i < weixHits.length; i++) {
      if (weixHits.length >= 3) flaggedLines.add(`L${weixHits[i].line}(${weixHits[i].token})`);
      else if (i > 0 && weixHits[i].line - weixHits[i - 1].line <= 15) {
        flaggedLines.add(`L${weixHits[i - 1].line}(${weixHits[i - 1].token})`);
        flaggedLines.add(`L${weixHits[i].line}(${weixHits[i].token})`);
      }
    }
    if (flaggedLines.size > 0) {
      roadsigns.push(`[WEILIANG_CLUSTER] 近距/同幕「微X」撞词坐标：${[...flaggedLines].join(', ')}`);
    }
  }

  // Emit deduplicated 6-gram repeats (>= 3 distinct lines)
  const rawRepeated = [...ngramMap.entries()]
    .filter(([, lines]) => lines.length >= 3)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const kept6 = [];
  const sigSeen = new Set();
  for (const [gram, lines] of rawRepeated) {
    const sig = lines.join(',');
    if (sigSeen.has(sig)) continue;
    const redundant = kept6.some(prev => {
      const shared = lines.filter(l => prev.lines.includes(l)).length;
      return shared / lines.length >= 0.8 && (prev.gram.includes(gram.slice(0, 4)) || prev.gram.includes(gram.slice(2)));
    });
    if (redundant) continue;
    sigSeen.add(sig);
    kept6.push({ gram, lines });
    roadsigns.push(`[REPEATED_6GRAM] 重复叙述短语「${gram}」出现于：${lines.map(l => 'L' + l).join(', ')}`);
    if (kept6.length >= 8) break;
  }

  // Emit typography inconsistencies (pure coordinates, zero counts/percentages)
  if (panguSpaced.length > 0 && panguTight.length > 0) {
    roadsigns.push(`[TYPOGRAPHY_PANGU] 中英盘古空格混用：加空格[${panguSpaced.slice(0, 4).join(', ')}] vs 无空格[${panguTight.slice(0, 4).join(', ')}]`);
  }
  if (jpMidDotLines.length > 0 && cnMidDotLines.length > 0) {
    roadsigns.push(`[TYPOGRAPHY_PANGU] 间隔号混用：日系「・」[${jpMidDotLines.slice(0, 4).join(', ')}] vs 中文「·」[${cnMidDotLines.slice(0, 4).join(', ')}]`);
  }

  return { roadsigns, weiliangRawHits: weixHits.length };
}

function runSelfTest() {
  // Test 1: No false positive on '一度' or '片刻'
  const cleanSample = [
    '她一度以为自己听错了，停顿片刻，转过身。',
    '风度翩翩的男人三度摆手。'
  ].join('\n');
  const rClean = scanCoordinates(cleanSample);
  assert.strictEqual(rClean.roadsigns.length, 0, `Expected 0 false alarms, got: ${rClean.roadsigns.join('; ')}`);

  // Test 2: Catches real scale, weiliang cluster, cliché prop, cliché template, unanchored det, 6-gram, pangu
  const noisySample = [
    '指尖触感微凉，她退开半步，头偏了四十五度。',
    '她拿起了那只暗红绒面的首饰盒，指节泛白。',
    '半透分腿厚丝袜贴在小腿上，玻璃杯外壁微凉，带着淡淡的雪松气息。',
    '半透分腿厚丝袜反着冷光，她刷着 Ins 动态。',
    '半透分腿厚丝袜滑落半截，她点开TikTok相机。'
  ].join('\n');
  const rNoisy = scanCoordinates(noisySample);
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[WEILIANG_CLUSTER]')));
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[HARD_SCALE_LEAK]') && s.includes('四十五度')));
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[DEFAULT_CLICHE_PROP]')));
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[UNANCHORED_DET]') && s.includes('暗红绒面')));
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[REPEATED_6GRAM]')));
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[TYPOGRAPHY_PANGU]')));
  assert.ok(rNoisy.roadsigns.some(s => s.includes('[TEMPLATE_CLICHE]') && s.includes('指节泛白')));
  assert.ok(!rNoisy.roadsigns.some(s => /\d+\.\d+%/.test(s)), 'Zero percentage KPI allowed!');

  // Test 3: --seams anchors upstream phrase cleanly, but NEVER lets downstream seam blind UNANCHORED_DET
  const combinedSeams = [
    '## 【上游接缝】',
    '茶几上原本摆着一只暗红绒面首饰盒。',
    '## 【下游接缝】',
    '大厅深处的古董落地钟沉沉敲响了，侍者推来一只雕花银制冰车。'
  ].join('\n');
  const rAnchored = scanCoordinates('她拿起了那只暗红绒面的首饰盒。', { seamsText: combinedSeams });
  assert.ok(!rAnchored.roadsigns.some(s => s.includes('[UNANCHORED_DET]')), 'Upstream seam should anchor cleanly');
  const rDownLeak = scanCoordinates('她提前看向那只雕花银制的冰车。', { seamsText: combinedSeams });
  assert.ok(rDownLeak.roadsigns.some(s => s.includes('[UNANCHORED_DET]') && s.includes('雕花银制')), 'Downstream seam must NOT blind UNANCHORED_DET!');

  // Test 4: Inline prose sandwiched by HTML comments is NOT swallowed + multiline comments + YAML frontmatter stripped cleanly
  const sandwichedSample = [
    '---',
    'title: "Mixed Pangu测试 File"',
    '---',
    '<!-- multi-line',
    '指节泛白 inside comment should be ignored',
    '-->',
    '<!-- [SLOT: A] -->她抬起手，指节泛白。<!-- [SLOT: B] -->'
  ].join('\n');
  const rSand = scanCoordinates(sandwichedSample);
  assert.ok(rSand.roadsigns.some(s => s.includes('[TEMPLATE_CLICHE]') && s.includes('L7')), 'Prose between two comments must NOT be swallowed (and line number stays L7)');
  assert.ok(!rSand.roadsigns.some(s => s.includes('L5')), 'Multiline HTML comment content must be stripped');
  assert.ok(!rSand.roadsigns.some(s => s.includes('[TYPOGRAPHY_PANGU]')), 'YAML frontmatter must NOT trigger Pangu warning');

  // Test 5 (Red-Team 778269a0 P0): 6-char compound noun must NOT truncate ('酒红丝绒西装' != '绒西') & supports '这'
  const suitSeams = '## 【上游接缝】\n> 男伴 Ryan 身穿酒红丝绒西装。\n';
  const rSuitOk = scanCoordinates('林岚扫了一圈，没看见那件显眼的酒红丝绒西装。', { seamsText: suitSeams });
  assert.ok(!rSuitOk.roadsigns.some(s => s.includes('[UNANCHORED_DET]')), 'Full 6-char upstream compound noun should anchor without truncation false-alarm');
  const rThisCatch = scanCoordinates('她端起这只雕花水晶的香槟高脚杯。', { seamsText: suitSeams });
  assert.ok(rThisCatch.roadsigns.some(s => s.includes('[UNANCHORED_DET]') && s.includes('这只雕花水晶的香槟高脚杯')), 'Must catch unanchored 这-determinative without truncating noun');

  // Test 6 (Red-Team 9d8073a0 P2-9): Dialogue exempt from UNANCHORED_DET, 微滞/微热 caught in WEIX_RE, natural 多挪了两步 exempt from SCALE_RE
  const rDlgExempt = scanCoordinates('“你那件硬邦邦的皮衣拉链别硌着我。”她又往里多挪了两步。');
  assert.strictEqual(rDlgExempt.roadsigns.length, 0, `Dialogue & colloquial 多挪了两步 must NOT false-alarm, got: ${rDlgExempt.roadsigns.join('; ')}`);
  const rWeiNew = scanCoordinates('她呼吸微滞，耳根微热，唇瓣微张。');
  assert.ok(rWeiNew.roadsigns.some(s => s.includes('[WEILIANG_CLUSTER]') && s.includes('微滞') && s.includes('微热')), 'Expanded WEIX_RE must catch 微滞/微热/微张!');

  console.log('[SELF-TEST PASS] radar_no_kpi v2.3 verified (6 suites: upstream-only seams, dialogue-exempt DET, expanded 微X, natural 两步 exemption).');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }

  const args = process.argv.slice(2);
  const target = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--seams');
  if (!target) {
    console.error('Usage: node radar_no_kpi.mjs <draft.md> [--seams <seams_readonly.md>] [--disable-weiliang-flag]');
    process.exit(2);
  }
  const seamsIdx = args.indexOf('--seams');
  const seamsText = seamsIdx !== -1 && args[seamsIdx + 1] ? fs.readFileSync(args[seamsIdx + 1], 'utf8') : '';
  const enableWeiliang = !args.includes('--disable-weiliang-flag');
  const out = scanCoordinates(fs.readFileSync(target, 'utf8'), { enableWeiliang, seamsText });
  if (out.roadsigns.length === 0) {
    console.log('[RADAR_CLEAN] 无高频撞词、禁区刻度或穿帮路标。');
  } else {
    out.roadsigns.forEach(s => console.log(s));
  }
}
