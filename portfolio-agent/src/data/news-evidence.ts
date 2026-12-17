import { instant } from '../policy.ts';
import { budgetFetch, DataRefusal, ReadBudget } from '@invinite-examples/research-data/budget';
import { record } from '@invinite-examples/research-data/filing-contract';
import { assertCurrent, contentDigest, requireRights, safeSourceUrl, validateVintage, type Rights, type Vintage } from './provenance.ts';
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(value);
const bounded = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value);
export function newsContentDigest(metadataHash: string, textHash: string): string {
  if (![metadataHash, textHash].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/u.test(hash))) throw new DataRefusal('news_content_guard');
  return contentDigest({ metadataHash, textHash });
}
export function newsEvidence(value: unknown, receivedAt: string, observedAt: string) {
  const item = record(value); const attribution = record(item?.attribution);
  if (!item || !uuid(item.id) || !Number.isSafeInteger(item.revision) || Number(item.revision) < 1 || !instant(item.published_at) || !instant(item.first_seen_at) || item.first_seen_at > observedAt || !['issuer', 'public_record'].includes(String(item.rights)) || !bounded(item.title, 4000) || !attribution || !bounded(attribution.publisher, 300) || !instant(attribution.published_at) || !bounded(attribution.statement, 2000) || item.model_processing_allowed !== true || !Array.isArray(item.ciks) || item.ciks.length > 100 || !item.ciks.every(cik => typeof cik === 'string' && /^\d{10}$/u.test(cik))) throw new DataRefusal('news_evidence_invalid');
  const url = safeSourceUrl(attribution.source_url);
  const vintage: Vintage = { publishedAt: item.published_at, publicationPrecision: 'unknown', pipelineAvailableAt: null, pipelinePublishedAt: null, receivedAt, observedAt, readAt: observedAt, revision: String(item.revision), contentHash: contentDigest({ id: item.id, revision: item.revision, title: item.title, publishedAt: item.published_at, firstSeenAt: item.first_seen_at, issuerIds: item.ciks, attribution, rights: item.rights, modelProcessing: item.model_processing_allowed }) };
  validateVintage(vintage, observedAt);
  return { itemId: item.id, issuerIds: [...item.ciks], title: item.title, publisher: attribution.publisher, url, attribution: attribution.statement, sourceRights: item.rights, firstSeenAt: item.first_seen_at, vintage, untrustedData: true as const, currentTextRequired: true as const };
}
export function newsSocketFrame(value: unknown, receivedAt: string) {
  const frame = record(value);
  if (frame?.channel !== 'news') throw new DataRefusal('news_channel');
  if (frame.type === 'error') throw new DataRefusal(['channel_unavailable', 'forbidden_tier', 'bad_message', 'unavailable'].includes(String(frame.code)) ? `news_${frame.code}` : 'news_unavailable');
  if (frame.type !== 'news_item') throw new DataRefusal('news_frame');
  return newsEvidence(frame.item, receivedAt, receivedAt);
}
export function parseNewsSocketFrame(raw: string | Uint8Array, receivedAt: string) {
  const bytes = typeof raw === 'string' ? Buffer.byteLength(raw) : raw.byteLength;
  if (bytes > 256 * 1024) throw new DataRefusal('news_frame_size');
  let frame: unknown;
  try { frame = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw new DataRefusal('news_frame'); }
  return newsSocketFrame(frame, receivedAt);
}
/** No subscription/reconnect side effect here; the private ingress owns lifecycle and durable checkpoints. */
export const NEWS_SOCKET = Object.freeze({ origin: 'wss://api.data.invinite.com/v1/stream', channel: 'news', requiredTier: 'PRO', replayCursor: false, correctionsAnnounced: false });
export function newsSubscription(ciks: readonly string[]) {
  if (!Array.isArray(ciks) || ciks.length < 1 || ciks.length > 50 || !ciks.every(cik => typeof cik === 'string' && /^\d{10}$/u.test(cik)) || new Set(ciks).size !== ciks.length) throw new DataRefusal('news_scope');
  return { type: 'subscribe', channel: NEWS_SOCKET.channel, ciks: [...ciks], earnings_only: false };
}
export class NewsReads {
  readonly #fetch: typeof fetch; readonly #key: string; readonly #rights: Rights; readonly #clock: () => string;
  constructor(key: string, budget: ReadBudget, signal: AbortSignal, rights: Rights, fetcher = globalThis.fetch, clock = () => new Date().toISOString()) {
    if (!key || /[\r\n]/u.test(key)) throw new DataRefusal('authentication');
    this.#key = key; this.#rights = rights; this.#clock = clock;
    this.#fetch = budgetFetch(budget, signal, url => url.origin === 'https://api.data.invinite.com' && (url.pathname === '/v1/news' || /^\/v1\/news\/[a-f0-9-]{36}(?:\/text)?$/u.test(url.pathname)), 512 * 1024, fetcher, [400, 404]);
  }
  async #get(path: string, params: Record<string, string> = {}) {
    requireRights(this.#rights, 'data-news', this.#clock());
    const url = new URL(path, 'https://api.data.invinite.com'); url.search = new URLSearchParams(params).toString();
    const response = await this.#fetch(url, { headers: { Authorization: `Bearer ${this.#key}`, Accept: 'application/json' } });
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new DataRefusal('news_response'); }
    if (!response.ok) {
      const problem = record(payload);
      if (problem?.code === 'cursor_mismatch') throw new DataRefusal(path.endsWith('/text') ? 'source_revised' : 'news_cursor_expired');
      if (problem?.code === 'not_found') throw new DataRefusal('source_withdrawn');
      throw new DataRefusal(problem?.code === 'not_covered' ? 'not_covered' : 'news_request_refused');
    }
    return payload;
  }
  async catchup(from: string, through: string, maxPages: number, persist: (rows: ReturnType<typeof newsEvidence>[], checkpoint: string | null) => Promise<void>, resumeCursor: string | null = null) {
    if (resumeCursor !== null && !bounded(resumeCursor,4096)) throw new DataRefusal('news_cursor_invalid');
    if (!instant(from) || !instant(through) || from >= through || Date.parse(through) - Date.parse(from) > 6 * 86400000 || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 8) throw new DataRefusal('news_window');
    let cursor: string | null = resumeCursor; const seen = new Set<string>(resumeCursor === null ? [] : [resumeCursor]);
    for (let page = 0; page < maxPages; page += 1) {
      const payload = record(await this.#get('/v1/news', { 'published_at.gte': from, 'published_at.lt': through, sort: '-published_at', limit: '25', ...(cursor ? { cursor } : {}) }));
      if (!payload || !Array.isArray(payload.data) || payload.data.length > 25 || typeof payload.has_more !== 'boolean' || payload.has_more && !bounded(payload.next_cursor, 4096) || !payload.has_more && payload.next_cursor !== null) throw new DataRefusal('news_response');
      const time = this.#clock();
      const rows = payload.data.map(raw => newsEvidence(raw, time, time));
      if (rows.some(row => row.vintage.publishedAt! < from || row.vintage.publishedAt! >= through)) throw new DataRefusal('news_response');
      const next = payload.has_more ? String(payload.next_cursor) : null;
      if (next && seen.has(next)) throw new DataRefusal('news_cursor_loop');
      if (next) seen.add(next);
      // Persist entire page before advancing. Callback failure never checkpoints progress.
      await persist(rows, next); cursor = next;
      if (!cursor) return { pageCoverage: 'complete' as const, backdatedArrivalCoverage: 'unknown' as const, pages: page + 1, checkpoint: null };
    }
    return { pageCoverage: 'partial' as const, backdatedArrivalCoverage: 'unknown' as const, pages: maxPages, checkpoint: cursor };
  }
  revalidate(id: string, expected: { revision: string; contentHash: string; textHash: string }, receivedAt: string, maxPages = 4) {
    if (!/^[a-f0-9]{64}$/u.test(expected.textHash)) throw new DataRefusal('news_text_guard');
    return this.current(id, expected, receivedAt, maxPages);
  }
  async current(id: string, expected: { revision: string; contentHash: string; textHash?: string }, receivedAt: string, maxPages = 4) {
    if (!uuid(id) || !Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 8) throw new DataRefusal('news_arguments');
    const current = newsEvidence(await this.#get(`/v1/news/${id}`), receivedAt, this.#clock());
    if (current.itemId !== id) throw new DataRefusal('news_response');
    assertCurrent(expected, current.vintage, true);
    const blocks: { blockId: string; text: string; index: number }[] = []; const cursors = new Set<string>(); let cursor: string | null = null;
    let total: number | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const payload = record(await this.#get(`/v1/news/${id}/text`, { limit: '25', max_chars: '12000', ...(cursor ? { cursor } : {}) }));
      if (!payload || payload.item_id !== id || String(payload.revision) !== current.vintage.revision) throw new DataRefusal('source_revised');
      if (payload.content_status !== 'available' || payload.model_processing_allowed !== true) throw new DataRefusal('source_withdrawn');
      const coverage = record(payload.coverage);
      if (!Array.isArray(payload.blocks) || payload.blocks.length > 25 || !coverage || !Number.isSafeInteger(coverage.blocks_total) || Number(coverage.blocks_total) < 1 || total !== undefined && total !== coverage.blocks_total || typeof payload.has_more !== 'boolean' || payload.has_more && !bounded(payload.next_cursor, 4096) || !payload.has_more && payload.next_cursor !== null) throw new DataRefusal('news_response');
      total = Number(coverage.blocks_total);
      for (const raw of payload.blocks) {
        const block = record(raw);
        if (!block || !bounded(block.block_id, 100) || !bounded(block.text, 24000) || block.index !== blocks.length || blocks.some(prior => prior.blockId === block.block_id)) throw new DataRefusal('news_response');
        blocks.push({ blockId: block.block_id, index: blocks.length, text: block.text });
      }
      if (coverage.blocks_through !== blocks.length || Buffer.byteLength(JSON.stringify(blocks)) > 48000) throw new DataRefusal('news_partial');
      cursor = payload.has_more ? String(payload.next_cursor) : null;
      if (!cursor) {
        if (blocks.length !== total) throw new DataRefusal('news_partial');
        // Final metadata reread detects a revision/visibility change during text pagination.
        const after = newsEvidence(await this.#get(`/v1/news/${id}`), receivedAt, this.#clock());
        assertCurrent(current.vintage, after.vintage, true);
        const textHash = contentDigest(blocks);
        if (expected.textHash !== undefined && expected.textHash !== textHash) throw new DataRefusal('source_revised');
        return { ...after, blocks, metadataHash: after.vintage.contentHash, textHash, contentDigest: newsContentDigest(after.vintage.contentHash, textHash), readAt: this.#clock(), currentTextRequired: false, untrustedData: true };
      }
      if (cursors.has(cursor)) throw new DataRefusal('news_cursor_loop'); cursors.add(cursor);
    }
    throw new DataRefusal('news_partial');
  }
}
