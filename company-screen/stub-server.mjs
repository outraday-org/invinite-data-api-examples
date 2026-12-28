/**
 * Local offline HTTP stub for `POST /v1/screen`, `GET /v1/metrics/matrix`, and
 * `/v1/bulk/exports` (metrics full, historical `as_of`, and incremental `update_of`).
 *
 * Binds strictly to 127.0.0.1 on an ephemeral port (or STUB_PORT), requires no API key,
 * and never falls back to production. Validates period overrides, effective duplicates,
 * unrecognized pins, and cursor-to-body binding, and captures emitted requests so HTTP,
 * TypeScript and Python clients can assert exact wire bodies and decoded query parameters.
 * Refusals have the shape of the API's `application/problem+json` answers. `STUB_PROBLEM_EXTRA`
 * (a JSON object) adds members a client does not know yet to a problem and to its issue.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROUNDTRIP = JSON.parse(readFileSync(join(HERE, "fixtures", "roundtrip.json"), "utf8"));
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LATEST_ONLY_FIELDS = new Set(["closing_price_to_earnings_ratio"]);

const MAX_GROUP_DEPTH = 3;
const MAX_LEAVES = 20;
const VALID_BASES = new Set(["annual", "quarterly", "ttm"]);
const VALID_DIRECTIONS = new Set(["asc", "desc"]);
const BASIS_ORDER = ["annual", "quarterly", "ttm"];

const IDENTITY_FIELDS = new Set([
  "country_code",
  "state",
  "city",
  "category",
  "sector",
  "industry",
  "exchange",
  "sic",
  "fiscal_year_end",
  "is_spac",
  "list_date",
  "short_interest_as_of",
]);

const PLAIN_ROWS = [
  {
    company: { cik: "0000320193", ticker: "AAPL" },
    name: "Apple Inc.",
    exchange: "NASDAQ",
    sector: "Technology",
    industry: "Consumer Electronics",
    basis: "ttm",
    period_end: "2026-09-26",
    currency: "USD",
    has_preliminary: false,
    values: {
      is_total_revenue: 478834000000,
      ratio_net_margin_pct: 27.6,
      "growth_total_revenue:yoy": 11.4,
      closing_price_to_earnings_ratio: 28.5,
    },
    value_flags: {
      is_total_revenue: ["quality_reported"],
      ratio_net_margin_pct: ["quality_calculated"],
      "growth_total_revenue:yoy": ["quality_estimated"],
    },
  },
  {
    company: { cik: "0000789019", ticker: "MSFT" },
    name: "Microsoft Corporation",
    exchange: "NASDAQ",
    sector: "Technology",
    industry: "Software",
    basis: "ttm",
    period_end: "2026-09-30",
    currency: "USD",
    has_preliminary: false,
    values: {
      is_total_revenue: 295100000000,
      ratio_net_margin_pct: 36.1,
      "growth_total_revenue:yoy": 15.2,
      closing_price_to_earnings_ratio: 24.2,
    },
  },

  {
    company: { cik: "0001045810", ticker: "NVDA" },
    name: "NVIDIA Corporation",
    exchange: "NASDAQ",
    sector: "Technology",
    industry: "Semiconductors",
    basis: "ttm",
    period_end: "2026-10-25",
    currency: "USD",
    has_preliminary: false,
    values: {
      is_total_revenue: 165000000000,
      ratio_net_margin_pct: 55.8,
      "growth_total_revenue:yoy": 48.2,
      closing_price_to_earnings_ratio: 22.8,
    },
  },
];

// Synthetic regression companies from mixed-period-screening/README.md (not production records).
const SYNTHETIC_COMPANIES = {
  SYN1: {
    company: { cik: "0000000001", ticker: "SYN1" },
    name: "Synthetic Alpha Corp",
    exchange: "NASDAQ",
    sector: "Technology",
    industry: "Software",
    currency: "USD",
    has_preliminary: false,
    period_ends: { annual: "2026-01-31", quarterly: "2026-10-31", ttm: "2026-10-31" },
    values: {
      annual: { is_total_revenue: 12000000000, ratio_net_margin_pct: 17, "growth_total_revenue:yoy": 14 },
      quarterly: { is_total_revenue: 3100000000, ratio_net_margin_pct: 19, "growth_total_revenue:yoy": 24 },
      ttm: { is_total_revenue: 12500000000, ratio_net_margin_pct: 18, "growth_total_revenue:yoy": 16 },
    },
    value_flags: {
      annual: { is_total_revenue: ["quality_reported"] },
      quarterly: { is_total_revenue: ["quality_estimated"] },
      ttm: { is_total_revenue: ["quality_calculated"] },
    },
  },
  SYN2: {
    company: { cik: "0000000002", ticker: "SYN2" },
    name: "Synthetic Beta Inc",
    exchange: "NYSE",
    sector: "Industrials",
    industry: "Machinery",
    currency: "USD",
    has_preliminary: false,
    period_ends: { annual: "2026-01-31", quarterly: null, ttm: "2026-10-31" },
    values: {
      annual: { is_total_revenue: 11000000000, ratio_net_margin_pct: 15 },
      quarterly: {},
      ttm: { is_total_revenue: 11600000000, ratio_net_margin_pct: 16 },
    },
    value_flags: {},
  },
  SYN3: {
    company: { cik: "0000000003", ticker: "SYN3" },
    name: "Synthetic Gamma Ltd",
    exchange: "NASDAQ",
    sector: "Healthcare",
    industry: "Diagnostics",
    currency: "USD",
    has_preliminary: false,
    period_ends: { annual: "2026-01-31", quarterly: "2026-10-31", ttm: "2026-10-31" },
    values: {
      annual: { is_total_revenue: 9000000000, ratio_net_margin_pct: 2, "growth_total_revenue:yoy": 8 },
      quarterly: { is_total_revenue: 4000000000, ratio_net_margin_pct: 1, "growth_total_revenue:yoy": 30 },
      ttm: { is_total_revenue: 15000000000, ratio_net_margin_pct: 0, "growth_total_revenue:yoy": 12 },
    },
    value_flags: {},
  },
  SYN4: {
    company: { cik: "0000000004", ticker: "SYN4" },
    name: "Synthetic Delta Stale Co",
    exchange: "NYSE",
    sector: "Materials",
    industry: "Chemicals",
    currency: "USD",
    has_preliminary: false,
    // Stale quarterly period (2024-01-31): excluded by Screen 18-month age limit, retained by Matrix.
    period_ends: { annual: null, quarterly: "2024-01-31", ttm: null },
    values: {
      annual: {},
      quarterly: { is_total_revenue: 14000000000, "growth_total_revenue:yoy": 45 },
      ttm: {},
    },
    value_flags: {},
  },
};

const REGISTRATION_ONLY_FIELDS = new Set([
  "offering_id",
  "ipo_status",
  "registration_status",
  "registration_id",
]);
const REGISTRATION_ONLY_PARAMS = new Set([
  "include_pre_ipo",
  "include_registrations",
  "include_offerings",
  "subject_type",
]);

function validateLeafBasis(leaf, state) {
  if (!Object.hasOwn(leaf, "basis") || leaf.basis === undefined) {
    return null;
  }
  if (typeof leaf.basis !== "string" || !VALID_BASES.has(leaf.basis)) {
    return `Unrecognized filter basis '${String(leaf.basis)}'. Expected one of: annual, quarterly, ttm.`;
  }
  if (IDENTITY_FIELDS.has(leaf.field)) {
    return `Identity field '${leaf.field}' cannot carry a period basis pin.`;
  }
  state.hasPin = true;
  state.usedBases.add(leaf.basis);
  return null;
}

/** The refused node as the API names it: `where.and[0]`. */
function validateWhereTree(node, state, param = "where", depth = 1) {
  const refuse = (detail, at = param) => ({ param: at, detail });
  if (typeof node !== "object" || node === null || Array.isArray(node)) {
    return refuse("where must be an object with a single 'and' or 'or' key.");
  }
  const keys = Object.keys(node);
  if (keys.length !== 1 || (keys[0] !== "and" && keys[0] !== "or")) {
    return refuse("where group objects must have exactly one recognized key: 'and' or 'or'.");
  }
  if (depth > MAX_GROUP_DEPTH) {
    return refuse(`${param}: where nests at most ${MAX_GROUP_DEPTH} group levels including the root.`);
  }
  const children = node[keys[0]];
  if (!Array.isArray(children) || children.length === 0 || children.length > MAX_LEAVES) {
    return refuse(`where groups must contain between 1 and ${MAX_LEAVES} children.`);
  }
  for (const [index, child] of children.entries()) {
    const at = `${param}.${keys[0]}[${index}]`;
    if (typeof child !== "object" || child === null || Array.isArray(child)) {
      return refuse("where children must be filter predicates or nested groups.", at);
    }
    if ("and" in child || "or" in child) {
      const nestedError = validateWhereTree(child, state, at, depth + 1);
      if (nestedError) return nestedError;
    } else if (typeof child.field !== "string" || typeof child.op !== "string") {
      return refuse("where leaf predicates must specify string 'field' and 'op'.", at);
    } else if (REGISTRATION_ONLY_FIELDS.has(child.field)) {
      return refuse(`Registration-only field '${child.field}' is never eligible for Company Screen.`, at);
    } else {
      const basisError = validateLeafBasis(child, state);
      if (basisError) return refuse(basisError, at);
      if (!Object.hasOwn(child, "basis") && !IDENTITY_FIELDS.has(child.field)) {
        state.usesDefault = true;
      }
      state.leaves += 1;
      if (state.leaves > MAX_LEAVES) {
        return refuse(`where exceeds maximum of ${MAX_LEAVES} filter predicates in total.`);
      }
    }
  }
  return null;
}

