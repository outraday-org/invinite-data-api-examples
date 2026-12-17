import { digest } from '../policy.ts';
import type { Policy } from '../policy.ts';
import type { Append } from './store.ts';
import { ResearchStore } from './store.ts';
import type { Thesis } from './records.ts';

/** Evidence is appended before proposal admission; a stale proposal cannot erase it. */
export function commitResearch(store: ResearchStore, input: Append & { data: Thesis }, policy: Policy) {
  return store.commit(input, policy);
}
export const researchPolicyIdentity = (policy: Policy) => digest(policy);
