---
name: earnings-evidence-gate
description: Require an Earnings Evidence Gate freshness check and justified approval before any proposed entry or addition; never executes trades.
version: 1
---

# Earnings Evidence Gate Skill

Use this public skill before proposing any **entry** (`entry`) or **addition** (`add`) in a paper portfolio research workflow.

## Mandatory Pre-Entry / Pre-Addition Gate

1. **Run the Earnings Evidence Gate first**
   - Execute `node portfolio-agent/evidence-gate/checker.ts --fixture <path> --out-dir <dir>` (or call `evaluateEvidenceGate` from `portfolio-agent/evidence-gate/checker.ts`) against the current thesis evidence and all known earnings/results releases for the issuer.
   - Review both the generated JSON report (`evidence-gate-report.json`) and Markdown report (`evidence-gate-report.md`).

2. **Verify all five evidence fields per thesis**
   - Confirm that the thesis records:
     1. **Metric** (`metric`, numeric `value`, and `unit`)
     2. **Period** (`period`)
     3. **Source link** (`sourceUrl`)
     4. **Publication time** (`publishedAt`)
     5. **Invalidation** (`invalidation.summary` and, when numeric, structured threshold/operator)

3. **Enforce blocking statuses**
   - **`unknown`**: Missing required fields or conflicting data across sources. **BLOCK** entry/addition immediately. Do not guess, average, or backfill missing metrics or timestamps.
   - **`review_required`**: Newer earnings or results have superseded the thesis evidence (newer `publishedAt` or newer `period`). **BLOCK** entry/addition immediately and trigger a fresh thesis review incorporating the new results and checking whether thesis invalidation was triggered.
   - **`current`**: Evidence is complete, conflict-free, and not superseded by newer results.

4. **Require justified approval (`begründete Freigabe`)**
   - Even when evidence status is `current`, an `entry` or `add` MUST NOT proceed without an explicit justified approval containing:
     - `approvedBy` (reviewer identity)
     - `approvedAt` (ISO-8601 UTC timestamp at or after `publishedAt`)
     - `rationale` (explicit written reasoning referencing the current metric, period, and invalidation rule)
     - `evidenceDigest` (exact SHA-256 digest of the checked thesis evidence)
   - If no valid justified approval is present, stop with `approval_required` and present the Markdown report for review.

5. **Non-executing & privacy boundary**
   - Passing this gate authorizes only a research proposal for human/owner review. It never places a broker order, mutates a spreadsheet, or publishes a post.
   - Public demonstrations and tests must use invented demo companies only (`"synthetic": true`), never private holdings or live account snapshots.
