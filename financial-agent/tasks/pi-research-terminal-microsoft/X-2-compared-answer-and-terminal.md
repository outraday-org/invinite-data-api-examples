# 2 · Calculate and explain the segment comparison

> Historical record: the demo command below was retired. See [`npm run agent`](../../README.md#run-it) for the current entry point.

> **Status: DONE**

## Goal

Render a faithful, checkable answer built from three verified source amounts: FY2024 as originally reported, FY2024 recast in the FY2025 report, and FY2025. Mark only the comparison on the same segment basis as comparable growth.

## Prerequisites

Task 1's verified evidence result and offline fixtures. No live call is needed for this task.

## Current Behavior

The NVIDIA terminal can render verified compensation rows or a refusal. There is no Microsoft comparison view or calculation. Microsoft reports the recast FY2024 and FY2025 figures on the same basis in the FY2025 annual report.

## Desired Behavior

`npm run demo:microsoft -- --live` runs the Microsoft guided case and shows a clearly labelled **~18% growth on a comparable basis**, beside **~10% apparent decline on a mixed basis**. Each input names its fiscal period and reporting basis, with a copyable SEC citation for each report. No model text supplies a number or a citation.

## Requirements

1. Calculate each change from the original values and apply rounding only at presentation: `(44_589 - 37_813) / 37_813` and `(44_589 - 49_584) / 49_584`, with amounts in USD millions here for acceptance only. Never hardcode the return values or use a fixture in live mode. A zero denominator must refuse instead of emitting `Infinity`; a missing, wrong-currency, wrong-period or ambiguous input must not yield success. Separate the per-report basis from fiscal year in the type. Only the recast/FY2025 pair may receive the label `Comparable`.
2. Render both changes, the three input amounts as e.g. `$37.813B`, and both source links, with FY2024 and FY2025 consistently ordered. Lead with the comparable result. Label the other calculation `Mixed basis — not comparable`, never an equal alternative interpretation of growth. Preserve immutable version and block in the evidence supplied to the renderer; only a verified public SEC document link is printed.
3. Implement a bounded Microsoft runner alongside `financial-agent/src/nvidia-run.ts`. Wire the command in `financial-agent/package.json`; reuse the existing setup/cancel/safe error path and narrow terminal conventions. Actual tool events drive progress labels; no success or claimed tool activity on aborted/failed runs. Keep NVIDIA behavior unchanged and avoid forcing two unlike answer shapes into a general financial schema. Suppress model prose, terminal controls in external strings, raw payloads, keys and headers.
4. Co-locate tests for the two exact changes and display ordering, label semantics, nonzero refusal, cancellation, narrow no-color output with both citations and terminal control handling. Include a fake end-to-end Pi run through the same terminal path used by live; do not mock the final rendered success. Regression-test `demo:nvidia` offline. Add no dependencies for arithmetic or terminal styling.

## Files to Create / Modify

All paths below are relative to the Examples repository root.

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/src/microsoft-run.ts` + co-located tests | Create | Microsoft answer calculation and terminal path; split out a renderer only if necessary |
| `financial-agent/src/demo.ts` | Modify if needed | Reuse setup, live guard, deadline, cleanup and cancellation |
| `financial-agent/package.json` | Modify | Add `demo:microsoft` without breaking `demo:nvidia` |

## Acceptance Criteria

- Exact source amounts drive approximately `+17.9%` comparable and `−10.1%` mixed-basis, with the latter explicitly not comparable.
- Both SEC citations survive narrow output; the first lines make the result clear without color.
- Incomplete or cancelled runs refuse safely. The Microsoft and NVIDIA offline tests pass with a fake network and no credentials.

## Findings

- `npm --prefix financial-agent test`: 30/30 passed, including the full Microsoft Pi terminal path with fake model and data responses, the original NVIDIA offline regression, exact arithmetic, zero-denominator refusal, cancellation, and tampered source URL rejection.
- `npm --prefix financial-agent run demo:microsoft` and `npm --prefix financial-agent run demo:nvidia` without `--live`: each refused before outbound work and exited `1`. `git diff --check` passed.
- The terminal displays comparable `+17.9%` first, `−10.1%` as mixed and not comparable, then the three fiscal-year/basis labels and both copyable original SEC URLs. This is offline CLI-path evidence, not a live Microsoft Pi run.