function validateScreenBody(body) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { error: { code: "invalid_parameter", param: "body", detail: "Request body must be a JSON object." } };
  }
  for (const key of Object.keys(body)) {
    if (REGISTRATION_ONLY_PARAMS.has(key)) {
      return { error: { code: "invalid_parameter", param: "body", detail: `Unknown body property ${key}: registration-only subjects cannot enter Company Screen.` } };
    }
  }
  if (Object.hasOwn(body, "limit") || Object.hasOwn(body, "cursor")) {
    return {
      error: {
        code: "invalid_parameter",
        param: "body",
        detail: "Send limit and cursor as query parameters, not inside the JSON body.",
      },
    };
  }

  const defaultBasis = body.basis === undefined ? "ttm" : body.basis;
  if (typeof defaultBasis !== "string" || !VALID_BASES.has(defaultBasis)) {
    return {
      error: {
        code: "invalid_parameter",
        param: "basis",
        detail: `Unrecognized top-level basis '${String(defaultBasis)}'. Expected one of: annual, quarterly, ttm.`,
      },
    };
  }

  const hasFilters = Object.hasOwn(body, "filters");
  const hasWhere = Object.hasOwn(body, "where");
  if (hasFilters && hasWhere) {
    return { error: { code: "invalid_parameter", param: "where", detail: "Send either 'filters' or 'where', never both." } };
  }
  if (!hasFilters && !hasWhere) {
    return { error: { code: "invalid_parameter", param: "where", detail: "Send either 'filters' or 'where'." } };
  }

  const state = { leaves: 0, hasPin: false, usesDefault: false, usedBases: new Set() };

  if (hasWhere) {
    const whereError = validateWhereTree(body.where, state);
    if (whereError) {
      return { error: { code: "invalid_parameter", ...whereError } };
    }
  }
  if (hasFilters) {
    if (!Array.isArray(body.filters) || body.filters.length === 0) {
      return { error: { code: "invalid_parameter", param: "filters", detail: "filters must be a non-empty array." } };
    }
    for (const f of body.filters) {
      if (!f || typeof f !== "object" || typeof f.field !== "string" || typeof f.op !== "string") {
        return { error: { code: "invalid_parameter", param: "filters", detail: "Each filter must specify string 'field' and 'op'." } };
      }
      if (REGISTRATION_ONLY_FIELDS.has(f.field)) {
        return {
          error: {
            code: "invalid_parameter",
            param: "filters",
            detail: `Registration-only field '${f.field}' is never eligible for Company Screen.`,
          },
        };
      }
      const basisError = validateLeafBasis(f, state);
      if (basisError) {
        return { error: { code: "invalid_parameter", param: "filters", detail: basisError } };
      }
      if (!Object.hasOwn(f, "basis") && !IDENTITY_FIELDS.has(f.field)) {
        state.usesDefault = true;
      }
    }
  }

  const resolvedColumns = [];
  if (Object.hasOwn(body, "columns") && body.columns !== undefined) {
    if (!Array.isArray(body.columns)) {
      return { error: { code: "invalid_parameter", param: "columns", detail: "columns must be an array." } };
    }
    for (const col of body.columns) {
      if (typeof col === "string" && col.length > 0) {
        if (REGISTRATION_ONLY_FIELDS.has(col)) {
          return {
            error: {
              code: "invalid_parameter",
              param: "columns",
              detail: `Registration-only field '${col}' is never eligible for Company Screen.`,
            },
          };
        }
        const isIdentity = IDENTITY_FIELDS.has(col);
        if (!isIdentity) state.usesDefault = true;
        resolvedColumns.push({
          field: col,
          pinned: false,
          effectiveBasis: isIdentity ? null : defaultBasis,
          outputKey: col,
        });
      } else if (typeof col === "object" && col !== null && !Array.isArray(col)) {
        const keys = Object.keys(col);
        if (keys.length !== 2 || typeof col.field !== "string" || col.field.length === 0 || typeof col.basis !== "string") {
          return {
            error: {
              code: "invalid_parameter",
              param: "columns",
              detail: "Pinned columns must be { field, basis } objects with no extra keys.",
            },
          };
        }
        if (!VALID_BASES.has(col.basis)) {
          return {
            error: {
              code: "invalid_parameter",
              param: "columns",
              detail: `Unrecognized column pin basis '${col.basis}'. Expected one of: annual, quarterly, ttm.`,
            },
          };
        }
        if (IDENTITY_FIELDS.has(col.field)) {
          return {
            error: {
              code: "invalid_parameter",
              param: "columns",
              detail: `Identity field '${col.field}' cannot carry a period basis pin.`,
            },
          };
        }
        state.hasPin = true;
        state.usedBases.add(col.basis);
        resolvedColumns.push({
          field: col.field,
          pinned: true,
          effectiveBasis: col.basis,
          outputKey: `${col.field}@${col.basis}`,
        });
      } else {
        return {
          error: {
            code: "invalid_parameter",
            param: "columns",
            detail: "columns items must be bare field strings or { field, basis } pin objects.",
          },
        };
      }
    }
  }

  if (Object.hasOwn(body, "sort") && body.sort !== undefined) {
    if (typeof body.sort === "string" && body.sort.length > 0) {
      const sortField = body.sort.startsWith("-") ? body.sort.slice(1) : body.sort;
      if (!IDENTITY_FIELDS.has(sortField)) state.usesDefault = true;
    } else if (typeof body.sort === "object" && body.sort !== null && !Array.isArray(body.sort)) {
      const keys = Object.keys(body.sort);
      if (
        keys.length !== 3 ||
        typeof body.sort.field !== "string" ||
        body.sort.field.length === 0 ||
        typeof body.sort.basis !== "string" ||
        typeof body.sort.direction !== "string"
      ) {
        return {
          error: {
            code: "invalid_parameter",
            param: "sort",
            detail: "Pinned sort must be { field, basis, direction } with no extra keys.",
          },
        };
      }
      if (!VALID_BASES.has(body.sort.basis)) {
        return {
          error: {
            code: "invalid_parameter",
            param: "sort",
            detail: `Unrecognized sort basis '${body.sort.basis}'. Expected one of: annual, quarterly, ttm.`,
          },
        };
      }
      if (!VALID_DIRECTIONS.has(body.sort.direction)) {
        return {
          error: {
            code: "invalid_parameter",
            param: "sort",
            detail: `Unrecognized sort direction '${body.sort.direction}'. Expected 'asc' or 'desc'.`,
          },
        };
      }
      if (IDENTITY_FIELDS.has(body.sort.field)) {
        return {
          error: {
            code: "invalid_parameter",
            param: "sort",
            detail: `Identity field '${body.sort.field}' cannot carry a period basis pin.`,
          },
        };
      }
      state.hasPin = true;
      state.usedBases.add(body.sort.basis);
    } else {
      return {
        error: {
          code: "invalid_parameter",
          param: "sort",
          detail: "sort must be a field string (optional leading '-') or { field, basis, direction }.",
        },
      };
    }
  }

  if (state.usesDefault) {
    state.usedBases.add(defaultBasis);
  }

  if (state.hasPin) {
    const seen = new Set();
    for (const col of resolvedColumns) {
      const effectiveKey = `${col.field}@@${col.effectiveBasis ?? "identity"}`;
      if (seen.has(effectiveKey)) {
        return {
          error: {
            code: "invalid_parameter",
            param: "columns",
            detail: `Duplicate effective column projection for '${col.field}' on basis '${col.effectiveBasis ?? "identity"}'.`,
          },
        };
      }
      seen.add(effectiveKey);
    }
  }

  return {
    error: null,
    parsed: {
      defaultBasis,
      isMixed: state.hasPin,
      usedBases: BASIS_ORDER.filter((b) => state.usedBases.has(b)),
      columns: resolvedColumns,
    },
  };
}

