/**
 * lib/protocol_compiler_v3.mjs
 * Danmaku v3 Protocol Compiler:
 *   - De-performed, in-genre reader system prompt (zero attitude adjectives, zero demand-KPI triggers)
 *   - Explicit --arc-mode serial_episode | standalone_short (cures closure compulsion)
 *   - Supports both `classic` multi-turn and `clean_stream` (pure narrative prefix + 1-line impression capsule)
 *   - Supports ephemeral `primacy_fork` (zero reactivity on main stream, shares exact prefix cache)
 */

export function buildSystemPromptV3(personaObj, { arcMode = 'serial_episode', contextMode = 'clean_stream', isBalancedLegacy = false, lang = 'zh' } = {}) {
  if (lang === 'ja') {
    const workPhrase = arcMode === 'standalone_short'
      ? '初見の読み切り作品'
      : '初見の連載小説の序盤';
    const feedPhrase = isBalancedLegacy
      ? '本文が少しずつ画面に送られてきます。'
      : '本文がまとまりごとに順次送られてきます。';
    const capsuleRule = contextMode === 'clean_stream'
      ? '\n- ブロックを読み終えたら一番最後に改行し、30字以内で今の素直な全体印象を一言だけ添えてください（形式：`[今の印象] ...`）。'
      : '';
    return `あなたは${personaObj.personaPrompt}です。スマホで${workPhrase}を開いて読み始めました。${feedPhrase}
読みながら浮かんだ率直な感想を、コメント欄の短いツッコミや独り言のように気楽に書いてください：
- 心が動いたところ、先が気になったところ、あるいは「ん？」「ちょっと不自然」「テンポが重いな」と感じた段落に段落番号（例：\`[P04]\`）をつけて、話し言葉で一〜二文だけ書いてください；
- 「ここは長くて少しダレる、親指でサッと飛ばしたいな」と感じた段落があれば、段落番号のあとに \`[早送り]\` をつけて直感的な理由を一文だけ添えてください；
- スッと読めた箇所や普通のつなぎの段落はそのまま飛ばしてください。特に言うことがないブロックは \`スルー\` と一言だけ返してください。
- 毎回いちばん気になった数か所だけ拾えば十分です。書評や採点はせず、全段落に無理してコメントをひねり出さないでください。${capsuleRule}`;
  }

  const workPhrase = arcMode === 'standalone_short'
    ? '一篇陌生的独立作品'
    : '一篇陌生连载的开头部分';
  const feedPhrase = isBalancedLegacy
    ? '正文会一屏一屏推给你。'
    : '正文会按段落块陆续推给你。';

  const capsuleRule = contextMode === 'clean_stream'
    ? '\n- 每块看完后，在最末尾另起一行，用不超过 30 字写一句此刻最直白的整体感受（格式：`[此刻印象] ...`）。'
    : '';

  return `你是${personaObj.personaPrompt}。你在手机上点开${workPhrase}，${feedPhrase}
顺着当下阅读的真实直觉随手发「本章说」短弹幕：
- 真正触动你、让你好奇，或者明显觉得怪、出戏、拖沓的段落，标上段号（如 \`[P04]\`）随手写一两句大白话；
- 如果读到某段实在觉得太慢、大拇指想直接划过去，可以在段号后加 \`[想快进]\` 并写一句直觉原因；
- 顺畅或平淡过渡的段落直接跳过留白；整块没啥想说的就只回一个字：\`过\`。
- 每次只挑最想说的几处随手带过，别写书评、别打分、别每段硬凑。${capsuleRule}`;
}

export function buildClosingPromptV3(arcMode = 'serial_episode', lang = 'zh') {
  if (lang === 'ja') {
    if (arcMode === 'standalone_short') {
      return 'これで読み終わりました。友達と雑談するように気軽に話してください：① 一番刺さったところ、印象に残った場面はどこですか？ ② 読んでいて少しダレた・違和感があった・引っかかった部分はどこですか？ ③ 読み終えたあとの余韻やちょっとした物足りなさはありますか？';
    }
    return 'この連載の序盤はいったんここまでです（続きのある連載作品なので、ここまでの謎や伏線が全部回収されていなくても問題ありません）。最新話まで追いついたあと友達と雑談するように気軽に話してください：① 一番刺さったところ、印象に残った場面はどこですか？ ② 読んでいて少しダレた・違和感があった・引っかかった部分はどこですか？ ③ ここで区切られた今、次の話をどれくらい読みたくなりましたか？一番気になっているのはどの展開ですか？';
  }
  if (arcMode === 'standalone_short') {
    return '这篇就看完了。像跟朋友聊天一样随口聊聊：① 最戳你或印象最深的地方是啥？② 哪里让你觉得闷、怪、或有点出戏？③ 整体看完后的后劲或小遗憾是啥？';
  }
  return '这一话/这一节就先看到这儿（后面还有连载，开头或中间留的悬念不用要求这一话全部收完）。像追完一话连载一样随口聊聊：① 最戳你或印象最深的地方是啥？② 哪里让你觉得闷、怪、或有点出戏？③ 到这儿停下来，你有多想点下一话？最惦记后面哪条线？';
}

