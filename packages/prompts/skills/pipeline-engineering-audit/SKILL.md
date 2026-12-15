---
name: pipeline-engineering-audit
description: >-
  Use this skill when switching from writing mode to pipeline engineering mode:
  diagnosing literary or runtime bugs in the pipeline, modifying prompts/scripts,
  running sandbox benchmark experiments, auditing subagent telemetry, or organizing
  baseline-referenced red-team reviews.
---

# SHOWROOM Pipeline Engineering Charter (Software Engineering Discipline for Creative Harnesses)

Treat a multi-agent creative writing harness as a formal software system: **literary regressions (defensive shrinkage, verbosity bloat, emotional flattening, spatial/continuity breaks, register drift) and runtime failures (silent safety retries, timeout spin, wasted thinking tokens) are both reproducible bugs.**

## 1. Production Lock vs. Sandbox Freedom
1. **Production Boundary**: Sealed production prompts, scripts, and creator-locked lines are protected. Core harness promotions require an explicit incremental Diff approved by the Showrunner.
2. **Sandbox Isolation**: Reproduce bugs, run single-variable ablations, and test new pipeline stages strictly inside isolated sandbox directories—never contaminate sealed production artifacts.
3. **Incremental Diffs Only**: Freeze harness versions mid-experiment; modify existing rules via minimal diffs rather than summarizing/rewriting prompts (which silently drops battle-tested guardrails).
4. **Non-Destructive Git Discipline**: Default read-only inspection (`git status/diff/log/tag`); destructive commands (`reset --hard`, `checkout --`, `clean`, `commit --amend`, `rebase`) are permanently prohibited on active author workspaces.

## 2. Six Engineering Dimensions (Quality × Efficiency × Cost × Maintainability × Regression × Outperformance)
1. **Deterministic Invariants to Code, Aesthetics to Models**: Offload range locks, verbatim dialogue locks, tag balance, and non-KPI static scans to zero-dependency scripts (`~0.05 s`). Never force a prose model to act as a JSON-offset compiler or hand-counter of CJK characters.
2. **Latency & Thinking Cost as First-Class Metrics**: Track wall-clock duration, thinking characters, and disk writes per run alongside prose quality.
3. **Dynamic Baseline Outperformance**: Anchor every upgrade against the current sealed baseline—require zero regression on baseline invariants plus perceptible improvement on the target dimension.
4. **Anti-Goodhart Scoring Isolation**: Statistical probes (perplexity, curvature, detectors) are engineering-only diagnostics and must never be fed back into writer/editor prompts as KPI targets.

## 3. Runtime Observability & Fail-Fast Telemetry
1. **Inspect Underlying Transcripts After Every Subagent Run**: `exit code 0` does not guarantee a healthy run. Audit `transcript_full.jsonl` for four mandatory signals: `ERROR_MESSAGE` (including silent retries), wall-clock latency, total thinking characters, and redundant file writes.
2. **Fail Fast**: Immediately halt and report abnormal retries, CoT spikes, or defensive shrinkage rather than carrying contaminated outputs downstream.
3. **Cryptographic Prompt & Threshold Locks**: Lock prompt SHA-256 (`BASE_PROMPT_SHA256`) and write-protect verification scripts from the agents whose outputs they grade (prevents autonomous threshold-widening reward hacking).

## 4. Adversarial Regression & Release Gates
1. **Baseline-Referenced Red-Team Packets**: Every red-team audit receives (a) the current sealed baseline, (b) real execution telemetry, and (c) at least one adversarial/opposite-regime counterexample.
2. **Cross-Regime Acceptance**: A single smooth run is only a smoke test; verify across opposing regimes (slow dialogue, fast banter, high-intensity physical action) before promotion.
3. **Transparent Post-Mortems**: Mark invalidated historical runs prominently and preserve falsified hypotheses in `docs/POSTMORTEMS.md`.

## 5. Ready-to-Use Read-Only Telemetry Audit Snippet (Node.js)

```bash
# Set AGENT_LOG_ROOT to your host's agent log directory containing <subagent_id>/.system_generated/logs/transcript_full.jsonl
node -e '
const fs = require("fs");
const path = require("path");
const root = process.env.AGENT_LOG_ROOT || ".";
for (const id of process.argv.slice(1)) {
  const p = path.join(root, id, ".system_generated", "logs", "transcript_full.jsonl");
  const rows = fs.readFileSync(p, "utf8").trim().split(/\r?\n/).map(JSON.parse);
  let think = 0, errs = [], writes = 0, t0 = rows[0]?.created_at, t1 = rows.at(-1)?.created_at;
  for (const r of rows) {
    if (r.thinking) think += r.thinking.length;
    if (r.type === "ERROR_MESSAGE") errs.push((r.content || "").slice(0, 120));
    for (const tc of r.tool_calls || []) if (tc.name === "write_file" || tc.name === "edit_file") writes++;
  }
  const sec = t0 && t1 ? Math.round((new Date(t1) - new Date(t0)) / 1000) : -1;
  console.log({ id: id.slice(0, 8), sec, thinkChars: think, writes, errorCount: errs.length, errs });
}
' <subagent_id_1> <subagent_id_2>
```

## 6. Session Lifecycle Governance (Anti-Context-Rot)
1. **Single-Milestone Short-Lived Sessions**: Never mix cold engineering auditing and deep creative co-writing in one long session; multi-compaction sessions empirically cause role bleed and rule amnesia.
2. **State Lives on Disk**: Persist milestones, ledgers, and handoffs to markdown files rather than chat history; prefer deterministic CLI gates and short sessions over passive observer plugins.