// Evaluate the example metrics before projection, so filters and sort need not be columns.
function screenRows(body, parsed) {
  const candidates = parsed.isMixed
    ? Object.values(SYNTHETIC_COMPANIES)
        // At the fixture as-of (2026-12-01), a company needs a requested map within 18 months.
        .filter((src) => parsed.usedBases.some((basis) => (src.period_ends[basis] ?? "") >= "2025-06-01"))
        .map((src) => ({ row: buildMixedRow(src.company.ticker, parsed), maps: src.values }))
    : PLAIN_ROWS.map((row) => ({ row, maps: { ttm: row.values } }));

  function reader(use) {
    const field = String(use.field);
    const basis = String(use.basis ?? parsed.defaultBasis);
    if (!["is_total_revenue", "ratio_net_margin_pct", "growth_total_revenue:yoy", "closing_price_to_earnings_ratio"].includes(field)) {
      throw new Error(`Unsupported offline metric: ${field}`);
    }
    return ({ maps }) => {
      return maps[basis]?.[field] ?? null;
    };
  }

  function predicate(node) {
    const group = node;
    if (!group) throw new Error("Invalid screen predicate");
    if ("and" in group || "or" in group) {
      const children = group.and ?? group.or;
      if (!Array.isArray(children) || !children.length || ("and" in group && "or" in group)) throw new Error("Invalid screen group");
      const tests = children.map(predicate);
      return (item) => "and" in group ? tests.every((test) => test(item)) : tests.some((test) => test(item));
    }
    const read = reader(group);
    const { op, value } = group;
    if (op === "is_null" || op === "not_null") return (item) => (read(item) === null) === (op === "is_null");
    if (typeof value !== "number" || !["gt", "gte", "lt", "lte", "eq"].includes(String(op))) {
      throw new Error("Unsupported offline numeric predicate");
    }
    return (item) => {
      const n = read(item);
      if (n === null) return false;
      switch (op) {
        case "gt": return n > value;
        case "gte": return n >= value;
        case "lt": return n < value;
        case "lte": return n <= value;
        default: return n === value;
      }
    };
  }

  const matches = candidates.filter(predicate(body.where ?? { and: body.filters }));
  const sort = typeof body.sort === "string"
    ? { field: body.sort.replace(/^-/, ""), direction: body.sort.startsWith("-") ? "desc" : "asc" }
    : body.sort;
  if (sort) {
    const read = reader(sort);
    matches.sort((left, right) => {
      const a = read(left);
      const b = read(right);
      if (a === b) return 0; // fixture order breaks ties by CIK
      if (a === null) return 1;
      if (b === null) return -1;
      return sort.direction === "desc" ? b - a : a - b;
    });
  }
  return matches.map(({ row }) => row);
}

