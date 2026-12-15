#!/usr/bin/env node
/**
 * scripts/export_reader_pdf.mjs
 *
 * 将定稿 Markdown 清洗并导出为干净、克制、无装饰的竖版阅读 PDF 与 HTML/MD。
 *
 * 清洗规则：
 * 1. 自动剥离 YAML Frontmatter (--- ... ---)
 * 2. 自动剥离顶部的知识库导航栏 (> 导航：...) 与工作流执行说明
 * 3. 自动剥离所有 HTML 注释标签 (<!-- RENDERED_SLOT_START/END ... -->, <!-- [SLOT...] --> 等)
 * 4. 自动移除纯剧本转场口令 (**【FADE IN:】**, **【CUT TO:】**, **【FADE OUT.】**)
 *
 * 用法：
 *   node scripts/export_reader_pdf.mjs [input.md] [output.pdf] [--title "总标题"] [--keep-camera]
 */

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { pathToFileURL } from 'url';

const args = process.argv.slice(2);
const keepCamera = args.includes('--keep-camera');

let layoutMode = 'desktop'; // 'desktop' | 'mobile' | 'universal'
for (const a of args) {
  if (a === '--mobile' || a === '--mode=mobile') layoutMode = 'mobile';
  if (a === '--universal' || a === '--mode=universal') layoutMode = 'universal';
  if (a === '--desktop' || a === '--mode=desktop') layoutMode = 'desktop';
}

let mainWorkTitle = '';
const titleIdx = args.indexOf('--title');
if (titleIdx !== -1 && args[titleIdx + 1]) {
  mainWorkTitle = args[titleIdx + 1];
}

const positional = args.filter((a, idx) => {
  if (a.startsWith('--')) return false;
  if (titleIdx !== -1 && idx === titleIdx + 1) return false;
  return true;
});

if (!positional[0]) {
  console.error('Usage: node export_reader_pdf.mjs <input.md> [output.pdf] [--title "Title"] [--mobile|--universal|--desktop] [--keep-camera]');
  process.exit(2);
}
const inputPath = path.resolve(positional[0]);
const defaultSuffix = layoutMode === 'mobile'
  ? '_reader_mobile.pdf'
  : layoutMode === 'universal'
    ? '_reader_universal.pdf'
    : '_reader_portrait.pdf';
const baseStem = inputPath
  .replace(/_rendered\.md$/i, '')
  .replace(/_reader_portrait\.md$/i, '')
  .replace(/\.md$/i, '');
const outputPdfPath = path.resolve(
  positional[1] || `${baseStem}${defaultSuffix}`
);
const outputCleanMdPath = `${baseStem}_reader_portrait.md`;
const outputHtmlPath = outputPdfPath.replace(/\.pdf$/i, '.html');

function cleanMarkdownForReader(rawText, { keepCameraTags = false } = {}) {
  let text = rawText.replace(/\r\n/g, '\n');

  // 1. Strip YAML frontmatter at top of file
  text = text.replace(/^---\n[\s\S]*?\n---\n+/, '');

  // 2. Strip HTML comments (SLOT markers, model tags, etc.)
  text = text.replace(/^\s*<!--[\s\S]*?-->\s*$/gm, '');
  text = text.replace(/<!--[\s\S]*?-->/g, '');

  // 3. Strip knowledge-base navigation and pipeline instruction blockquotes
  const lines = text.split('\n');
  const filteredLines = [];
  let inMetaBlockquote = false;
  let seenFirstAct = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^##\s+Act\b/i.test(trimmed)) {
      seenFirstAct = true;
    }

    if (!seenFirstAct) {
      if (trimmed.startsWith('>')) {
        inMetaBlockquote = true;
        continue;
      }
      if (inMetaBlockquote && trimmed === '') {
        inMetaBlockquote = false;
        continue;
      }
      if (trimmed === '---') {
        continue;
      }
    }

    if (/^\[\/?MODEL_INSTRUCTION/.test(trimmed)) {
      continue;
    }

    if (!keepCameraTags && /^\*\*【(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.)】\*\*$/.test(trimmed)) {
      continue;
    }

    filteredLines.push(line);
  }

  let cleaned = filteredLines.join('\n');
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim() + '\n';
  return cleaned;
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInlineMarkdown(str) {
  let s = escapeHtml(str);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  return s;
}

