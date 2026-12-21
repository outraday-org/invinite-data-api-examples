#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type ActionRequested = 'entry' | 'add' | 'hold';
export type EvidenceStatus = 'current' | 'review_required' | 'unknown';
export type GateDecision = 'approved' | 'approval_required' | 'allow_hold' | 'blocked';
export type InvalidationOperator = '<' | '<=' | '>' | '>=';

export interface InvalidationRule {
  summary?: string | null;
  operator?: InvalidationOperator | null;
  threshold?: number | null;
}

export interface ThesisEvidence {
  metric?: string | null;
  value?: number | null;
  unit?: string | null;
  period?: string | null;
  sourceUrl?: string | null;
  publishedAt?: string | null;
  invalidation?: InvalidationRule | null;
}

export interface JustifiedApproval {
  approvedBy?: string | null;
  approvedAt?: string | null;
  rationale?: string | null;
  evidenceDigest?: string | null;
}

export interface ThesisRecord {
  thesisId: string;
  companyId: string;
  companyName: string;
  ticker: string;
  actionRequested: ActionRequested;
  thesisSummary: string;
  evidence?: ThesisEvidence | null;
  approval?: JustifiedApproval | null;
}

export interface EarningsResultRecord {
  resultId: string;
  companyId: string;
  metric?: string | null;
  value?: number | null;
  unit?: string | null;
  period?: string | null;
  sourceUrl?: string | null;
  publishedAt?: string | null;
}

export interface EvidenceGateFixture {
  synthetic: boolean;
  schemaVersion: number;
  generatedFor?: string;
  asOf: string;
  disclaimer?: string;
  theses: ThesisRecord[];
  results: EarningsResultRecord[];
}

export interface ConflictDetail {
  kind: 'conflicting_results' | 'thesis_result_conflict';
  metric: string;
  period: string;
  description: string;
  sources: { id: string; value: number; unit: string; publishedAt: string; sourceUrl: string }[];
}

export interface SupersedingResultDetail {
  resultId: string;
  metric: string;
  value: number;
  unit: string;
  period: string;
  publishedAt: string;
  sourceUrl: string;
  reason: 'newer_published_at' | 'newer_period' | 'newer_period_and_published_at';
}

export interface ApprovalCheck {
  required: boolean;
  status: 'valid' | 'missing' | 'invalid' | 'not_required';
  issues: string[];
  approvedBy: string | null;
  approvedAt: string | null;
  rationale: string | null;
}

export interface ThesisEvaluation {
  thesisId: string;
  companyId: string;
  companyName: string;
  ticker: string;
  actionRequested: ActionRequested;
  thesisSummary: string;
  evidenceStatus: EvidenceStatus;
  gateDecision: GateDecision;
  evidenceDigest: string;
  reasons: string[];
  invalidationTriggered: boolean;
  missingFields: string[];
  conflicts: ConflictDetail[];
  supersedingResults: SupersedingResultDetail[];
  approvalCheck: ApprovalCheck;
  evidence: {
    metric: string | null;
    value: number | null;
    unit: string | null;
    period: string | null;
    sourceUrl: string | null;
    publishedAt: string | null;
    invalidation: {
      summary: string | null;
      operator: InvalidationOperator | null;
      threshold: number | null;
    };
  };
  nextStep: string;
}

export interface EvidenceGateReport {
  schemaVersion: 1;
  synthetic: boolean;
  asOf: string;
  disclaimer: string;
  summary: {
    total: number;
    byStatus: Record<EvidenceStatus, number>;
    byGateDecision: Record<GateDecision, number>;
    invalidationTriggeredCount: number;
  };
  evaluations: ThesisEvaluation[];
}