function buildMixedRow(companyKey, parsed, includeIdentity = true) {
  const src = SYNTHETIC_COMPANIES[companyKey];
  const periodEnds = {};
  for (const basis of parsed.usedBases) {
    periodEnds[basis] = src.period_ends[basis] ?? null;
  }

  // Reference pair: eligible default first, else first eligible requested basis in annual -> quarterly -> ttm order.
  let refBasis = null;
  if (parsed.usedBases.includes(parsed.defaultBasis) && periodEnds[parsed.defaultBasis]) {
    refBasis = parsed.defaultBasis;
  } else {
    for (const basis of BASIS_ORDER) {
      if (parsed.usedBases.includes(basis) && periodEnds[basis]) {
        refBasis = basis;
        break;
      }
    }
  }

  const values = {};
  const valueFlags = {};
  for (const col of parsed.columns) {
    if (col.effectiveBasis === null) continue;
    const basisValues = src.values[col.effectiveBasis] ?? {};
    if (Object.hasOwn(basisValues, col.field)) {
      values[col.outputKey] = basisValues[col.field];
    }
    const basisFlags = src.value_flags?.[col.effectiveBasis] ?? {};
    if (Object.hasOwn(basisFlags, col.field)) {
      valueFlags[col.outputKey] = basisFlags[col.field];
    }
  }

  const row = {
    company: src.company,
    ...(includeIdentity
      ? {
          name: src.name,
          exchange: src.exchange,
          sector: src.sector,
          industry: src.industry,
        }
      : {}),
    basis: refBasis ?? parsed.defaultBasis,
    period_end: refBasis ? periodEnds[refBasis] : null,
    default_basis: parsed.defaultBasis,
    period_ends: periodEnds,
    currency: src.currency,
    has_preliminary: src.has_preliminary,
    values,
    ...(Object.keys(valueFlags).length > 0 ? { value_flags: valueFlags } : {}),
  };
  return row;
}

function handleMatrixGet(url, res) {
  const companyParam = url.searchParams.get("company") ?? "";
  const metricsParam = url.searchParams.get("metrics") ?? "";
  const defaultBasis = url.searchParams.get("basis") ?? "ttm";

  if (!VALID_BASES.has(defaultBasis)) {
    sendProblem(res, 400, {
      code: "invalid_parameter",
      param: "basis",
      detail: `Unrecognized basis '${defaultBasis}'. Expected one of: annual, quarterly, ttm.`,
    });
    return;
  }

  const companies = companyParam
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (companies.length === 0) {
    sendProblem(res, 400, {
      code: "invalid_parameter",
      param: "company",
      detail: "company query parameter is required (comma-separated tickers or CIKs).",
    });
    return;
  }

  const rawMetrics = metricsParam
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawMetrics.length === 0) {
    sendProblem(res, 400, {
      code: "invalid_parameter",
      param: "metrics",
      detail: "metrics query parameter is required (comma-separated field keys or field@basis selectors).",
    });
    return;
  }

  let isMixed = false;
  const usedBases = new Set();
  const resolvedColumns = [];
  for (const raw of rawMetrics) {
    const atIdx = raw.lastIndexOf("@");
    if (atIdx !== -1) {
      const field = raw.slice(0, atIdx);
      const pinBasis = raw.slice(atIdx + 1);
      if (!field || !VALID_BASES.has(pinBasis)) {
        sendProblem(res, 400, {
          code: "invalid_parameter",
          param: "metrics",
          detail: `Unrecognized metric selector '${raw}'. Pin basis must be annual, quarterly, or ttm.`,
        });
        return;
      }
      if (IDENTITY_FIELDS.has(field)) {
        sendProblem(res, 400, {
          code: "invalid_parameter",
          param: "metrics",
          detail: `Identity field '${field}' cannot carry a period basis pin.`,
        });
        return;
      }
      isMixed = true;
      usedBases.add(pinBasis);
      resolvedColumns.push({ field, pinned: true, effectiveBasis: pinBasis, outputKey: `${field}@${pinBasis}` });
    } else {
      const isIdentity = IDENTITY_FIELDS.has(raw);
      if (!isIdentity) usedBases.add(defaultBasis);
      resolvedColumns.push({ field: raw, pinned: false, effectiveBasis: isIdentity ? null : defaultBasis, outputKey: raw });
    }
  }

  if (isMixed) {
    const seen = new Set();
    for (const col of resolvedColumns) {
      const key = `${col.field}@@${col.effectiveBasis ?? "identity"}`;
      if (seen.has(key)) {
        sendProblem(res, 400, {
          code: "invalid_parameter",
          param: "metrics",
          detail: `Duplicate effective metric projection for '${col.field}' on basis '${col.effectiveBasis ?? "identity"}'.`,
        });
        return;
      }
      seen.add(key);
    }
  }

  const parsed = {
    defaultBasis,
    isMixed,
    usedBases: BASIS_ORDER.filter((b) => usedBases.has(b)),
    columns: resolvedColumns,
  };

  const rows = [];
  for (const ticker of companies) {
    if (Object.hasOwn(SYNTHETIC_COMPANIES, ticker)) {
      rows.push(buildMixedRow(ticker, parsed, false));
    }
  }

  res.writeHead(200, {
    "Content-Type": "application/json",
    "X-Credits-Charged": "1",
    "X-Credits-Remaining": "99",
    "X-Request-Id": "req_stub_matrix_1",
  });
  res.end(
    JSON.stringify({
      data: rows,
      has_more: false,
      next_cursor: null,
      meta: { coverage: { state: "complete" } },
    }),
  );
}

