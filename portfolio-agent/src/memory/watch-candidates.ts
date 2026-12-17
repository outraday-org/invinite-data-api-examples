import type { ResearchStore, Append } from './store.ts';
import type { WatchProposal } from './records.ts';
import { ResearchRefusal } from './records.ts';
export function proposeWatch(store: ResearchStore, input: Append & { data: WatchProposal }) {
  return { status: 'proposed' as const, event: store.appendEvidence([input])[0] };
}
/** The supplied Task 6 snapshot is authoritative. Receipts never overwrite it. */
export function liveMembership(snapshot: { fingerprint: string; members: { entity: string; membership: 'cold' | 'hot' }[] }, entity: string, observedReceiptFingerprint: string | null) {
  if (!/^[a-f0-9]{64}$/.test(snapshot.fingerprint) || !Array.isArray(snapshot.members) || snapshot.members.length > 1000 || snapshot.members.some(member => !['cold', 'hot'].includes(member.membership)) || new Set(snapshot.members.map(member => member.entity)).size !== snapshot.members.length) throw new ResearchRefusal('sheet_snapshot_invalid');
  return { source: 'sheet' as const, membership: snapshot.members.find(member => member.entity === entity)?.membership ?? 'absent', reconciliationRequired: observedReceiptFingerprint !== null && snapshot.fingerprint !== observedReceiptFingerprint };
}
