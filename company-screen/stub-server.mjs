/**
 * Local offline HTTP stub for `POST /v1/screen`.
 *
 * Binds strictly to 127.0.0.1 on an ephemeral port (or STUB_PORT), requires no API key,
 * and never falls back to production. Captures emitted requests so HTTP, TypeScript and
 * Python clients can assert exact wire bodies and query parameters.
 */
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const MAX_GROUP_DEPTH = 3;
const MAX_LEAVES = 20;

const PAGE_1_ROWS = [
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
    },
  },
];

const PAGE_2_ROWS = [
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
    },
  },
];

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

function validateWhereTree(node, depth = 1, state = { leaves: 0 }) {
  if (typeof node !== "object" || node === null || Array.isArray(node)) {
    return "where must be an object with a single 'and' or 'or' key.";
  }
  const keys = Object.keys(node);
  if (keys.length !== 1 || (keys[0] !== "and" && keys[0] !== "or")) {
    return "where group objects must have exactly one recognized key: 'and' or 'or'.";
  }
  if (depth > MAX_GROUP_DEPTH) {
    return `where exceeds maximum group depth of ${MAX_GROUP_DEPTH}.`;
  }
  const children = node[keys[0]];
  if (!Array.isArray(children) || children.length === 0 || children.length > MAX_LEAVES) {
    return `where groups must contain between 1 and ${MAX_LEAVES} children.`;
  }
  for (const child of children) {
    if (typeof child !== "object" || child === null || Array.isArray(child)) {
      return "where children must be filter predicates or nested groups.";
    }
    if ("and" in child || "or" in child) {
      const nestedError = validateWhereTree(child, depth + 1, state);
      if (nestedError) return nestedError;
    } else if (typeof child.field !== "string" || typeof child.op !== "string") {
      return "where leaf predicates must specify string 'field' and 'op'.";
    } else if (REGISTRATION_ONLY_FIELDS.has(child.field)) {
      return `Registration-only field '${child.field}' is never eligible for Company Screen.`;
    } else {
      state.leaves += 1;
      if (state.leaves > MAX_LEAVES) {
        return `where exceeds maximum of ${MAX_LEAVES} filter predicates in total.`;
      }
    }
  }
  return null;
}

function validateScreenBody(body) {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { code: "invalid_parameter", param: "body", detail: "Request body must be a JSON object." };
  }
  for (const key of Object.keys(body)) {
    if (REGISTRATION_ONLY_PARAMS.has(key)) {
      return { code: "invalid_parameter", param: key, detail: "Registration-only subjects cannot enter Company Screen." };
    }
  }
  if (Object.hasOwn(body, "limit") || Object.hasOwn(body, "cursor")) {
    return { code: "invalid_parameter", param: "body", detail: "Send limit and cursor as query parameters, not inside the JSON body." };
  }
  const hasFilters = Object.hasOwn(body, "filters");
  const hasWhere = Object.hasOwn(body, "where");
  if (hasFilters && hasWhere) {
    return { code: "invalid_parameter", param: "where", detail: "Send either 'filters' or 'where', never both." };
  }
  if (!hasFilters && !hasWhere) {
    return { code: "invalid_parameter", param: "where", detail: "Send either 'filters' or 'where'." };
  }
  if (hasWhere) {
    const whereError = validateWhereTree(body.where, 1);
    if (whereError) {
      return { code: "invalid_parameter", param: "where", detail: whereError };
    }
  }
  if (hasFilters) {
    if (!Array.isArray(body.filters) || body.filters.length === 0) {
      return { code: "invalid_parameter", param: "filters", detail: "filters must be a non-empty array." };
    }
    for (const f of body.filters) {
      if (f && typeof f === "object" && REGISTRATION_ONLY_FIELDS.has(f.field)) {
        return { code: "invalid_parameter", param: "filters", detail: `Registration-only field '${f.field}' is never eligible for Company Screen.` };
      }
    }
  }
  return null;
}

function sendProblem(res, status, { code, param, detail }) {
  res.writeHead(status, {
    "Content-Type": "application/problem+json",
    "X-Credits-Charged": "0",
    "X-Request-Id": "req_stub_invalid",
  });
  res.end(
    JSON.stringify({
      type: `https://data.invinite.com/docs/errors#${code}`,
      title: code === "cursor_mismatch" ? "Cursor mismatch" : "Invalid parameter",
      status,
      code,
      param,
      detail,
      request_id: "req_stub_invalid",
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

export async function startStubServer(port = 0) {
  const captured = [];
  let lastPage1BodyJson = null;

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
        lastPage1BodyJson = null;
        res.writeHead(204);
        res.end();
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

      const validationError = validateScreenBody(body);
      if (validationError) {
        sendProblem(res, 400, validationError);
        return;
      }

      const cursor = url.searchParams.get("cursor");
      const canonicalBodyJson = JSON.stringify(body);

      if (!cursor) {
        lastPage1BodyJson = canonicalBodyJson;
        res.writeHead(200, {
          "Content-Type": "application/json",
          "X-Credits-Charged": "5",
          "X-Credits-Remaining": "95",
          "X-Request-Id": "req_stub_page_1",
        });
        res.end(
          JSON.stringify({
            data: PAGE_1_ROWS,
            has_more: true,
            next_cursor: "stub_screen_page_2",
            meta: {
              coverage: { state: "complete" },
              universe: { rows: 3, as_of: "2026-12-19" },
            },
          }),
        );
        return;
      }

      if (cursor !== "stub_screen_page_2" || canonicalBodyJson !== lastPage1BodyJson) {
        sendProblem(res, 400, {
          code: "cursor_mismatch",
          param: "cursor",
          detail: "Cursor does not match the request body. Replay the identical body with next_cursor.",
        });
        return;
      }

      res.writeHead(200, {
        "Content-Type": "application/json",
        "X-Credits-Charged": "5",
        "X-Credits-Remaining": "90",
        "X-Request-Id": "req_stub_page_2",
      });
      res.end(
        JSON.stringify({
          data: PAGE_2_ROWS,
          has_more: false,
          next_cursor: null,
          meta: {
            coverage: { state: "complete" },
            universe: { rows: 3, as_of: "2026-12-19" },
          },
        }),
      );
    })();
  });

  await new Promise((resolveReady) => server.listen(port, "127.0.0.1", resolveReady));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    server,
    baseUrl,
    captured,
    reset() {
      captured.length = 0;
      lastPage1BodyJson = null;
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
