# SHOWROOM Engineering Roadmap & Unclosed Integration Ledger

This project is actively maintained beyond the COMP7607 course milestone. In the spirit of engineering transparency, this roadmap explicitly tracks the **5 unclosed ("未合龙") modules** that are individually validated in isolation today and scheduled for clean convergence inside `showroom-harness`.

---

## Active Upgrade Queue (Post-`v0.1.0`)

### 1. Unify `Step 3` Planner (`s3v4` + `s3v5` → Unified `Step 3 v5.2`)
- **Current State**: Both `s3v4_cli.mjs` (4-in-1 CLI + lossless compiler) and `check_card_s3v5.mjs` (`<= 0.45×` ratio & hygiene gate) pass all tests inside `packages/step3-planner/`, but remain two separate CLI entrypoints.
- **Planned Closure**:
  - Merge `s3v5` strict checks directly into `s3v4_cli.mjs` and resolve remaining `s3v4` P0/P1 items (compiler-owned slot placeholder literals, hard block on `slot_id=` / `〔硬〕/〔软〕` leakage into writer cards, mutual exclusion of pure-action vs. subtext tags).
  - Complete the 4 `s3v5` backlog items:
    1. Model-routed **Gemini-specific `Step 4.0` leverage questions** (preventing draft expansion before self-pruning);
    2. Clarify `重音` vs. `锤点` beat boundary for direct multi-turn dialogue/action clashes;
    3. Formalize beat-granularity split between **standalone short fiction** (one card across days) vs. **serial episodes** (one card per continuous scene);
    4. Slim human-facing Gate 2 outline summary view while keeping full machine-checked causality behind the scenes.
  - Incorporate validated dual-solvent (`Leveling` vs. `Differentiating`) findings once blind human grading completes.

### 2. Consolidate `PPL 3.2` Track A / Track B Prompts & `Step 6A` Handoff Backlog
- **Current State**: `Step 6A v4.1-final` is sealed across both tracks; `Track A` and `Track B` prompts are cleanly decoupled in `packages/prompts/`.
- **Planned Closure**:
  - Address the 3 upstream items handed off by `Step 6A v4.1-final` blind testing:
    1. Upstream `Step 4/5` cleanup of 3-beat pre-dialogue staging filler heads;
    2. Upstream governance of isolated slow-motion `微+X` phrasing;
    3. Add a non-blocking warning in `packages/core-guards/check_dialogue_lock.mjs` when a standalone locked inner-thought line is merged inline into a preceding paragraph, plus clean 0-lock light-anchor card compatibility.

### 3. Revive Ultra-Lean Read-Only `Step 6B` Continuity Auditor & Decouple `Arm A` Truncation Probe
- **Current State**: `Danmaku Reader v3.0.0` is self-contained and calibrated (`10/10` tests PASS), while `Step 6B` physical continuity auditing (catching posture/attire/prop-custody drift such as sitting-to-lying mutations) and standalone `Arm A` pre-twist truncation probing remain unbundled.
- **Planned Closure**:
  - Build a dedicated, zero-spoiler read-only `Step 6B` runner focused strictly on physical state continuity (distinct from `Step 6A`'s blind acoustics).
  - Add an optional `arm_a_truncation_probe.mjs` CLI to `packages/danmaku-reader/` for zero-lookahead twist-misdirection testing without polluting the main event-unit stream.

### 4. Productize Unified Read-Only Runner, `BASE_PROMPT_SHA256` Lock & MCP Packaging
- **Current State**: Dispatch runners exist as separate scripts; prompt SHA-256 verification is manual.
- **Planned Closure**:
  - Ship a single host-agnostic read-only runner CLI enforcing cryptographic `BASE_PROMPT_SHA256` verification and automatic post-run telemetry auditing (`ERROR_MESSAGE`, wall-clock latency, thinking chars, write counts).
  - Expose `core-guards`, `step3-planner`, and `danmaku-reader` via a thin **MCP Server** + optional local single-page red-green Diff Studio for non-technical authors.

### 5. Re-Integrate Reproducible White-Box Logit Probe (`packages/whitebox-probe/`)
- **Current State**: The COMP7607 report (§4.1, Table 5) evaluates distributional alignment via a local ONNX `Qwen2.5-0.5B` causal logit probe (Fast-DetectGPT $d(x)$ + GLTR rank distributions), whose early standalone script lives outside this minimal `v0.1.0` bundle.
- **Planned Closure**: Package a clean, reproducible `packages/whitebox-probe/` module (`verify_causal.mjs` + Fast-DetectGPT / GLTR runner) with a `README` pointing to HuggingFace `Qwen/Qwen2.5-0.5B` weights.

---

## Long-Term Dual-Repo Maintenance Workflow

To keep `showroom-harness` clean forever while supporting real creative writing projects:
1. **Develop & Test Engine Upgrades Here**: All code/skill/prompt upgrades land in `showroom-harness` first and must pass `npm test` + `npm run audit:clean`.
2. **Tag Semantic Releases (`v0.1.0` → `v0.2.0` → …)**: Private creative Vaults pull/vendor engine updates **one-way** from tagged releases.
3. **Zero-Leak Runtime Injection**: Private vaults inject custom lexicons, tuning-slice registries, and blacklists strictly via CLI flags (`--preserve-lexicon`, `--blacklist-file`, `SHOWROOM_SLICE_REGISTRY_JSON`, `SHOWROOM_CORPORA_DIR`)—never by editing public engine source files with private data.
