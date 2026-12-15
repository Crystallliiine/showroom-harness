#!/usr/bin/env node
/**
 * Unified zero-dependency test runner for SHOWROOM harness.
 * Executes all core-guards, step3-planner, and danmaku-reader tests deterministically.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const suites = [
  { name: 'core-guards/slot_syntax (--self-test)', args: ['packages/core-guards/slot_syntax.mjs', '--self-test'] },
  { name: 'core-guards/check_dialogue_lock (--self-test, 13 suites)', args: ['packages/core-guards/check_dialogue_lock.mjs', '--self-test'] },
  { name: 'core-guards/slice_story_card (--self-test)', args: ['packages/core-guards/slice_story_card.mjs', '--self-test'] },
  { name: 'core-guards/radar_no_kpi (--self-test, 6 suites)', args: ['packages/core-guards/radar_no_kpi.mjs', '--self-test'] },
  { name: 'core-guards/unit_pipeline.test.mjs (37 unit tests)', args: ['--test', 'packages/core-guards/unit_pipeline.test.mjs'] },
  { name: 'step3-planner/slice_extractor (--self-test)', args: ['packages/step3-planner/scripts/slice_extractor.mjs', '--self-test'] },
  { name: 'step3-planner/s3v4_cli (--self-test)', args: ['packages/step3-planner/scripts/s3v4_cli.mjs', '--self-test'] },
  { name: 'step3-planner/check_card_s3v5 (--self-test)', args: ['packages/step3-planner/scripts/check_card_s3v5.mjs', '--self-test'] },
  {
    name: 'step3-planner/check_card_s3v5 (bundled example smoke)',
    args: [
      'packages/step3-planner/scripts/check_card_s3v5.mjs',
      '--card', 'packages/step3-planner/examples/sample_story_card.md',
      '--outline', 'packages/step3-planner/examples/sample_outline.md',
      '--target-cjk', '2000'
    ]
  },
  { name: 'danmaku-reader/tests/danmaku_v3.test.mjs (21 regression tests)', args: ['--test', 'packages/danmaku-reader/tests/danmaku_v3.test.mjs'] }
];

let failed = 0;
const t0 = Date.now();
for (const s of suites) {
  process.stdout.write(`\n=== [TEST] ${s.name} ===\n`);
  const res = spawnSync(process.execPath, s.args, { cwd: ROOT, stdio: 'inherit' });
  if (res.status !== 0) {
    console.error(`[FAIL] ${s.name} exited with code ${res.status}`);
    failed++;
  }
}

const ms = Date.now() - t0;
console.log(`\n========================================`);
if (failed === 0) {
  console.log(`[ALL PASS] ${suites.length}/${suites.length} test suites passed in ${ms} ms.`);
  process.exit(0);
} else {
  console.error(`[FAILED] ${failed}/${suites.length} test suite(s) failed (${ms} ms).`);
  process.exit(1);
}
