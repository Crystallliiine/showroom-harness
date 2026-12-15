# Summary of 15-Repository Open-Source Writing Harness Empirical Audit (Dec 2026)

To test whether non-quantifiability and rule-stacking collapse were unique to our early prototypes or systemic across the 2026 Coding-Agent creative-writing ecosystem, we scanned GitHub metadata across 64+ repositories, cloned and audited source trees of **15 representative harnesses**, inspected user failure Issues, and cross-checked swapped-order third-party double-blind evaluations.

## Representative Audited Systems

| Repository | Scale | Architecture & Memory | Style / Anti-AI Approach | Key Verified Empirical Findings |
| :--- | :---: | :--- | :--- | :--- |
| `Narcooo/inkos` | ★11.5k · TS | Heavy harness + 22 Skills; Truth Files + FTS5 (rejects RAG) | Core drafting `SKILL.md` trimmed to **25 lines**, 0 banlists | Injecting full 100 KB `chapter_summaries.md` spiked chapter latency to **40 min** after Ch. 50; critic auto-rewrite loops triggered false positives. |
| `zenstory-ai/oh-story-claudecode` | ★9.1k · JS | 14 Skills + Hooks; transactional `_tracking-state.json` | `v0.8` stripped banlists/deslop from drafting hot path; post-draft lint | `v0.6.22` disaster: 211k chars of rules → **49–67 min / 5–8M tokens/ch**; pre-registered tests **falsified 3 anti-AI prompt interventions**; stripping rules cut cost `-39%` and improved blind win rate (4W-2L-3T). |
| `lingfengQAQ/webnovel-writer` (`v7→v8`) | ★8.1k · TS/JS | `v8`: 3-zone split (Draft / Truth / Sealed) + 12 thin Skills | Abandoned `v7`'s 7-layer anti-AI lexicon for 5 principles + *"do not edit if clean"* | Unbounded reviewer-repair loops burned **4× tokens** and introduced left/right-arm physical contradictions. |
| `PenglongHuang/chinese-novelist-skill` | ★5.9k · JS | Single Skill + 3-tier Q&A | Extracts 500–800 char Ch. 1 style anchor (convergent with Tuning Forks) | Severe narrative drift into bland log-style prose starting at Ch. 2 despite added prompt rules. |
| `Nanako0129/sepia` | ★4.0k · Code | Paper-driven 6-Skill de-AI surgery | 3-tier calibration + cross-model fingerprint tables | Documented **Suppression Overshoot** (`17.2% → 0.3%` adverbs vs. human `1.5%`) and **Variance Collapse** (`-21%` to `-50%`). |
| `modoojunko/awesome-novel-agent` | ★905 · Py | 23 Agent defs + OpenSpec KB | Structural `short-plan` gates + dedicated editor | Strong structural discipline (3-stage prop arcs), but heavy file-order bureaucracy (**70 disk writes/story** in our blind benchmark). |
| `danjdewhurst/story-skills` | ★476 · JS | 24 English craft Skills + CLI | Non-destructive coaching, YAML entity linking | Strong zero-overreach ideation (`What-If` sparks), but brittle YAML enum retries (**94 disk writes/story**). |
| `alchaincyf/tramstop-skill` | ★60 · MD | Empirical anti-banlist study | Injects non-instrumental concrete human tangents | Pure subtraction lifted humanness only `5.5 → 5.9/10` (*"sterilized"*); concrete tangents jumped to **`8.6/10` (4–0 unanimous)**. |

## Three Convergent Ecosystem Laws
1. **Heavy Rule-Stacking Loses to Bare Models**: In third-party swapped-order double-blind outline evaluations (`awesome-short-drama-skills/evals` Round 3, 20 Skills vs. bare control), only `4/20` Skills beat the bare model under both judges, while `6/20` lost under both judges.
2. **Numeric Feedback & Banlists Trigger Metric Gaming or Sterilization**: Independently replicated across `oh-story`, `sepia`, `tramstop-skill`, and SHOWROOM `PM-1`/`PM-2`.
3. **Industry-Wide Convergence on Thin Prompts + Deterministic Harnesses**: By late 2026, mature writing harnesses independently converged on thin drafting prompts, zero negative banlists, positive style anchors, and deterministic state/continuity code.
