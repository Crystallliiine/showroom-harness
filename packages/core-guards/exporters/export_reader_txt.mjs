#!/usr/bin/env node
/**
 * scripts/export_reader_txt.mjs
 *
 * 将阅读版 Markdown（如 drafts/ep1_v2_full_reader_portrait.md）转换为适配手机小说阅读器
 * （Legado 阅读、静读天下 Moon+ Reader、微信读书、掌阅、Apple Books）及手机浏览器的纯文本 TXT。
 *
 * 手机阅读器与浏览器兼容规范：
 * 1. 编码：UTF-8 with BOM (\uFEFF)，确保 iOS Safari / Android Chrome 浏览器直接打开不乱码，同时100%兼容所有阅读器 App。
 * 2. 目录自动识别（TOC Regex）：将 `## Act X` 自动转换为符合中文阅读器默认正则 `^第[零一二三四五六七八九十百0-9]+[话章幕节回]` 的独占行标题
 *    （如 `第零幕 Act 0`、`第三幕（上） Act 3A`），无需手写正则即可自动生成跳章目录。
 * 3. 场景地点行：剥离 `**【INT./EXT. ...】**` 的 Markdown 星号与剧本前缀，转为干净的 `【地点｜时间】`。
 * 4. 段落与缩进：剥离所有残留 Markdown 符号（`**`, `*`, `---`），正文段落统一采用标准首行两全角空格（`\u3000\u3000`），段落间保留单空行。
 */

import fs from 'fs';
import path from 'path';

const ACT_CN_MAP = {
  '0': '第零幕',
  '1': '第一幕',
  '2': '第二幕',
  '3': '第三幕',
  '3A': '第三幕（上）',
  '3B': '第三幕（下）',
  '4': '第四幕',
  '5': '第五幕',
  '6': '第六幕',
};

function convertActHeading(rawLine, epPrefix = '') {
  const m = rawLine.match(/^##\s+Act\s+([0-9A-Za-z]+)(?:\s*[：:·\-—]\s*(.*))?$/i);
  if (!m) {
    return rawLine.replace(/^##\s+/, '').trim();
  }
  const code = m[1].toUpperCase();
  const suffix = m[2] ? ` ${m[2].trim()}` : '';
  const cnAct = ACT_CN_MAP[code] || `第${code}幕`;
  return epPrefix ? `${epPrefix}・${cnAct}（Act ${code}）${suffix}` : `${cnAct}（Act ${code}）${suffix}`;
}

function stripInlineMarkdown(str) {
  return str
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

export function markdownToMobileTxt(rawMd, { includeEpPrefixInAct = false } = {}) {
  let text = rawMd.replace(/\r\n/g, '\n');

  // Strip YAML frontmatter & HTML comments if any
  text = text.replace(/^---\n[\s\S]*?\n---\n+/, '');
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  const blocks = text.split(/\n{2,}/);
  const outBlocks = [];
  let currentEpShort = '';

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;

    // Skip horizontal rules
    if (block === '---' || /^\*{3,}$/.test(block)) continue;

    // Skip pure camera transitions
    if (/^\*\*【(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.)】\*\*$/.test(block)) {
      continue;
    }

    // 1. Episode Title (# 第一话 甜点区)
    if (block.startsWith('# ')) {
      const epTitle = stripInlineMarkdown(block.replace(/^#\s+/, ''));
      const epMatch = epTitle.match(/^(第[一二三四五六七八九十0-9]+话)/);
      if (epMatch) currentEpShort = epMatch[1];
      outBlocks.push(epTitle);
      continue;
    }

    // 2. Act Title (## Act X)
    if (block.startsWith('## ')) {
      const actHeading = convertActHeading(
        block,
        includeEpPrefixInAct ? currentEpShort : ''
      );
      outBlocks.push(actHeading);
      continue;
    }

    // 3. End of Episode marker (**【第一话・完】**)
    if (/^\*\*【.*完】\*\*$/.test(block)) {
      const endLabel = block.replace(/^\*\*【|】\*\*$/g, '').trim();
      outBlocks.push(`\u3000\u3000（${endLabel}）`);
      continue;
    }

    // 4. Scene Location Header (**【INT. ...】** or **【EXT. ...】**)
    if (/^\*\*【(?:INT\.\/EXT\.|INT\.|EXT\.)[\s\S]*】\*\*$/.test(block)) {
      const rawLoc = block
        .replace(/^\*\*【|】\*\*$/g, '')
        .replace(/^(?:INT\.\/EXT\.|INT\.|EXT\.)\s*/, '')
        .replace(/\s+-\s+/g, '｜')
        .replace(/\n+/g, ' ')
        .trim();
      outBlocks.push(`\u3000\u3000【${rawLoc}】`);
      continue;
    }

    // 5. Normal paragraph (or multi-line block)
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (/^\*\*【(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.)】\*\*$/.test(line)) {
        continue;
      }
      if (/^\*\*【(?:INT\.\/EXT\.|INT\.|EXT\.)/.test(line)) {
        const rawLoc = line
          .replace(/^\*\*【|】\*\*$/g, '')
          .replace(/^(?:INT\.\/EXT\.|INT\.|EXT\.)\s*/, '')
          .replace(/\s+-\s+/g, '｜')
          .trim();
        outBlocks.push(`\u3000\u3000【${rawLoc}】`);
        continue;
      }
      if (/^\*\*【.*完】\*\*$/.test(line)) {
        const endLabel = line.replace(/^\*\*【|】\*\*$/g, '').trim();
        outBlocks.push(`\u3000\u3000（${endLabel}）`);
        continue;
      }

      const cleanPara = stripInlineMarkdown(line).replace(/^[\s\u3000]+/, '');
      if (cleanPara) {
        outBlocks.push(`\u3000\u3000${cleanPara}`);
      }
    }
  }

  // Join with CRLF double newline and prepend UTF-8 BOM (\uFEFF) for mobile browser + app compatibility
  return '\uFEFF' + outBlocks.join('\r\n\r\n') + '\r\n';
}

function main() {
  const inputs = process.argv.slice(2).filter(a => !a.startsWith('--'));
  if (inputs.length === 0) {
    console.error('Usage: node export_reader_txt.mjs <input1.md> [input2.md ...]');
    process.exit(2);
  }

  for (const inputArg of inputs) {
    const inPath = path.resolve(inputArg);
    const outPath = inPath.replace(/\.md$/i, '') + '.txt';
    const rawMd = fs.readFileSync(inPath, 'utf8');

    const singleTxt = markdownToMobileTxt(rawMd, { includeEpPrefixInAct: false });
    fs.writeFileSync(outPath, singleTxt, 'utf8');

    const stat = fs.statSync(outPath);
    console.log(`Mobile TXT: ${outPath} (${(stat.size / 1024).toFixed(1)} KB)`);
  }
}

main();
