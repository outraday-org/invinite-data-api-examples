# 3 · Fresh-checkout run and demo handoff

> **Status: TODO**

## Goal

Make the first runnable project example independently reproducible and prepare one evidence-backed clip for the project thread. No posting or public release in this task.

## Prerequisites

Tasks 1 and 2, explicit authorization for the bounded live model/data smoke, and an approved public SEC source. If live access or recording approval is missing, record the exact blocker. The live acceptance remains open rather than being replaced with an offline success.

## Current Behavior

The guided demo can be tested locally, but its documented setup and a full live run from a clean environment are not yet proven.

## Desired Behavior

A new reader can use the project README to install, configure and run the real demo, and can check every shown value against the original filing. The clip shows a genuine execution and has no secrets or unapproved data.

## Requirements

1. Write a short quickstart: supported Node/package manager versions, lockfile-based install, required credential *names*, tests, explicit live invocation, request/credit bound and known scope limitations. Document what the example does not attempt and how failure states differ. Do not copy real operator configuration, private host details or model traces into the repo.
2. Reproduce in a clean checkout or scratch export with only documented setup. Run offline tests and one explicitly approved live run. Open the public [NVIDIA DEF 14A](https://www.sec.gov/Archives/edgar/data/1045810/000104581026000036/nvda-20260512.htm) and independently check the displayed fiscal period, measure, USD values and original link. Record date, exact commands without credentials, app revision, observed tool path (MCP-only or fallback), what matched and blockers in the task findings. Do not call a fixture or setup failure a live pass.
3. Prepare one short recording from the actual run: start with the question or visible answer, show the search-to-table turn, and hold the final table and source long enough to read. Label any speed-up and check the clip at phone width. Inspect every frame, captions, and files intended for handoff for tokens, headers, auth screens, raw tool traces and private terminal identity. Keep raw recordings local; note the approved clip location without checking assets in by default. No X post, upload or git push.
4. Prepare a four-beat thread outline with the real question, visible result, why a passage hit is not a full table, and the original source or working public code link. Use actual measured output and only name limitations that change how the answer should be interpreted. Fold explanatory content into this case rather than writing another standalone product lesson.

## Files to Create / Modify

| Path | Action | Purpose |
| --- | --- | --- |
| `financial-agent/README.md` | Modify | Reproducible usage, limitations and verified status |
| This task's `## Findings` | Add when run | Commands, evidence and readiness/blockers |
| Reviewed recording (local; not committed by default) | Prepare | Editorial handoff |

## Acceptance Criteria

- Fresh setup, offline tests and one approved live run are demonstrated; absent access leaves the live gate open.
- The three values and original SEC table match. The showable clip comes from the real run and passes privacy and readability review.
- The README clearly distinguishes what ran, what is limited, and what remains planned. Nothing was published by the task.
