/**
 * lib/anti_leak_v3.mjs
 * Self-contained 5-layer anti-leakage firewall + 7-invariant audit gate for Danmaku Reader v3:
 *   - L1: Paratext, synopsis, watermark, act-number, end-marker & JP author-note stripping
 *   - L2: Blind Stream metadata removal (no denominators, no ending countdowns)
 *   - L3: Double-Blacklist Persona & System-Prompt Linter (spoiler words + attitude-caricature KPI words)
 *   - L4: Deterministic longest-first entity anonymizer for classic calibration texts
 *   - L5: 7-invariant deterministic Leakage & Zero-Performance Audit Gate
 */
import { countCjk, countNonWs, countLatinWords } from './ingest_v3.mjs';

const DIVIDER_RE = /^(?:(?:※\s*){2,}|(?:\*\s*){3,}|(?:-\s*){3,}|(?:=\s*){3,}|(?:◇\s*){2,}|(?:◆\s*){2,}|(?:～\s*){3,}|(?:—\s*){3,})$/;
const END_MARKER_RE = /^(?:[\(（【\[]?\s*(?:完|全书完|本章完|正文完|剧终|完结|END|THE END)\s*[\)）】\]]?\.?)$/i;
const CAMERA_META_RE = /^(?:\*\*【(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.|DISSOLVE TO:)】\*\*|(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.|DISSOLVE TO:))$/i;
const ACT_HEADING_RE = /^(?:#{1,4}\s*)?(?:Act\s*\d+[A-Z]?|第[一二三四五六七八九十百千0-9]+[幕节部]|幕\s*\d+|序幕|尾声)(?:\s*[（(][^）)]{1,24}[）)])?\s*$/i;
const CHAPTER_HEADER_RE = /^(?:#{1,4}\s*)?(?:第[零一二三四五六七八九十百千0-9]+[卷部]\s+)?(?:第[零一二三四五六七八九十百千0-9]+[章节话回]|第[零一二三四五六七八九十百千0-9]+[卷部]\s+\d+\s+.+)(?:\s+.*)?$/;
const CN_NUMERAL_SECTION_RE = /^(?:##\s*)?[一二三四五六七八九十]+$/;
const DIEGETIC_TIME_JUMP_RE = /^(?:[一二三四五六七八九十百千万0-9两半几多]+[天日周月年世纪小时分钟]+(?:后|以后|之后|前|以前)|次日(?:清晨|早上|上午|中午|下午|傍晚|夜晚)?|第二天(?:清晨|早上|上午|中午|下午|傍晚|夜晚)?|几天后|数月后|半年后|数年后|多年以后|[\(（]一个[^\)）]{1,18}[\)）])$/;
const INTERNAL_SLUG_RE = /^\*\*【((?:INT|EXT|EST|I\/E)\.?\s*[^】]+)】\*\*$/i;
const PLAIN_BRACKET_ANCHOR_RE = /^【([^】]{4,52})】$/;
const EN_SLUG_RE = /^(?:\d+[A-Z]?\s+)?(?:INT\.?|EXT\.?|EST\.?|INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?)(?:\s+|[-—:])/i;

const JP_EPISODE_HEADER_RE = /^第[一二三四五六七八九十百千0-9０-９]+話(?:\s*「[^」]{1,40}」|\s+.{1,40})?$/;
const JP_AUTHOR_NOTE_RE = new RegExp([
  '(?:毎日(?:複数話)?投稿(?:予定|します|中)?|初回[、,]?続けて投稿します|次回(?:の)?更新(?:は|予定)|明日(?:の)?更新(?:は|予定)|更新(?:予定|スケジュール|のお知らせ|しました)|投稿(?:予定|スケジュール|のお知らせ)|連載(?:開始|再開)(?:します|のお知らせ))',
  '(?:(?:ブックマーク|ブクマ|お気に入り|評価|いいね|ポイント|感想|レビュー|応援|フォロー|☆|★).{0,18}(?:ありがとう|感謝|お願い|励み|嬉しい|うれしい|よろしく)|誤字(?:脱字)?報告)',
  '(?:(?:書籍化|コミカライズ|単行本|電子書籍)(?:決定|のお知らせ|発売)|^(?:[※＊*【\\[＜<]\\s*)?(?:R-?18|Ｒ-?１８|残酷な描写あり|性描写あり|成人向け|前書き|後書き|あとがき|作者(?:より|コメント|ノート)|お知らせ)(?:[】\\]＞>：:\\s]|$))',
  '(?:(?:初めまして|始めまして|はじめまして)(?:の方)?[、,\\s].{0,24}(?:よろしく|ありがとう|ご覧|お読み)|これからも.{0,20}(?:本作|作品|物語|連載|応援|お付き合い|ご愛読))'
].join('|'));

const BIO_STAT_LINE_RE = /^(?:身高|体重|生日|出生日期|年龄|血型|星座|三围|职业|身份|所属|喜好|讨厌|特长|声优|配音|CV|身長|誕生日|年齢|血液型|スリーサイズ)[：:]\s*\S.{0,28}$/i;
const BIO_HEADER_LINE_RE = /^(?:人物档案|角色档案|角色介绍|人物简介|角色资料|出场人物|登場人物|キャラクター紹介)$/;

function isJapaneseDialogueLine(line) {
  const t = String(line || '').trim();
  if (!t) return false;
  if (/^[「『“"（(]/.test(t)) return true;
  if (/[」』]\s*(?:と|って|――|——|…)/.test(t)) return true;
  return false;
}

export function isJapaneseAuthorNote(line) {
  const t = String(line || '').trim();
  if (!t || t.length > 140) return false;
  if (isJapaneseDialogueLine(t)) return false;
  return JP_AUTHOR_NOTE_RE.test(t);
}

const SPOILER_PATTERNS = [
  { code: 'GENRE_SPOILER_DYSTOPIA', re: /反乌托邦|赛博朋克|克苏鲁|末世|密室杀人|叙述性诡计/ },
  { code: 'PLOT_SPOILER_TWIST', re: /伏笔回收|大反转|有没有真反转|猜出凶手|揭晓真相/ },
  { code: 'AI_PRIMING_BIAS', re: /AI味|塑料味|人工智能写的|机器生成|谁写的|抓出AI|AI生成|AIっぽい/i },
  { code: 'STRUCTURE_LEAK_COUNTDOWN', re: /一共[几\d]+[段幕章批]|最后一[部分幕章]|第\s*\d+\s*\/\s*\d+|全\s*\d+\s*話/ }
];

// Hard block against task-performative / demand-characteristic attitude adjectives that caused v2 collapse
const ATTITUDE_CARICATURE_PATTERNS = [
  { code: 'ATTITUDE_TOXIC_VETERAN', re: /眼光很?毒|毒舌|刻薄|不好糊弄|严厉|苛刻|挑剔|暴躁|找茬|专门挑刺|辛口|厳しく批評|アラ探し|目が肥え/ },
  { code: 'KPI_DEMAND_PRESSURE', re: /不用给任何人面子|必须找[出到].{0,6}[槽刺病]|水字数|毫不留情|容赦なく|遠慮せず|手加減なし/ }
];

function isDialogueLine(line, isEnglish = false) {
  const t = line.trim();
  if (!t) return false;
  if (isEnglish) {
    return /^[A-Z0-9][A-Z0-9 .'\-()]+\n/.test(t) || /^["“]/.test(t);
  }
  return /^[“"「『—]/.test(t);
}

function normalizeSluglineToDiegetic(slugInner) {
  return slugInner.replace(/^(?:INT\.?|EXT\.?|EST\.?|I\/E\.?)\s*/i, '').trim();
}

export function cleanNarrativeToUnits(rawText, options = {}) {
  const {
    keepChapterTitles = false,
    stripSluglines = false,
    isEnglishScreenplay = false,
    sourceTitleHints = []
  } = options;

  let text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = text.replace(/^---\n[\s\S]*?\n---\n*/, '');
  text = text.replace(/^\s*<!--[\s\S]*?-->\s*$/gm, '');
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  const strippedMeta = [];
  const rawLines = text.split('\n');

  let storyStarted = false;
  let inSynopsisBlock = false;
  let inMetaBlockquote = false;
  let pendingHardBreak = false;
  let pendingBreakReason = null;

  const rawEntries = isEnglishScreenplay
    ? text.split(/\n{2,}/).map(b => b.trim()).filter(Boolean)
    : rawLines;

  const units = [];
  let pCounter = 0;

  for (let i = 0; i < rawEntries.length; i++) {
    const raw = rawEntries[i];
    const line = isEnglishScreenplay ? raw : raw.trim();

    if (!line) {
      if (inMetaBlockquote) inMetaBlockquote = false;
      continue;
    }

    if (/^\[\/?MODEL_INSTRUCTION/.test(line)) {
      strippedMeta.push({ kind: 'model_instruction', text: line.slice(0, 60) });
      continue;
    }

    if (!storyStarted && line.startsWith('>')) {
      inMetaBlockquote = true;
      strippedMeta.push({ kind: 'meta_blockquote', text: line.slice(0, 60) });
      continue;
    }

    if (/知轩藏书|精校小说|https?:\/\/|www\.|\.zip\b|本书由.*整理/i.test(line) && line.length <= 120) {
      strippedMeta.push({ kind: 'watermark', text: line.slice(0, 60) });
      continue;
    }

    if (!storyStarted && /^内容简介[：:]?$/.test(line)) {
      inSynopsisBlock = true;
      strippedMeta.push({ kind: 'synopsis_header', text: line });
      continue;
    }

    if (!storyStarted && /^(?:作者|原著|译者|译本|出处|来源|书名|副标题)[：:]/.test(line)) {
      strippedMeta.push({ kind: 'paratext_kv', text: line.slice(0, 60) });
      continue;
    }

    if (END_MARKER_RE.test(line)) {
      strippedMeta.push({ kind: 'end_marker', text: line });
      continue;
    }

    if (CAMERA_META_RE.test(line)) {
      strippedMeta.push({ kind: 'camera_meta', text: line });
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = 'camera_transition';
      }
      continue;
    }

    if (DIVIDER_RE.test(line)) {
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = 'explicit_divider';
      } else {
        strippedMeta.push({ kind: 'leading_divider', text: line.slice(0, 30) });
      }
      continue;
    }

    if (/^#\s+/.test(line)) {
      strippedMeta.push({ kind: 'h1_title', text: line });
      continue;
    }

    if (ACT_HEADING_RE.test(line)) {
      strippedMeta.push({ kind: 'act_heading', text: line });
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = 'act_boundary';
      }
      continue;
    }

    if (CN_NUMERAL_SECTION_RE.test(line)) {
      strippedMeta.push({ kind: 'section_numeral', text: line });
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = 'section_boundary';
      }
      continue;
    }

    if (CHAPTER_HEADER_RE.test(line) && line.length <= 60) {
      inSynopsisBlock = false;
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = 'chapter_boundary';
      }
      if (!keepChapterTitles) {
        strippedMeta.push({ kind: 'chapter_title', text: line });
        continue;
      }
    }

    if (inSynopsisBlock) {
      strippedMeta.push({ kind: 'synopsis_body', text: line.slice(0, 60) });
      continue;
    }

    if (!storyStarted && i <= 6 && !isEnglishScreenplay && !INTERNAL_SLUG_RE.test(line) && !PLAIN_BRACKET_ANCHOR_RE.test(line) && !JP_EPISODE_HEADER_RE.test(line) && !DIEGETIC_TIME_JUMP_RE.test(line)) {
      const hasExplicitBookBrackets = /^《[^》]{1,40}》/.test(line);
      let looksLikeCorroboratedBareTitle = false;
      if (!hasExplicitBookBrackets && line.length <= 20 && !/[。！？…”"」』，,：:]/.test(line)) {
        const matchesHint = sourceTitleHints.some(h => h && h.length >= 2 && (line === h || line.includes(h) || h.includes(line)));
        let followedByMetaOrHeader = false;
        let seenNonEmpty = 0;
        for (let k = i + 1; k < rawEntries.length && seenNonEmpty < 4; k++) {
          const nxt = rawEntries[k].trim();
          if (!nxt) continue;
          seenNonEmpty++;
          if (
            CHAPTER_HEADER_RE.test(nxt) ||
            JP_EPISODE_HEADER_RE.test(nxt) ||
            ACT_HEADING_RE.test(nxt) ||
            DIVIDER_RE.test(nxt) ||
            /^内容简介[：:]?$/.test(nxt) ||
            /^(?:作者|原著|译者|译本|出处|来源|书名|副标题)[：:]/.test(nxt)
          ) {
            followedByMetaOrHeader = true;
            break;
          }
        }
        looksLikeCorroboratedBareTitle = matchesHint || followedByMetaOrHeader;
      }
      if (hasExplicitBookBrackets || looksLikeCorroboratedBareTitle) {
        strippedMeta.push({ kind: 'top_title', text: line });
        continue;
      }
    }

    const internalSlug = line.match(INTERNAL_SLUG_RE);
    const plainBracketAnchor = !internalSlug ? line.match(PLAIN_BRACKET_ANCHOR_RE) : null;
    if (internalSlug || plainBracketAnchor) {
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = pendingBreakReason || 'scene_slugline';
      }
      if (stripSluglines) {
        strippedMeta.push({ kind: 'stripped_slugline', text: line.slice(0, 60) });
        continue;
      }
      const diegeticText = internalSlug
        ? normalizeSluglineToDiegetic(internalSlug[1])
        : plainBracketAnchor[1].trim();
      storyStarted = true;
      pCounter++;
      units.push({
        id: `[P${String(pCounter).padStart(2, '0')}]`,
        index: pCounter,
        text: `【${diegeticText}】`,
        nonWs: countNonWs(diegeticText),
        cjk: countCjk(diegeticText),
        words: countLatinWords(diegeticText),
        isDialogue: false,
        isSceneAnchor: true,
        endsWithColon: false,
        endsWithQuestion: false,
        isHardBreakBefore: pendingHardBreak,
        hardBreakReason: pendingBreakReason
      });
      pendingHardBreak = false;
      pendingBreakReason = null;
      continue;
    }

    if (isEnglishScreenplay && EN_SLUG_RE.test(line)) {
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = 'screenplay_slugline';
      }
      if (stripSluglines) {
        strippedMeta.push({ kind: 'stripped_en_slugline', text: line.slice(0, 60) });
        continue;
      }
      storyStarted = true;
      pCounter++;
      units.push({
        id: `[P${String(pCounter).padStart(2, '0')}]`,
        index: pCounter,
        text: line,
        nonWs: countNonWs(line),
        cjk: 0,
        words: countLatinWords(line),
        isDialogue: false,
        isSceneAnchor: true,
        endsWithColon: false,
        endsWithQuestion: false,
        isHardBreakBefore: pendingHardBreak,
        hardBreakReason: pendingBreakReason
      });
      pendingHardBreak = false;
      pendingBreakReason = null;
      continue;
    }

    const isShortDiegeticAfterBreak = (
      pendingHardBreak &&
      line.length <= 18 &&
      !/[。！？…”"」』]/.test(line)
    );
    const isExplicitTimeJump = DIEGETIC_TIME_JUMP_RE.test(line);

    if (isExplicitTimeJump || isShortDiegeticAfterBreak) {
      if (storyStarted) {
        pendingHardBreak = true;
        pendingBreakReason = pendingBreakReason || 'diegetic_time_jump';
      }
      if (sourceTitleHints.some(h => h && line.includes(h))) {
        strippedMeta.push({ kind: 'spoiler_sub_anchor', text: line });
        continue;
      }
      storyStarted = true;
      pCounter++;
      units.push({
        id: `[P${String(pCounter).padStart(2, '0')}]`,
        index: pCounter,
        text: line,
        nonWs: countNonWs(line),
        cjk: countCjk(line),
        words: countLatinWords(line),
        isDialogue: false,
        isSceneAnchor: true,
        endsWithColon: false,
        endsWithQuestion: false,
        isHardBreakBefore: pendingHardBreak,
        hardBreakReason: pendingBreakReason
      });
      pendingHardBreak = false;
      pendingBreakReason = null;
      continue;
    }

    storyStarted = true;
    pCounter++;
    const cleanText = line.replace(/\s+$/g, '');
    units.push({
      id: `[P${String(pCounter).padStart(2, '0')}]`,
      index: pCounter,
      text: cleanText,
      nonWs: countNonWs(cleanText),
      cjk: countCjk(cleanText),
      words: countLatinWords(cleanText),
      isDialogue: isDialogueLine(cleanText, isEnglishScreenplay),
      isSceneAnchor: false,
      endsWithColon: /[：:]\s*$/.test(cleanText),
      endsWithQuestion: /[？?][”"」』）)]*\s*$/.test(cleanText),
      isHardBreakBefore: pendingHardBreak,
      hardBreakReason: pendingBreakReason
    });
    pendingHardBreak = false;
    pendingBreakReason = null;
  }

  // Strip trailing character profile / bio appendix sheets (e.g. light-novel back-matter cards: Name / 身高：... / 生日：... / blurb)
  while (units.length >= 3) {
    const searchStart = Math.max(0, units.length - 12);
    const statIndices = [];
    for (let idx = searchStart; idx < units.length; idx++) {
      const u = units[idx];
      if (!u.isDialogue && !u.isSceneAnchor && BIO_STAT_LINE_RE.test(u.text)) {
        statIndices.push(idx);
      }
    }
    if (statIndices.length < 2) break;

    const firstStat = statIndices[0];
    const lastStat = statIndices[statIndices.length - 1];
    const trailingAfterStats = units.slice(lastStat + 1);
    const spanUnits = units.slice(firstStat, lastStat + 1);
    const hasDialogueInCard = [...spanUnits, ...trailingAfterStats].some(
      u => u.isDialogue || /[「」『』“”]/.test(u.text)
    );
    if (lastStat - firstStat > 8 || trailingAfterStats.length > 3 || hasDialogueInCard) break;

    let cardStart = firstStat;
    if (cardStart > 0) {
      const prev = units[cardStart - 1];
      if (
        !prev.isDialogue &&
        !prev.isSceneAnchor &&
        prev.text.length <= 16 &&
        !/[。！？…\.!\?，,「」『』“”]/.test(prev.text)
      ) {
        cardStart--;
      }
    }
    if (cardStart > 0 && BIO_HEADER_LINE_RE.test(units[cardStart - 1].text)) {
      cardStart--;
    }

    const removed = units.splice(cardStart);
    for (const r of removed) {
      strippedMeta.push({ kind: 'character_bio_card', text: r.text.slice(0, 60) });
    }
  }

  return { units, strippedMeta };
}

/**
 * Extended cleaner supporting Japanese Syosetsu episode boundaries and author-note stripping.
 */
export function cleanNarrativeToUnitsV3(rawText, options = {}) {
  const { keepChapterTitles = false, lang = 'zh' } = options;
  let preText = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const extraStripped = [];

  if (lang === 'ja') {
    const filteredLines = [];
    for (const line of preText.split('\n')) {
      const t = line.trim();
      if (t && isJapaneseAuthorNote(t)) {
        extraStripped.push({ kind: 'jp_author_note', text: t.slice(0, 60) });
        continue;
      }
      filteredLines.push(line);
    }
    preText = filteredLines.join('\n');
  }

  const base = cleanNarrativeToUnits(preText, options);

  if (lang === 'ja') {
    const outUnits = [];
    let pendingHard = false;
    let pendingReason = null;
    for (const u of base.units) {
      if (JP_EPISODE_HEADER_RE.test(u.text)) {
        if (keepChapterTitles) {
          outUnits.push({
            ...u,
            isSceneAnchor: true,
            isHardBreakBefore: outUnits.length > 0,
            hardBreakReason: outUnits.length > 0 ? 'chapter_boundary' : null
          });
          pendingHard = false;
          pendingReason = null;
        } else {
          extraStripped.push({ kind: 'jp_episode_header', text: u.text.slice(0, 60) });
          if (outUnits.length > 0) {
            pendingHard = true;
            pendingReason = 'chapter_boundary';
          }
        }
        continue;
      }
      if (pendingHard) {
        outUnits.push({ ...u, isHardBreakBefore: true, hardBreakReason: pendingReason });
        pendingHard = false;
        pendingReason = null;
      } else {
        outUnits.push(u);
      }
    }
    const padWidth = outUnits.length >= 100 ? 3 : 2;
    const reindexed = outUnits.map((u, idx) => ({
      ...u,
      index: idx + 1,
      id: `[P${String(idx + 1).padStart(padWidth, '0')}]`
    }));
    return {
      ...base,
      units: reindexed,
      strippedMeta: [...base.strippedMeta, ...extraStripped]
    };
  }

  return base;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function applyEntityMask(units, maskSpec) {
  if (!maskSpec || !Array.isArray(maskSpec.replacements) || maskSpec.replacements.length === 0) {
    return { maskedUnits: units, audit: null };
  }

  const ordered = [...maskSpec.replacements]
    .filter(r => r && r.from && r.to)
    .sort((a, b) => b.from.length - a.from.length);

  const perEntityCounts = {};
  for (const r of ordered) perEntityCounts[r.from] = 0;

  const altPattern = new RegExp(ordered.map(r => escapeRegExp(r.from)).join('|'), 'g');
  const lookup = new Map(ordered.map(r => [r.from, r.to]));

  let totalReplacements = 0;
  const maskedUnits = units.map(u => {
    const newText = u.text.replace(altPattern, (match) => {
      perEntityCounts[match] = (perEntityCounts[match] || 0) + 1;
      totalReplacements++;
      return lookup.get(match);
    });
    return {
      ...u,
      text: newText,
      nonWs: countNonWs(newText),
      cjk: countCjk(newText),
      words: countLatinWords(newText)
    };
  });

  const allMasked = maskedUnits.map(u => u.text).join('\n');
  const checkTerms = [
    ...ordered.map(r => r.from),
    ...(maskSpec.forbiddenResiduals || [])
  ];
  const residuals = [];
  for (const term of new Set(checkTerms)) {
    const intentional = ordered.some(r => r.to.includes(term));
    if (intentional) continue;
    const count = allMasked.split(term).length - 1;
    if (count > 0) residuals.push({ term, count });
  }

  return {
    maskedUnits,
    audit: {
      maskId: maskSpec.id || 'custom_mask',
      sourceWork: maskSpec.sourceWork || '',
      totalReplacements,
      perEntityCounts,
      residuals
    }
  };
}

export function lintPersonaProfilesV3(profilesDb) {
  const profiles = profilesDb?.profiles || profilesDb || {};
  const violations = [];
  for (const [id, p] of Object.entries(profiles)) {
    const text = String(p?.personaPrompt || '');
    for (const rule of [...SPOILER_PATTERNS, ...ATTITUDE_CARICATURE_PATTERNS]) {
      const m = text.match(rule.re);
      if (m) {
        violations.push({ personaId: id, code: rule.code, matched: m[0] });
      }
    }
  }
  return { pass: violations.length === 0, violations };
}

export function lintSystemPromptV3(systemPrompt) {
  const text = String(systemPrompt || '');
  const violations = [];
  for (const rule of [...SPOILER_PATTERNS, ...ATTITUDE_CARICATURE_PATTERNS]) {
    const m = text.match(rule.re);
    if (m) {
      violations.push({ scope: 'systemPrompt', code: rule.code, matched: m[0] });
    }
  }
  return { pass: violations.length === 0, violations };
}

export function runAntiLeakGateV3(compiledStream, context = {}) {
  const {
    sourceFileName = '',
    forbiddenTitleStrings = [],
    hardMaxLimit = 2800,
    isEnglishScreenplay = false,
    maskAudit = null,
    personaLint = null
  } = context;

  const frames = compiledStream.frames || [];
  const allUserContent = frames.map(f => f.userText).join('\n');
  const checks = [];

  // 1. NO_SOURCE_FILENAME_OR_TITLE
  const baseStem = sourceFileName
    .replace(/\.[^.]+$/, '')
    .replace(/^\[[^\]]+\]/, '')
    .replace(/[《》]/g, '')
    .trim();
  const titleCheckList = [...new Set([
    ...forbiddenTitleStrings,
    ...(baseStem.length >= 2 && !/^(?:第一章|第二章|第三章|第四章|第五章|第六章|第七章|第八章|第九章|第十章|Sample_B)$/i.test(baseStem) ? [baseStem] : [])
  ])].filter(Boolean);

  const leakedTitles = [];
  const systemText = compiledStream.systemPrompt || '';
  for (const t of titleCheckList) {
    const isCjkShortTitle = /[\u4e00-\u9fff\u3040-\u30ff]/.test(t) && t.length >= 2;
    if (maskAudit || t.length >= 4 || isCjkShortTitle || /^《/.test(t)) {
      if (allUserContent.includes(t) || systemText.includes(t)) leakedTitles.push(t);
    }
  }
  checks.push({
    id: 'NO_SOURCE_FILENAME_OR_TITLE',
    pass: leakedTitles.length === 0,
    detail: leakedTitles.length ? `Leaked: ${leakedTitles.join(', ')}` : 'clean'
  });

  // 2. NO_PROGRESS_OR_END_SPOILER
  // Separate protocol/wrapper surfaces (strict) from narrative body (explicit structural/end markers only,
  // so normal character dialogue mentioning "短篇小说" / "最后一部分" is never falsely blocked).
  const wrapperProgressRe = /(?:第\s*\d+\s*\/\s*\d+|最后一部分|共\s*\d+\s*[段批幕章話话]|短篇小说|长篇小说|全\s*\d+\s*[話话])/i;
  const bodyInlineSpoilerRe = /(?:第\s*\d+\s*\/\s*\d+\s*部分|\(完\)|（完）|【完】|\[完\]|全书完|本章完|正文完)/i;
  const bodyStandaloneSpoilerRe = /^(?:THE END\.?|END\.?|全\s*\d+\s*[話话]|最后一部分|共\s*\d+\s*[段批幕章話话])$/i;
  const progressHits = [];

  for (const f of frames) {
    const hasPureBlock = typeof f.pureNarrativeBlock === 'string' && f.pureNarrativeBlock.length > 0;
    let wrapperText = '';
    let bodyText = '';
    if (hasPureBlock) {
      wrapperText = String(f.userText || '').replace(f.pureNarrativeBlock, '');
      bodyText = f.pureNarrativeBlock;
    } else {
      const lines = String(f.userText || '').split(/\r?\n/);
      wrapperText = lines.filter(l => !/^\s*\[P\d{1,4}\]/.test(l)).join('\n');
      bodyText = lines.filter(l => /^\s*\[P\d{1,4}\]/.test(l)).join('\n') || String(f.userText || '');
    }

    const wm = wrapperText.match(wrapperProgressRe);
    if (wm) progressHits.push(`${f.frameId}(wrapper):${wm[0]}`);

    const bm = bodyText.match(bodyInlineSpoilerRe);
    if (bm) {
      progressHits.push(`${f.frameId}:${bm[0]}`);
    } else {
      for (const rawLine of bodyText.split(/\r?\n/)) {
        const strippedPid = rawLine.replace(/^\s*\[P\d{1,4}\]\s*/, '').trim();
        if (strippedPid && bodyStandaloneSpoilerRe.test(strippedPid)) {
          progressHits.push(`${f.frameId}:${strippedPid}`);
          break;
        }
      }
    }
  }
  const sysProgressHit = systemText.match(wrapperProgressRe);
  if (sysProgressHit) progressHits.push(`system:${sysProgressHit[0]}`);
  const primacyHit = (compiledStream.primacyForkTemplate?.userText || '').match(wrapperProgressRe);
  if (primacyHit) progressHits.push(`primacyFork:${primacyHit[0]}`);
  const memProbeHit = (compiledStream.memorizationProbeTemplate?.userText || '').match(wrapperProgressRe);
  if (memProbeHit) progressHits.push(`memProbe:${memProbeHit[0]}`);
  checks.push({
    id: 'NO_PROGRESS_OR_END_SPOILER',
    pass: progressHits.length === 0,
    detail: progressHits.length ? `Hits: ${progressHits.join(', ')}` : 'clean'
  });

  // 3. NO_PIPELINE_META_TAGS
  const metaRe = /(?:<!--|RENDERED_GROK|\[\/?MODEL_INSTRUCTION|##\s*Act\s*\d|序幕（Prologue）|第[一二三四五六七八九十0-9]+幕（Act\s*\d|\*\*【(?:FADE IN:|FADE OUT\.|CUT TO:)】\*\*|知轩藏书|内容简介[：:])/i;
  const metaHits = [];
  for (const f of frames) {
    const m = f.userText.match(metaRe);
    if (m) metaHits.push(`${f.frameId}:${m[0]}`);
  }
  checks.push({
    id: 'NO_PIPELINE_META_TAGS',
    pass: metaHits.length === 0,
    detail: metaHits.length ? `Hits: ${metaHits.join(', ')}` : 'clean'
  });

  // 4. MONOTONIC_CONTIGUOUS_PIDS
  let expectedPid = 1;
  let pidError = null;
  for (const f of frames) {
    for (const pid of f.unitIndices || []) {
      if (pid !== expectedPid) {
        pidError = `Expected P${expectedPid}, got P${pid} in ${f.frameId}`;
        break;
      }
      expectedPid++;
    }
    if (pidError) break;
  }
  checks.push({
    id: 'MONOTONIC_CONTIGUOUS_PIDS',
    pass: !pidError && expectedPid > 1,
    detail: pidError || `contiguous P01..P${String(expectedPid - 1).padStart(2, '0')}`
  });

  // 5. VIEWPORT_RADIUS_BOUND
  const oversizedMulti = [];
  let oversizedSingleCount = 0;
  for (const f of frames) {
    const size = isEnglishScreenplay ? f.words : f.nonWs;
    if (size > hardMaxLimit) {
      if (f.oversizedSinglePara) {
        oversizedSingleCount++;
      } else {
        oversizedMulti.push(`${f.frameId}(${size}>${hardMaxLimit}, paras=${f.paraCount})`);
      }
    }
  }
  checks.push({
    id: 'VIEWPORT_RADIUS_BOUND',
    pass: oversizedMulti.length === 0,
    detail: oversizedMulti.length
      ? `Exceeded: ${oversizedMulti.join(', ')}`
      : `within hardMax=${hardMaxLimit}${oversizedSingleCount ? ` (${oversizedSingleCount} intact single-para exceptions)` : ''}`
  });

  // 6. ZERO_MASK_RESIDUAL_AND_CLEAN_PERSONA
  const residualCount = maskAudit ? (maskAudit.residuals?.length || 0) : 0;
  const personaFails = personaLint ? (personaLint.violations?.length || 0) : 0;
  checks.push({
    id: 'ZERO_MASK_RESIDUAL_AND_CLEAN_PERSONA',
    pass: residualCount === 0 && personaFails === 0,
    detail: residualCount || personaFails
      ? `maskResiduals=${residualCount}, personaViolations=${personaFails}`
      : (maskAudit ? `masked ${maskAudit.totalReplacements} hits, 0 residuals` : 'unmasked mode, persona clean')
  });

  // 7. ZERO_ATTITUDE_CARICATURE_IN_SYSTEM_PROMPT
  const sysLint = lintSystemPromptV3(compiledStream.systemPrompt || '');
  checks.push({
    id: 'ZERO_ATTITUDE_CARICATURE_IN_SYSTEM_PROMPT',
    pass: sysLint.pass,
    detail: sysLint.pass
      ? 'clean (zero attitude-caricature or demand-KPI triggers)'
      : `Violations: ${sysLint.violations.map(v => `${v.code}:${v.matched}`).join(', ')}`
  });

  return {
    pass: checks.every(c => c.pass),
    passedCount: checks.filter(c => c.pass).length,
    totalChecks: checks.length,
    checks
  };
}