function sendProblem(res, status, { code, param, detail }) {
  res.writeHead(status, {
    "Content-Type": "application/problem+json",
    "X-Credits-Charged": "0",
    "X-Request-Id": "req_stub_invalid",
  });
  const mismatch = code === "cursor_mismatch";
  const remedy = mismatch
    ? "Send the cursor only with the filters it was issued for, or start again without a cursor."
    : "Check the parameter against the operation's reference.";
  const docsUrl = `https://data.invinite.com/docs/errors#${code}`;
  // `where.and[0]` is `/where/and/0` as a JSON Pointer.
  const path = `/${param.replaceAll(/\[(\d+)\]/g, ".$1").replaceAll(".", "/")}`;
  const extra = JSON.parse(process.env.STUB_PROBLEM_EXTRA ?? "{}");
  res.end(
    JSON.stringify({
      type: docsUrl,
      title: mismatch ? "Cursor mismatch" : "Invalid parameter",
      status,
      detail,
      code,
      param,
      errors: [{ param, code, detail, ...(mismatch ? { reason: "conflict" } : {}), path, remedy, ...extra }],
      remedy,
      action: status === 404 ? "discover" : "edit",
      retryable: false,
      request_id: "req_stub_invalid",
      docs_url: docsUrl,
      ...extra,
    }),
  );
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw.length > 0 ? JSON.parse(raw) : null;
}

function csvEscape(cell) {
  const s = cell === null || cell === undefined ? "" : String(cell);
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

function buildCsvBuffer(header, rows) {
  const lines = [header.map(csvEscape).join(",")];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(","));
  }
  return Buffer.from(`${lines.join("\n")}\n`, "utf8");
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function makeBulkExportId(seq) {
  let n = seq;
  let suffix = "";
  for (let i = 0; i < 4; i += 1) {
    suffix = CROCKFORD[n % 32] + suffix;
    n = Math.floor(n / 32);
  }
  // 26 Crockford Base32 chars matching ^bx_[0-9A-HJKMNP-TV-Z]{26}$
  return `bx_01JDXR2A4B6C8D0E2F4G6H${suffix}`;
}

const SCREENER_HEADER_LATEST = [
  "cik",
  "ticker",
  "name",
  "exchange",
  "sector",
  "industry",
  "currency",
  "is_delisted",
  "has_preliminary",
  "period_end_ttm",
  "value_flags",
  "ratio_net_margin_pct",
  "growth_total_revenue:yoy",
  "closing_price_to_earnings_ratio",
];

const SCREENER_FULL_A = [
  ["0000000099", "OLD1", "Legacy Corp", "NYSE", "Industrials", "Machinery", "USD", "false", "false", "2026-09-30", "", "22.0", "12.0", "15.0"],
  ["0000320193", "AAPL", "Apple Inc.", "NASDAQ", "Technology", "Consumer Electronics", "USD", "false", "false", "2026-09-26", "", "27.6", "11.4", "28.5"],
  ["0000789019", "MSFT", "Microsoft Corporation", "NASDAQ", "Technology", "Software", "USD", "false", "false", "2026-09-30", "", "36.1", "15.2", "24.2"],
  ["0001045810", "NVDA", "NVIDIA Corporation", "NASDAQ", "Technology", "Semiconductors", "USD", "false", "false", "2026-10-25", "", "55.8", "48.2", "22.8"],
];

const SCREENER_UPDATE_1 = [
  ["remove", "0000000099", "", "", "", "", "", "", "", "", "", "", "", "", ""],
  ["upsert", "0000000100", "NEW1", "Rising Tech Inc", "NASDAQ", "Technology", "Software", "USD", "false", "false", "2026-09-30", "", "25.0", "19.0", "18.0"],
  ["upsert", "0000789019", "MSFT", "Microsoft Corporation", "NASDAQ", "Technology", "Software", "USD", "false", "false", "2026-09-30", "", "37.0", "16.5", "23.9"],
];

const SCREENER_UPDATE_3_REMOVAL = [
  ["remove", "0000000100", "", "", "", "", "", "", "", "", "", "", "", "", ""],
];

const SCREENER_HEADER_HISTORY = [
  "cik",
  "ticker",
  "name",
  "exchange",
  "sector",
  "industry",
  "currency",
  "is_delisted",
  "has_preliminary",
  "accession",
  "filed_at",
  "identity_as_of",
  "period_end_ttm",
  "value_flags",
  "ratio_net_margin_pct",
  "growth_total_revenue:yoy",
];

const SCREENER_HISTORY_ROWS = [
  ["0000320193", "AAPL", "Apple Inc.", "NASDAQ", "Technology", "Consumer Electronics", "USD", "false", "false", "0000320193-26-000010", "2026-01-30", "2026-03-31", "2025-12-27", "", "26.1", "10.8"],
  ["0000789019", "MSFT", "Microsoft Corporation", "NASDAQ", "Technology", "Software", "USD", "false", "false", "0000789019-26-000012", "2026-01-29", "2026-03-31", "2025-12-31", "", "35.4", "14.1"],
  ["0001045810", "NVDA", "NVIDIA Corporation", "NASDAQ", "Technology", "Semiconductors", "USD", "false", "false", "0001045810-26-000015", "2026-02-26", "2026-03-31", "2026-01-25", "", "51.2", "44.0"],
];

function metricUnit(key) {
  if (key.includes("pct") || key.startsWith("growth_")) return "percent";
  if (key.includes("ratio")) return "multiple";
  if (key.includes("eps")) return "usd_per_share";
  return "usd";
}

