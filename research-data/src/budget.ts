export class DataRefusal extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; }
}
export type ReadLimits = { requests: number; bytes: number; deadline: number };
/** A trusted per-job instance. Each transport reserves before dispatch, including discovery. */
export class ReadBudget {
  readonly limits: ReadLimits;
  #reserved = 0; #received = 0; #requests = 0;
  readonly #clock: () => number;
  constructor(limits: ReadLimits, clock = Date.now) {
    if (!Number.isSafeInteger(limits.requests) || limits.requests < 1 || limits.requests > 2000 || !Number.isSafeInteger(limits.bytes) || limits.bytes < 1 || limits.bytes > 512 * 1024 * 1024 || !Number.isSafeInteger(limits.deadline) || limits.deadline <= clock()) throw new DataRefusal('budget_invalid');
    this.limits = Object.freeze({ ...limits }); this.#clock = clock;
  }
  signal(parent: AbortSignal) {
    if (parent.aborted) throw new DataRefusal('cancelled');
    const remaining = this.limits.deadline - this.#clock();
    if (remaining <= 0) throw new DataRefusal('deadline');
    return AbortSignal.any([parent, AbortSignal.timeout(Math.min(remaining, 2_147_483_647))]);
  }
  reserve(maxBytes: number) {
    if (this.#clock() >= this.limits.deadline) throw new DataRefusal('deadline');
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || this.#requests >= this.limits.requests || this.#reserved + maxBytes > this.limits.bytes) throw new DataRefusal('read_budget');
    this.#requests += 1; this.#reserved += maxBytes;
    let read = 0; let closed = false;
    return {
      consume: (bytes: number) => { if (closed || !Number.isSafeInteger(bytes) || bytes < 0 || read + bytes > maxBytes) throw new DataRefusal('response_size'); read += bytes; this.#received += bytes; },
      close: () => { if (!closed) { closed = true; this.#reserved -= maxBytes - read; } },
    };
  }
  usage() { return { requests: this.#requests, receivedBytes: this.#received, reservedBytes: this.#reserved, billedUsage: null }; }
}
export function statusRefusal(status: number): DataRefusal {
  const codes: Readonly<Record<number, string>> = { 401: 'authentication', 403: 'entitlement', 402: 'quota', 404: 'not_covered', 429: 'rate_limit', 408: 'timeout', 504: 'timeout' };
  return new DataRefusal(codes[status] ?? 'transport_unclassified');
}
export function withinSignal<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
/** Streaming reservation applies before headers/body/JSON; redirects never carry credentials elsewhere. */
export function budgetFetch(budget: ReadBudget, parent: AbortSignal, endpoint: (url: URL) => boolean, maxBytes: number, fetcher = globalThis.fetch, readableRefusalStatuses: readonly number[] = []): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (!endpoint(url) || url.username || url.password || url.hash) throw new DataRefusal('endpoint_refused');
    const signal = budget.signal(AbortSignal.any([parent, ...(init?.signal ? [init.signal] : [])]));
    const reservation = budget.reserve(maxBytes);
    try {
      signal.throwIfAborted();
      const response = await withinSignal(fetcher(input, { ...init, redirect: 'error', signal }), signal);
      if (response.status >= 300 && response.status < 400) { void response.body?.cancel().catch(() => undefined); throw new DataRefusal('redirect_refused'); }
      if (!response.ok && !readableRefusalStatuses.includes(response.status)) { void response.body?.cancel().catch(() => undefined); throw statusRefusal(response.status); }
      const chunks: Uint8Array[] = [];
      if (response.body) {
        const reader = response.body.getReader();
        try { while (true) { signal.throwIfAborted(); const chunk = await withinSignal(reader.read(), signal); if (chunk.done) break; reservation.consume(chunk.value.byteLength); chunks.push(chunk.value); } }
        catch (error) { void reader.cancel().catch(() => undefined); throw error; }
        finally { reader.releaseLock(); }
      }
      return new Response(chunks.length ? Buffer.concat(chunks) : null, { status: response.status, statusText: response.statusText, headers: response.headers });
    } catch (error) {
      if (error instanceof DataRefusal) throw error;
      if (signal.aborted) throw new DataRefusal(parent.aborted ? 'cancelled' : signal.reason?.name === 'TimeoutError' ? 'deadline' : 'cancelled');
      throw new DataRefusal('transport_unclassified');
    } finally { reservation.close(); }
  };
}
