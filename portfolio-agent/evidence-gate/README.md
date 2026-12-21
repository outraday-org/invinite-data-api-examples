# Earnings Evidence Gate (`portfolio-agent/evidence-gate/`)

Offline, deterministic evidence freshness gate for paper portfolio research theses.

Before proposing an **entry** (`entry`) or **addition** (`add`), this checker verifies that every thesis records its core evidence fields, flags theses whose evidence has been superseded by newer earnings results (`review_required`), blocks on missing or conflicting data (`unknown`), and requires an explicit justified approval (`begründete Freigabe`) bound to the verified evidence digest.

- **Public rules**: [`rules.md`](rules.md)
- **Public skill**: [`../skills/earnings-evidence-gate/SKILL.md`](../skills/earnings-evidence-gate/SKILL.md)
- **Existing portfolio rules**: [`../strategy/policy.json`](../strategy/policy.json) and [`../src/memory/lifecycle.ts`](../src/memory/lifecycle.ts)
- **Synthetic demo only**: All fixtures use invented demo companies (`"synthetic": true`), never real holdings or private portfolio snapshots. Non-executing — never places trades or edits spreadsheets.

## Start Commands

Run from the repository root (`invinite-data-api-examples`) with Node 24.19.0:

### 1. Run the offline demo and print the Markdown report

```bash
node portfolio-agent/evidence-gate/checker.ts
```

### 2. Generate both JSON and Markdown reports to a directory

```bash
node portfolio-agent/evidence-gate/checker.ts \
  --fixture portfolio-agent/evidence-gate/fixtures/demo-scenarios.json \
  --out-dir /tmp/evidence-gate-demo
```

This writes:
- `/tmp/evidence-gate-demo/evidence-gate-report.json`
- `/tmp/evidence-gate-demo/evidence-gate-report.md`

### 3. Enforce non-zero exit code when any thesis is blocked or awaiting approval

```bash
node portfolio-agent/evidence-gate/checker.ts --strict
```

### 4. Run the test suite

```bash
node --test portfolio-agent/evidence-gate/checker.test.ts
```

## Included Offline Demo Scenarios (`fixtures/demo-scenarios.json`)

| Thesis | Invented Demo Company | Action | Expected Status | Expected Gate Decision |
| --- | --- | --- | --- | --- |
| `TH-NPHX-001` | Nordlicht Photonics AG (`NPHX`) | `entry` | `current` | `approved` (valid justified approval) |
| `TH-AGRS-002` | Aurelia Grid Storage Inc. (`AGRS`) | `add` | `current` | `approval_required` (awaiting justified approval) |
| `TH-KGRD-003` | Kestrel Robotics Corp. (`KGRD`) | `add` | `review_required` | `blocked` (newer Q3 result supersedes Q2 & breaches invalidation) |
| `TH-SBIO-004` | Solstice BioAnalytics Ltd. (`SBIO`) | `entry` | `unknown` | `blocked` (conflicting Q3 free cash flow values across two sources) |
| `TH-VRBT-005` | Verve Thermal Systems AG (`VRBT`) | `entry` | `unknown` | `blocked` (missing source link, publication time, and invalidation) |

## Evidence Fields Checked per Thesis

1. **Metric** (`metric`, numeric `value`, `unit`)
2. **Period** (`period`, e.g. `FY2026-Q3`)
3. **Source link** (`sourceUrl`, `https://`)
4. **Publication time** (`publishedAt`, ISO-8601 UTC)
5. **Invalidation** (`invalidation.summary`, plus optional structured `operator` and `threshold`)