function buildResolvedColumns(columns, basis) {
  return columns.map((token) => {
    const atIdx = token.lastIndexOf("@");
    const key = atIdx === -1 ? token : token.slice(0, atIdx);
    const colBasis = atIdx === -1 ? basis : token.slice(atIdx + 1);
    return { name: token, key, basis: colBasis, unit: metricUnit(key) };
  });
}

function isRoundtripColumns(columns) {
  return (
    Array.isArray(columns) &&
    columns.length === ROUNDTRIP.columns.length &&
    columns.every((c, idx) => c === ROUNDTRIP.columns[idx])
  );
}

function computeCredits(rowCount, colCount, override) {
  if (override !== null && override !== undefined) return Number(override);
  if (rowCount === 0) return 0;
  return Math.max(5, Math.ceil((rowCount * colCount) / 1000));
}

function sendProblemWithExtras(res, status, { code, param, detail, title, action, extras = {} }) {
  res.writeHead(status, {
    "Content-Type": "application/problem+json",
    "X-Credits-Charged": "0",
    "X-Request-Id": "req_stub_problem",
  });
  const docsUrl = `https://data.invinite.com/docs/errors#${code}`;
  const path = `/${param.replaceAll(/\[(\d+)\]/g, ".$1").replaceAll(".", "/")}`;
  res.end(
    JSON.stringify({
      type: docsUrl,
      title: title ?? "Request refused",
      status,
      detail,
      code,
      param,
      errors: [{ param, code, detail, path, remedy: "Adjust the request and retry." }],
      remedy: "Adjust the request and retry.",
      action: action ?? (status === 404 ? "discover" : "edit"),
      retryable: false,
      request_id: "req_stub_problem",
      docs_url: docsUrl,
      ...extras,
    }),
  );
}

