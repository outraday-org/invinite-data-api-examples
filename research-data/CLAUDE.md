## Consumer validation is not the transport's authority

Both examples import this package's exports directly. Do not restore example-to-example
imports, old-path re-exports or a second MCP implementation. `connectFilingData` must
remain typed and runtime-restricted to `FilingName`; portfolio capabilities enter only
through its separate explicit `TransportPolicy`. Keep the complete `ResearchEvidence`
accession/version/SEC/block/table/citation checks, not transport-only shape checks.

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
and must not enter errors. Abort/deadline bounds also cover ignored transport signals.

The source directory dependency/link is development-only. Native TypeScript must
resolve OUTSIDE node_modules under Node24 (a pnpm file-copy install refuses stripping).
Package locks establish local dependency
resolution, not immutable production delivery or provider entitlement.
