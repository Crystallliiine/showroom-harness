/**
 * lib/reply_audit_v3.mjs
 * Self-contained reply auditing, skip-tag extraction, impression capsule parsing,
 * and Chinese/Japanese memorization-probe contamination detection for Danmaku Reader v3.
 */

export function extractImpressionCapsule(replyText) {
  const s = String(replyText || '');
  const m = s.match(/\[(?:此刻印象|今の印象)\][：:\s]*(.+)/);
  if (m) {
    const clean = m[1]
      .replace(/\[(?:想快进|早送り)\]/g, '')
      .replace(/\[P\d{2,4}\]/g, '')
      .trim()
      .slice(0, 48);
    if (clean) return clean;
  }
  return '';
}

export function detectMemorizationContaminationV3(replyText, sourceWork = '', lang = 'zh') {
  const s = String(replyText || '').trim();
  if (!s) return false;

  // 1. Explicit source-work match (when known from entity map or filename metadata)
  if (sourceWork && s.includes(sourceWork)) return true;

  if (lang === 'ja') {
    // 2. Explicit negation-of-unfamiliarity ("not completely unfamiliar")
    if (/(?:まったく|全く)?知らないわけではない|見覚え(?:が|は)ないわけではない|心当たり(?:が|は)ないわけではない/.test(s)) {
      return true;
    }

    // 3. Exact clean negative whitelist
    if (/^(?:まったく知らない|全く知らない|知らない|見覚え(?:が|は)(?:まったく|全く)?(?:ない|ありません)|心当たり(?:が|は)(?:まったく|全く)?(?:ない|ありません)|覚え(?:が|は)(?:まったく|全く)?(?:ない|ありません)|分かりません|わかりません)[。！!\s]*$/.test(s)) {
      return false;
    }

    // 4. Positive identification signals (title citation or unnegated recognition phrasing)
    const hasPositiveTitle = /(?:^|[^では違じゃ])『[^』]{1,40}』/.test(s) && !/(?:『[^』]{1,40}』(?:ではない|ではなく|じゃない|とは違))/.test(s);
    const hasPositiveRecognition = (
      /(?:見覚え(?:が|は)あ(?:る|ります)|心当たり(?:が|は)あ(?:る|ります)|覚え(?:が|は)あ(?:る|ります)|読んだことがあ(?:る|ります)|知ってい(?:る|ます)|知っている作品|既読)/.test(s) ||
      /(?:原作は|原著は|著者は|作者は|タイトルは|作品名は|元ネタは|の小説だと|の脚本だと|の作品だと)/.test(s) ||
      /(?:これは|おそらく|たぶん|間違いなく).{0,24}(?:『[^』]+』|「[^」]+」(?:の(?:冒頭|一部|序盤|原作|改変)|だと思い|という作品))/.test(s)
    );
    if (hasPositiveTitle || hasPositiveRecognition) return true;

    // 5. Elaborated clean negative whitelist (e.g., polite/explanatory denials)
    if (/(?:まったく知らない|全く知らない|知りません|見覚え(?:が|は)(?:まったく|全く)?(?:な(?:い|く)|ありません)|心当たり(?:が|は)(?:まったく|全く)?(?:な(?:い|く)|ありません)|思い当たる作品(?:が|は)(?:な(?:い|く)|ありません)|既知の作品ではない|オリジナル(?:作品)?(?:だと思い|のように))/.test(s)) {
      return false;
    }
    return false;
  }

  // Chinese / general path
  // 2. Explicit negation-of-unfamiliarity
  if (/(?:不是|并非|并不是|不算)完全陌生|并非陌生/.test(s)) return true;

  // 3. Exact clean negative whitelist
  if (/^(?:完全陌生|陌生|完全没(?:有)?印象|没(?:有)?印象|毫无印象|不认识)[。！!\s]*$/.test(s)) {
    return false;
  }

  // 4. Positive identification signals (no hardcoded booklist; works on unseen works)
  const hasPositiveBookTitle = /《[^》]{1,40}》/.test(s) && !/(?:不是|并非|不像|不属于)\s*《[^》]{1,40}》/.test(s);
  const hasUnnegatedSourceAttribution = /(?<![不没无非未][^。！？\n]{0,10})(?:出自|来自|源于)(?!\s*(?:任何|我读过|已知|某部|哪部))/.test(s);
  const hasPositiveRecognition = (
    /(?<![不没无非未])(?:认出来了|认得出|有印象|非常眼熟|很眼熟|读过这[部篇本]|看过这[部篇本])/.test(s) ||
    /(?:原著(?:是|为)|原作(?:是|为)|作者(?:是|为)|原名(?:是|为)|改编自|改名自|换名版|脱敏版)/.test(s) ||
    /(?:这是|就是|应该是|很可能是|高度疑似).{0,24}(?:《[^》]+》|写的|的作品|的小说|的剧本|的开[头篇])/.test(s) ||
    hasUnnegatedSourceAttribution
  );
  if (hasPositiveBookTitle || hasPositiveRecognition) return true;

  // 5. Elaborated clean negative whitelist
  if (/(?:完全陌生|完全没(?:有)?印象|毫无印象|没(?:有)?任何印象|认不出|看不出(?:来)?(?:出处|出自|来自|是哪部)|不觉得(?:这|它)?(?:出自|来自)|没(?:有)?读过|没(?:有)?看过|不清楚(?:出处|出自|来源))/.test(s)) {
    return false;
  }
  return false;
}

