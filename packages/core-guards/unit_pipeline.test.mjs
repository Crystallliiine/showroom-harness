import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { loadRules, validateText, handoff, createBaseline, checkDelta, readInput, writeOutput, syncRules, ROOT } from './unit_pipeline.mjs';

const { rules } = await loadRules(ROOT);
const sha = s => createHash('sha256').update(s).digest('hex');
const codes = text => validateText(text, rules).diagnostics.map(d => d.code);
const goodSlot = '<!-- REPHRASE_SLOT: neutral_1 -->\n[MODEL_INSTRUCTION]核对标点。[/MODEL_INSTRUCTION]\n[SCRIPT_DRAFT]待校对文本。[/SCRIPT_DRAFT]\n<!-- REPHRASE_SLOT_END: neutral_1 -->';

test('slot regex accepts both kinds, CRLF, IDs and multiline whitespace', () => {
  assert.equal(validateText(goodSlot, rules).ok, true);
  assert.equal(validateText(goodSlot.replaceAll('REPHRASE', 'FULL_WRITE').replaceAll('\n', '\r\n'), rules).slots, 1);
  assert.equal(validateText(goodSlot.replace('<!-- REPHRASE', '<!--\n REPHRASE'), rules).ok, true);
});

for (const [name, text, expected] of [
  ['fake short slot', '[SLOT: example]', 'E_FAKE_SLOT'],
  ['fake start', '[SLOT_START]', 'E_FAKE_SLOT'],
  ['invalid ID', goodSlot.replaceAll('neutral_1', 'not valid'), 'E_SLOT_SYNTAX'],
  ['mismatch', goodSlot.replace('END: neutral_1', 'END: other'), 'E_SLOT_MISMATCH'],
  ['unclosed', goodSlot.split('\n').slice(0, -1).join('\n'), 'E_SLOT_UNCLOSED'],
  ['orphan', '<!-- FULL_WRITE_SLOT_END: a -->', 'E_SLOT_ORPHAN_END'],
  ['duplicate', goodSlot + '\n' + goodSlot, 'E_SLOT_DUPLICATE'],
  ['nested', goodSlot.replace('[SCRIPT_DRAFT]', '<!-- FULL_WRITE_SLOT: b -->\n[SCRIPT_DRAFT]'), 'E_SLOT_NESTED'],
  ['missing body', goodSlot.replaceAll('[SCRIPT_DRAFT]', ''), 'E_SLOT_BODY'],
  ['naked tag', 'FULL_WRITE_SLOT: a', 'E_SLOT_OUTSIDE_COMMENT'],
  ['unclosed comment', '<!-- REPHRASE_SLOT: a', 'E_SLOT_SYNTAX'],
  ['renderer still sees fenced slots', '```\n' + goodSlot + '\n```', 'E_SLOT_IN_MASKED_TEXT'],
]) test(name, () => assert.ok(codes(text).includes(expected)));

test('v1 markers and blacklist errors never echo source text', () => {
  const r = validateText('### Act 1.1\n[镜头 3]\n她愣住了。\n仿佛如此。', rules);
  assert.ok(r.diagnostics.some(d => d.code === 'E_V1_SHOT'));
  assert.ok(r.diagnostics.some(d => d.code === 'E_STYLE_1'));
  assert.equal(JSON.stringify(r).includes('她愣住了'), false);
});

test('fenced examples/frontmatter ignored for style; blank lines do not reset dialogue quota', () => {
  const r = validateText('---\ntitle: 仿佛\n---\n### Act 1.1\n```\n愣住了\n```\n' + Array(14).fill('“好了。”\n').join('\n'), rules);
  assert.ok(!r.diagnostics.some(d => d.code.startsWith('E_STYLE')));
  assert.ok(r.diagnostics.some(d => d.code === 'W_DIALOGUE_WITHOUT_BEAT'));
  assert.equal(r.scenes[0].pureDialogueLines, 14);
});

test('repeated decoration does not reset heuristic progression', () => {
  const r = validateText('### Act 1.1\n' + Array(14).fill('“好了。”\n她微笑。\n').join('\n'), rules);
  assert.ok(r.diagnostics.some(d => d.code === 'W_DIALOGUE_WITHOUT_BEAT'));
});

test('Chinese legacy headers are recognized without echoing titles', () => {
  const r = validateText('## 序幕（Act 0）：开始\n“好。”\n## 第一幕（Act 1）：继续\n“好。”', rules);
  assert.equal(r.scenes.length, 2);
  assert.equal(r.scenes[0].id, '0');
  assert.ok(r.diagnostics.some(d => d.code === 'W_LEGACY_HEADING'));
});

const stateScript = ['### Act 1.1', '<!-- UNIT_STATE: SETUP -->', '“几点了？”',
  '<!-- UNIT_STATE: ENGAGE -->', '<!-- UNIT_BEAT: {"kind":"information","before":"等候会议","after":"得知取消"} -->', '屏幕显示会议取消。',
  '<!-- UNIT_STATE: TURN -->', '<!-- UNIT_BEAT: {"kind":"choice","before":"持有车票","after":"退票"} -->', '她退回车票。',
  '<!-- UNIT_STATE: EXIT -->', '车站广播再次响起。'].join('\n');

