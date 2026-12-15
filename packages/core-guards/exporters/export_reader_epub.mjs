#!/usr/bin/env node
/**
 * scripts/export_reader_epub.mjs
 *
 * 将阅读版 Markdown（如 input_reader.md）直接打包为标准流式 EPUB 3 电子书（兼容微信读书、Apple Books、Kindle、ReadEra）。
 * 零第三方依赖，纯 Node.js 原生 zlib + Buffer 实现标准 ZIP/EPUB 容器。
 *
 * 用法：
 *   node scripts/export_reader_epub.mjs [input.md] [output.epub] [--title "总标题"]
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';

const args = process.argv.slice(2);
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
  console.error('Usage: node export_reader_epub.mjs <input.md> [output.epub] [--title "Book Title"]');
  process.exit(2);
}
const inputPath = path.resolve(positional[0]);
const baseStem = inputPath
  .replace(/_rendered\.md$/i, '')
  .replace(/_reader_portrait\.md$/i, '')
  .replace(/\.md$/i, '');
const outputEpubPath = path.resolve(positional[1] || `${baseStem}_reader.epub`);

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInlineXhtml(str) {
  let s = escapeXml(str);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  return s;
}

// Standard CRC32 implementation for ZIP archive
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const storeOnly = Boolean(entry.store);
    const compData = storeOnly ? rawData : zlib.deflateRawSync(rawData, { level: 9 });
    const method = storeOnly ? 0 : 8;
    const crc = crc32(rawData);

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // signature
    lfh.writeUInt16LE(20, 4);         // version needed
    lfh.writeUInt16LE(0x0800, 6);     // UTF-8 flag
    lfh.writeUInt16LE(method, 8);     // compression method
    lfh.writeUInt16LE(0, 10);         // mod time
    lfh.writeUInt16LE(0x21, 12);      // mod date
    lfh.writeUInt32LE(crc, 14);       // crc32
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);         // extra field length

    localChunks.push(lfh, nameBuf, compData);

    // Central directory header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // signature
    cdh.writeUInt16LE(20, 4);         // version made by
    cdh.writeUInt16LE(20, 6);         // version needed
    cdh.writeUInt16LE(0x0800, 8);     // UTF-8 flag
    cdh.writeUInt16LE(method, 10);    // method
    cdh.writeUInt16LE(0, 12);         // mod time
    cdh.writeUInt16LE(0x21, 14);      // mod date
    cdh.writeUInt32LE(crc, 16);       // crc32
    cdh.writeUInt32LE(compData.length, 20);
    cdh.writeUInt32LE(rawData.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);         // extra length
    cdh.writeUInt16LE(0, 32);         // comment length
    cdh.writeUInt16LE(0, 34);         // disk number
    cdh.writeUInt16LE(0, 36);         // internal attrs
    cdh.writeUInt32LE(0, 38);         // external attrs
    cdh.writeUInt32LE(offset, 42);    // local header offset

    centralChunks.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compData.length;
  }

  const centralDirSize = centralChunks.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function parseCleanMarkdown(rawMd) {
  const blocks = rawMd.replace(/\r\n/g, '\n').trim().split(/\n{2,}/);
  let docTitle = '第三话 三只小猪';
  const sections = [];
  let currentSection = {
    id: 'sec_intro',
    title: '扉页',
    bodyParts: []
  };

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block || block === '---') continue;
    if (/^\*\*【(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.)】\*\*$/.test(block)) continue;

    if (block.startsWith('# ')) {
      docTitle = block.replace(/^#\s+/, '').trim();
      currentSection.title = docTitle;
      currentSection.bodyParts.push(`
        <header class="chapter-header">
          ${mainWorkTitle ? `<div class="work-title">${escapeXml(mainWorkTitle)}</div>` : ''}
          <h1 class="chapter-title">${escapeXml(docTitle)}</h1>
        </header>
      `);
      continue;
    }

    if (block.startsWith('## ')) {
      const actTitle = block.replace(/^##\s+/, '').trim();
      if (currentSection.bodyParts.length > 0 && currentSection.id !== 'sec_intro') {
        sections.push(currentSection);
        currentSection = {
          id: `sec_${sections.length + 1}`,
          title: actTitle,
          bodyParts: []
        };
      } else if (currentSection.id === 'sec_intro') {
        currentSection.title = `${docTitle} · ${actTitle}`;
      }
      currentSection.bodyParts.push(`<h2 class="act-title">${escapeXml(actTitle)}</h2>`);
      continue;
    }

    if (/^\*\*【(?:INT\.\/EXT\.|INT\.|EXT\.)[\s\S]*】\*\*$/.test(block)) {
      const rawLoc = block
        .replace(/^\*\*【|】\*\*$/g, '')
        .replace(/^(?:INT\.\/EXT\.|INT\.|EXT\.)\s*/, '')
        .trim();
      currentSection.bodyParts.push(`<p class="scene-location">${escapeXml(rawLoc)}</p>`);
      continue;
    }

    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length > 1 && lines.every(l => /^\*\*【.*】\*\*$/.test(l))) {
      for (const l of lines) {
        if (/^\*\*【(?:INT\.\/EXT\.|INT\.|EXT\.)/.test(l)) {
          const rawLoc = l
            .replace(/^\*\*【|】\*\*$/g, '')
            .replace(/^(?:INT\.\/EXT\.|INT\.|EXT\.)\s*/, '')
            .trim();
          currentSection.bodyParts.push(`<p class="scene-location">${escapeXml(rawLoc)}</p>`);
        }
      }
      continue;
    }

    for (const l of lines) {
      currentSection.bodyParts.push(`<p class="para">${formatInlineXhtml(l)}</p>`);
    }
  }

  if (currentSection.bodyParts.length > 0) {
    sections.push(currentSection);
  }

  return { docTitle, sections };
}