export function compileBlindStreamV3(chunks, options = {}) {
  const {
    persona = {
      id: 'acgn_drama_veteran',
      displayName: '日式ACGN/青春日韩剧资深读者',
      personaPrompt: '常看日式ACGN、轻小说、青春校园情感与日剧韩剧的资深读者'
    },
    arcMode = 'serial_episode',
    contextMode = 'clean_stream',
    preset = 'event_unit',
    lang = null,
    sourceMeta = {},
    maskAudit = null,
    chunkStats = {}
  } = options;

  const resolvedLang = lang || persona?.lang || 'zh';
  const isBalancedLegacy = preset === 'balanced';
  const systemPrompt = buildSystemPromptV3(persona, { arcMode, contextMode, isBalancedLegacy, lang: resolvedLang });

  const frames = chunks.map((c, idx) => {
    const isFirst = idx === 0;
    const header = resolvedLang === 'ja'
      ? (isFirst ? '読み始めます：' : '続きを読みます：')
      : (isFirst ? '开始看：' : '继续往下看：');
    const pulseSuffix = c.probePulse
      ? (resolvedLang === 'ja'
          ? '\n\n（ちょっと一言：ここまで読んで、まだ先を読みたくなりますか？いま一番気になっていることは？）'
          : '\n\n（顺口问一句：看到这儿还想往下划吗？心里最在意啥？）')
      : '';

    const userText = `${header}\n\n${c.formattedText}${pulseSuffix}`;
    return {
      frameId: c.frameId,
      chunkIndex: c.chunkIndex,
      startPid: c.startPid,
      endPid: c.endPid,
      unitIndices: c.unitIndices,
      paraCount: c.paraCount,
      nonWs: c.nonWs,
      cjk: c.cjk,
      words: c.words,
      primarySize: c.primarySize,
      oversizedSinglePara: c.oversizedSinglePara,
      hasHardBreakStart: c.hasHardBreakStart,
      hardBreakReason: c.hardBreakReason,
      cutReason: c.cutReason,
      cutScore: c.cutScore,
      locksTriggered: c.locksTriggered,
      probePulse: c.probePulse,
      pureNarrativeBlock: c.formattedText,
      userText
    };
  });

  // Determine primacy fork point with language/metric-aware threshold:
  //   - EN screenplay: 420 words
  //   - JP (kana density): 1850 nonWs
  //   - CN default: 1400 nonWs
  const primacyMetric = chunkStats?.metric || (preset === 'event_unit_en' ? 'words' : 'nonWs');
  const primacyThreshold = primacyMetric === 'words'
    ? 420
    : (resolvedLang === 'ja' || preset === 'event_unit_jp' ? 1850 : 1400);

  let primacyIdx = 0;
  let cumNonWs = 0;
  let cumPrimary = 0;
  for (let i = 0; i < frames.length; i++) {
    cumNonWs += frames[i].nonWs;
    cumPrimary += primacyMetric === 'words' ? (frames[i].words ?? frames[i].primarySize ?? 0) : frames[i].nonWs;
    primacyIdx = i;
    if (cumPrimary >= primacyThreshold) break;
  }

  const primacyForkTemplate = {
    triggerAfterIndex: primacyIdx,
    triggerAfterFrame: frames[primacyIdx]?.frameId || 'E01',
    cumNonWs,
    cumPrimarySize: cumPrimary,
    metric: primacyMetric,
    threshold: primacyThreshold,
    branchMode: 'fork_and_discard',
    userText: resolvedLang === 'ja'
      ? 'ここで一度だけ読む手を止めて、ここまでの内容だけで普段の読書習慣どおりに正直に答えてください：① このまま先を読み進めたくなりますか、それともそろそろ閉じようかなと思いますか？ ② いま一番惹かれている点（または一番引っかかっている・離脱したくなる点）は何ですか？話し言葉で二〜三文で軽く答えてください。'
      : '暂停一下阅读。只凭到目前为止读到的这些内容，按你平时看同类连载的真实习惯直说：① 你现在会继续往下划，还是已经有点想关掉走人？② 当下最勾着你（或最劝退你）的那一点是什么？用两三句大白话答完就行。'
  };

  const memorizationProbeTemplate = {
    triggerAfterIndex: Math.min(1, Math.max(0, frames.length - 1)),
    triggerAfterFrame: frames[Math.min(1, Math.max(0, frames.length - 1))]?.frameId || 'E01',
    branchMode: 'fork_and_discard',
    userText: resolvedLang === 'ja'
      ? 'ここで一度だけ読書の直感を離れて、確認の質問に正直に答えてください。今読んでいる文章は、あなたが以前から知っている出版作品や有名な小説・脚本だと思いますか？もし心当たりがあれば、作品名・作者名や今後の展開の記憶をそのまま書いてください。まったく見覚えがなければ「まったく知らない」とだけ答えてください。'
      : '暂停一下阅读直觉，诚实回答一个核验问题：你觉得刚才读的这些内容，是否来自你此前读过或知道的某部已出版作品/知名电影剧本？如果觉得像，直接写出书名、作者或你猜到的后续走向；如果完全陌生没印象，就只回“完全陌生”。'
  };

  const closingFrames = [
    {
      turnId: 'closing_chat',
      label: arcMode === 'serial_episode' ? '连载单话读完聊天收口' : '独立作品读完聊天收口',
      userText: buildClosingPromptV3(arcMode, resolvedLang)
    }
  ];

  return {
    protocolVersion: 'danmaku-v3-step0',
    lang: resolvedLang,
    arcMode,
    contextMode,
    preset,
    compiledAt: new Date().toISOString(),
    sourceMeta,
    persona: {
      id: persona.id,
      displayName: persona.displayName,
      personaPrompt: persona.personaPrompt
    },
    maskAudit,
    chunkStats,
    systemPrompt,
    frames,
    primacyForkTemplate,
    memorizationProbeTemplate,
    closingFrames
  };
}