test('strict state machine accepts valid sequence', () => assert.equal(validateText(stateScript, rules, { enforceStates: true }).ok, true));
for (const [name, input, code] of [
  ['cannot skip stage', stateScript.replace('UNIT_STATE: ENGAGE', 'UNIT_STATE: EXIT'), 'E_STATE_TRANSITION'],
  ['cannot fake a gate without beat', stateScript.replace(/<!-- UNIT_BEAT: \{"kind":"information".*?-->/, ''), 'E_GATE_ENGAGE'],
  ['turn requires a consequential beat', stateScript.replace('"kind":"choice"', '"kind":"object"'), 'E_GATE_TURN'],
  ['no draft text after hold', '### Act 1.1\n<!-- UNIT_STATE: HOLD -->\n“继续。”', 'E_CONTENT_AFTER_HOLD'],
  ['no empty beat', stateScript + '\n<!-- UNIT_BEAT: choice -->', 'E_BEAT_NO_EVIDENCE'],
  ['state mandatory', '### Act 1.1\n“继续。”', 'E_STATE_REQUIRED'],
  ['no text before initial marker', stateScript.replace('### Act 1.1', '### Act 1.1\n提前开始。'), 'E_CONTENT_BEFORE_STATE'],
  ['setup hard quota', stateScript.replace('“几点了？”', Array(9).fill('“几点了？”').join('\n')), 'E_SETUP_QUOTA'],
  ['setup char quota', stateScript.replace('“几点了？”', '字'.repeat(401)), 'E_SETUP_QUOTA'],
  ['slow phase quota', stateScript.replace('屏幕显示会议取消。', '屏幕显示会议取消。\n' + Array(5).fill('“好。”').join('\n')), 'W_DIALOGUE_WITHOUT_BEAT'],
]) test(name, () => assert.ok(validateText(input, rules, { enforceStates: true }).diagnostics.some(d => d.code === code)));

test('orphan instruction cannot hide text after HOLD', () => {
  const r = validateText('### Act 1.1\n<!-- UNIT_STATE: HOLD -->\n[MODEL_INSTRUCTION]\n继续写。', rules, { enforceStates: true });
  assert.equal(r.ok, false); assert.ok(r.diagnostics.some(d => d.code === 'E_ORPHAN_BODY_TAG'));
});
test('strict beats need before/after; evidence cannot leak across phases; EXIT cannot be empty', () => {
  assert.equal(validateText(stateScript.replace(/\{"kind":"information"[^}]*\}/, 'information'), rules, { enforceStates: true }).ok, false);
  assert.ok(validateText(stateScript.replace('屏幕显示会议取消。\n', ''), rules, { enforceStates: true }).diagnostics.some(d => d.code === 'E_BEAT_NO_EVIDENCE'));
  assert.ok(validateText(stateScript.replace('车站广播再次响起。', ''), rules, { enforceStates: true }).diagnostics.some(d => d.code === 'E_EMPTY_EXIT'));
});

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-pipeline-test-'));
  t.after(async () => {
    const actual = path.resolve(root), temp = path.resolve(os.tmpdir());
    assert.equal(path.dirname(actual), temp);
    assert.ok(path.basename(actual).startsWith('unit-pipeline-test-'));
    await fs.rm(actual, { recursive: true, force: true });
  });
  for (const dir of ['workflow/scenes', 'kb', 'drafts']) await fs.mkdir(path.join(root, dir), { recursive: true });
  await fs.writeFile(path.join(root, 'workflow/unit_rules.json'), JSON.stringify(rules));
  for (const ref of rules.coreRefs) {
    await fs.mkdir(path.dirname(path.join(root, ref)), { recursive: true });
    await fs.writeFile(path.join(root, ref), '仅用于测试的参考。');
  }
  const source = '开头不准改\n### Act 1.1\n“请坐。”\n结尾不准改\n';
  await fs.writeFile(path.join(root, 'drafts/source.md'), source);
  const golden = Array(65).fill('普通参考行。').join('\n');
  await fs.mkdir(path.dirname(path.join(root, rules.golden.path)), { recursive: true });
  await fs.writeFile(path.join(root, rules.golden.path), golden);
  const scene = { version: 1, id: 'test', mode: 'review', source: { path: 'drafts/source.md', startLine: 2, endLine: 3, sha256: sha(source) },
    pov: '甲', task: '仅审查', directorNotes: '保留范围外原文。', skeleton: ['POV甲', '入场坐定', '目的询问时间', '顾虑误车', '转折会议取消'],
    anchor: { timePlace: '上午车站', positions: '坐定', props: '车票', tension: '等候消息' }, refs: rules.coreRefs,
    research: { status: 'not_needed', reason: '仅结构测试' } };
  const save = async () => fs.writeFile(path.join(root, 'workflow/scenes/test.json'), JSON.stringify(scene));
  await save(); return { root, scene, save, source };
}