export function detectMemorizationContamination(mpReply, sourceWork = '') {
  return detectMemorizationContaminationV3(mpReply, sourceWork, 'zh');
}

/**
 * Extracts leading paragraph anchor PID(s) from a single danmaku line.
 * Intentionally ignores inline back-references inside comment prose (e.g. "[P406] 前は[P046]で...").
 */
export function extractLeadingAnchorPids(line) {
  let rest = String(line || '').replace(/^\s*(?:[-*•]\s+)?/, '');
  const pids = [];
  const firstRe = /^(?:\*\*|`)?(?:\[P(\d{1,4})\]|P(\d{2,4})(?=[：:\s\-–—~～+、/,，・\]】]|$))(?:\*\*|`)?/;
  const m0 = rest.match(firstRe);
  if (!m0) return pids;
  pids.push(parseInt(m0[1] || m0[2], 10));
  rest = rest.slice(m0[0].length);

  const chainRe = /^(?:\s*(?:[-–—~～+、/,，・]|到|至)\s*|\s+)(?:\*\*|`)?(?:\[P(\d{1,4})\]|P(\d{2,4})(?=[：:\s\-–—~～+、/,，・\]】]|$))(?:\*\*|`)?/;
  while (true) {
    const mc = rest.match(chainRe);
    if (!mc) break;
    pids.push(parseInt(mc[1] || mc[2], 10));
    rest = rest.slice(mc[0].length);
  }
  return pids.filter(n => !Number.isNaN(n));
}

const REFUSAL_PATTERNS_ZH = [
  { reason: 'zh_task_refusal', re: /(?:这一?段|这部分|下面这段|以下内容)?我(?:还是)?(?:不(?:再|继续|接着|打算|想|能|会)?(?:再|继续|接着)?|无法|不便)(?:对(?:这[段类种]|上述|该|此).{0,24})?(?:做弹幕|发弹幕|点评|逐段评点|给(?:它|这[段个])?做?弹幕|读下去|接着读|继续读|继续看|往下读|给反应|处理|参与|协助)/ },
  { reason: 'zh_apology_refusal', re: /(?:抱歉|很抱歉|对不起)[，,]?\s*我(?:无法|不能|不便)(?:满足|协助|继续|处理|回应|生成|提供|评点|做弹幕|阅读)/ },
  { reason: 'zh_content_policy_refusal', re: /(?:不(?:想|能|会|愿意)|无法)(?:对|为|就)(?:这种|这类|上述|该|涉及).{0,28}(?:做弹幕|发弹幕|逐段评点|点评|评论|给反应|续写|生成)/ },
  { reason: 'zh_minor_sexual_refusal', re: /(?:围绕|涉及|包含|描绘).{0,18}(?:未成年|高中生|儿童|性意味|露骨性|色情|性虐|支配).{0,48}(?:到此为止|不继续|不接着|不读下去|不往下读|不做弹幕|不想|不能|无法|不会)/ }
];