const VALID_OPERATORS = new Set<InvalidationOperator>(['<', '<=', '>', '>=']);
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const PERIOD_RE = /^FY(\d{4})-(Q([1-4])|H([1-2])|FY)$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIsoUtcInstant(value: unknown): value is string {
  return typeof value === 'string' && ISO_UTC_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function isHttpsUrl(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function parsePeriodRank(period: unknown): number | null {
  if (typeof period !== 'string') return null;
  const match = PERIOD_RE.exec(period.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const suffix = match[2];
  // Chronological order within a fiscal year:
  // Q1 (1), Q2/H1 (2), Q3 (3), Q4 (4), FY (5)
  let slot = 0;
  if (suffix === 'Q1') slot = 1;
  else if (suffix === 'Q2' || suffix === 'H1') slot = 2;
  else if (suffix === 'Q3') slot = 3;
  else if (suffix === 'Q4') slot = 4;
  else if (suffix === 'H2' || suffix === 'FY') slot = 5;
  return year * 10 + slot;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, val]) => `${JSON.stringify(key)}:${canonicalJson(val)}`);
  return `{${entries.join(',')}}`;
}

export function computeEvidenceDigest(evidence: ThesisEvidence | null | undefined): string {
  const normalized = {
    metric: evidence?.metric ?? null,
    value: evidence?.value ?? null,
    unit: evidence?.unit ?? null,
    period: evidence?.period ?? null,
    sourceUrl: evidence?.sourceUrl ?? null,
    publishedAt: evidence?.publishedAt ?? null,
    invalidation: {
      summary: evidence?.invalidation?.summary ?? null,
      operator: evidence?.invalidation?.operator ?? null,
      threshold: evidence?.invalidation?.threshold ?? null,
    },
  };
  return createHash('sha256').update(canonicalJson(normalized)).digest('hex');
}

function evaluateInvalidationBreach(
  value: number,
  operator: InvalidationOperator,
  threshold: number,
): boolean {
  switch (operator) {
    case '<': return value < threshold;
    case '<=': return value <= threshold;
    case '>': return value > threshold;
    case '>=': return value >= threshold;
  }
}

function checkApproval(
  thesis: ThesisRecord,
  evidenceStatus: EvidenceStatus,
  evidenceDigest: string,
): ApprovalCheck {
  const required = thesis.actionRequested === 'entry' || thesis.actionRequested === 'add';
  const approval = thesis.approval;

  if (!required) {
    return {
      required: false,
      status: 'not_required',
      issues: [],
      approvedBy: isNonEmptyString(approval?.approvedBy) ? approval.approvedBy.trim() : null,
      approvedAt: isIsoUtcInstant(approval?.approvedAt) ? approval.approvedAt : null,
      rationale: isNonEmptyString(approval?.rationale) ? approval.rationale.trim() : null,
    };
  }

  if (!approval) {
    return {
      required: true,
      status: 'missing',
      issues: ['justified_approval_missing'],
      approvedBy: null,
      approvedAt: null,
      rationale: null,
    };
  }

  const issues: string[] = [];
  if (!isNonEmptyString(approval.approvedBy)) issues.push('approval_approvedBy_missing');
  if (!isIsoUtcInstant(approval.approvedAt)) {
    issues.push('approval_approvedAt_invalid');
  } else if (isIsoUtcInstant(thesis.evidence?.publishedAt) && Date.parse(approval.approvedAt) < Date.parse(thesis.evidence.publishedAt)) {
    issues.push('approval_predates_evidence');
  }
  if (!isNonEmptyString(approval.rationale) || approval.rationale.trim().length < 15) {
    issues.push('approval_rationale_too_short');
  }
  if (!isNonEmptyString(approval.evidenceDigest) || approval.evidenceDigest !== evidenceDigest) {
    issues.push('approval_evidence_digest_mismatch');
  }
  if (evidenceStatus !== 'current') {
    issues.push(`cannot_approve_when_${evidenceStatus}`);
  }

  return {
    required: true,
    status: issues.length === 0 ? 'valid' : 'invalid',
    issues,
    approvedBy: isNonEmptyString(approval.approvedBy) ? approval.approvedBy.trim() : null,
    approvedAt: isIsoUtcInstant(approval.approvedAt) ? approval.approvedAt : null,
    rationale: isNonEmptyString(approval.rationale) ? approval.rationale.trim() : null,
  };
}