function markdownToReaderHtml(cleanMd, { workTitle = '', mode = 'desktop' } = {}) {
  const blocks = cleanMd.trim().split(/\n{2,}/);
  let docTitle = '第一话 甜点区';
  const bodyParts = [];

  const modeConfig = {
    desktop: {
      pageSize: '165mm 235mm',
      pageMargin: '20mm 20mm 20mm 20mm',
      bgColor: '#ffffff',
      textColor: '#1a1a1a',
      fontSize: '11pt',
      fontWeight: '400',
      lineHeight: '1.85',
      paraMarginBottom: '0.55em',
      chapterTitleSize: '16pt',
      actTitleSize: '11pt',
      locSize: '8.8pt',
      actMarginTop: '7mm',
    },
    mobile: {
      // 9 : 19.5 modern smartphone screen aspect ratio (~20 chars/line)
      pageSize: '90mm 195mm',
      pageMargin: '10mm 6.5mm 11mm 6.5mm',
      bgColor: '#faf8f5',
      textColor: '#1f1f1f',
      fontSize: '10.8pt',
      fontWeight: '450',
      lineHeight: '1.82',
      paraMarginBottom: '0.68em',
      chapterTitleSize: '14.5pt',
      actTitleSize: '11.2pt',
      locSize: '8.8pt',
      actMarginTop: '5.5mm',
    },
    universal: {
      // 1 : 1.65 Japanese Shinsho/Bunko ratio (~24 chars/line) — balances Phone, iPad/Tablet, and PC
      pageSize: '112mm 185mm',
      pageMargin: '12mm 9mm 13mm 9mm',
      bgColor: '#fbfaf7',
      textColor: '#1c1c1c',
      fontSize: '10.8pt',
      fontWeight: '430',
      lineHeight: '1.84',
      paraMarginBottom: '0.62em',
      chapterTitleSize: '15pt',
      actTitleSize: '11pt',
      locSize: '8.8pt',
      actMarginTop: '6mm',
    }
  }[mode] || {
    pageSize: '165mm 235mm',
    pageMargin: '20mm 20mm 20mm 20mm',
    bgColor: '#ffffff',
    textColor: '#1a1a1a',
    fontSize: '11pt',
    fontWeight: '400',
    lineHeight: '1.85',
    paraMarginBottom: '0.55em',
    chapterTitleSize: '16pt',
    actTitleSize: '11pt',
    locSize: '8.8pt',
    actMarginTop: '7mm',
  };

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block) continue;

    // Document Title (# ...)
    if (block.startsWith('# ')) {
      docTitle = block.replace(/^#\s+/, '').trim();
      const subtitleHtml = workTitle
        ? `<div class="work-title">${escapeHtml(workTitle)}</div>`
        : '';
      bodyParts.push(`
        <header class="chapter-header">
          ${subtitleHtml}
          <h1 class="chapter-title">${escapeHtml(docTitle)}</h1>
        </header>
      `);
      continue;
    }

    // Act Heading (## Act X)
    if (block.startsWith('## ')) {
      const actTitle = block.replace(/^##\s+/, '').trim();
      bodyParts.push(`<h2 class="act-title">${escapeHtml(actTitle)}</h2>`);
      continue;
    }

    // Horizontal Rule (---)
    if (block === '---') {
      continue;
    }

    // End of Episode marker (**【第一话・完】**)
    if (/^\*\*【.*完】\*\*$/.test(block)) {
      const endLabel = block.replace(/^\*\*【|】\*\*$/g, '').trim();
      bodyParts.push(`<p class="chapter-end">（${escapeHtml(endLabel)}）</p>`);
      continue;
    }

    // Scene Location Header (**【INT. ...】** or **【EXT. ...】**)
    if (/^\*\*【(?:INT\.\/EXT\.|INT\.|EXT\.)[\s\S]*】\*\*$/.test(block)) {
      const rawLoc = block
        .replace(/^\*\*【|】\*\*$/g, '')
        .replace(/^(?:INT\.\/EXT\.|INT\.|EXT\.)\s*/, '')
        .trim();
      bodyParts.push(`<p class="scene-location">${escapeHtml(rawLoc)}</p>`);
      continue;
    }

    // Multi-line block where lines might be camera cue + location
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length > 1 && lines.every(l => /^\*\*【.*】\*\*$/.test(l))) {
      for (const l of lines) {
        if (/^\*\*【(?:INT\.\/EXT\.|INT\.|EXT\.)/.test(l)) {
          const rawLoc = l
            .replace(/^\*\*【|】\*\*$/g, '')
            .replace(/^(?:INT\.\/EXT\.|INT\.|EXT\.)\s*/, '')
            .trim();
          bodyParts.push(`<p class="scene-location">${escapeHtml(rawLoc)}</p>`);
        } else if (/^\*\*【.*完】\*\*$/.test(l)) {
          const endLabel = l.replace(/^\*\*【|】\*\*$/g, '').trim();
          bodyParts.push(`<p class="chapter-end">（${escapeHtml(endLabel)}）</p>`);
        }
      }
      continue;
    }

    // Normal narrative or dialogue paragraph(s)
    for (const l of lines) {
      bodyParts.push(`<p class="para">${formatInlineMarkdown(l)}</p>`);
    }
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(workTitle ? `${workTitle} - ${docTitle}` : docTitle)}</title>
  <style>
    @font-face {
      font-family: "ReaderSerifSC";
      src: local("Noto Serif SC"), local("Source Han Serif SC"), url("file:///C:/Windows/Fonts/NotoSerifSC-VF.ttf") format("truetype");
      font-weight: 100 900;
      font-style: normal;
    }
    @font-face {
      font-family: "ReaderSansSC";
      src: local("Noto Sans SC"), local("Source Han Sans SC"), url("file:///C:/Windows/Fonts/NotoSansSC-VF.ttf") format("truetype");
      font-weight: 100 900;
      font-style: normal;
    }

    @page {
      size: ${modeConfig.pageSize};
      margin: ${modeConfig.pageMargin};
    }

    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    html, body {
      margin: 0;
      padding: 0;
      background-color: ${modeConfig.bgColor};
      color: ${modeConfig.textColor};
      font-family: "ReaderSerifSC", "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", serif;
      font-size: ${modeConfig.fontSize};
      font-weight: ${modeConfig.fontWeight};
      line-height: ${modeConfig.lineHeight};
      text-align: justify;
      text-justify: inter-ideograph;
    }

    @media screen {
      body {
        background-color: #eceae4;
        padding: 16px 8px;
      }
      .book-container {
        max-width: 660px;
        margin: 0 auto;
        background-color: ${modeConfig.bgColor};
        padding: 32px 24px 48px;
        border: 1px solid #e5e5e5;
      }
    }

    @media print {
      html, body {
        background-color: ${modeConfig.bgColor};
      }
      .book-container {
        width: 100%;
        margin: 0;
        padding: 0;
      }
    }

    .chapter-header {
      margin-top: 2mm;
      margin-bottom: 6mm;
      padding-bottom: 2.5mm;
      border-bottom: 1px solid #dedad2;
    }

    .work-title {
      font-family: "ReaderSansSC", "Noto Sans SC", sans-serif;
      font-size: 9pt;
      color: #666666;
      margin-bottom: 1.5mm;
    }

    .chapter-title {
      font-family: "ReaderSerifSC", "Noto Serif SC", serif;
      font-size: ${modeConfig.chapterTitleSize};
      font-weight: 600;
      color: #111111;
      margin: 0;
    }

    .act-title {
      font-family: "ReaderSansSC", "Noto Sans SC", sans-serif;
      font-size: ${modeConfig.actTitleSize};
      font-weight: 600;
      color: #333333;
      margin-top: ${modeConfig.actMarginTop};
      margin-bottom: 2.5mm;
      page-break-after: avoid;
      break-after: avoid;
    }

    .scene-location {
      font-family: "ReaderSansSC", "Noto Sans SC", sans-serif;
      font-size: ${modeConfig.locSize};
      color: #666666;
      margin-top: 0;
      margin-bottom: 3.5mm;
      text-indent: 0;
      page-break-after: avoid;
      break-after: avoid;
    }

    p.para {
      margin-top: 0;
      margin-bottom: ${modeConfig.paraMarginBottom};
      text-indent: 2em;
      orphans: 2;
      widows: 2;
    }

    p.para strong {
      font-weight: 600;
    }

    .chapter-end {
      margin-top: 10mm;
      text-align: right;
      font-size: 9.5pt;
      color: #555555;
      text-indent: 0;
    }
  </style>