function buildEpub(rawMd) {
  const { docTitle, sections } = parseCleanMarkdown(rawMd);
  const fullTitle = mainWorkTitle ? `${mainWorkTitle} - ${docTitle}` : docTitle;
  const bookUuid = crypto.randomUUID();
  const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const styleCss = `
@charset "UTF-8";
body {
  font-family: "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", serif;
  line-height: 1.82;
  margin: 0;
  padding: 0 2%;
  text-align: justify;
}
.chapter-header {
  margin-top: 1em;
  margin-bottom: 1.8em;
  padding-bottom: 0.6em;
  border-bottom: 1px solid #cccccc;
}
.work-title {
  font-size: 0.85em;
  color: #666666;
  margin-bottom: 0.3em;
}
.chapter-title {
  font-size: 1.45em;
  font-weight: bold;
  margin: 0;
}
.act-title {
  font-family: "Noto Sans SC", "Source Han Sans SC", "PingFang SC", sans-serif;
  font-size: 1.15em;
  font-weight: bold;
  margin-top: 1.6em;
  margin-bottom: 0.6em;
}
.scene-location {
  font-family: "Noto Sans SC", "Source Han Sans SC", "PingFang SC", sans-serif;
  font-size: 0.85em;
  color: #666666;
  margin-top: 0.8em;
  margin-bottom: 0.9em;
  text-indent: 0;
}
p.para {
  margin-top: 0;
  margin-bottom: 0.65em;
  text-indent: 2em;
}
`;

  const entries = [
    {
      name: 'mimetype',
      data: 'application/epub+zip',
      store: true // MUST be first and uncompressed per EPUB spec
    },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    },
    {
      name: 'OEBPS/style.css',
      data: styleCss.trim()
    }
  ];

  const manifestItems = [
    `<item id="css" href="style.css" media-type="text/css"/>`,
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`
  ];
  const spineItems = [];
  const navLiItems = [];
  const ncxNavPoints = [];

  sections.forEach((sec, idx) => {
    const fileName = `${sec.id}.xhtml`;
    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(sec.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${sec.bodyParts.join('\n')}
</body>
</html>`;

    entries.push({ name: `OEBPS/${fileName}`, data: xhtml });
    manifestItems.push(`<item id="${sec.id}" href="${fileName}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${sec.id}"/>`);
    navLiItems.push(`<li><a href="${fileName}">${escapeXml(sec.title)}</a></li>`);
    ncxNavPoints.push(`
    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(sec.title)}</text></navLabel>
      <content src="${fileName}"/>
    </navPoint>`);
  });

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="zh-CN" xml:lang="zh-CN">
<head>
  <meta charset="utf-8"/>
  <title>目录</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>目录</h1>
    <ol>
      ${navLiItems.join('\n      ')}
    </ol>
  </nav>
</body>
</html>`;

  const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:${bookUuid}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(fullTitle)}</text></docTitle>
  <navMap>
    ${ncxNavPoints.join('\n')}
  </navMap>
</ncx>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="zh-CN">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">urn:uuid:${bookUuid}</dc:identifier>
    <dc:title>${escapeXml(fullTitle)}</dc:title>
    <dc:language>zh-CN</dc:language>
    <dc:creator>SHOWROOM Author</dc:creator>
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`;

  entries.push({ name: 'OEBPS/nav.xhtml', data: navXhtml });
  entries.push({ name: 'OEBPS/toc.ncx', data: tocNcx });
  entries.push({ name: 'OEBPS/content.opf', data: contentOpf });

  return createZipBuffer(entries);
}

const rawMd = fs.readFileSync(inputPath, 'utf8');
const epubBuf = buildEpub(rawMd);
fs.writeFileSync(outputEpubPath, epubBuf);
console.log(`✅ Reflowable EPUB 3 : ${outputEpubPath} (${(epubBuf.length / 1024).toFixed(1)} KB)`);