export function evaluateThesis(
  thesis: ThesisRecord,
  allResults: EarningsResultRecord[],
): ThesisEvaluation {
  const ev = thesis.evidence ?? null;
  const evidenceDigest = computeEvidenceDigest(ev);
  const missingFields: string[] = [];

  if (!isNonEmptyString(ev?.metric)) missingFields.push('evidence.metric');
  if (!isFiniteNumber(ev?.value)) missingFields.push('evidence.value');
  if (!isNonEmptyString(ev?.unit)) missingFields.push('evidence.unit');
  if (parsePeriodRank(ev?.period) === null) missingFields.push('evidence.period');
  if (!isHttpsUrl(ev?.sourceUrl)) missingFields.push('evidence.sourceUrl');
  if (!isIsoUtcInstant(ev?.publishedAt)) missingFields.push('evidence.publishedAt');
  if (!isNonEmptyString(ev?.invalidation?.summary)) missingFields.push('evidence.invalidation.summary');

  const hasStructuredInvalidation =
    ev?.invalidation?.operator !== undefined && ev?.invalidation?.operator !== null
    || ev?.invalidation?.threshold !== undefined && ev?.invalidation?.threshold !== null;
  if (hasStructuredInvalidation) {
    if (!ev?.invalidation?.operator || !VALID_OPERATORS.has(ev.invalidation.operator)) {
      missingFields.push('evidence.invalidation.operator');
    }
    if (!isFiniteNumber(ev?.invalidation?.threshold)) {
      missingFields.push('evidence.invalidation.threshold');
    }
  }

  // Filter results relevant to this thesis's company (and metric when specified)
  const relevantResults = allResults.filter(result => {
    if (result.companyId !== thesis.companyId) return false;
    if (isNonEmptyString(ev?.metric) && isNonEmptyString(result.metric)) {
      return result.metric === ev.metric;
    }
    return true;
  });

  type ValidResult = {
    resultId: string;
    companyId: string;
    metric: string;
    value: number;
    unit: string;
    period: string;
    periodRank: number;
    sourceUrl: string;
    publishedAt: string;
    publishedMs: number;
  };

  const validResults: ValidResult[] = [];
  for (const res of relevantResults) {
    const resMissing: string[] = [];
    if (!isNonEmptyString(res.metric)) resMissing.push('metric');
    if (!isFiniteNumber(res.value)) resMissing.push('value');
    if (!isNonEmptyString(res.unit)) resMissing.push('unit');
    const rank = parsePeriodRank(res.period);
    if (rank === null) resMissing.push('period');
    if (!isHttpsUrl(res.sourceUrl)) resMissing.push('sourceUrl');
    if (!isIsoUtcInstant(res.publishedAt)) resMissing.push('publishedAt');

    if (resMissing.length > 0) {
      for (const field of resMissing) {
        missingFields.push(`result:${res.resultId}.${field}`);
      }
    } else {
      validResults.push({
        resultId: res.resultId,
        companyId: res.companyId,
        metric: res.metric as string,
        value: res.value as number,
        unit: res.unit as string,
        period: res.period as string,
        periodRank: rank as number,
        sourceUrl: res.sourceUrl as string,
        publishedAt: res.publishedAt as string,
        publishedMs: Date.parse(res.publishedAt as string),
      });
    }
  }

  // Detect conflicting results for the same (metric, period)
  const conflicts: ConflictDetail[] = [];
  const grouped = new Map<string, ValidResult[]>();
  for (const res of validResults) {
    const key = `${res.metric}::${res.period}`;
    const list = grouped.get(key) ?? [];
    list.push(res);
    grouped.set(key, list);
  }

  for (const [, group] of grouped) {
    if (group.length > 1) {
      const distinctValues = new Set(group.map(item => `${item.value} ${item.unit}`));
      if (distinctValues.size > 1) {
        conflicts.push({
          kind: 'conflicting_results',
          metric: group[0].metric,
          period: group[0].period,
          description: `Multiple sources report conflicting values for ${group[0].metric} in ${group[0].period}: ${[...distinctValues].join(' vs ')}.`,
          sources: group.map(item => ({
            id: item.resultId,
            value: item.value,
            unit: item.unit,
            publishedAt: item.publishedAt,
            sourceUrl: item.sourceUrl,
          })),
        });
      }
    }
  }

  // Detect conflict between thesis evidence and result for the exact same (metric, period)
  if (
    isNonEmptyString(ev?.metric)
    && isFiniteNumber(ev?.value)
    && isNonEmptyString(ev?.unit)
    && parsePeriodRank(ev?.period) !== null
    && isHttpsUrl(ev?.sourceUrl)
    && isIsoUtcInstant(ev?.publishedAt)
  ) {
    const samePeriodResults = validResults.filter(
      res => res.metric === ev.metric && res.period === ev.period,
    );
    const alreadyGroupedConflict = conflicts.some(
      c => c.metric === ev.metric && c.period === ev.period,
    );
    if (!alreadyGroupedConflict) {
      const contradicting = samePeriodResults.filter(
        res => res.value !== ev.value || res.unit !== ev.unit,
      );
      if (contradicting.length > 0) {
        conflicts.push({
          kind: 'thesis_result_conflict',
          metric: ev.metric,
          period: ev.period as string,
          description: `Thesis cites ${ev.value} ${ev.unit} for ${ev.metric} (${ev.period}), contradicting reported result(s): ${contradicting.map(c => `${c.value} ${c.unit} [${c.resultId}]`).join(', ')}.`,
          sources: [
            {
              id: thesis.thesisId,
              value: ev.value,
              unit: ev.unit,
              publishedAt: ev.publishedAt,
              sourceUrl: ev.sourceUrl,
            },
            ...contradicting.map(item => ({
              id: item.resultId,
              value: item.value,
              unit: item.unit,
              publishedAt: item.publishedAt,
              sourceUrl: item.sourceUrl,
            })),
          ],
        });
      }
    }
  }

  // Detect superseding (newer) results
  const supersedingResults: SupersedingResultDetail[] = [];
  const thesisPeriodRank = parsePeriodRank(ev?.period);
  const thesisPublishedMs = isIsoUtcInstant(ev?.publishedAt) ? Date.parse(ev.publishedAt) : null;

  if (thesisPeriodRank !== null && thesisPublishedMs !== null) {
    const sortedResults = [...validResults].sort((a, b) => a.publishedMs - b.publishedMs);
    for (const res of sortedResults) {
      const newerPeriod = res.periodRank > thesisPeriodRank;
      const newerPublished = res.publishedMs > thesisPublishedMs;
      if (newerPeriod || newerPublished) {
        supersedingResults.push({
          resultId: res.resultId,
          metric: res.metric,
          value: res.value,
          unit: res.unit,
          period: res.period,
          publishedAt: res.publishedAt,
          sourceUrl: res.sourceUrl,
          reason: newerPeriod && newerPublished
            ? 'newer_period_and_published_at'
            : newerPeriod
              ? 'newer_period'
              : 'newer_published_at',
        });
      }
    }
  }

  // Determine status in strict precedence order: unknown > review_required > current
  const reasons: string[] = [];
  let evidenceStatus: EvidenceStatus;
  let invalidationTriggered = false;

  if (missingFields.length > 0 || conflicts.length > 0) {
    evidenceStatus = 'unknown';
    if (missingFields.length > 0) reasons.push('missing_evidence_fields');
    if (conflicts.length > 0) reasons.push('conflicting_evidence_data');
  } else if (supersedingResults.length > 0) {
    evidenceStatus = 'review_required';
    reasons.push('newer_results_published');

    const latest = supersedingResults[supersedingResults.length - 1];
    if (
      ev?.invalidation?.operator
      && VALID_OPERATORS.has(ev.invalidation.operator)
      && isFiniteNumber(ev?.invalidation?.threshold)
      && latest.unit === ev.unit
    ) {
      if (evaluateInvalidationBreach(latest.value, ev.invalidation.operator, ev.invalidation.threshold)) {
        invalidationTriggered = true;
        reasons.push('invalidation_triggered');
      }
    }
  } else {
    evidenceStatus = 'current';
    reasons.push('evidence_up_to_date');
  }

  const approvalCheck = checkApproval(thesis, evidenceStatus, evidenceDigest);

  let gateDecision: GateDecision;
  let nextStep: string;

  if (evidenceStatus === 'unknown') {
    gateDecision = 'blocked';
    nextStep = 'Resolve missing fields or reconcile conflicting sources before proposing any action.';
  } else if (evidenceStatus === 'review_required') {
    gateDecision = 'blocked';
    nextStep = invalidationTriggered
      ? 'URGENT: Newer results breached the thesis invalidation threshold. Re-evaluate thesis and update evidence before any action.'
      : 'Re-evaluate thesis against the newer earnings results, update evidence fields, and record a fresh justified approval.';
  } else if (thesis.actionRequested === 'entry' || thesis.actionRequested === 'add') {
    if (approvalCheck.status === 'valid') {
      gateDecision = 'approved';
      nextStep = 'Evidence is current and justified approval is valid. Eligible for non-executing paper proposal.';
    } else {
      gateDecision = 'approval_required';
      nextStep = 'Evidence is current. Record a dated justified approval referencing this evidenceDigest before entry/addition.';
    }
  } else {
    gateDecision = 'allow_hold';
    nextStep = 'Evidence is current. Continue monitoring until next scheduled review or earnings release.';
  }

  return {
    thesisId: thesis.thesisId,
    companyId: thesis.companyId,
    companyName: thesis.companyName,
    ticker: thesis.ticker,
    actionRequested: thesis.actionRequested,
    thesisSummary: thesis.thesisSummary,
    evidenceStatus,
    gateDecision,
    evidenceDigest,
    reasons,
    invalidationTriggered,
    missingFields,
    conflicts,
    supersedingResults,
    approvalCheck,
    evidence: {
      metric: isNonEmptyString(ev?.metric) ? ev.metric : null,
      value: isFiniteNumber(ev?.value) ? ev.value : null,
      unit: isNonEmptyString(ev?.unit) ? ev.unit : null,
      period: isNonEmptyString(ev?.period) ? ev.period : null,
      sourceUrl: isNonEmptyString(ev?.sourceUrl) ? ev.sourceUrl : null,
      publishedAt: isNonEmptyString(ev?.publishedAt) ? ev.publishedAt : null,
      invalidation: {
        summary: isNonEmptyString(ev?.invalidation?.summary) ? ev.invalidation.summary : null,
        operator: ev?.invalidation?.operator && VALID_OPERATORS.has(ev.invalidation.operator) ? ev.invalidation.operator : null,
        threshold: isFiniteNumber(ev?.invalidation?.threshold) ? ev.invalidation.threshold : null,
      },
    },
    nextStep,
  };
}

