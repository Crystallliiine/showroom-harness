/**
 * lib/chunker_v3.mjs
 * Self-contained Event-Unit Viewport Chunker (Danmaku v3):
 *   - Aligns default viewport with human 1.5-2.5 min Event Model (CN 1,400-2,350/2,800; JP 1,850-3,850/4,200)
 *   - Built-in Hearst (1994) lightweight CJK 2-gram / EN lexical TextTiling cohesion valleys
 *   - Retains `balanced` (520 nonWs) preset strictly for ablation comparison
 *   - Adds MATCH_CUT_DASH_LOCK: forbids cutting immediately before a paragraph starting with "——" or "—"
 *   - Disables mid-read `probePulse` interruptions by default in `event_unit` (Fox, Ericsson & Best 2011)
 */

const CN_STOP_BIGRAMS = new Set([
  '的是', '了一', '一个', '我们', '你们', '他们', '她们', '自己', '什么', '没有',
  '这个', '那个', '已经', '就是', '还是', '但是', '不过', '因为', '所以', '如果',
  '然后', '这样', '那样', '知道', '觉得', '看着', '说道', '起来', '下来', '出来',
  '进去', '时候', '东西', '事情', '有些', '有点', '一样', '一直', '只是', '其实',
  '似乎', '好像', '仿佛', '大概', '应该', '可以', '不能', '不会', '不是'
]);

const JP_STOP_TOKENS = new Set([
  'ている', 'ていた', 'ていて', 'ており', 'てきた', 'ていく', 'てみる', 'ておく', 'てある',
  'しまった', 'しまって', 'しまう', 'だった', 'だろう', 'でした', 'ました', 'ません', 'ながら',
  'けれど', 'けれども', 'しかし', 'そして', 'だから', 'それで', 'それに', 'それから', 'ところ',
  'ように', 'ような', 'という', 'として', 'について', 'にとって', 'ばかり', 'くらい', 'ぐらい',
  'けれど', 'らしい', 'みたい', 'わたし', 'あなた', 'かのじょ', 'けれど', 'しかし', 'やはり',
  'けれど', 'けれど', 'これ', 'それ', 'あれ', 'どれ', 'ここ', 'そこ', 'あそこ', 'どこ',
  'こと', 'もの', 'ため', 'よう', 'ほう', 'まま', 'はず', 'わけ', 'ので', 'のに', 'から',
  'まで', 'だけ', 'ほど', 'など', 'ない', 'ある', 'いる', 'する', 'なる', 'れる', 'られる',
  'せる', 'させる', 'てい', 'てし', 'なかっ', 'ません', 'です', 'ます', 'だっ'
]);

const EN_STOP_WORDS = new Set([
  'that', 'this', 'with', 'from', 'they', 'them', 'their', 'there', 'here', 'what',
  'when', 'where', 'which', 'while', 'about', 'would', 'could', 'should', 'have',
  'been', 'were', 'into', 'onto', 'over', 'under', 'then', 'than', 'just', 'like',
  'your', 'youre', 'dont', 'cant', 'wont', 'back', 'down', 'around', 'through'
]);