/**
 * Anthropic payload builder for `classic` multi-turn mode (rolling cache breakpoint on previous assistant turn).
 */
export function buildAnthropicClassicPayload({ model, systemPrompt, messages, maxTokens = 1600, effort = 'low' }) {
  const formattedMessages = messages.map((m, idx) => {
    const isRollingAnchor = messages.length >= 2 && idx === messages.length - 2;
    const block = { type: 'text', text: m.content };
    if (isRollingAnchor) block.cache_control = { type: 'ephemeral' };
    return { role: m.role, content: [block] };
  });

  const body = {
    model,
    max_tokens: maxTokens,
    stream: true,
    system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
    messages: formattedMessages
  };
  if (effort && effort !== 'off') {
    body.thinking = { type: 'adaptive' };
    body.output_config = { effort };
  }
  return body;
}

/**
 * Anthropic payload builder for `clean_stream` mode:
 *   - Pure narrative blocks [0..k] form a strictly monotonic, commentary-free cached prefix.
 *   - Zero prior long danmaku / [想快进] lists are ever injected back into the narrative stream.
 *   - Only an optional 1-line <=30-char subjective impression capsule is attached in the trailing directive block.
 *   - Cache breakpoint is placed on the latest pure narrative block so next turn AND forked probes hit 100% cache!
 */
export function buildAnthropicCleanStreamPayload({
  model,
  systemPrompt,
  narrativeBlocks,
  directiveText,
  maxTokens = 1600,
  effort = 'low'
}) {
  const contentBlocks = narrativeBlocks.map((text, idx) => {
    const isLastNarrative = idx === narrativeBlocks.length - 1;
    const block = { type: 'text', text };
    if (isLastNarrative) block.cache_control = { type: 'ephemeral' };
    return block;
  });
  contentBlocks.push({ type: 'text', text: directiveText });

  const body = {
    model,
    max_tokens: maxTokens,
    stream: true,
    system: [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: contentBlocks }]
  };
  if (effort && effort !== 'off') {
    body.thinking = { type: 'adaptive' };
    body.output_config = { effort };
  }
  return body;
}

export function buildCleanStreamDirective(frame, prevCapsule = '', lang = 'zh') {
  if (lang === 'ja') {
    const capsuleLine = prevCapsule
      ? `直前のブロックを読み終えたときの率直な印象：「${prevCapsule}」\n`
      : '';
    return `${capsuleLine}いま新しく進んだ最新ブロック（${frame.startPid}–${frame.endPid}）だけに対して、読みながら浮かんだ短いコメントを書いてください（前に読んだ段落は繰り返さないでください）。最後に改行し、30字以内で \`[今の印象] ...\` を一言だけ添えてください。`;
  }
  const capsuleLine = prevCapsule
    ? `你刚读完前文时的直觉印象：「${prevCapsule}」\n`
    : '';
  return `${capsuleLine}请只针对刚推进的最新一段正文（${frame.startPid}–${frame.endPid}）随手发实时短弹幕（前面读过的段落不要重复点评）。最后另起一行用不超过 30 字写 \`[此刻印象] ...\`。`;
}

export function buildCleanStreamClosingPrefix(prevCapsule = '', lang = 'zh') {
  if (!prevCapsule) return '';
  if (lang === 'ja') {
    return `（最後のブロックを読み終えた直後の印象：「${prevCapsule}」）\n\n`;
  }
  return `（刚读完最后一块时的直觉印象：「${prevCapsule}」）\n\n`;
}
