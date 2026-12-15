/**
 * lib/ingest_v3.mjs
 * Self-contained heterogeneous corpus ingestion for Danmaku Reader v3:
 *   - Auto-encoding detection (strict UTF-8 -> native Node ICU GB18030 fallback)
 *   - Zero-dependency native .docx paragraph extractor (ZIP + word/document.xml)
 *   - Coordinate-aware PDF reconstruction (English screenplays + Chinese novels via lazy `unpdf`)
 *   - Corpus classification (narrative CN/JP/EN vs compilation vs non-narrative metadata/JSON)
 *   - Chapter-range slicing for multi-million-char full books (e.g. Lord of the Mysteries)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true });
const GB18030_DEC = new TextDecoder('gb18030', { fatal: false });

export function countCjk(s) {
  return (String(s || '').match(/[\u4e00-\u9fff]/g) || []).length;
}

export function countKana(s) {
  return (String(s || '').match(/[\u3040-\u30ff]/g) || []).length;
}

export function countNonWs(s) {
  return String(s || '').replace(/\s+/g, '').length;
}

export function countLatinWords(s) {
  return (String(s || '').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || []).length;
}

/**
 * Reads a text/markdown file with strict UTF-8 detection and native GB18030 fallback.
 */
export function readTextWithAutoEncoding(filePath) {
  const buf = fs.readFileSync(filePath);
  let encoding = 'utf-8';
  let rawText = '';
  try {
    rawText = UTF8_STRICT.decode(buf);
  } catch {
    encoding = 'gb18030';
    rawText = GB18030_DEC.decode(buf);
  }
  rawText = rawText.replace(/^\uFEFF/, '');
  return { rawText, encoding, bytes: buf.length };
}

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Minimal zero-dependency ZIP entry reader (supports method 0 store & method 8 deflate).
 */
function readZipEntryBuffer(zipBuf, targetName) {
  // Locate End of Central Directory record (0x06054b50) scanning backward
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65557);
  for (let i = zipBuf.length - 22; i >= minOffset; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('DOCX_INVALID_ZIP: missing EOCD signature');

  const cdEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  let ptr = cdOffset;

  for (let idx = 0; idx < cdEntries; idx++) {
    if (ptr + 46 > zipBuf.length || zipBuf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error('DOCX_INVALID_ZIP: corrupt central directory header');
    }
    const method = zipBuf.readUInt16LE(ptr + 10);
    const compressedSize = zipBuf.readUInt32LE(ptr + 20);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
    const name = zipBuf.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name !== targetName) continue;

    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`DOCX_INVALID_ZIP: corrupt local header for ${targetName}`);
    }
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = zipBuf.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) return Buffer.from(compressed);
    if (method === 8) return zlib.inflateRawSync(compressed);
    throw new Error(`DOCX_UNSUPPORTED_COMPRESSION: method=${method}`);
  }

  throw new Error(`DOCX_MISSING_ENTRY: ${targetName}`);
}

const DOCX_SKIP_SUBTREE_TAGS = new Set(['w:rt', 'w:del', 'w:delText', 'mc:Fallback']);

/**
 * Stack-based zero-dependency OOXML word/document.xml paragraph extractor:
 *   - Preserves <w:br/>, <w:cr/> as '\n' and <w:tab/> as '\t' inside paragraphs
 *   - Ignores self-closing empty <w:p/> without swallowing the next paragraph
 *   - Handles nested <w:p> (e.g. textboxes) without truncating outer paragraphs
 *   - Strips Japanese ruby furigana <w:rt>, tracked deletions <w:del>, and <mc:Fallback> duplicates
 */
