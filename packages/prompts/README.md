# `@showroom/prompts`

Sanitized, genre-agnostic role prompt packs and engineering charter for the SHOWROOM dual-regime writing harness.

## Included Assets

| File | Scope | Status |
| :--- | :--- | :---: |
| `prompts_track_a_drama.md` | Track A (Dialogue, Drama & Subtext): `Step 4.0`, `Step 4.1`, `Step 4.2`, `Step 5`, `Step 6A v4.1-final`, `Step 6B` | Sealed Base |
| `prompts_track_b_action.md` | Track B (High-Intensity Physical & Action Choreography): `PPL 3.2` 4-pillar `reset_v1` + `Step 5 v3` | Sanitized Beta |
| `step6a_tuning_forks_v4_1.md` | Universal sanitized Human-Gated Tuning Fork #2 for `Step 6A v4.1-final` | Sealed (`v4.1-final`) |
| `skills/pipeline-engineering-audit/SKILL.md` | Portable Software Engineering Charter (telemetry, isolation, short sessions) | Sealed |

## Cryptographic Prompt Lock (`BASE_PROMPT_SHA256`)

To prevent silent prompt drift across experiments or subagent dispatches, compute and pin the SHA-256 fingerprint before running live evaluations:

```bash
node -e "const fs=require('fs'),c=require('crypto'); for(const f of process.argv.slice(1)) console.log(c.createHash('sha256').update(fs.readFileSync(f)).digest('hex'), f)" \
  packages/prompts/prompts_track_a_drama.md \
  packages/prompts/prompts_track_b_action.md \
  packages/prompts/step6a_tuning_forks_v4_1.md
```