</head>
<body>
  <main class="book-container">
${bodyParts.join('\n')}
  </main>
</body>
</html>
`;
}

function findChromiumExecutable() {
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Could not find Microsoft Edge or Google Chrome executable for PDF export.');
}

function main() {
  if (!fs.existsSync(inputPath)) {
    console.error(`Input file not found: ${inputPath}`);
    process.exit(1);
  }

  const rawMd = fs.readFileSync(inputPath, 'utf8');
  const cleanMd = cleanMarkdownForReader(rawMd, { keepCameraTags: keepCamera });
  if (inputPath.toLowerCase() !== outputCleanMdPath.toLowerCase()) {
    fs.writeFileSync(outputCleanMdPath, cleanMd, 'utf8');
  }

  const html = markdownToReaderHtml(cleanMd, { workTitle: mainWorkTitle, mode: layoutMode });
  fs.writeFileSync(outputHtmlPath, html, 'utf8');

  const browserExe = findChromiumExecutable();
  const htmlFileUrl = pathToFileURL(outputHtmlPath).href;

  execFileSync(
    browserExe,
    [
      '--headless',
      '--disable-gpu',
      '--no-pdf-header-footer',
      `--print-to-pdf=${outputPdfPath}`,
      htmlFileUrl
    ],
    { stdio: 'inherit' }
  );

  const pdfStat = fs.statSync(outputPdfPath);
  console.log(`✅ Clean Reader MD : ${outputCleanMdPath}`);
  console.log(`✅ Clean Reader HTML: ${outputHtmlPath}`);
  console.log(`✅ Portrait PDF    : ${outputPdfPath} (${(pdfStat.size / 1024).toFixed(1)} KB)`);
}

main();
