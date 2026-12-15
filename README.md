# SHOWROOM — Biomimetic Multi-Agent Creative Writing Harness

> **Empirical engineering around the non-quantifiability of long-form creative writing:** zero-dependency deterministic guardrails, Agent-Native Tool-in-the-Loop structural planning, flow-protected positive drafting calibrated by Human-Gated Tuning Forks, and an event-unit System-1 Danmaku cold-reader.

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-brightgreen.svg)](#quickstart)
[![Zero Core Dependencies](https://img.shields.io/badge/Core%20Dependencies-0-blue.svg)](#repository-structure)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Originating from our **HKU COMP7607 (Natural Language Processing)** empirical research project and actively maintained as an open-source writing harness, **SHOWROOM** asks not *"how to reduce literary quality to a scalar reward,"* but **how to architect rigorous boundaries around non-quantifiable creative flow**:

- **Offload verifiable invariants to `~0.05 s` zero-dependency code** (verbatim dialogue locks, `--auto-snap`, SHA-256 non-target range protection, slot tag balance, non-KPI coordinate radar, expansion-headroom & anti-spoiler Story Card slicing).
- **Keep prose drafting (`Step 4`) tool-free and banlist-free**, calibrated strictly via **Human-Gated Recursive Self-Improvement ("Tuning Forks")**.
- **Measure reader pacing without hindsight bias or performative criticism** via **`Danmaku Reader v3`** (CN/JP event-unit viewports, 7/7 anti-leakage & zero-attitude-caricature gate, ephemeral primacy & memorization probes).
- **Document falsified hypotheses openly** in an 8-entry Forensic Post-Mortem Ledger ([`docs/POSTMORTEMS.md`](docs/POSTMORTEMS.md)).

---

## Architecture Overview

```text
Human Showrunner (Aesthetic Anchor · Verbatim Locks 🔒 · Final Cut · Tuning Forks #1 & #2)
   │
   ├──► [Regime A: In-Loop CLI]   Step 3 Story Card Architect (packages/step3-planner)
   │       • Bone / Vein / Skin & 20/80 Camera Split
   │       • s3v4_cli.mjs + s3v4_compiler.mjs + check_card_s3v5.mjs (<=0.45× target, 0 math tax)
   │       • slice_story_card.mjs (3-zone physical anti-spoiler & soft-cap stripping)
   │
   ├──► [Regime B: Flow Hot Path] Step 4.0 → 4.1 → 4.2 Staff Writer (packages/prompts)
   │       • Zero tools, zero negative banlists, calibrated by pure-genre Tuning Fork #1
   │       • Track A (Drama/Dialogue) vs. Track B (4-Pillar Physical/Action Choreography)
   │       • Post-write check_dialogue_lock.mjs --auto-snap + radar_no_kpi.mjs
   │
   └──► [Regime A': Separation]   Editorial & Evaluation Layer
           • Step 5   — 100% Read-Only Dual-Column Cut Editor
           • Step 6A  — Sealed v4.1-final Blind Table-Read Copyeditor (localized edits + Tuning Fork #2)
           • Step 6B  — Read-Only Physical Continuity Auditor
           • Danmaku  — Event-Unit System-1 Cold-Reader v3 (packages/danmaku-reader, 7/7 gate)
```

---

## Repository Structure

| Path | Description | Automated Verification |
| :--- | :--- | :--- |
| [`packages/core-guards/`](packages/core-guards/) | Zero-dependency deterministic guardrails: `slot_syntax.mjs`, `check_dialogue_lock.mjs` (3-state lock, `--auto-snap`, `--guard-no-bowdlerize` with pluggable `--preserve-lexicon`, `0.05 s` HTML diff), `slice_story_card.mjs`, `radar_no_kpi.mjs`, `unit_pipeline.mjs`, `continuity_seam_linter.mjs`, and EPUB/PDF/TXT exporters. | `37` unit tests + `4` self-test suites |
| [`packages/step3-planner/`](packages/step3-planner/) | Agent-Native Tool-in-the-Loop `Step 3` (`s3v4` + `s3v5`): 4-in-1 CLI (`s3v4_cli.mjs`), lossless single-pass beat compiler (`s3v4_compiler.mjs`), fail-closed slice extractor (`slice_extractor.mjs`), strict `<=0.45×` card gate (`check_card_s3v5.mjs`), lean `SKILL.md` packs, and synthetic examples. | `3` self-test suites + sample card pass |
| [`packages/danmaku-reader/`](packages/danmaku-reader/) | Self-contained **`Danmaku Reader v3.0.0`**: CN/JP event-unit viewports, 7/7 anti-leakage & zero-attitude-caricature gate, native zero-dep `.docx` + UTF-8/GB18030 + lazy PDF ingestion, and ephemeral primacy/memorization probes. | `10/10` regression tests (offline & real-corpus modes) |
| [`packages/prompts/`](packages/prompts/) | Sanitized Track A (Drama) & Track B (Action) role prompts, sealed `Step 6A v4.1-final` universal tuning forks, and portable `pipeline-engineering-audit/SKILL.md` charter. | SHA-256 lockable |
| [`docs/`](docs/) | Core technical briefs: [`ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`READING_PRESSURE_GRAVITY.md`](docs/READING_PRESSURE_GRAVITY.md), [`CROSS_SCALE_COMPATIBILITY.md`](docs/CROSS_SCALE_COMPATIBILITY.md), [`POSTMORTEMS.md`](docs/POSTMORTEMS.md) (`PM-1`–`PM-8`), and [`OPEN_SOURCE_AUDIT_SUMMARY.md`](docs/OPEN_SOURCE_AUDIT_SUMMARY.md). | Sanitized & self-contained |
| [`corpora/`](corpora/) | Verifiable `SHA-256` [`MANIFEST.json`](corpora/MANIFEST.json) for 26 non-NSFW reference texts (zero copyrighted full texts committed to Git). | `npm run verify:corpora` |
| [`paper/`](paper/) | Reserved directory for syncing the finalized COMP7607 report (`.md` / `.tex` / `.pdf` + vector figures). | Sync checklist included |
| [`scripts/`](scripts/) | Unified test runner (`run_all_tests.mjs`), hard-fail privacy/NSFW/secret hygiene gate (`audit_public_hygiene.mjs`), and corpus verifier (`verify_corpora_manifest.mjs`). | `npm test` · `npm run audit:clean` |

---

## Quickstart

Requires **Node.js `>= 22`** (no `npm install` needed for core functionality or tests; `unpdf` is strictly optional for PDF ingestion inside `danmaku-reader`).

```bash
# 1. Run the entire offline verification suite across all packages (0 API cost)
npm test

# 2. Run the automated privacy, secret, path & NSFW hygiene gate
npm run audit:clean

# 3. Try the Step 3 strict Story Card gate on the bundled synthetic example
node packages/step3-planner/scripts/check_card_s3v5.mjs \
  --card packages/step3-planner/examples/sample_story_card.md \
  --outline packages/step3-planner/examples/sample_outline.md \
  --target-cjk 2000

# 4. Offline-compile a blind Danmaku v3 reading stream with 7/7 anti-leakage checks
node packages/danmaku-reader/cli_prepare_v3.mjs \
  --input packages/step3-planner/examples/tuning_fork_excerpt.txt \
  --persona acgn_drama_veteran \
  --preset event_unit \
  --context-mode classic
```

### Optional: Running Against Local Reference Corpora

If you have the separate 26-file non-NSFW course corpus archive, extract it into `corpora/screenplays/` (`.gitignore`'d) and run:

```bash
npm run verify:corpora
SHOWROOM_CORPORA_DIR=./corpora/screenplays node --test packages/danmaku-reader/tests/danmaku_v3.test.mjs
```

---

## Ethical Scope, Content Sanitization & Dual-Repo Maintenance

- **Strict Public Sanitization**: All private fiction drafts, mature/NSFW content, personal machine paths, API credentials, and copyrighted commercial full texts are permanently excluded from this repository and guarded automatically by `npm run audit:clean`.
- **Dual-Repo Upgrade Flow**: Private writing workspaces consume `showroom-harness` one-way as an engine dependency and inject project-specific lexicons, slice registries, or blacklists strictly at runtime (`--preserve-lexicon`, `--blacklist-file`, `SHOWROOM_SLICE_REGISTRY_JSON`).
- **Active Roadmap**: See [`ROADMAP.md`](ROADMAP.md) for the 5 tracked engineering items currently queued for post-`v0.1.0` convergence (`Step 3` unification, `Step 6A` upstream backlog, `Step 6B` revival, unified read-only Runner + MCP server, and white-box `Qwen2.5-0.5B` probe packaging).

---

## License & Attribution

Released under the [MIT License](LICENSE).  
Solo research & systems engineering by **Ruiyang Chen** (The University of Hong Kong · COMP7607 Natural Language Processing, 2026).
