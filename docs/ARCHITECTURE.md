# SHOWROOM Architecture: Engineering Around Non-Quantifiability

## 1. Core Thesis

Long-form creative writing runs structurally counter to standard LLM optimization paradigms (SFT, RLHF, scalar reward optimization, and long-CoT self-critique):
- **Anti-Alignment Tension**: Post-training rewards explicit resolution, consensus safety, and low-perplexity fluency, whereas literary craft depends on withheld subtext, productive ambiguity, and concrete specificity.
- **Non-Quantifiability & Goodhart Hostility**: No computable scalar proxy (sentence length, lexical diversity, perplexity, cliché count, commercial AI-detector probability) faithfully measures literary quality. Promoting any proxy into a prompt KPI immediately induces metric gaming, suppression overshoot, or defensive shrinkage.

SHOWROOM therefore treats the writing harness as a **constraint-and-isolation architecture**: offload every deterministically verifiable invariant to zero-dependency CLI code (`~0.05 s`), shield the creative drafting hot path from metric hijacking and negative banlists, and keep the human Showrunner as the sole source of taste and Final Cut.

---

## 2. Dual-Regime Separation of Powers & Cognitive-Budget Offloading

Auditing subagent execution transcripts (`transcript_full.jsonl`) established two architectural laws:

1. **Cognitive-Budget Offloading Theorem**: Every mechanical invariant—verbatim dialogue snapping (`--auto-snap`), non-target SHA-256 range locks, slot-tag stack balance, CJK length ratios, and character-level HTML diff generation—must live in deterministic scripts outside the LLM's chain-of-thought. Removing quote/JSON mechanics from writer/editor prompts inverted CoT allocation from **~75% defensive formatting** (`247 s / 10.7k thinking chars`) to **~85% narrative rhythm and subtext** (`206 s / 7.6k thinking chars`) and cut scene-editing latency by **72%–85%**.
2. **Dual-Regime Boundary**:
   - **Regime A — Structural Planning (`Step 3`, `packages/step3-planner`)**: Operates **Agent-Native Tool-in-the-Loop**. The planning agent progressively loads lean `SKILL.md` references and runs deterministic CLI linters (`s3v4_cli.mjs`, `check_card_s3v5.mjs`) *inside* its working loop, eliminating hand-counted character arithmetic tax (`0` math hits) and compressing non-lock card bloat by `-74.0%` (`<= 0.45×` target CJK).
   - **Regime B — Prose Drafting Hot Path (`Step 4.0 → 4.2`, `packages/prompts`)**: Strictly **tool-free and banlist-free**. Receives only physically sliced writer views (`slice_story_card.mjs --strip-soft-cap`, stripping `§7` spoilers, alias tables, and word-count caps), calibrated exclusively via **Human-Gated Tuning Fork #1** (`25–55` lines of pure-genre human prose + 3 open warm-up questions).
   - **Regime A' — Editorial Verification (`Step 5 / 6A / 6B`)**: Mirrors *Chicago Manual of Style* (§§ 2.85–2.87) separation of powers:
     - `Step 5` (Cut Editor): **100% read-only**, single-pass, separating Column A (deterministic cuts) from Column B (structural queries escalated to Showrunner).
     - `Step 6A v4.1-final` (Table-Read Copyeditor): **Blind acoustics** (never reads the Story Card!), localized `edit_file` micro-edits only (`0` full rewrites), calibrated by **Human-Gated Tuning Fork #2** (`step6a_tuning_forks_v4_1.md`), enforcing *"zero edits if already clean"* (`<= 10%` flat-synonym churn).
     - `Step 6B` & `Danmaku Reader v3`: **100% read-only**, zero-spoiler continuity and progressive System-1 cold-reader diagnostics.

---

## 3. Bone / Vein / Skin Story Card Standard & 20/80 Camera Split

To prevent Story Cards from turning into bloated pseudo-prose (which induces verbatim copying and suppresses drafting creativity):

1. **Bone (Plot Facts & Physical Joint Chains — Strictly Dehydrated)**: Irreversible causal turns, spatial entrances/exits, prop custody, and verbatim locked lines (`🔒`). For high-intensity physical/action scenes (`Track B`), bones encode choreographer-grade joint chains: `Physical constraint → Force & balance shift → Initiative reversal → Irreversible physical cost`.
2. **Veins (Subtext & Psychological Arcs — Generous & Colloquial)**: Key climax/accent beats (`重音 / 锤点`) articulate hidden motives and emotional pivots in warm, plain colloquial prose (never telegraphic jargon). Routine transitions (`过场`) omit subtext to enforce pacing brakes.
3. **Skin (Sensory Metaphors & Micro-Acting — 100% Blank)**: Similes, lighting metaphors, and cliché acting cues are barred from Story Cards and left to `Step 4`.
4. **20/80 Camera Split**: Only **20% Bone** (POV lock & non-substitutable information-gating frames) enters the card; **80% Skin** (shot-by-shot close-ups) remains blank.

---

## 4. Dual-Repository Governance (Public Engine × Private Creative Vault)

To support long-term post-course upgrades without ever leaking private manuscripts, credentials, or domain-specific lexicons:
- **Public Engine Repo (`showroom-harness`)**: 100% fiction-agnostic, non-NSFW, zero hardcoded local paths, gated by `npm test` + `npm run audit:clean`.
- **Private Creative Vault (Local-Only)**: Holds author manuscripts, story bibles, and private runtime extensions (injected cleanly via CLI flags such as `--preserve-lexicon <file>`, `--blacklist-file <json>`, and `SHOWROOM_SLICE_REGISTRY_JSON`). Engine upgrades flow **one-way** from `showroom-harness` → Private Vault.
