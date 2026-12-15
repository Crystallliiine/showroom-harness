# `@showroom/danmaku-reader` (`v3.0.0`)

Self-contained progressive System-1 cold-reader harness for evaluating real-time **Reading Pressure vs. Reading Gravity** across Chinese, Japanese, and English long-form fiction without Goodharting or hindsight bias.

## Core Design Principles (Upgraded After `v2` Positive-Control Post-Mortem)

1. **Event-Unit Viewports Aligned to Human Reading Windows (`event_unit` / `event_unit_jp`)**:
   - Chinese default: `1,400–2,350` non-whitespace chars (hard max `2,800`), aligned to human 1.5–2.5 min event-model chunks (Zacks et al. 2007; Brysbaert 2019), eliminating the *Turn-Count Time Dilation* distortion observed in `v2`'s 500-char frames.
   - Japanese default: `1,850–3,850` non-whitespace chars (hard max `4,200`) with kana-density compensation and episode-boundary hard splits.
   - Includes `MATCH_CUT_DASH_LOCK` to prevent splitting immediately before `——` match-cut continuations.
2. **Zero-Attitude-Caricature Personas (`config/persona_profiles_v3.json`)**:
   - **7/7 Anti-Leakage & Zero-Performance Static Gate** blocks both spoiler metadata and demand-characteristic attitude adjectives (e.g., `"nitpicky/harsh/merciless"`), curbing *Task-Performative Roleplay* (Orne 1962; Cheng et al. ACL 2023).
3. **Explicit Arc Framing (`--arc-mode serial_episode | standalone_short`)**:
   - Declares serial vs. standalone format without leaking total chapter counts or countdowns, curing false closure penalties on Episode 1 hooks.
4. **Ephemeral Side-Channel Probes (`--primacy-fork`, `--mem-probe`)**:
   - Fork-and-discard probes capture initial trust ($P_0$) and pretraining memorization contamination (`contaminated=true|false`) with `0%` main-stream pollution.
5. **Zero-Dependency Heterogeneous Ingestion (`lib/ingest_v3.mjs`)**:
   - UTF-8 / GB18030 auto-detection, multi-chapter slicing (`--chapters 1-3`), native zero-dep `.docx` XML reader, and lazy optional `unpdf` PDF extraction.

## Quick Commands

```bash
# Run all 21 automated regression tests (0 API cost, works offline without external corpora)
node --test tests/danmaku_v3.test.mjs

# Optional: run tests against real local corpora directory
SHOWROOM_CORPORA_DIR=../../corpora/screenplays node --test tests/danmaku_v3.test.mjs

# Offline compile & 7/7 anti-leakage gate preview
node cli_prepare_v3.mjs \
  --input "<path/to/story.md>" \
  --persona acgn_drama_veteran \
  --preset event_unit \
  --context-mode classic

# Live run against bare Anthropic HTTP API (supply key via --key-file or env; never commit keys)
node run_danmaku_v3.mjs \
  --input "<path/to/story.md>" \
  --key-file "<path/to/key.txt>" \
  --persona acgn_drama_veteran \
  --preset event_unit \
  --context-mode classic \
  --arc-mode serial_episode \
  --effort low \
  --primacy-fork \
  --out-report "out_report.md" \
  --out-tel "out_tel.json"
```
