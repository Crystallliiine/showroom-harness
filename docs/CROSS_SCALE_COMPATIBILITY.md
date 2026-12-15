# Cross-Scale Model Compatibility: Leveling vs. Differentiating Solvents

## 1. The Cross-Scale Engineering Question

Frontier flagships (`Claude Opus 5.5`) evolve rapidly, yet real-world long-form workflows also rely on fast or cost-effective engines (`Gemini 4 Neon`, `DeepSeek`, `Qwen`). Can a single writing harness **simultaneously uplift weaker/mid-tier models without handicapping frontier flagships**?

Combining our controlled multi-model experiments with a workspace-isolated, zero-induction blind architectural audit (`Claude Opus 5.5`, 34 read-only tool calls across 15 open-source writing repositories), SHOWROOM formalizes two principles:

---

## 2. The Cross-Scale Compatibility Principle

> *Any intervention that substitutes for an intrinsic capability the model already possesses (style prescriptions, sentence-length templates, negative banlists, micro-slot checklists) truncates the upper tail of frontier flagships while inducing Goodharting on weaker models. Conversely, interventions that supply external state or verifiability no autoregressive forward pass can hold natively yield **monotonic positive ROI across all model scales**.*

### Four Monotonic Positive-ROI Levers
1. **High-Resolution External Facts Without Prose Skin (`What` vs. `How`)**: Dehydrated Bone + generous colloquial Veins + 100% blank Skin prevents mid-tier models from hallucinating physical impossibilities while imposing zero stylistic straightjacket on flagships.
2. **Pure-Genre Tuning Forks Over Negative Banlists**: Replacing 50 prohibitions with 25–50 lines of clean human genre prose leverages universal recency conditioning—pulling mid-tier models out of cliché basins while letting flagships align tone freely.
3. **Target-Writer Topology Routing (`--target-writer`)**: Keep the master Story Card thin and invariant, then compile task granularity to match each model family's attention bandwidth—whole dramatic acts for high-coherence flagships vs. Drama/Action split cards for expansion-prone or mid-tier writers.
4. **In-Loop Deterministic Compilers (Non-Flow Stages) + Do-No-Harm Post-Hoc Gates**: Place CLI verifiers *inside* structural planning (`Step 3`) and auditing (`Step 5/6A`), keep drafting (`Step 4`) tool-free, and enforce *"zero edits if already clean."*

---

## 3. Leveling Solvent vs. Differentiating Solvent (Diagnostic Methodology)

Borrowing the **Leveling Effect** and **Differentiating Effect** from acid-base chemistry:

- **Frontier Flagship (`Claude Opus 5.5`) = Leveling Solvent**: Possesses strong literary priors that silently patch over stiff, telegraphic, or structurally flawed Story Cards. Evaluating two Story Cards *only* on a flagship hides ~70% of upstream card defects.
- **Fast / Sensitive Workhorse (`Gemini 4 Neon`) = Differentiating Solvent**: Amplifies every hidden card flaw—prose skin leakage (causing verbatim copying), missing pacing brakes (causing `2.38×` narration bloat), parenthetical instructions, or hollow emotional veins—making it a zero-cost, high-sensitivity stress probe for Story Card quality.
- **Asymmetric Task Routing (Verified in `Step 6A` 15-Run Benchmark)**: On exhaustive line-by-line copyediting (`Step 6A v4.1-final`), `Claude Opus 5.5` exhibited systematic **early-stopping** (`19–23` edits in `12–16 s`, clearing only `0%–17%` of dense Track B defects), whereas `Gemini 4 Neon` executed patient line-by-line sweeps (`82` edits in `113 s`, clearing `92%–100%` of defects with `9.8%` churn and `0` false degradations). Optimal orchestration routes each stage to the model family whose behavioral inductive bias matches the task.