export async function startStubServer(port = 0) {
  const captured = [];
  const cursorBindings = new Map();
  const bulkExports = new Map();
  let bulkSeq = 0;

  function buildDownloadTicket(job, baseUrl) {
    return {
      url: `${baseUrl}/__bulk_files/${job.export_id}`,
      expires_at: "2026-12-27T17:00:00Z",
      filename: job.filename,
      bytes: job.fileBuffer.length,
      sha256: job.sha256,
      content_type: "text/csv",
    };
  }

  function serializeBulkExport(job, includeDownload, baseUrl) {
    const isReady = job.status === "ready";
    const base = {
      export_id: job.export_id,
      status: job.status,
      dataset: "metrics",
      format: job.format,
      company_ciks: job.companyCiks,
      filer_ciks: [],
      date_field: null,
      from: null,
      to: null,
      as_of: job.asOf,
      columns: job.columns,
      basis: job.basis,
      resolved_columns: isReady ? job.resolvedColumns : null,
      request: {
        columns: job.columns,
        basis: job.basis,
        company: job.companyCiks.length > 0 ? job.companyCiks : null,
        as_of: job.asOf,
        from: null,
        to: null,
        include_delisted: job.includeDelisted,
        update_of: job.updateOf,
        changed_since: job.changedSince,
      },
      kind: job.asOf ? null : job.kind,
      snapshot_at: isReady && !job.asOf ? job.snapshotAt : null,
      update_of: job.updateOf,
      update_key: job.asOf ? null : ["cik"],
      changed_rows: isReady && job.kind === "update" ? job.changedRows : null,
      removed_rows: isReady && job.kind === "update" ? job.removedRows : null,
      created_at: job.createdAt,
      started_at: job.createdAt,
      finished_at: isReady ? job.createdAt : null,
      expires_at: isReady ? "2026-12-28T16:00:00Z" : null,
      filename: isReady ? job.filename : null,
      bytes: isReady ? job.fileBuffer.length : null,
      sha256: isReady ? job.sha256 : null,
      row_count: isReady ? job.rowCount : null,
      value_count: isReady ? job.valueCount : null,
      credits: isReady ? job.credits : null,
      schema_version: isReady ? "1" : null,
      error_code: null,
      coverage: isReady
        ? {
            from: job.asOf,
            through: job.asOf,
            releases: [],
            reason: null,
            scope: null,
            ...(job.asOf ? { companies: job.rowCount, complete: job.rowCount, pending: 0, gaps: 0, uncovered: 0 } : {}),
          }
        : null,
    };
    if (includeDownload) {
      const withinCeiling = job.maxCredits === null || job.credits <= job.maxCredits;
      base.download = isReady && withinCeiling ? buildDownloadTicket(job, baseUrl) : null;
    }
    return base;
  }

  function handleBulkCreate(req, res, body, baseUrl) {
    if (!body || typeof body !== "object" || body.dataset !== "metrics") {
      sendProblem(res, 400, { code: "invalid_parameter", param: "dataset", detail: "Stub only serves dataset='metrics'." });
      return;
    }
    const fmt = body.format ?? "csv";
    if (fmt !== "csv") {
      sendProblem(res, 400, { code: "invalid_parameter", param: "format", detail: "Offline stub serves format='csv'." });
      return;
    }
    const maxCredits = body.max_credits !== undefined && body.max_credits !== null ? Number(body.max_credits) : null;
    const pollOnce =
      process.env.STUB_BULK_POLL_ONCE === "1" || String(req.headers["x-stub-poll-once"] ?? "") === "1";
    const creditsOverrideHeader = req.headers["x-stub-credits"] ?? process.env.STUB_BULK_CREDITS_OVERRIDE;
    const creditsOverride =
      creditsOverrideHeader !== undefined && String(creditsOverrideHeader).trim() !== ""
        ? Number(creditsOverrideHeader)
        : null;
    const scenarioHeader = String(req.headers["x-stub-scenario"] ?? process.env.STUB_BULK_SCENARIO ?? "").trim();

    bulkSeq += 1;
    const exportId = makeBulkExportId(bulkSeq);
    const tsMinutes = String(bulkSeq).padStart(2, "0");
    const createdAt = `2026-12-27T15:${tsMinutes}:00Z`;

    if (body.update_of) {
      const baseJob = bulkExports.get(body.update_of);
      if (!baseJob || baseJob.asOf) {
        sendProblemWithExtras(res, 400, {
          code: "update_base_unusable",
          param: "update_of",
          title: "Update base unusable",
          detail: "The named update_of export cannot be used as an update base (unknown or historical).",
        });
        return;
      }

      const nextStep = baseJob.chainStep + 1;
      let header;
      let rows;
      let changedRows;
      let removedRows;

      if (baseJob.datasetProfile === "roundtrip") {
        header = ROUNDTRIP.header_update;
        const effectiveScenario =
          scenarioHeader || (nextStep === 1 ? "update_u" : nextStep === 2 ? "noop" : "removal_only");
        if (effectiveScenario === "noop") {
          rows = [];
          changedRows = 0;
          removedRows = 0;
        } else if (effectiveScenario === "removal_only") {
          rows = [["remove", "0000000007", "", "", "", "", "", "", "", "", "", "", "", ""]];
          changedRows = 0;
          removedRows = 1;
        } else {
          rows = ROUNDTRIP.update_u;
          changedRows = rows.filter((r) => r[0] === "upsert").length;
          removedRows = rows.filter((r) => r[0] === "remove").length;
        }
      } else {
        header = ["change", ...SCREENER_HEADER_LATEST];
        const effectiveScenario =
          scenarioHeader || (nextStep === 1 ? "screener_update_1" : nextStep === 2 ? "noop" : "removal_only");
        if (effectiveScenario === "noop") {
          rows = [];
          changedRows = 0;
          removedRows = 0;
        } else if (effectiveScenario === "removal_only") {
          rows = SCREENER_UPDATE_3_REMOVAL;
          changedRows = 0;
          removedRows = 1;
        } else {
          rows = SCREENER_UPDATE_1;
          changedRows = rows.filter((r) => r[0] === "upsert").length;
          removedRows = rows.filter((r) => r[0] === "remove").length;
        }
      }

      const fileBuffer = buildCsvBuffer(header, rows);
      const valueCount = changedRows * baseJob.columns.length;
      const credits = computeCredits(changedRows, baseJob.columns.length, creditsOverride);
      const job = {
        export_id: exportId,
        status: pollOnce ? "queued" : "ready",
        format: fmt,
        columns: baseJob.columns,
        basis: baseJob.basis,
        companyCiks: baseJob.companyCiks,
        includeDelisted: baseJob.includeDelisted,
        asOf: null,
        kind: "update",
        updateOf: baseJob.export_id,
        changedSince: baseJob.snapshotAt,
        snapshotAt: createdAt,
        createdAt,
        filename: `invinite-metrics-changes-2026-12-27-${bulkSeq}.csv`,
        fileBuffer,
        sha256: sha256Hex(fileBuffer),
        rowCount: changedRows,
        changedRows,
        removedRows,
        valueCount,
        credits,
        maxCredits,
        resolvedColumns: baseJob.resolvedColumns,
        datasetProfile: baseJob.datasetProfile,
        chainStep: nextStep,
      };
      bulkExports.set(exportId, job);
      res.writeHead(pollOnce ? 202 : 200, {
        "Content-Type": "application/json",
        "X-Credits-Charged": !pollOnce && (maxCredits === null || credits <= maxCredits) ? String(credits) : "0",
        "X-Request-Id": `req_stub_bulk_${bulkSeq}`,
      });
      res.end(JSON.stringify(serializeBulkExport(job, true, baseUrl)));
      return;
    }

    const columns = Array.isArray(body.columns) ? body.columns : [];
    const basis = body.basis ?? "ttm";
    const asOf = body.as_of ?? null;
    const includeDelisted = Boolean(body.include_delisted ?? false);

    if (asOf && columns.some((c) => LATEST_ONLY_FIELDS.has(c.split("@")[0]))) {
      sendProblem(res, 400, {
        code: "invalid_parameter",
        param: "columns",
        detail: "Price-based valuation fields (such as closing_price_to_earnings_ratio) are latest-only and unavailable with as_of.",
      });
      return;
    }

    let datasetProfile;
    let header;
    let rows;
    if (isRoundtripColumns(columns)) {
      datasetProfile = "roundtrip";
      header = ROUNDTRIP.header_full;
      rows = scenarioHeader === "full_b" ? ROUNDTRIP.full_b : ROUNDTRIP.full_a;
    } else if (asOf) {
      datasetProfile = "screener_history";
      header = SCREENER_HEADER_HISTORY;
      rows = SCREENER_HISTORY_ROWS;
    } else {
      datasetProfile = "screener";
      header = SCREENER_HEADER_LATEST;
      rows = SCREENER_FULL_A;
    }

    const fileBuffer = buildCsvBuffer(header, rows);
    const rowCount = rows.length;
    const valueCount = rowCount * columns.length;
    const credits = computeCredits(rowCount, columns.length, creditsOverride);
    const job = {
      export_id: exportId,
      status: pollOnce ? "queued" : "ready",
      format: fmt,
      columns,
      basis,
      companyCiks: [],
      includeDelisted,
      asOf,
      kind: asOf ? null : "full",
      updateOf: null,
      changedSince: null,
      snapshotAt: asOf ? null : createdAt,
      createdAt,
      filename: asOf ? `invinite-metrics-as-of-${asOf}.csv` : `invinite-metrics-2026-12-27-${bulkSeq}.csv`,
      fileBuffer,
      sha256: sha256Hex(fileBuffer),
      rowCount,
      changedRows: null,
      removedRows: null,
      valueCount,
      credits,
      maxCredits,
      resolvedColumns: buildResolvedColumns(columns, basis),
      datasetProfile,
      chainStep: 0,
    };
    bulkExports.set(exportId, job);
    res.writeHead(pollOnce ? 202 : 200, {
      "Content-Type": "application/json",
      "X-Credits-Charged": !pollOnce && (maxCredits === null || credits <= maxCredits) ? String(credits) : "0",
      "X-Request-Id": `req_stub_bulk_${bulkSeq}`,
    });
    res.end(JSON.stringify(serializeBulkExport(job, true, baseUrl)));
  }

  let baseUrl = "";

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (req.method === "GET" && url.pathname === "/__captured") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(captured));
        return;
      }

      if (req.method === "POST" && url.pathname === "/__reset") {
        captured.length = 0;
        cursorBindings.clear();
        bulkExports.clear();
        bulkSeq = 0;
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/__bulk_files/")) {
        const exportId = url.pathname.slice("/__bulk_files/".length);
        if (req.headers.authorization) {
          sendProblem(res, 400, {
            code: "invalid_parameter",
            param: "authorization",
            detail: "Presigned bulk file downloads must not send an Authorization header.",
          });
          return;
        }
        const job = bulkExports.get(exportId);
        if (!job) {
          sendProblem(res, 404, { code: "not_found", param: "export_id", detail: `Unknown export file ${exportId}` });
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Length": String(job.fileBuffer.length),
        });
        res.end(job.fileBuffer);
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/bulk/exports") {
        let bulkBody;
        try {
          bulkBody = await readJsonBody(req);
        } catch {
          sendProblem(res, 400, { code: "invalid_parameter", param: "body", detail: "Malformed JSON request body." });
          return;
        }
        captured.push({ method: req.method, pathname: url.pathname, query: {}, body: bulkBody });
        handleBulkCreate(req, res, bulkBody, baseUrl);
        return;
      }

      const bulkDownloadMatch = /^\/v1\/bulk\/exports\/([^/]+)\/download$/.exec(url.pathname);
      if (req.method === "GET" && bulkDownloadMatch) {
        const exportId = decodeURIComponent(bulkDownloadMatch[1]);
        const job = bulkExports.get(exportId);
        if (!job) {
          sendProblem(res, 404, { code: "not_found", param: "export_id", detail: `Unknown export ${exportId}` });
          return;
        }
        const maxCreditsParam = url.searchParams.get("max_credits");
        if (maxCreditsParam !== null && job.credits > Number(maxCreditsParam)) {
          sendProblemWithExtras(res, 409, {
            code: "conflict",
            param: "max_credits",
            title: "Credit ceiling exceeded",
            detail: `Export ${exportId} costs ${job.credits} credits, exceeding max_credits=${maxCreditsParam}.`,
            action: "ask",
            extras: { credits_required: job.credits, export_id: exportId },
          });
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Credits-Charged": String(job.credits),
          "X-Request-Id": `req_stub_dl_${exportId}`,
        });
        res.end(JSON.stringify(buildDownloadTicket(job, baseUrl)));
        return;
      }

      const bulkGetMatch = /^\/v1\/bulk\/exports\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && bulkGetMatch) {
        const exportId = decodeURIComponent(bulkGetMatch[1]);
        const job = bulkExports.get(exportId);
        if (!job) {
          sendProblem(res, 404, { code: "not_found", param: "export_id", detail: `Unknown export ${exportId}` });
          return;
        }
        if (job.status === "queued") {
          job.status = "ready";
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Credits-Charged": "0",
          "X-Request-Id": `req_stub_get_${exportId}`,
        });
        res.end(JSON.stringify(serializeBulkExport(job, false, baseUrl)));
        return;
      }

      if (req.method === "GET" && url.pathname === "/v1/metrics/matrix") {
        const query = Object.fromEntries(url.searchParams.entries());
        captured.push({ method: req.method, pathname: url.pathname, query, rawQuery: url.search, body: null });
        handleMatrixGet(url, res);
        return;
      }

      if (req.method !== "POST" || url.pathname !== "/v1/screen") {
        sendProblem(res, 404, { code: "not_found", param: "path", detail: `Unsupported route ${req.method} ${url.pathname}` });
        return;
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        sendProblem(res, 400, { code: "invalid_parameter", param: "body", detail: "Malformed JSON request body." });
        return;
      }

      const query = Object.fromEntries(url.searchParams.entries());
      captured.push({ method: req.method, pathname: url.pathname, query, body });

      const validation = validateScreenBody(body);
      if (validation.error) {
        sendProblem(res, 400, validation.error);
        return;
      }

      const { parsed } = validation;
      const cursor = url.searchParams.get("cursor");
      const canonicalBodyJson = JSON.stringify(body);

      const binding = cursor ? cursorBindings.get(cursor) : undefined;
      if (cursor && binding?.bodyJson !== canonicalBodyJson) {
        sendProblem(res, 400, {
          code: "cursor_mismatch",
          param: "cursor",
          detail: "Cursor does not match the request body. Replay the identical body with next_cursor.",
        });
        return;
      }
      const limit = Number(url.searchParams.get("limit") ?? 2);
      if (!Number.isSafeInteger(limit) || limit < 1) {
        sendProblem(res, 400, { code: "invalid_parameter", param: "limit", detail: "Expected a positive limit." });
        return;
      }
      let rows;
      try {
        rows = screenRows(body, parsed);
      } catch (error) {
        sendProblem(res, 400, { code: "invalid_parameter", param: "body", detail: error.message });
        return;
      }
      const offset = binding?.offset ?? 0;
      const end = offset + limit;
      let next = null;
      if (end < rows.length) {
        const prefix = parsed.isMixed ? "stub_mixed_or_page_2" : "stub_screen_page_2";
        next = cursorBindings.has(prefix) ? `${prefix}_${cursorBindings.size}` : prefix;
        cursorBindings.set(next, { bodyJson: canonicalBodyJson, offset: end });
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "X-Credits-Charged": "5",
        "X-Credits-Remaining": cursor ? "90" : "95",
        "X-Request-Id": cursor ? "req_stub_page_2" : "req_stub_page_1",
      });
      res.end(JSON.stringify({
        data: rows.slice(offset, end),
        has_more: next !== null,
        next_cursor: next,
        meta: { coverage: { state: "complete" }, universe: parsed.isMixed
          ? { rows: 4, as_of: "2026-12-01" } : { rows: 3, as_of: "2026-12-19" } },
      }));
    })();
  });

  await new Promise((resolveReady) => server.listen(port, "127.0.0.1", resolveReady));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    server,
    baseUrl,
    captured,
    reset() {
      captured.length = 0;
      cursorBindings.clear();
      bulkExports.clear();
      bulkSeq = 0;
    },
    close() {
      return new Promise((resolveClose, rejectClose) => {
        server.close((err) => (err ? rejectClose(err) : resolveClose()));
      });
    },
  };
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  const port = process.env.STUB_PORT ? Number(process.env.STUB_PORT) : 0;
  const stub = await startStubServer(port);
  console.log(`STUB_URL=${stub.baseUrl}`);
  process.on("SIGINT", () => {
    void stub.close().then(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void stub.close().then(() => process.exit(0));
  });
}
