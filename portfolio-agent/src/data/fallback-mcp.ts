import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

export type FallbackMcpConfig = {
  massiveApiKey?: string;
  massiveMcpBin?: string;
  secUserAgent?: string;
};

/**
 * Optional read-only fallback research bridge for the Pi Portfolio Agent when
 * Invinite Data API MCP does not yet cover a ticker, filing, or live market bar.
 * Supports Massive MCP (stdio JSON-RPC) and direct SEC EDGAR submissions.
 */
export async function connectMassiveMcpFallback(config: FallbackMcpConfig = {}) {
  const apiKey = config.massiveApiKey ?? process.env.MASSIVE_API_KEY;
  const bin = config.massiveMcpBin ?? process.env.MASSIVE_MCP_BIN ?? '/opt/invinite-marketing/mcp-massive/bin/mcp_massive';
  if (!apiKey || !existsSync(bin)) return null;

  const child = spawn(bin, [], {
    env: { ...process.env, MASSIVE_API_KEY: apiKey, POLYGON_API_KEY: apiKey, MCP_TRANSPORT: 'stdio' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });

  let reqId = 1;
  let buf = '';
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  child.stdout.on('data', (chunk: Buffer) => {
    buf += chunk.toString('utf8');
    let nl = buf.indexOf('\n');
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) {
        try {
          const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
          if (typeof msg.id === 'number' && pending.has(msg.id)) {
            const p = pending.get(msg.id)!;
            clearTimeout(p.timer);
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(`massive_mcp_err:${msg.error.message ?? 'unknown'}`));
            else p.resolve(msg.result);
          }
        } catch {}
      }
      nl = buf.indexOf('\n');
    }
  });

  const rpc = (method: string, params?: Record<string, unknown>, timeoutMs = 12_000) =>
    new Promise<unknown>((resolvePromise, reject) => {
      const id = reqId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`massive_mcp_timeout:${method}`));
      }, timeoutMs);
      pending.set(id, { resolve: resolvePromise, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`);
    });

  const close = () => {
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('massive_mcp_closed'));
    }
    pending.clear();
    try { child.kill('SIGTERM'); } catch {}
  };

  try {
    await rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'invinite-portfolio-agent', version: '1.0.0' },
    }, 15_000);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    const list = await rpc('tools/list', {}, 10_000) as { tools?: Array<{ name: string }> } | null;
    const tools = (list?.tools ?? []).map((t) => t.name);
    return {
      source: 'massive-mcp' as const,
      tools,
      call: (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args }),
      close,
    };
  } catch {
    close();
    return null;
  }
}

export async function fetchSecEdgarSubmissions(cik10: string, userAgent = 'InvinitePortfolioAgent/1.0 (contact@invinite.com)') {
  if (!/^\d{10}$/u.test(cik10)) throw new Error('invalid_cik');
  const res = await fetch(`https://data.sec.gov/submissions/CIK${cik10}.json`, {
    headers: { 'user-agent': userAgent, accept: 'application/json' },
    redirect: 'follow',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const sub = await res.json() as {
    name?: string;
    filings?: { recent?: { form?: string[]; filingDate?: string[]; reportDate?: string[]; accessionNumber?: string[] } };
  };
  const r = sub.filings?.recent;
  const filings: Array<{ form: string; filingDate: string; reportDate: string; accession: string }> = [];
  for (let i = 0; i < (r?.form?.length ?? 0) && filings.length < 8; i += 1) {
    const form = r!.form![i];
    if (['10-K', '10-Q', '8-K', '20-F', '6-K'].includes(form)) {
      filings.push({
        form,
        filingDate: r?.filingDate?.[i] ?? '',
        reportDate: r?.reportDate?.[i] ?? '',
        accession: r?.accessionNumber?.[i] ?? '',
      });
    }
  }
  return { source: 'sec-edgar' as const, cik: cik10, companyName: sub.name ?? cik10, recentFilings: filings };
}