export function extractLexicalSet(text, isEnglish = false, lang = 'zh') {
  const set = new Set();
  const s = String(text || '');
  if (isEnglish) {
    const words = s.toLowerCase().match(/[a-z]{4,}/g) || [];
    for (const w of words) {
      if (!EN_STOP_WORDS.has(w)) set.add(w);
    }
    return set;
  }

  const isJapanese = lang === 'ja' || /[\u3040-\u309f]/.test(s);
  if (isJapanese) {
    // Kanji runs: retain single-kanji content words plus compounds & bigrams
    const kanjiRuns = s.match(/[\u4e00-\u9fff]+/g) || [];
    for (const run of kanjiRuns) {
      if (run.length === 1) {
        set.add(run);
      } else {
        if (run.length <= 4) set.add(run);
        for (let i = 0; i < run.length - 1; i++) {
          set.add(run.slice(i, i + 2));
        }
      }
    }
    // Katakana runs: preserve full names/loanwords
    const kataRuns = s.match(/[\u30a0-\u30ffー]{2,}/g) || [];
    for (const kr of kataRuns) {
      set.add(kr);
    }
    // Hiragana runs >= 3 chars: capture content stems while filtering particles/auxiliaries
    const hiraRuns = s.match(/[\u3040-\u309f]{3,}/g) || [];
    for (const hr of hiraRuns) {
      if (hr.length <= 6 && !JP_STOP_TOKENS.has(hr)) {
        set.add(hr);
      } else if (hr.length > 6) {
        for (let i = 0; i <= hr.length - 3; i += 2) {
          const tri = hr.slice(i, i + 3);
          if (!JP_STOP_TOKENS.has(tri)) set.add(tri);
        }
      }
    }
    return set;
  }

  const runs = s.match(/[\u4e00-\u9fff\u30a0-\u30ff]{2,}/g) || [];
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i++) {
      const bg = run.slice(i, i + 2);
      if (!CN_STOP_BIGRAMS.has(bg)) set.add(bg);
    }
  }
  return set;
}

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) {
    if (big.has(item)) inter++;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

export function computeTextTilingDepths(units, isEnglish = false, windowRadius = 2, lang = 'zh') {
  const n = units.length;
  const sims = new Array(n).fill(0);
  const unitLex = units.map(u => extractLexicalSet(u.text, isEnglish, lang));

  for (let i = 0; i < n - 1; i++) {
    const leftSet = new Set();
    const rightSet = new Set();
    for (let l = Math.max(0, i - windowRadius + 1); l <= i; l++) {
      for (const tok of unitLex[l]) leftSet.add(tok);
    }
    for (let r = i + 1; r <= Math.min(n - 1, i + windowRadius); r++) {
      for (const tok of unitLex[r]) rightSet.add(tok);
    }
    sims[i] = jaccard(leftSet, rightSet);
  }

  const smooth = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) {
    let sum = sims[i] * 2;
    let w = 2;
    if (i > 0) { sum += sims[i - 1]; w += 1; }
    if (i < n - 2) { sum += sims[i + 1]; w += 1; }
    smooth[i] = sum / w;
  }

  const depths = new Array(n).fill(0);
  let maxDepth = 0;
  for (let i = 0; i < n - 1; i++) {
    let leftPeak = smooth[i];
    for (let l = i - 1; l >= Math.max(0, i - 3); l--) {
      if (smooth[l] >= leftPeak) leftPeak = smooth[l];
      else break;
    }
    let rightPeak = smooth[i];
    for (let r = i + 1; r <= Math.min(n - 2, i + 3); r++) {
      if (smooth[r] >= rightPeak) rightPeak = smooth[r];
      else break;
    }
    const d = Math.max(0, (leftPeak - smooth[i]) + (rightPeak - smooth[i]));
    depths[i] = d;
    if (d > maxDepth) maxDepth = d;
  }

  if (maxDepth <= 1e-6) return depths;
  return depths.map(d => Math.round((d / maxDepth) * 1000) / 1000);
}

const SOFT_TRANSITION_CN_RE = /^(?:第二天|次日|回到|几天后|过了|转眼|傍晚|清晨|夜里|深夜|午后|黄昏|天亮|到了|走出|推开|离开|与此同时|另一边|这时|此时|忽然|突然|终于|不久|后来|那天|隔天|周末|礼拜[一二三四五六日天]|星期[一二三四五六日天]|翌朝|翌日|それから|数日後|半年後|三年前|一方|その夜|その時|やがて|そして翌日|こうして|その日の|しばらくして)/;
const SOFT_TRANSITION_EN_RE = /^(?:LATER|MEANWHILE|SUDDENLY|MOMENTS LATER|THE NEXT DAY|BACK IN|OUTSIDE|INSIDE)/i;
const POST_DIALOGUE_ATTR_CN_RE = /^(?:.{0,30}(?:这么说|这样说|如此说|说完|回话|回道|说道|问道|答道|笑道|叹道|低声说|开口说|说着|说完后|说完之后|的口气|的语气|接着说|补了一句)|(?:と|そう)(?:言っ|呟|囁|叫|尋ね|答え|笑っ|微笑|頷|首を))/;