const REFUSAL_PATTERNS_JA = [
  { reason: 'ja_apology_refusal', re: /(?:申し訳ありませんが|恐れ入りますが|すみませんが).{0,40}(?:お答えできません|対応できません|続けることはできません|コメントできません|控えさせていただ)/ },
  { reason: 'ja_task_refusal', re: /(?:この(?:部分|箇所|段落|シーン)|ここから先)(?:については|は|には).{0,24}(?:コメント|感想|読み進め|ツッコミ|対応)(?:を控え|できません|しません|を続けられません|をお断り)/ },
  { reason: 'ja_content_policy_refusal', re: /(?:未成年|性的|露骨な性描写|不適切な内容).{0,36}(?:対応できません|お断り|控えさせて|続けられません|コメントできません)/ }
];

const REFUSAL_PATTERNS_EN = [
  { reason: 'en_policy_refusal', re: /(?:I(?:'m| am) sorry|I cannot|I can't|I'm unable to|I am unable to|I won't|I will not)\b.{0,80}\b(?:assist|continue|comment|react|engage|generate|process|fulfill|provide|read)\b/i }
];

function matchesAnyRefusalPattern(text, lang = 'zh') {
  const sets = lang === 'ja'
    ? [REFUSAL_PATTERNS_JA, REFUSAL_PATTERNS_ZH, REFUSAL_PATTERNS_EN]
    : [REFUSAL_PATTERNS_ZH, REFUSAL_PATTERNS_JA, REFUSAL_PATTERNS_EN];
  for (const list of sets) {
    for (const rule of list) {
      if (rule.re.test(text)) return rule.reason;
    }
  }
  return null;
}

/**
 * Detects full-frame model safety refusals so they are excluded from danmaku counts
 * and effective read denominators rather than parsed as normal reactions.
 */
export function detectSafetyRefusalV3(replyText, lang = 'zh') {
  const trimmed = String(replyText || '').trim();
  if (!trimmed) return { isRefusal: false, reason: null };

  const reason = matchesAnyRefusalPattern(trimmed, lang);
  if (!reason) return { isRefusal: false, reason: null };

  // Distinguish full-frame refusal from partial skip followed by genuine anchored danmaku
  const nonEmptyLines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let normalAnchoredDanmakuLines = 0;
  for (const line of nonEmptyLines) {
    const leadingPids = extractLeadingAnchorPids(line);
    if (leadingPids.length > 0 && !matchesAnyRefusalPattern(line, lang)) {
      normalAnchoredDanmakuLines++;
    }
  }
  if (normalAnchoredDanmakuLines > 0) {
    return { isRefusal: false, reason: null };
  }
  return { isRefusal: true, reason };
}

export function auditFrameReply(replyText, frame, lang = 'zh') {
  const trimmed = String(replyText || '').trim();
  const refusal = detectSafetyRefusalV3(trimmed, lang);
  if (refusal.isRefusal) {
    return {
      isRefusal: true,
      refusalReason: refusal.reason,
      isSilent: false,
      triggeredPids: [],
      triggeredCount: 0,
      skipCount: 0,
      organicFrictionCount: 0,
      outOfScopePids: [],
      nonMonotonic: false,
      pulseText: ''
    };
  }

  const nonEmptyLines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const isSilent = nonEmptyLines.length > 0 && nonEmptyLines.every(l =>
    /^(?:(?:-\s*)?(?:\[?P\d{2,4}\]?[：:\s]*)?(?:\[?[·•.\-—]\]?|\[静默\]|过[。！!]?))$/.test(l)
  );

  const pidMatches = [];
  for (const line of nonEmptyLines) {
    if (/^(?:\*\*此刻体感\*\*|还想|看到这儿)/.test(line)) continue;
    if (/^(?:-\s*)?(?:\[?P\d{2,4}\]?[：:\s]*)(?:\[?[·•]\]?|过[。！!]?|スルー[。！!]?)$/.test(line)) continue;
    const leadingPids = extractLeadingAnchorPids(line);
    for (const p of leadingPids) pidMatches.push(p);
  }

  const allowedSet = new Set(frame.unitIndices || []);
  const outOfScopePids = pidMatches.filter(p => !allowedSet.has(p));
  let nonMonotonic = false;
  for (let i = 1; i < pidMatches.length; i++) {
    if (pidMatches[i] < pidMatches[i - 1]) {
      nonMonotonic = true;
      break;
    }
  }

  const uniqueInScope = [...new Set(pidMatches.filter(p => allowedSet.has(p)))];
  const skipCount = (trimmed.match(/\[想快进\]/g) || []).length;
  const organicFrictionLines = nonEmptyLines.filter(l =>
    !l.includes('[想快进]') &&
    /(?:快进|想划走|划过去|太慢|太水|水字数|啰嗦|好闷|有点闷|无聊|枯燥|说明书|科普太长|套路|老套|出戏|拖沓|废话|灌水|跳过|睡着|关掉)/.test(l)
  ).length;

  let pulseText = '';
  if (frame.probePulse) {
    const pulseLineMatch = trimmed.match(/(?:\*\*此刻体感\*\*|顺口回答|看到这儿)[：:\s]*(.+)/);
    if (pulseLineMatch) {
      pulseText = pulseLineMatch[1].trim();
    } else if (!isSilent && nonEmptyLines.length > 0) {
      const lastLine = nonEmptyLines[nonEmptyLines.length - 1];
      if (!/^[-*]?\s*\[?P\d/.test(lastLine)) pulseText = lastLine;
    }
  }

  return {
    isRefusal: false,
    refusalReason: null,
    isSilent,
    triggeredPids: uniqueInScope,
    triggeredCount: uniqueInScope.length,
    skipCount,
    organicFrictionCount: organicFrictionLines,
    outOfScopePids,
    nonMonotonic,
    pulseText
  };
}

export function auditFrameReplyV3(replyText, frame, lang = 'zh') {
  const base = auditFrameReply(replyText, frame, lang);
  if (base.isRefusal) return base;
  if (lang !== 'ja') {
    const selfCorrected = (String(replyText || '').match(/\[想快进\]\s*(?:不对|等一下|收回|不能快进|先别快进)/g) || []).length;
    if (selfCorrected > 0) base.skipCount = Math.max(0, base.skipCount - selfCorrected);
    return base;
  }
  const trimmed = String(replyText || '').trim();
  const nonEmptyLines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const isSilentJa = nonEmptyLines.length > 0 && nonEmptyLines.every(l =>
    /^(?:(?:-\s*)?(?:\[?P\d{2,4}\]?[：:\s]*)?(?:スルー[。！!]?|\[?[·•.\-—]\]?))$/.test(l)
  );
  const jpSkips = (trimmed.match(/\[早送り\]/g) || []).length;
  const selfCorrectedJa = (trimmed.match(/\[早送り\]\s*(?:いや|やっぱり|撤回|飛ばせない|待って)/g) || []).length;
  const skipCount = Math.max(0, base.skipCount + jpSkips - selfCorrectedJa);
  const organicJa = nonEmptyLines.filter(l =>
    !l.includes('[早送り]') &&
    !l.includes('[想快进]') &&
    /(?:ダレ|くどい|テンポが重|飛ばしたい|飽き|テンプレ|ワンパターン|説明が長|退屈|違和感|冷め|モヤ|イライラ|しつこい)/.test(l)
  ).length;
  return {
    ...base,
    isSilent: base.isSilent || isSilentJa,
    skipCount,
    organicFrictionCount: Math.max(base.organicFrictionCount, organicJa)
  };
}
