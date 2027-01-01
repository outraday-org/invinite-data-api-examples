## Research data is a bounded Node boundary, not a model capability grant

Import transport/budget/the filing reader from `@invinite-examples/research-data`.
Never restore cross-example internal imports or duplicate the provider fetcher. A
trusted job creates one `DailyResearchSession`; all companies select from that SAME
immutable snapshot. Missing second share classes are `supplemental_listing_unsupported`,
never the primary class's price. The existing Lab manifest performs real discovery,
price and grouped-witness requests; all pass the same budget, before dispatch.
`connectResearch.call` accepts PUBLIC input, not `researchArgs`' normalized output:
validate at the tool door but pass the original args; the connector alone adds
defaults. Its `usage()` is the SAME `ReadBudget` witness, including
discovery and refused attempts; unknown billed usage is never a zero. `contentDigest`
accepts a caller byte ceiling and hashes source JSON directly; a single permitted
source string must not inherit the smaller policy-JSON envelope by accident.

Only supported standardized detailed annual/quarterly financials are exposed beside
the filing roster. Search/list results and outlines are discovery, never numeric passage proof.
The filing tools are `research-data`'s 4.x text reader (`text-filings/`); never a second one.
`get_financials` reads REST (`GET /v1/financials/standardized/detailed`), not MCP, on the same job budget.
A value is judged on `quality` alone (`null` = unproven, valid) plus its identity; `source_kind`,
`proof_status`, `reason_codes` and a value's `scale` left the API with 22.0.0 and are never required or passed on. Missing fiscal
periods/units remain unknown. An as-of read uses today's rules and split basis: it is
not a reconstructed historical dataset vintage. Coded refusals (tool error or problem body) become
`DataRefusal` codes in ONE table (`REFUSALS`); no refusal leads to another source. `financial-row-schema.json`
comes from `scripts/generate-financial-contract.ts`, which derives it from the published OpenAPI row.
No backend DB or alternate paid feed.

The optional Massive fallback (`fallback-mcp.ts`) starts only a binary the operator names:
`config.massiveMcpBin`, else `MASSIVE_MCP_BIN`. Without one it is off; there is no default path.
The child gets PATH, HOME, TMPDIR and its own key only. Failures are fixed codes
(`massive_mcp_error`, `massive_mcp_unavailable`, `sec_edgar_unavailable`), never provider text.

News uses the PUBLIC `/v1/stream` channel `news`, not an internal registry channel.
Only explicit bounded issuer subscriptions are constructed. REST catch-up persists
before checkpointing and still cannot prove arbitrarily backdated arrival coverage.
`NewsReads.catchup` accepts an optional final resume cursor ONLY with the same from/through
window; the private owner persists it after intake and fences concurrent checkpoint writers.
A cursor loop/mismatch refuses; never silently restart and claim complete recovery.
Current metadata and complete text are separate reads; bind both with the ONE
`newsContentDigest(metadataHash,textHash)` in candidate AND current-check construction.
Keep the attributed source/time digest separate. Publication precision and pipeline availability/publication
stay UNKNOWN when the customer projection does not carry them; `first_seen_at` is
not first customer availability. The private operator owns ingress/queue/approval.

Rights/retention/entitlements must be authenticated by trusted operator integration,
not asserted by model input. Private cache/compute is separate from X/Bluesky derived
text/images; delay grants no rights. Raw snapshots/excerpts stay outside Git/media
roots and packets. Source prose is untrusted data. These lower-level Node adapters
must never become generic shell, URL, credential, raw-dataset or server-choice tools.