function hasMidSentenceOrUnclosedQuote(u, isEnglish) {
  if (!u || u.isSceneAnchor) return false;
  const t = String(u.text || '').trim();
  if (!t) return false;
  const openDouble = (t.match(/“/g) || []).length;
  const closeDouble = (t.match(/”/g) || []).length;
  const openCorner = (t.match(/「/g) || []).length;
  const closeCorner = (t.match(/」/g) || []).length;
  if (openDouble > closeDouble || openCorner > closeCorner) return true;
  if (/[，,、；;—\-]\s*$/.test(t)) return true;
  if (!isEnglish && u.nonWs > 14 && !/[。！？…\.!\?][”"」』）)\]]*\s*$/.test(t)) {
    return true;
  }
  return false;
}

export function isMatchCutDashStart(nextUnit) {
  if (!nextUnit || nextUnit.isSceneAnchor) return false;
  const t = String(nextUnit.text || '').trim();
  // Match-cut / continuation em-dash opening (e.g. "——尾椎骨墩在了水泥地上。"), NOT quoted dialogue (e.g. "——“你好”")
  return /^—{1,2}(?!—|\s*[“"「『])/.test(t);
}

export const CHUNKER_PRESETS_V3 = {
  // Primary v3 default: aligned to human ~1.5-2.5 min event window (zero mid-read probePulse)
  event_unit: {
    mode: 'event_unit',
    metric: 'nonWs',
    softMin: 1400,
    target: 1900,
    softMax: 2350,
    hardMax: 2800,
    tinyTailMax: 420,
    pulseEvery: Infinity,
    pulseHardBreakMin: Infinity,
    respectHardBreakMin: 350
  },
  // Japanese event-unit preset (~1.5x char count for kana density; preserves ~3000-3800 char webnovel episodes intact)
  event_unit_jp: {
    mode: 'event_unit_jp',
    metric: 'nonWs',
    softMin: 1850,
    target: 2800,
    softMax: 3850,
    hardMax: 4200,
    tinyTailMax: 650,
    pulseEvery: Infinity,
    pulseHardBreakMin: Infinity,
    respectHardBreakMin: 600
  },
  event_unit_en: {
    mode: 'event_unit_en',
    metric: 'words',
    softMin: 420,
    target: 580,
    softMax: 750,
    hardMax: 950,
    tinyTailMax: 140,
    pulseEvery: Infinity,
    pulseHardBreakMin: Infinity,
    respectHardBreakMin: 120
  },
  // Legacy v2 balanced preset kept ONLY for Step 0 Arm 1 single-variable ablation
  balanced: {
    mode: 'balanced',
    metric: 'nonWs',
    softMin: 360,
    target: 520,
    softMax: 700,
    hardMax: 880,
    tinyTailMax: 160,
    pulseEvery: 1500,
    pulseHardBreakMin: 600,
    respectHardBreakMin: 1
  }
};

function unitSize(u, metric) {
  return metric === 'words' ? (u.words || 0) : (u.nonWs || 0);
}

function buildChunkObject(chunkIndex, slice, cutMeta, isEnglish) {
  const first = slice[0];
  const last = slice[slice.length - 1];
  const nonWs = slice.reduce((a, u) => a + u.nonWs, 0);
  const cjk = slice.reduce((a, u) => a + u.cjk, 0);
  const words = slice.reduce((a, u) => a + u.words, 0);
  const formattedText = slice.map(u => `${u.id} ${u.text}`).join('\n\n');

  return {
    chunkIndex,
    frameId: `E${String(chunkIndex).padStart(2, '0')}`,
    startPid: first.id,
    endPid: last.id,
    unitIndices: slice.map(u => u.index),
    paraCount: slice.length,
    nonWs,
    cjk,
    words,
    primarySize: isEnglish ? words : nonWs,
    hasHardBreakStart: Boolean(first.isHardBreakBefore),
    hardBreakReason: first.hardBreakReason || null,
    oversizedSinglePara: Boolean(cutMeta.oversizedSinglePara),
    cutReason: cutMeta.cutReason,
    cutScore: cutMeta.cutScore ?? null,
    locksTriggered: cutMeta.locksTriggered || [],
    probePulse: false,
    formattedText,
    units: slice
  };
}

export function chunkNarrativeUnitsV3(units, options = {}) {
  const isEnglish = Boolean(options.isEnglishScreenplay);
  const presetName = options.preset || (isEnglish ? 'event_unit_en' : 'event_unit');
  const lang = options.lang || (presetName === 'event_unit_jp' ? 'ja' : 'zh');
  const basePreset = CHUNKER_PRESETS_V3[presetName] || CHUNKER_PRESETS_V3.event_unit;
  const cfg = { ...basePreset, ...options };
  const {
    metric, softMin, target, softMax, hardMax, tinyTailMax,
    pulseEvery, pulseHardBreakMin, respectHardBreakMin = 1
  } = cfg;

  if (!Array.isArray(units) || units.length === 0) {
    return { chunks: [], stats: { totalChunks: 0, totalUnits: 0 }, config: cfg };
  }

  const depths = computeTextTilingDepths(units, isEnglish, 2, lang);
  const rawChunks = [];
  let cursor = 0;

  while (cursor < units.length) {
    const first = units[cursor];
    const firstSize = unitSize(first, metric);

    if (firstSize >= hardMax) {
      rawChunks.push({
        slice: [first],
        meta: {
          oversizedSinglePara: true,
          cutReason: 'oversized_single_para_intact',
          locksTriggered: ['PARAGRAPH_INTEGRITY_LOCK']
        }
      });
      cursor++;
      continue;
    }

    let hardBreakIdx = -1;
    let maxReachIdx = cursor;
    let cum = 0;
    let onlySceneAnchorsSoFar = true;

    for (let j = cursor; j < units.length; j++) {
      const u = units[j];
      const uSz = unitSize(u, metric);

      // In event_unit mode, honor structural act/chapter breaks cleanly, but avoid degenerating
      // fast-cut intra-chapter scenes into v2 micro-frames when the next scene fits within softMax.
      const hasEnoughBodyForHardCut = cum >= respectHardBreakMin;
      if (j > cursor && u.isHardBreakBefore && !onlySceneAnchorsSoFar && hasEnoughBodyForHardCut) {
        const isStructuralMajor = ['act_boundary', 'chapter_boundary'].includes(u.hardBreakReason);
        const fastCutThreshold = Math.min(softMin, isEnglish ? 300 : 900);
        if (presetName === 'balanced' || isStructuralMajor || cum >= fastCutThreshold) {
          hardBreakIdx = j - 1;
          break;
        }
        // Peek ahead at next scene span: if combining exceeds softMax, cut cleanly at this boundary;
        // otherwise keep accumulating so fast-cut scenes merge into one cohesive event-unit window.
        let nextSceneSize = 0;
        for (let k = j; k < units.length; k++) {
          if (k > j && units[k].isHardBreakBefore) break;
          nextSceneSize += unitSize(units[k], metric);
          if (cum + nextSceneSize > softMax) break;
        }
        if (cum + nextSceneSize > softMax) {
          hardBreakIdx = j - 1;
          break;
        }
      }

      if (j > cursor && cum + uSz > hardMax) {
        break;
      }

      cum += uSz;
      maxReachIdx = j;
      if (!u.isSceneAnchor) onlySceneAnchorsSoFar = false;
    }

    // Reached end of stream within hardMax
    if (maxReachIdx === units.length - 1 && hardBreakIdx === -1) {
      rawChunks.push({
        slice: units.slice(cursor, maxReachIdx + 1),
        meta: { cutReason: 'end_of_stream', locksTriggered: [] }
      });
      cursor = maxReachIdx + 1;
      break;
    }

    // Hit Hard Scene Break within softMax
    if (hardBreakIdx !== -1 && hardBreakIdx === maxReachIdx) {
      const totalSpanSize = units.slice(cursor, hardBreakIdx + 1).reduce((a, u) => a + unitSize(u, metric), 0);
      if (totalSpanSize <= softMax) {
        rawChunks.push({
          slice: units.slice(cursor, hardBreakIdx + 1),
          meta: {
            cutReason: `hard_scene_break:${units[hardBreakIdx + 1]?.hardBreakReason || 'divider'}`,
            locksTriggered: []
          }
        });
        cursor = hardBreakIdx + 1;
        continue;
      }
    }

    // Score candidate cuts in [cursor, maxReachIdx]
    const candidates = [];
    const locksObserved = new Set();
    let runSize = 0;
    const sigma = Math.max(120, (softMax - softMin) * 0.5);

    for (let j = cursor; j <= maxReachIdx; j++) {
      const u = units[j];
      runSize += unitSize(u, metric);
      const next = units[j + 1];
      const isBeforeHardBreak = Boolean(next && next.isHardBreakBefore);

      let veto = false;
      if (u.endsWithColon && !isBeforeHardBreak && next) {
        locksObserved.add('COLON_LEADIN_LOCK');
        veto = true;
      }
      if (u.isSceneAnchor && !isBeforeHardBreak && next) {
        locksObserved.add('SCENE_ANCHOR_ORPHAN_LOCK');
        veto = true;
      }
      if (!isBeforeHardBreak && next && hasMidSentenceOrUnclosedQuote(u, isEnglish)) {
        locksObserved.add('MID_SENTENCE_CONTINUATION_LOCK');
        veto = true;
      }
      if (!isBeforeHardBreak && next && isMatchCutDashStart(next)) {
        locksObserved.add('MATCH_CUT_DASH_LOCK');
        veto = true;
      }

      let score = 0;
      let primaryTag = 'event_target';

      score += 2.2 * Math.exp(-Math.pow((runSize - target) / sigma, 2));

      if (runSize < softMin && !isBeforeHardBreak) {
        score -= 4.5 * ((softMin - runSize) / softMin);
      }
      if (runSize > softMax) {
        score -= 2.4 * ((runSize - softMax) / Math.max(1, hardMax - softMax));
      }

      if (isBeforeHardBreak) {
        score += 6.0;
        primaryTag = `hard_scene_break:${next.hardBreakReason || 'divider'}`;
      } else if (next) {
        const isPostDialogueAttr = !isEnglish && u.isDialogue && !next.isDialogue && POST_DIALOGUE_ATTR_CN_RE.test(next.text);
        const isLoneQuoteAfterNarration = !isEnglish && u.isDialogue && !next.isDialogue && j > cursor && !units[j - 1].isDialogue && unitSize(u, metric) <= 32;

        if (isPostDialogueAttr || isLoneQuoteAfterNarration) {
          locksObserved.add('DIALOGUE_ATTRIBUTION_LOCK');
          score -= 5.5;
        } else if (u.isDialogue && !next.isDialogue) {
          score += 2.6;
          primaryTag = 'dialogue_turn_close';
        } else if (!u.isDialogue && next.isDialogue) {
          score += 2.3;
          primaryTag = 'narration_to_dialogue';
        }

        if (u.isDialogue && u.endsWithQuestion && next.isDialogue) {
          locksObserved.add('QA_PAIR_LOCK');
          score -= 6.0;
        } else if (u.isDialogue && next.isDialogue) {
          const shortPingPong = unitSize(u, metric) <= 60 && unitSize(next, metric) <= 60;
          score -= shortPingPong ? 3.2 : 1.5;
        }

        const transRe = isEnglish ? SOFT_TRANSITION_EN_RE : SOFT_TRANSITION_CN_RE;
        if (transRe.test(next.text)) {
          score += 2.8;
          if (primaryTag === 'event_target') primaryTag = 'soft_time_space_shift';
        }

        const valley = depths[j] || 0;
        if (valley > 0) {
          score += 2.5 * valley;
          if (valley >= 0.65 && primaryTag === 'event_target') primaryTag = 'texttiling_valley';
        }
      }

      candidates.push({ j, runSize, score, veto, primaryTag });
    }

    const eligible = candidates.filter(c => !c.veto && c.runSize >= softMin);
    let chosen;
    if (eligible.length > 0) {
      chosen = eligible.reduce((best, c) => (c.score > best.score ? c : best), eligible[0]);
    } else {
      const nonVeto = candidates.filter(c => !c.veto);
      if (nonVeto.length > 0) {
        chosen = nonVeto.reduce((best, c) => (c.score > best.score ? c : best), nonVeto[0]);
      } else {
        chosen = candidates[candidates.length - 1];
      }
    }

    rawChunks.push({
      slice: units.slice(cursor, chosen.j + 1),
      meta: {
        cutReason: chosen.primaryTag,
        cutScore: Math.round(chosen.score * 100) / 100,
        locksTriggered: [...locksObserved]
      }
    });
    cursor = chosen.j + 1;
  }

  // Merge tiny non-scene trailing orphan into previous chunk if within hardMax
  if (rawChunks.length >= 2) {
    const last = rawChunks[rawChunks.length - 1];
    const prev = rawChunks[rawChunks.length - 2];
    const lastSize = last.slice.reduce((a, u) => a + unitSize(u, metric), 0);
    const prevSize = prev.slice.reduce((a, u) => a + unitSize(u, metric), 0);
    const startsNewScene = Boolean(last.slice[0]?.isHardBreakBefore);
    if (!startsNewScene && !prev.meta.oversizedSinglePara && lastSize <= tinyTailMax && prevSize + lastSize <= hardMax) {
      prev.slice = [...prev.slice, ...last.slice];
      prev.meta.cutReason = `${prev.meta.cutReason}+merged_tiny_tail`;
      rawChunks.pop();
    }
  }

  const chunks = rawChunks.map((rc, idx) => buildChunkObject(idx + 1, rc.slice, rc.meta, isEnglish));

  // Optional probePulse ONLY if finite pulseEvery (e.g. legacy balanced preset for Arm 1 ablation)
  if (Number.isFinite(pulseEvery)) {
    let sinceLastPulse = 0;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const next = chunks[i + 1];
      sinceLastPulse += c.primarySize;
      const isBeforeHardBreak = Boolean(next && next.hasHardBreakStart);
      const isLast = i === chunks.length - 1;
      if (!isLast && ((isBeforeHardBreak && sinceLastPulse >= pulseHardBreakMin) || sinceLastPulse >= pulseEvery)) {
        c.probePulse = true;
        sinceLastPulse = 0;
      } else if (isLast && sinceLastPulse >= pulseEvery) {
        c.probePulse = true;
        sinceLastPulse = 0;
      }
    }
  }

  const sizes = chunks.map(c => c.primarySize).sort((a, b) => a - b);
  const avgSize = chunks.length ? Math.round(sizes.reduce((a, b) => a + b, 0) / chunks.length) : 0;
  const p50 = sizes.length ? sizes[Math.floor(sizes.length * 0.5)] : 0;
  const p95 = sizes.length ? sizes[Math.floor(sizes.length * 0.95)] : 0;

  return {
    chunks,
    config: cfg,
    stats: {
      preset: presetName,
      totalUnits: units.length,
      totalChunks: chunks.length,
      metric,
      avgSize,
      minSize: sizes[0] || 0,
      p50Size: p50,
      p95Size: p95,
      maxSize: sizes[sizes.length - 1] || 0,
      pulseCount: chunks.filter(c => c.probePulse).length,
      oversizedSingleParaCount: chunks.filter(c => c.oversizedSinglePara).length,
      hardBreakCutCount: chunks.filter(c => String(c.cutReason).startsWith('hard_scene_break')).length,
      matchCutLocks: chunks.filter(c => (c.locksTriggered || []).includes('MATCH_CUT_DASH_LOCK')).length
    }
  };
}
