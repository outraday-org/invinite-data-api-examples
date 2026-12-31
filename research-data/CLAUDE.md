## Consumer validation is not the transport's authority

Both examples import this package's exports directly. Do not restore example-to-example
imports, old-path re-exports or a second MCP implementation or filing reader.

A refusal is read through `toolRefusal` (`src/text-filings/envelope.ts`). Classify by `code` and `action`; an unknown
code or action stops. A refusal may come as JSON text only; a success is text alone, never a typed answer. A program
that needs exact fields reads the REST API (the portfolio agent's `get_financials` does).
Contract and fixture JSON come from `scripts/generate-text-filing-contract.ts`; do not edit them.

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

`src/text-filings/` is the one filing reader, for both agents; it uses `connectMcp` (no second wire) and `toolRefusal`
for refusals. A text answer is read by its stated lines (heading with the accession, "(no rows)", "Partial search" /
"Coverage: partial", "Not held yet", "Read on without a gap", the SEC index link); a server that changes these words
needs this reader changed, and its tests say which. invinite-marketing vendors and hash-pins files of this package.
