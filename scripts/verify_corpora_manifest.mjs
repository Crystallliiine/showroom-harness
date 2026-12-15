#!/usr/bin/env node
/**
 * Verifies local reference corpora placed in corpora/screenplays/ (or SHOWROOM_CORPORA_DIR)
 * against corpora/MANIFEST.json using SHA-256 checksums.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const manifestPath = path.join(ROOT, 'corpora', 'MANIFEST.json');
const corporaDir = process.env.SHOWROOM_CORPORA_DIR
  ? path.resolve(process.env.SHOWROOM_CORPORA_DIR)
  : path.join(ROOT, 'corpora', 'screenplays');

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!fs.existsSync(corporaDir)) {
  console.log(`[CORPORA INFO] Optional local corpora directory not present: ${corporaDir}`);
  console.log(`Manifest expects ${manifest.totalFiles} non-NSFW files (${manifest.totalMB} MB). Extract the separate course corpus archive there or pass SHOWROOM_CORPORA_DIR=<dir> to verify.`);
  process.exit(0);
}

let passed = 0;
const missing = [];
const mismatched = [];

for (const entry of manifest.files) {
  const full = path.join(corporaDir, entry.filename);
  if (!fs.existsSync(full)) {
    missing.push(entry.filename);
    continue;
  }
  const buf = fs.readFileSync(full);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (sha !== entry.sha256 || buf.length !== entry.bytes) {
    mismatched.push({ filename: entry.filename, expected: entry.sha256.slice(0, 12), actual: sha.slice(0, 12) });
  } else {
    passed++;
  }
}

if (missing.length === 0 && mismatched.length === 0) {
  console.log(`[CORPORA VERIFIED] ${passed}/${manifest.totalFiles} files matched MANIFEST.json SHA-256 (${manifest.totalMB} MB).`);
  process.exit(0);
} else {
  console.error(`[CORPORA MISMATCH] passed=${passed}/${manifest.totalFiles}, missing=${missing.length}, mismatched=${mismatched.length}`);
  if (missing.length) console.error('  Missing:', missing.join(', '));
  if (mismatched.length) console.error('  Mismatched:', JSON.stringify(mismatched));
  process.exit(1);
}