export function evaluateEvidenceGate(fixture: EvidenceGateFixture): EvidenceGateReport {
  if (!isIsoUtcInstant(fixture.asOf)) {
    throw new Error(`Invalid fixture asOf timestamp: ${String(fixture.asOf)}`);
  }
  const evaluations = fixture.theses.map(thesis => evaluateThesis(thesis, fixture.results));

  const byStatus: Record<EvidenceStatus, number> = {
    current: 0,
    review_required: 0,
    unknown: 0,
  };
  const byGateDecision: Record<GateDecision, number> = {
    approved: 0,
    approval_required: 0,
    allow_hold: 0,
    blocked: 0,
  };
  let invalidationTriggeredCount = 0;

  for (const item of evaluations) {
    byStatus[item.evidenceStatus] += 1;
    byGateDecision[item.gateDecision] += 1;
    if (item.invalidationTriggered) invalidationTriggeredCount += 1;
  }

  return {
    schemaVersion: 1,
    synthetic: fixture.synthetic === true,
    asOf: fixture.asOf,
    disclaimer: fixture.disclaimer ?? 'Synthetic demo data only. Non-executing research control.',
    summary: {
      total: evaluations.length,
      byStatus,
      byGateDecision,
      invalidationTriggeredCount,
    },
    evaluations,
  };
}