export function extractDocxXmlParagraphs(xml) {
  const cleanXml = String(xml || '').replace(/<!--[\s\S]*?-->/g, '');
  const paragraphs = [];
  const pStack = [];
  const skipStack = [];
  let inText = false;

  const tokenRe = /<[^>]+>|[^<]+/g;
  let m;
  while ((m = tokenRe.exec(cleanXml)) !== null) {
    const tok = m[0];
    if (tok[0] === '<') {
      if (tok.startsWith('<?') || tok.startsWith('<!')) continue;
      const isClose = tok.startsWith('</');
      const isSelfClose = !isClose && /\/>\s*$/.test(tok);
      const nameMatch = tok.match(/^<\/?\s*([A-Za-z0-9_:-]+)/);
      if (!nameMatch) continue;
      const name = nameMatch[1];

      if (skipStack.length > 0) {
        if (!isClose && !isSelfClose && DOCX_SKIP_SUBTREE_TAGS.has(name)) {
          skipStack.push(name);
        } else if (isClose && skipStack[skipStack.length - 1] === name) {
          skipStack.pop();
        }
        continue;
      }

      if (!isClose && !isSelfClose && DOCX_SKIP_SUBTREE_TAGS.has(name)) {
        skipStack.push(name);
        continue;
      }

      if (name === 'w:p') {
        if (!isClose && !isSelfClose) {
          pStack.push({ parts: [], children: [] });
        } else if (isClose && pStack.length > 0) {
          const node = pStack.pop();
          const text = node.parts.join('').replace(/\r\n/g, '\n').trim();
          if (pStack.length > 0) {
            if (text) pStack[pStack.length - 1].children.push(text);
            if (node.children.length) pStack[pStack.length - 1].children.push(...node.children);
          } else {
            if (text) paragraphs.push(text);
            if (node.children.length) paragraphs.push(...node.children);
          }
        }
      } else if (name === 'w:t') {
        if (!isClose && !isSelfClose) inText = true;
        else if (isClose) inText = false;
      } else if (name === 'w:tab' && !isClose && pStack.length > 0) {
        pStack[pStack.length - 1].parts.push('\t');
      } else if ((name === 'w:br' || name === 'w:cr') && !isClose && pStack.length > 0) {
        pStack[pStack.length - 1].parts.push('\n');
      } else if (name === 'w:noBreakHyphen' && !isClose && pStack.length > 0) {
        pStack[pStack.length - 1].parts.push('-');
      }
    } else if (skipStack.length === 0 && inText && pStack.length > 0) {
      pStack[pStack.length - 1].parts.push(decodeXmlEntities(tok));
    }
  }

  return paragraphs;
}

/**
 * Zero-dependency .docx paragraph extractor reading word/document.xml directly.
 */
export function extractDocxDocument(filePath) {
  const buf = fs.readFileSync(filePath);
  const xmlBuf = readZipEntryBuffer(buf, 'word/document.xml');
  const xml = xmlBuf.toString('utf8');
  const paragraphs = extractDocxXmlParagraphs(xml);

  return {
    rawText: paragraphs.join('\n\n'),
    encoding: 'docx',
    bytes: buf.length,
    paraCount: paragraphs.length
  };
}

function isScreenplaySlugline(line) {
  return /^(?:\d+[A-Z]?\s+)?(?:INT\.?|EXT\.?|EST\.?|INT\.?\/EXT\.?|EXT\.?\/INT\.?|I\/E\.?)(?:\s+|[-—:])/i.test(line.trim());
}

