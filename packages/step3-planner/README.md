# `@showroom/step3-planner`

Agent-Native **Tool-in-the-Loop** structural planning toolkit (`s3v4` + `s3v5`) for compiling dehydrated **Bone / Vein / Skin** Story Cards with zero hand-counted character arithmetic tax.

## Architecture & Current Status

This package consolidates SHOWROOM's two validated Step 3 generations (see `../../ROADMAP.md` for the planned `s3v5.x` unification):

| Component | Role | Gate / Verification |
| :--- | :--- | :--- |
| `scripts/check_card_s3v5.mjs` | Strict expansion-headroom linter (`writerNonLockCjk <= 0.45× target`), 1:1 outline beat lock, zero `§4` parentheticals, zero meta-jargon, zero garbage-tic overflow | `--self-test` PASS |
| `scripts/s3v4_cli.mjs` | 4-in-1 Agent-Native CLI (`inspect-raw`, `validate-intake`, `audit-plan`, `compile`) | `--self-test` PASS |
| `scripts/s3v4_compiler.mjs` | Standalone single-pass beat/lock remapper (`plan.beat-numbering-sequential`) + configurable tuning-slice expansion (`SHOWROOM_SLICE_REGISTRY_JSON`) | Verified via `s3v4_cli --self-test` |
| `scripts/slice_extractor.mjs` | Fail-closed `§1` tuning-slice extractor (rejects `.pdf`, blacklist overlap, and `※` / `* * *` divider poison) | `--self-test` PASS |
| `skills/01..04.md` | Lean positive `s3v5` progressive skills (short-plan, craft core, card compiler SOP, card audit SOP) | Zero private fiction |
| `skills/s3v4_SKILL.md` + `s3v4_references/` | `s3v4` bidirectional No-Go charter and Bone/Vein/Skin reference cards | Zero private fiction |

## Quick Commands

```bash
# Run all self-tests (zero API cost, zero external dependencies)
node scripts/slice_extractor.mjs --self-test
node scripts/s3v4_cli.mjs --self-test
node scripts/check_card_s3v5.mjs --self-test

# Lint the bundled synthetic example Story Card against its outline
node scripts/check_card_s3v5.mjs \
  --card examples/sample_story_card.md \
  --outline examples/sample_outline.md \
  --target-cjk 2000
```