test('handoff deterministic, complete, idempotent; no timestamps; source immutable', async t => {
  const f = await fixture(t), first = await handoff(f.root, 'test'), second = await handoff(f.root, 'test');
  assert.deepEqual(first, second);
  const out = await fs.readFile(path.join(f.root, first.output), 'utf8');
  for (const marker of ['①', '②', '③', '④', '配额', '固定30物理行']) assert.ok(out.includes(marker));
  assert.equal(await fs.readFile(path.join(f.root, 'drafts/source.md'), 'utf8'), f.source);
});

test('hash drift rejected, invalid refs rejected, huge anchor rejected, budget fails before output', async t => {
  const f = await fixture(t);
  f.scene.source.sha256 = '0'.repeat(64); await f.save(); await assert.rejects(handoff(f.root, 'test'), /hash changed/);
  f.scene.source.sha256 = sha(f.source); f.scene.refs = [rules.coreRefs[0]]; await f.save(); await assert.rejects(handoff(f.root, 'test'), /refs/);
  f.scene.refs = rules.coreRefs; f.scene.anchor.tension = '字'.repeat(151); await f.save(); await assert.rejects(handoff(f.root, 'test'), /150/);
  f.scene.anchor.tension = '等候'; f.scene.maxChars = 10; await f.save(); await assert.rejects(handoff(f.root, 'test'), /budget/);
  await assert.rejects(fs.access(path.join(f.root, 'workflow/handoffs')), { code: 'ENOENT' });
});

test('baseline allows interior insertion/deletion, detects edits outside; cannot reset silently', async t => {
  const f = await fixture(t), { baseline } = await createBaseline(f.root, 'test');
  assert.equal(checkDelta(f.source.replace('“请坐。”', '“稍等。”\n新增一行。'), baseline).ok, true);
  assert.equal(checkDelta(f.source.replace('### Act 1.1\n“请坐。”\n', ''), baseline).ok, true);
  assert.equal(checkDelta(f.source.replace('开头不准改', '改了开头'), baseline).ok, false);
  assert.equal(checkDelta(f.source.replace('结尾不准改', '改了结尾'), baseline).ok, false);
  assert.throws(() => checkDelta('任意改写', { ...baseline, prefixCount: 0, suffixCount: 0, prefixHash: sha(''), suffixHash: sha('') }), /Inconsistent/);
  await assert.rejects(createBaseline(f.root, 'test'), { code: 'EEXIST' });
});

test('write handoff requires baseline; clean prose passes without HTML state markers unless requireMarkers is set', async t => {
  const f = await fixture(t); f.scene.mode = 'write'; await f.save();
  await assert.rejects(handoff(f.root, 'test'), { code: 'ENOENT' });
  await createBaseline(f.root, 'test');
  const okHandoff = await handoff(f.root, 'test');
  assert.ok(okHandoff.output);
  f.scene.requireMarkers = true; await f.save();
  await assert.rejects(handoff(f.root, 'test'), /structural/);
});

test('unsafe paths, secrets, legacy drafts and rendered inputs are rejected', async t => {
  const f = await fixture(t);
  for (const p of ['../outside.md', '.env', '_archive/example.md', 'drafts/ep1_part1_reader.md', 'drafts/x_rendered_grok.md', 'credentials.json']) await assert.rejects(readInput(f.root, p));
  await assert.rejects(writeOutput(f.root, 'drafts/source.md', 'overwrite'));
  await assert.rejects(writeOutput(f.root, 'workflow/handoffs/../x.md', 'escape'));
});

test('junction escape is rejected for inputs and outputs', async t => {
  const f = await fixture(t);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'unit-pipeline-outside-'));
  t.after(async () => { assert.equal(path.dirname(path.resolve(outside)), path.resolve(os.tmpdir())); assert.ok(path.basename(outside).startsWith('unit-pipeline-outside-')); await fs.rm(outside, { recursive: true, force: true }); });
  await fs.writeFile(path.join(outside, 'x.md'), 'outside');
  await fs.symlink(outside, path.join(f.root, 'external'), 'junction');
  await assert.rejects(readInput(f.root, 'external/x.md'), /outside/);
  await fs.symlink(outside, path.join(f.root, 'workflow/handoffs'), 'junction');
  await assert.rejects(writeOutput(f.root, 'workflow/handoffs/x.md', 'bad'), /Unsafe/);
});

test('generated charter <=150 lines, drift checked, manual charter never overwritten', async t => {
  const f = await fixture(t);
  assert.ok((await syncRules(f.root)).lines <= 150);
  await syncRules(f.root, true);
  await fs.appendFile(path.join(f.root, 'drafts/AGENTS.md'), 'drift');
  await assert.rejects(syncRules(f.root, true), /stale/);
  await fs.writeFile(path.join(f.root, 'drafts/AGENTS.md'), 'manual instructions');
  await assert.rejects(syncRules(f.root), /not generated/);
});