export function isPdfPageNoise(line, x, pageWidth = 612, y = null, pageHeight = 792) {
  const t = line.trim();
  if (!t) return true;
  if (/^\d{1,4}\.?$/.test(t)) {
    const inHeaderFooterBand = (y !== null && pageHeight > 0) && (y < pageHeight * 0.12 || y > pageHeight * 0.88);
    const inRightPageNumMargin = x > pageWidth * 0.72;
    if (inHeaderFooterBand || inRightPageNumMargin) return true;
  }
  if (/^[-–—]\s*\d{1,4}\s*[-–—]$/.test(t)) return true;
  if (/^(?:\(MORE\)|CONTINUED:?|\(CONTINUED\)|\(CONT'D\)\s*)$/i.test(t)) return true;
  if (/^\d+\s+CONTINUED:?$/i.test(t)) return true;
  return false;
}

function joinLineTokens(tokens, isCjkDominant) {
  if (!tokens.length) return '';
  tokens.sort((a, b) => a.x - b.x);
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const seg = tokens[i].str;
    if (!seg) continue;
    if (!out) {
      out = seg;
      continue;
    }
    if (isCjkDominant) {
      const prevEnd = out[out.length - 1];
      const nextStart = seg[0];
      if (/[A-Za-z0-9]/.test(prevEnd) && /[A-Za-z0-9]/.test(nextStart)) {
        out += ' ' + seg;
      } else {
        out += seg;
      }
    } else {
      const prevEnd = out[out.length - 1];
      const nextStart = seg[0];
      const gap = tokens[i].x - (tokens[i - 1].x + (tokens[i - 1].w || 0));
      if (/\s$/.test(out) || /^\s/.test(seg)) {
        out += seg;
      } else if (gap > 2.5 || (/[A-Za-z0-9.,!?;:'"’”)]/.test(prevEnd) && /[A-Za-z0-9“"‘'(]/.test(nextStart) && gap > 1.2)) {
        out += ' ' + seg;
      } else {
        out += seg;
      }
    }
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

/**
 * Extracts clean lines/paragraphs from a PDF using lazily loaded `unpdf` + PDF.js text coordinates.
 */
export async function extractPdfDocument(filePath, { startPage = 1, endPage = null, maxPages = null } = {}) {
  let getDocumentProxy;
  try {
    ({ getDocumentProxy } = await import('unpdf'));
  } catch (err) {
    throw new Error(`PDF_UNAVAILABLE: install "unpdf" via npm install before ingesting .pdf files (${err.message})`);
  }

  const buf = new Uint8Array(fs.readFileSync(filePath));
  const pdf = await getDocumentProxy(buf);
  const totalPages = pdf.numPages;
  const from = Math.max(1, startPage);
  let to = endPage ? Math.min(totalPages, endPage) : totalPages;
  if (maxPages && to - from + 1 > maxPages) to = from + maxPages - 1;

  let sampleCjk = 0;
  let sampleLatin = 0;
  let sampleSluglines = 0;
  let sampleUpperCues = 0;
  const pageRawLines = [];

  for (let p = from; p <= to; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const pageWidth = viewport.width || 612;
    const pageHeight = viewport.height || 792;
    const tc = await page.getTextContent();
    const items = (tc.items || []).filter(it => typeof it.str === 'string' && it.str.length > 0);
    if (items.length === 0) continue;

    const rows = [];
    for (const it of items) {
      const x = it.transform?.[4] ?? 0;
      const y = it.transform?.[5] ?? 0;
      const w = it.width ?? 0;
      let row = rows.find(r => Math.abs(r.y - y) <= 3.2);
      if (!row) {
        row = { y, minX: x, tokens: [] };
        rows.push(row);
      }
      row.minX = Math.min(row.minX, x);
      row.tokens.push({ str: it.str, x, w });
    }
    rows.sort((a, b) => b.y - a.y);

    const pageRawStr = items.map(it => it.str).join('');
    const pCjk = countCjk(pageRawStr) + countKana(pageRawStr);
    const pLat = countLatinWords(pageRawStr);
    sampleCjk += pCjk;
    sampleLatin += pLat;
    const pageCjkDom = pCjk > pLat * 1.5;

    const builtRows = [];
    for (const r of rows) {
      const text = joinLineTokens(r.tokens, pageCjkDom);
      if (!text) continue;
      if (isPdfPageNoise(text, r.minX, pageWidth, r.y, pageHeight)) continue;
      if (isScreenplaySlugline(text)) sampleSluglines++;
      if (r.minX > pageWidth * 0.28 && text.length <= 44 && /^[A-Z0-9][A-Z0-9 .'\-]+(?:\s*\([^)]+\))*$/.test(text)) {
        sampleUpperCues++;
      }
      builtRows.push({ text, x: r.minX, y: r.y });
    }

    if (p <= 4) {
      const joined = builtRows.map(r => r.text).join('\n');
      const isCover = builtRows.length <= 6 && (
        /\bby\b/i.test(joined) ||
        /draft|revised|screenplay|written by/i.test(joined) ||
        /目录|献给|纪念我的|译后记|版权/i.test(joined) ||
        builtRows.length <= 3
      );
      const isToc = builtRows.length <= 20 && /目录/.test(joined) && /第一[部章节]/.test(joined);
      if (isCover || isToc) continue;
    }

    pageRawLines.push({ page: p, rows: builtRows, pageWidth });
  }

  const isCjkBook = sampleCjk > sampleLatin * 1.2;
  const isScreenplay = !isCjkBook && (sampleSluglines >= 1 || sampleUpperCues >= 4);

  const dys = [];
  const xs = [];
  for (const pg of pageRawLines) {
    for (let i = 0; i < pg.rows.length; i++) {
      xs.push(Math.round(pg.rows[i].x));
      if (i > 0) {
        const dy = pg.rows[i - 1].y - pg.rows[i].y;
        if (dy > 4 && dy < 45) dys.push(dy);
      }
    }
  }
  dys.sort((a, b) => a - b);
  const medianDy = dys.length ? dys[Math.floor(dys.length * 0.45)] : 14;
  xs.sort((a, b) => a - b);
  const leftMargin = xs.length ? xs[Math.floor(xs.length * 0.12)] : 72;

  const outputBlocks = [];

  if (isScreenplay) {
    let curBlock = null;
    const flush = () => {
      if (curBlock && curBlock.lines.length) {
        outputBlocks.push(curBlock.lines.join('\n'));
      }
      curBlock = null;
    };

    for (const pg of pageRawLines) {
      for (let i = 0; i < pg.rows.length; i++) {
        const r = pg.rows[i];
        const prev = i > 0 ? pg.rows[i - 1] : null;
        const dy = prev ? (prev.y - r.y) : medianDy * 2;
        const t = r.text.trim();

        if (isScreenplaySlugline(t)) {
          flush();
          outputBlocks.push(t);
          continue;
        }
        if (/^(?:FADE IN:|FADE OUT\.|CUT TO:|CUT TO BLACK\.|DISSOLVE TO:|THE END\.?)$/i.test(t)) {
          flush();
          outputBlocks.push(t);
          continue;
        }

        const isCharCue = (
          r.x > leftMargin + 70 &&
          t.length <= 48 &&
          /^[A-Z0-9][A-Z0-9 .'\-]+(?:\s*\([^)]+\))*$/.test(t) &&
          !/^(?:CONTINUED|MORE|CUT TO|FADE|ANGLE ON|CLOSE ON|BACK TO|PULL BACK|MOVE IN|SMASH CUT)/.test(t)
        );
        const isDialogueX = r.x > leftMargin + 30 && r.x <= leftMargin + 135;

        if (isCharCue) {
          flush();
          curBlock = { kind: 'dialogue', lines: [t] };
          continue;
        }

        if (curBlock && curBlock.kind === 'dialogue' && (isDialogueX || /^\(.*\)$/.test(t)) && dy <= medianDy * 1.75) {
          const prevLine = curBlock.lines[curBlock.lines.length - 1];
          if (curBlock.lines.length === 1 || /^\(.*\)$/.test(t) || /^\(.*\)$/.test(prevLine)) {
            curBlock.lines.push(t);
          } else {
            curBlock.lines[curBlock.lines.length - 1] = `${prevLine} ${t}`;
          }
          continue;
        }

        const sameActionFlow = (
          curBlock &&
          curBlock.kind === 'action' &&
          dy <= medianDy * 1.48 &&
          Math.abs(r.x - leftMargin) <= 22
        );
        if (sameActionFlow) {
          curBlock.lines[curBlock.lines.length - 1] += ' ' + t;
        } else {
          flush();
          curBlock = { kind: 'action', lines: [t] };
        }
      }
    }
    flush();
  } else if (isCjkBook) {
    let curPara = '';
    const flush = () => {
      const s = curPara.trim();
      if (s) outputBlocks.push(s);
      curPara = '';
    };

    for (const pg of pageRawLines) {
      for (let i = 0; i < pg.rows.length; i++) {
        const r = pg.rows[i];
        const prev = i > 0 ? pg.rows[i - 1] : null;
        const dy = prev ? (prev.y - r.y) : 0;
        const t = r.text.trim();
        const isIndented = r.x >= leftMargin + 14;
        const isHeading = /^(?:第[一二三四五六七八九十百千0-9]+[部卷章节回]|译后记|序言|前言|尾声)/.test(t) && t.length <= 24;
        const isBigGap = prev && dy > medianDy * 1.28;

        if (isHeading) {
          flush();
          outputBlocks.push(t);
          continue;
        }
        if (isIndented || isBigGap) {
          flush();
          curPara = t;
        } else {
          curPara += t;
        }
      }
    }
    flush();
  } else {
    let curPara = '';
    const flush = () => {
      const s = curPara.trim();
      if (s) outputBlocks.push(s);
      curPara = '';
    };
    for (const pg of pageRawLines) {
      for (let i = 0; i < pg.rows.length; i++) {
        const r = pg.rows[i];
        const prev = i > 0 ? pg.rows[i - 1] : null;
        const dy = prev ? (prev.y - r.y) : 0;
        if (prev && dy > medianDy * 1.4) {
          flush();
          curPara = r.text;
        } else {
          curPara = curPara ? `${curPara} ${r.text}` : r.text;
        }
      }
    }
    flush();
  }

  const totalExtractedChars = outputBlocks.join('').trim().length;
  const detectedPdfKind = totalExtractedChars < 30
    ? 'scanned_pdf_no_text_layer'
    : (isScreenplay ? 'narrative_en_screenplay' : (isCjkBook ? 'narrative_cn_pdf' : 'narrative_en_pdf'));

  return {
    rawText: outputBlocks.join('\n\n'),
    encoding: 'pdf',
    totalPages,
    extractedPages: `${from}-${to}`,
    detectedPdfKind,
    metrics: { medianDy: Math.round(medianDy * 10) / 10, leftMargin, sluglines: sampleSluglines }
  };
}

/**
 * Classifies whether a file is playable narrative text vs research/compilation/JSON wrapper.
 */
export function classifyCorpus(filePath, rawText, pdfKind = null) {
  const base = path.basename(filePath);
  const trimmed = rawText.trim();

  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || /^\{"response":/.test(trimmed)) {
    return { corpusKind: 'non_narrative_meta', playable: false, reason: 'json_wrapper_dump' };
  }

  if (/(?:长评与爆火原因汇编|笔法比对|拉片|抓取合集)/.test(base)) {
    return { corpusKind: 'compilation_or_research', playable: false, reason: 'research_compilation_filename' };
  }

  if (pdfKind) {
    if (pdfKind === 'scanned_pdf_no_text_layer') {
      return { corpusKind: pdfKind, playable: false, reason: 'pdf_no_extractable_text_layer_ocr_required' };
    }
    return { corpusKind: pdfKind, playable: true, reason: 'pdf_extracted' };
  }

  const cjk = countCjk(rawText);
  const kana = countKana(rawText);
  const latin = countLatinWords(rawText);
  const chapterHits = (rawText.match(/^[ \t　]*第[零一二三四五六七八九十百千0-9０-９]+[章节话話回][ \t　]*[^\r\n]{0,40}$/gm) || []).length;

  if (chapterHits >= 20 && (cjk + kana) > 100000) {
    return { corpusKind: 'multi_chapter_book', playable: true, reason: `full_book_${chapterHits}_chapters` };
  }

  if (kana >= 30 && kana > cjk * 0.4) {
    return { corpusKind: 'narrative_jp', playable: true, reason: 'japanese_narrative' };
  }
  if ((cjk + kana) >= latin) {
    return { corpusKind: 'narrative_cn', playable: true, reason: 'chinese_narrative' };
  }
  return { corpusKind: 'narrative_en', playable: true, reason: 'english_narrative' };
}

/**
 * Extracts a contiguous range of chapters (e.g. "1-3" or "2") from a multi-chapter text file,
 * discarding front-matter / book synopses / site watermarks before the first target chapter.
 */
export function sliceChapterRange(rawText, chapterSpec) {
  if (!chapterSpec) return { text: rawText, sliced: false, matchedChapters: [] };
  const m = String(chapterSpec).trim().match(/^(\d+)(?:-(\d+))?$/);
  if (!m) throw new Error(`INVALID_CHAPTER_SPEC: ${chapterSpec} (expected e.g. "1-3" or "2")`);
  const startIdx = parseInt(m[1], 10);
  const endIdx = m[2] ? parseInt(m[2], 10) : startIdx;

  const lines = rawText.split(/\r?\n/);
  const chapterStarts = [];
  const chRe = /^[ \t　]*(?:##\s*)?(?:第[零一二三四五六七八九十百千0-9０-９]+[卷部]\s+)?第[零一二三四五六七八九十百千0-9０-９]+[章节话話回](?:\s*[^\r\n]{0,45})?$/;

  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t || t.length > 55) continue;
    if (chRe.test(t)) {
      chapterStarts.push({ index: chapterStarts.length + 1, lineNo: i, title: t });
    }
  }

  if (chapterStarts.length === 0) {
    throw new Error(`NO_CHAPTER_HEADERS_FOUND for spec ${chapterSpec}`);
  }

  const first = chapterStarts[startIdx - 1];
  if (!first) throw new Error(`CHAPTER_OUT_OF_RANGE: requested ${startIdx}, total=${chapterStarts.length}`);
  const afterLast = chapterStarts[endIdx];
  const endLine = afterLast ? afterLast.lineNo : lines.length;

  const slicedLines = lines.slice(first.lineNo, endLine);
  return {
    text: slicedLines.join('\n'),
    sliced: true,
    totalChaptersDetected: chapterStarts.length,
    matchedChapters: chapterStarts.slice(startIdx - 1, endIdx).map(c => c.title)
  };
}

/**
 * Unified loader entry point for .txt, .md, .docx, and .pdf.
 */
export async function ingestFile(filePath, options = {}) {
  const absPath = path.resolve(filePath);
  const ext = path.extname(absPath).toLowerCase();

  let loaded;
  let pdfMeta = null;
  if (ext === '.pdf') {
    loaded = await extractPdfDocument(absPath, {
      startPage: options.startPage || 1,
      endPage: options.endPage || null,
      maxPages: options.maxPages || null
    });
    pdfMeta = {
      totalPages: loaded.totalPages,
      extractedPages: loaded.extractedPages,
      metrics: loaded.metrics
    };
  } else if (ext === '.docx') {
    loaded = extractDocxDocument(absPath);
  } else {
    loaded = readTextWithAutoEncoding(absPath);
  }

  const classification = classifyCorpus(absPath, loaded.rawText, loaded.detectedPdfKind || null);
  let workingText = loaded.rawText;
  let sliceMeta = null;

  if (options.chapters) {
    const s = sliceChapterRange(workingText, options.chapters);
    workingText = s.text;
    sliceMeta = {
      spec: options.chapters,
      totalChaptersDetected: s.totalChaptersDetected,
      matchedChapters: s.matchedChapters
    };
  }

  return {
    filePath: absPath,
    fileName: path.basename(absPath),
    ext,
    encoding: loaded.encoding,
    ...classification,
    pdfMeta,
    sliceMeta,
    rawText: workingText
  };
}