export function renderJsonReport(report: EvidenceGateReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function renderMarkdownReport(report: EvidenceGateReport): string {
  const lines: string[] = [];
  lines.push('# Earnings Evidence Gate Report');
  lines.push('');
  lines.push(`- **As of**: \`${report.asOf}\``);
  lines.push(`- **Synthetic fixture**: \`${report.synthetic}\``);
  lines.push(`- **Disclaimer**: ${report.disclaimer}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Metric | Count |');
  lines.push('| --- | ---: |');
  lines.push(`| Total theses evaluated | ${report.summary.total} |`);
  lines.push(`| Status: \`current\` | ${report.summary.byStatus.current} |`);
  lines.push(`| Status: \`review_required\` | ${report.summary.byStatus.review_required} |`);
  lines.push(`| Status: \`unknown\` | ${report.summary.byStatus.unknown} |`);
  lines.push(`| Gate: \`approved\` | ${report.summary.byGateDecision.approved} |`);
  lines.push(`| Gate: \`approval_required\` | ${report.summary.byGateDecision.approval_required} |`);
  lines.push(`| Gate: \`allow_hold\` | ${report.summary.byGateDecision.allow_hold} |`);
  lines.push(`| Gate: \`blocked\` | ${report.summary.byGateDecision.blocked} |`);
  lines.push(`| Invalidation triggered | ${report.summary.invalidationTriggeredCount} |`);
  lines.push('');
  lines.push('## Overview');
  lines.push('');
  lines.push('| Thesis | Company | Action | Metric | Period | Status | Gate Decision |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const ev of report.evaluations) {
    const metricLabel = ev.evidence.metric
      ? `${ev.evidence.metric} (${ev.evidence.value ?? 'n/a'} ${ev.evidence.unit ?? ''})`.trim()
      : '_missing_';
    lines.push(
      `| \`${ev.thesisId}\` | ${ev.companyName} (\`${ev.ticker}\`) | \`${ev.actionRequested}\` | ${metricLabel} | \`${ev.evidence.period ?? 'missing'}\` | \`${ev.evidenceStatus}\` | \`${ev.gateDecision}\` |`,
    );
  }
  lines.push('');
  lines.push('## Detailed Evaluations');
  lines.push('');

  for (const ev of report.evaluations) {
    lines.push(`### ${ev.thesisId} — ${ev.companyName} (${ev.ticker})`);
    lines.push('');
    lines.push(`- **Requested action**: \`${ev.actionRequested}\``);
    lines.push(`- **Evidence status**: \`${ev.evidenceStatus}\``);
    lines.push(`- **Gate decision**: \`${ev.gateDecision}\``);
    lines.push(`- **Thesis**: ${ev.thesisSummary}`);
    lines.push(`- **Metric**: ${ev.evidence.metric ? `\`${ev.evidence.metric}\` = ${ev.evidence.value ?? 'missing'} ${ev.evidence.unit ?? ''}`.trim() : '_missing_'}`);
    lines.push(`- **Period**: ${ev.evidence.period ? `\`${ev.evidence.period}\`` : '_missing_'}`);
    lines.push(`- **Source link**: ${ev.evidence.sourceUrl ? `<${ev.evidence.sourceUrl}>` : '_missing_'}`);
    lines.push(`- **Published at**: ${ev.evidence.publishedAt ? `\`${ev.evidence.publishedAt}\`` : '_missing_'}`);
    lines.push(`- **Invalidation**: ${ev.evidence.invalidation.summary ?? '_missing_'}`);
    lines.push(`- **Evidence digest**: \`${ev.evidenceDigest}\``);

    if (ev.supersedingResults.length > 0) {
      lines.push('- **Superseding results**:');
      for (const res of ev.supersedingResults) {
        lines.push(
          `  - \`${res.resultId}\` (${res.period}, published \`${res.publishedAt}\`): \`${res.metric}\` = ${res.value} ${res.unit} — <${res.sourceUrl}> (\`${res.reason}\`)`,
        );
      }
      if (ev.invalidationTriggered) {
        lines.push('- **Invalidation alert**: Triggered by newer reported result.');
      }
    }

    if (ev.conflicts.length > 0) {
      lines.push('- **Conflicts detected**:');
      for (const conflict of ev.conflicts) {
        lines.push(`  - \`${conflict.kind}\`: ${conflict.description}`);
      }
    }

    if (ev.missingFields.length > 0) {
      lines.push(`- **Missing / invalid fields**: ${ev.missingFields.map(f => `\`${f}\``).join(', ')}`);
    }

    lines.push(`- **Approval check**: \`${ev.approvalCheck.status}\`${ev.approvalCheck.issues.length > 0 ? ` (${ev.approvalCheck.issues.join(', ')})` : ''}`);
    if (ev.approvalCheck.rationale) {
      lines.push(`  - Reviewer: \`${ev.approvalCheck.approvedBy}\` at \`${ev.approvalCheck.approvedAt}\` — "${ev.approvalCheck.rationale}"`);
    }
    lines.push(`- **Next step**: ${ev.nextStep}`);
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

function parseArgs(argv: string[]) {
  const defaultFixture = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/demo-scenarios.json');
  let fixturePath = defaultFixture;
  let outDir: string | null = null;
  let jsonOut: string | null = null;
  let mdOut: string | null = null;
  let format: 'markdown' | 'json' | 'both' = 'markdown';
  let strict = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--fixture' && argv[i + 1]) {
      fixturePath = resolve(argv[++i]);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      outDir = resolve(argv[++i]);
    } else if (arg === '--json-out' && argv[i + 1]) {
      jsonOut = resolve(argv[++i]);
    } else if (arg === '--md-out' && argv[i + 1]) {
      mdOut = resolve(argv[++i]);
    } else if (arg === '--format' && argv[i + 1]) {
      const value = argv[++i];
      if (value !== 'markdown' && value !== 'json' && value !== 'both') {
        throw new Error(`Unsupported --format value: ${value}`);
      }
      format = value;
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node portfolio-agent/evidence-gate/checker.ts [options]',
          '',
          'Options:',
          '  --fixture <path>     Path to offline JSON fixture (default: fixtures/demo-scenarios.json)',
          '  --out-dir <dir>      Write evidence-gate-report.json and evidence-gate-report.md into <dir>',
          '  --json-out <path>    Write JSON report to explicit path',
          '  --md-out <path>      Write Markdown report to explicit path',
          '  --format <mode>      Stdout output: markdown (default), json, or both',
          '  --strict             Exit with code 2 if any thesis is blocked or approval_required',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { fixturePath, outDir, jsonOut, mdOut, format, strict };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const raw = readFileSync(args.fixturePath, 'utf8');
  const fixture = JSON.parse(raw) as EvidenceGateFixture;
  const report = evaluateEvidenceGate(fixture);
  const jsonText = renderJsonReport(report);
  const mdText = renderMarkdownReport(report);

  if (args.outDir) {
    mkdirSync(args.outDir, { recursive: true });
    writeFileSync(resolve(args.outDir, 'evidence-gate-report.json'), jsonText, 'utf8');
    writeFileSync(resolve(args.outDir, 'evidence-gate-report.md'), mdText, 'utf8');
  }
  if (args.jsonOut) {
    mkdirSync(dirname(args.jsonOut), { recursive: true });
    writeFileSync(args.jsonOut, jsonText, 'utf8');
  }
  if (args.mdOut) {
    mkdirSync(dirname(args.mdOut), { recursive: true });
    writeFileSync(args.mdOut, mdText, 'utf8');
  }

  if (!args.outDir && !args.jsonOut && !args.mdOut) {
    if (args.format === 'json') {
      process.stdout.write(jsonText);
    } else if (args.format === 'both') {
      process.stdout.write(mdText);
      process.stdout.write('\n---\n\n```json\n');
      process.stdout.write(jsonText);
      process.stdout.write('```\n');
    } else {
      process.stdout.write(mdText);
    }
  } else {
    console.log(
      `Evaluated ${report.summary.total} theses: current=${report.summary.byStatus.current}, review_required=${report.summary.byStatus.review_required}, unknown=${report.summary.byStatus.unknown}.`,
    );
  }

  if (args.strict && (report.summary.byGateDecision.blocked > 0 || report.summary.byGateDecision.approval_required > 0)) {
    process.exit(2);
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
