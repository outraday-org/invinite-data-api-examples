import { createHash } from 'node:crypto';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Decision = { status: 'approved'; value: Json } | { status: 'unresolved' | 'blocked'; reason: string };
export type Policy = { schemaVersion: 1; version: string; effectiveAt: string; expiresAt: string; fields: Record<string, Decision> };
type Rule = (value: unknown) => boolean;
export const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
export const text: Rule = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
export const positive: Rule = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
export const nonnegative: Rule = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const fraction: Rule = value => positive(value) && typeof value === 'number' && value <= 1;
export const integer: Rule = value => positive(value) && Number.isSafeInteger(value);
export const oneOf = (...values: Json[]): Rule => value => values.some(candidate => candidate === value);
export const shape = (rules: Record<string, Rule>): Rule => value => record(value) && Object.keys(value).length === Object.keys(rules).length && Object.entries(rules).every(([key, rule]) => Object.hasOwn(value, key) && rule(value[key]));
export const list = (rule: Rule): Rule => value => Array.isArray(value) && value.length > 0 && value.length <= 100 && value.every(rule);
export const timezone: Rule = value => { try { if (typeof value !== 'string' || !value.includes('/')) return false; new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; } };
export const instant = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

// Each field is deliberately public. Private systems must not add operational fields here.
export const INVESTMENT_RULES: Record<string, Rule> = {
  objective: shape({ purpose: text, mode: oneOf('prospective-paper'), noReturnGuarantee: oneOf(true) }),
  startingState: shape({ capital: positive, currency: value => typeof value === 'string' && /^[A-Z]{3}$/.test(value), existingHoldings: text, startConvention: text }),
  universe: shape({ listings: list(text), shareClassRule: text, exclusions: text }),
  entryEvidence: text, invalidation: text, exits: text, additions: text, partialReductions: text,
  risk: shape({ maxPositionFraction: fraction, maxPositions: integer, maxGrossExposure: positive, maxSectorFraction: fraction, minCashFraction: nonnegative, leverage: oneOf('none', 'paper-margin'), shorting: oneOf(true, false) }),
  friction: shape({ feePerTradeUsd: nonnegative, slippageBps: nonnegative, rationale: text }),
  lots: shape({ minimumShares: positive, rounding: oneOf('floor'), fractional: oneOf(true, false) }),
  price: shape({ reference: text, session: oneOf('regular'), maxAgeSeconds: integer, availabilityRule: text }),
  calendar: shape({ exchange: oneOf('XNYS', 'XNAS'), timezone: oneOf('America/New_York'), source: text, holidays: text, earlyCloses: text, missingCalendar: oneOf('block') }),
  corporateActions: shape({ splits: text, dividends: text, delistings: text, symbolChanges: text, missingData: text }),
  performance: shape({ basis: text, benchmark: text, cashFlows: text, returnMethod: text, comparisonWindow: text }),
  pointInTime: shape({ availability: text, revisions: text, fiscalPeriods: text }),
  watches: shape({ cold: text, hot: text, transitions: text, materialUpdate: text }),
  launch: shape({ scope: text, disclosures: text, attribution: text, corrections: text }),
};

export function canonicalJson(value: unknown): string {
  const walk = (entry: unknown, depth: number): string => {
    if (depth > 32) throw new Error('policy_too_deep');
    if (entry === null || typeof entry === 'boolean' || typeof entry === 'string') return JSON.stringify(entry);
    if (typeof entry === 'number' && Number.isFinite(entry)) return JSON.stringify(entry);
    if (Array.isArray(entry)) return '[' + entry.map(item => walk(item, depth + 1)).join(',') + ']';
    if (record(entry)) return '{' + Object.keys(entry).sort().map(key => JSON.stringify(key) + ':' + walk(entry[key], depth + 1)).join(',') + '}';
    throw new Error('policy_not_json');
  };
  const encoded = walk(value, 0);
  if (Buffer.byteLength(encoded) > 256 * 1024) throw new Error('policy_too_large');
  return encoded;
}
export const digest = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');
export const exactKeys = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function validateDecisions(fields: unknown, rules: Record<string, Rule>): string[] {
  if (!record(fields)) return ['fields_invalid'];
  const blockers: string[] = [];
  for (const key of Object.keys(fields)) if (!Object.hasOwn(rules, key)) blockers.push(`unknown_field:${key}`);
  for (const [key, rule] of Object.entries(rules)) {
    const decision = fields[key];
    if (!record(decision)) { blockers.push(`missing_field:${key}`); continue; }
    if (decision.status === 'approved') {
      if (!exactKeys(decision, ['status', 'value']) || !rule(decision.value)) blockers.push(`invalid_value:${key}`);
      if (key === 'risk' && record(decision.value) && typeof decision.value.minCashFraction === 'number' && (decision.value.minCashFraction > 1 || typeof decision.value.maxGrossExposure !== 'number' || (decision.value.leverage === 'none' && decision.value.minCashFraction + decision.value.maxGrossExposure > 1))) blockers.push('invalid_risk_cash');
    } else if ((decision.status === 'unresolved' || decision.status === 'blocked') && exactKeys(decision, ['status', 'reason']) && text(decision.reason)) blockers.push(`${decision.status}:${key}`);
    else blockers.push(`invalid_disposition:${key}`);
  }
  return blockers;
}
export function validatePolicy(value: unknown, now: number): string[] {
  if (!record(value) || !exactKeys(value, ['schemaVersion', 'version', 'effectiveAt', 'expiresAt', 'fields'])) return ['policy_shape_invalid'];
  const blockers = validateDecisions(value.fields, INVESTMENT_RULES);
  if (value.schemaVersion !== 1 || !text(value.version)) blockers.push('policy_version_invalid');
  if (!instant(value.effectiveAt) || !instant(value.expiresAt) || Date.parse(value.effectiveAt) >= Date.parse(value.expiresAt)) blockers.push('policy_window_invalid');
  else if (!Number.isFinite(now) || now < Date.parse(value.effectiveAt) || now >= Date.parse(value.expiresAt)) blockers.push('policy_not_current');
  try { canonicalJson(value); } catch { blockers.push('policy_not_canonicalizable'); }
  return blockers;
}
export type PublicProjection = { schemaVersion: 1; privateRevision: string; investment: Policy; digest: string };
export function validateProjection(value: unknown, now: number): string[] {
  if (!record(value) || !exactKeys(value, ['schemaVersion', 'privateRevision', 'investment', 'digest']) || value.schemaVersion !== 1 || typeof value.privateRevision !== 'string' || !/^[a-f0-9]{64}$/.test(value.privateRevision)) return ['projection_shape_invalid'];
  const blockers = validatePolicy(value.investment, now);
  if (value.digest !== digest({ schemaVersion: 1, privateRevision: value.privateRevision, investment: value.investment })) blockers.push('projection_digest_mismatch');
  return blockers;
}
