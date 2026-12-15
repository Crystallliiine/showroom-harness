# Narrative Dynamics & Cold-Reader Evaluation (`Reading Pressure × Gravity` & `Danmaku Reader v3`)

## 1. Theoretical Model: Reading Pressure × Reading Gravity

To evaluate long-form narrative pacing without scalar KPIs, hindsight bias, or Likert sycophancy, SHOWROOM formalizes real-time reader retention as a working-memory balance:

$$\text{Retention Momentum}(t) = \text{Reading Gravity}(t) - \text{Reading Pressure}(t)$$

Grounded in Processing Fluency (Reber et al. 2004), Desirable Difficulties (Bjork 1994), Cognitive Load Theory (Sweller 1988), Expectation-Based Surprisal (Levy 2008), Uniform Information Density (Levy & Jaeger 2007), Narrative Transportation (Green & Brock 2000), and the Screen Inferiority Effect (Delgado et al. 2018):

- **Right-Tail Collapse (Overload)**: Decoding load exceeds active gravity, depleting patience and triggering `[Want-to-Skip]` (`[想快进]`).
- **Left-Tail Collapse (Fluency Paradox)**: Overly predictable, zero-friction prose puts working memory into skimming autopilot—fast reading speed yet perceived as "thin" or "watery."
- **Pressure Bifurcation**: Separates *Productive Pre-Payment Tax* (worldbuilding costs offset by strong hooks) from *Pure Waste Friction* (info-dump exposition, cliché repetition, causal inversions, spatial/logic breaks).
- **Three-Tier Gravity & Payoff Window Law**: Gravity operates across **Macro** (narrative promises/mysteries), **Meso** (lived character humanity/ambivalence), and **Micro** (subtextual friction and sensory bite). Stalling macro promise progress while stacking exposition converts tolerated pre-payment tax into fatal drop-off.
- **Temporal Asymmetry (Primacy & Horns Effect)**: The opening `1,500–3,000` characters establish initial trust $P_0$; early defects color later scenes via confirmation bias.

---

## 2. Why `Danmaku Reader v2` Was Falsified (`PM-8`)

In positive-control validation on million-copy published bestsellers, our `v2` prototype (fine-grained `~500`-char viewports + attitude-heavy `"sharp-eyed, hard-to-please"` veteran persona + mid-read probe pulses) suffered a **systemic false-positive collapse**:
- Slow-burn Japanese light novel benchmark (`#1`): `[Want-to-Skip]` surged **9.5×** (`0.35 → 3.26 / 1k` chars, `19` skips across `11/11` frames), falsely triggering virtual abandonment at Frame 2.
- Published mystery benchmark (`#2`, anonymized): `23` false skips and harsh closing penalties demanding complete plot closure inside Chapter 1.

Forensic literature review identified two root mechanisms:
1. **Task-Performative Roleplay / Demand Characteristics** (Orne 1962; Cheng et al. ACL 2023; Zheng et al. EMNLP 2024): Attitude adjectives (`眼光毒 / 毒舌 / 不好糊弄`) turn an evaluator into a caricature performing "harsh criticism" as an implicit KPI.
2. **Turn-Count Time Dilation vs. Human Event Models** (Brysbaert 2019; Zacks et al. 2007; Zakay & Block 1997; Fox et al. 2011): LLMs lack biological clock time and infer elapsed reading time from *turn count*. Slicing one 2-minute scene into 11 mini-turns makes a fast chapter feel like an endless 11-episode drag while mid-stream probing causes reactivity distortion.

---

## 3. `Danmaku Reader v3` Single-Variable Ablation & Calibration (`packages/danmaku-reader`)

`Danmaku Reader v3.0.0` resolves both distortions via:
1. **Event-Unit Viewports (`1,400–2,350` CN / `1,850–3,850` JP)** aligned to 1.5–3 min human event models + `MATCH_CUT_DASH_LOCK`.
2. **7/7 Double-Blacklist Anti-Leakage & Zero-Attitude-Caricature Gate** blocking both spoiler metadata and attitude-KPI adjectives.
3. **Explicit Arc Framing (`--arc-mode serial_episode | standalone_short`)** eliminating false closure penalties.
4. **Ephemeral Fork-and-Discard Probes (`--primacy-fork`, `--mem-probe`)** capturing $P_0$ and pretraining memorization status with `0%` main-stream contamination.

### Verified Calibration Summary (Dual-Family: `Claude Sonnet 5.5` low × Zero-Tool `Gemini flash`)

| Benchmark Band | Memorization (`--mem-probe`) | `v2` Failed Baseline (`[Skip]/1k`) | **`v3` Arm 2 (`Claude` low)** | **`v3` (`Gemini flash`)** | Empirical Finding |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **CN Slow-Burn LN Bestseller** | — | `3.26` (`19` skips, killed @F2) | **`0.69`** (`4` skips, **-79%**, `2.4×` faster, `-53%` cost) | `2` skips on `E01` | Cleanly separated persona vs. viewport contributions across 3-arm ablation. |
| **CN Mystery Bestseller (80 masks)** | `false` | `2.90` (`23` skips) | **`0.38`** (`3` skips, **-87%**) | **`0.13`** (`1` skip) | Cured false Chapter-1 closure penalty completely. |
| **CN Webnovel Ch. 1–3 (176 masks)** | `true` (4/4) | — | **`0.92–1.15`** (`8–10` skips) | **`0.69–0.81`** (`6–7` skips) | Accurately localized community-verified exposition hot zones; proved lexical masking cannot defeat memorization on mega-hits. |
| **JP Commercial Novel Ch. 1–4** | **`false` (2/2)** | — | **`0.25–0.37 / 1k JP`** (`≈0.38–0.57` CN-equiv.) | — | True zero-contamination blind test; caught **4/4 real draft typos & continuity slips unprompted** (eye-color drift, country misspelling, name leak, grammar typo). |
| **Known Flawed Negative Control** | — | — | **`0.93`** (`7` skips, `5/7` clustered on known collapse scene) | **4/4 core defects caught** | Proved lowering false positives did **not** turn `v3` into a sycophant. |

### Honest Physical Ceilings Documented
- **Lexical Anonymization Ceiling**: `176` entity replacements still left `contaminated=true` on a mega-hit webnovel; `--mem-probe` serves as an honest red/green audit flag (unseen original drafts are naturally `contaminated=false`).
- **Single-Run Count Variance**: Treat `Danmaku v3` as a **hot-zone paragraph locator + dual-family cross-check** (`Claude` catches macro drag; `Gemini` catches micro logic/encyclopedia breaks), never as a hard integer pass/fail score.
