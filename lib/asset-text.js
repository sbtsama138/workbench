'use strict';

/**
 * 文件档案库 · 关键词正文抽取（零依赖）
 * ---------------------------------------------------------------
 * 只服务「按关键词找文件」：
 *   - .docx / .pptx / .xlsx：手写最小 ZIP 读取（仅 stored / deflate），抽 XML 文本
 *   - .txt/.md/.csv/.json/.xml/.log/.ini/.yaml/.yml：直接读文本
 *   - PDF 与其它格式暂不抽正文（文件名、路径、备注仍可搜）
 * 失败一律返回空串，不影响建档/升版。
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OFFICE_EXTS = new Set(['.docx', '.pptx', '.xlsx']);
const PLAIN_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.xml', '.log', '.ini', '.yaml', '.yml']);
const MAX_OFFICE_BYTES = 20 * 1024 * 1024;
const MAX_XML_BYTES = 4 * 1024 * 1024;
const MAX_PLAIN_BYTES = 64 * 1024;

function decodeXml(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) {
      return safeFromCode(parseInt(h, 16));
    })
    .replace(/&#(\d+);/g, function (_, d) {
      return safeFromCode(parseInt(d, 10));
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}
function safeFromCode(n) {
  try {
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  } catch (_) {
    return '';
  }
}

function xmlToText(xml) {
  if (!xml) return '';
  return decodeXml(String(xml).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanText(s) {
  return String(s || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 读 ZIP 中央目录里的指定条目，返回 [{name, data:Buffer}]（只解压 match(name) 命中的） */
function readZipEntries(buf, match) {
  const out = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return out;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && off + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28);
    const elen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nlen);
    off += 46 + nlen + elen + clen;
    if (!match(name)) continue;
    if (lho + 30 > buf.length || buf.readUInt32LE(lho) !== 0x04034b50) continue;
    const ln = buf.readUInt16LE(lho + 26);
    const le = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + ln + le;
    if (start + csize > buf.length) continue;
    const comp = buf.subarray(start, start + csize);
    try {
      let data = null;
      if (method === 0) data = comp;
      else if (method === 8) data = zlib.inflateRawSync(comp, { maxOutputLength: MAX_XML_BYTES });
      if (data) out.push({ name: name, data: data });
    } catch (_) {
      /* 单个损坏条目不拖垮整份文件 */
    }
  }
  return out;
}

function officeXml(buf, ext) {
  const pick =
    ext === '.docx'
      ? function (name) {
          return name === 'word/document.xml';
        }
      : ext === '.pptx'
      ? function (name) {
          return /^ppt\/slides\/slide\d+\.xml$/.test(name);
        }
      : function (name) {
          return name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(name);
        };
  return readZipEntries(buf, pick)
    .sort(function (a, b) {
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    })
    .map(function (e) {
      return xmlToText(e.data.toString('utf8'));
    })
    .filter(Boolean)
    .join(' ');
}

/** 抽文件正文（给关键词搜索用）；不支持或读不到返回空串。 */

async function extractText(filePath) {
  try {
    const ext = path.extname(filePath || '').toLowerCase();
    if (PLAIN_EXTS.has(ext)) {
      const st = await fs.promises.stat(filePath);
      if (!st.isFile() || st.size === 0) return '';
      const buf = await fs.promises.readFile(filePath);
      return cleanText(buf.subarray(0, MAX_PLAIN_BYTES).toString('utf8')).slice(0, 8000);
    }
    if (!OFFICE_EXTS.has(ext)) return '';
    const st = await fs.promises.stat(filePath);
    if (!st.isFile() || st.size === 0 || st.size > MAX_OFFICE_BYTES) return '';
    const buf = await fs.promises.readFile(filePath);
    return cleanText(officeXml(buf, ext)).slice(0, 8000);
  } catch (_) {
    return '';
  }
}

module.exports = { extractText };
