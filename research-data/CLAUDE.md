## Consumer validation is not the transport's authority

Both examples import this package's exports directly. Do not restore example-to-example
imports, old-path re-exports or a second MCP implementation. `connectFilingData` must
remain typed and runtime-restricted to `FilingName`; portfolio capabilities enter only
through its separate explicit `TransportPolicy`. Keep the complete `ResearchEvidence`
accession/version/SEC/block/table/citation checks, not transport-only shape checks.

Read every tool result through `toolEnvelope`. Classify by `code` and `action`; an unknown
code or action stops. A refusal may come as JSON text only, a success never. `state: partial`
is never evidence, and a refused second step of a read is the refusal of that read. The
output schemas of the tools differ (only `read_filing` has `links`): pin each tool on its own.
A passage states `section_path` where it changes: carry it within the page, never across
pages. `block_defaults` may name only the members the reader does not use. `cut_members` marks a member
that paging shortened: refuse it, never read it as empty.
Contract and fixture JSON come from `scripts/generate-filing-contract.ts`; do not edit them.

MCP Client MUST receive `pinnedOutputValidator(policy.outputSchemas)` through its
supported `jsonSchemaValidator` option. SDK default AJV compiles remote output schemas
DURING `listTools`, before consumer catalog verification. Only exact cloned contract
schemas may reach interpreted TypeBox `Value.Check`; never Compile/Evaluate/AJV, external
references, a no-op validator or remote schema authority. Unselected/unknown schemas
get a named refusing validator, preserving unrelated catalog tools without admitting
them. Static SDK AJV/TypeBox compiler definitions still require exact capsule reachability
review; a successful no-codegen fixture is not a general eval/import waiver.

A budget is per JOB, not per page or per company. Reserve actual requests before
network dispatch, including discovery/notifications and provider manifest/grouped
witness reads. `null` billed usage is unknown, never zero. Refused or interrupted
reads do not retry automatically. Provider messages and response bodies are untrusted
and must not enter errors: a fix in a message repeats only pinned argument names, pinned
values and numbers. Abort/deadline bounds also cover ignored transport signals.

The source directory dependency/link is development-only. Native TypeScript must
resolve OUTSIDE node_modules under Node24 (a pnpm file-copy install refuses stripping).
Package locks establish local dependency
resolution, not immutable production delivery or provider entitlement.

## Text answers (Data MCP 4.x)

`src/text-filings/` is the 4.x reading for the financial-agent; it reuses `connectMcp` (no second wire) and
`toolEnvelope` for refusals. Leave `src/filings/` and `src/mcp-transport.ts` as they are while the portfolio agent and
invinite-marketing's vendored pins use them. A text answer is read by its stated lines (heading with the accession,
"(no rows)", "Partial search" / "Coverage: partial", "Not held yet", "Read on without a gap", the SEC index link); a
server that changes these words needs this reader changed, and its tests say which.
