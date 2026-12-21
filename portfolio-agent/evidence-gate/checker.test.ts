import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeEvidenceDigest,
  evaluateEvidenceGate,
  evaluateThesis,
  parsePeriodRank,
  renderJsonReport,
  renderMarkdownReport,
  type EarningsResultRecord,
  type EvidenceGateFixture,
  type ThesisRecord,
} from './checker.ts';

const here = dirname(fileURLToPath(import.meta.url));
const demoFixturePath = resolve(here, 'fixtures/demo-scenarios.json');
const checkerPath = resolve(here, 'checker.ts');

function loadDemoFixture(): EvidenceGateFixture {
  return JSON.parse(readFileSync(demoFixturePath, 'utf8')) as EvidenceGateFixture;
}

test('offline demo fixture is explicitly synthetic and evaluates all four evidence states', () => {
  const fixture = loadDemoFixture();
  assert.equal(fixture.synthetic, true);

  const report = evaluateEvidenceGate(fixture);
  assert.equal(report.synthetic, true);
  assert.equal(report.summary.total, 5);
  assert.equal(report.summary.byStatus.current, 2);
  assert.equal(report.summary.byStatus.review_required, 1);
  assert.equal(report.summary.byStatus.unknown, 2);
  assert.equal(report.summary.byGateDecision.approved, 1);
  assert.equal(report.summary.byGateDecision.approval_required, 1);
  assert.equal(report.summary.byGateDecision.blocked, 3);
  assert.equal(report.summary.invalidationTriggeredCount, 1);

  const byId = new Map(report.evaluations.map(item => [item.thesisId, item]));

  // 1. Current + valid justified approval -> approved
  const nphx = byId.get('TH-NPHX-001')!;
  assert.equal(nphx.evidenceStatus, 'current');
  assert.equal(nphx.gateDecision, 'approved');
  assert.equal(nphx.approvalCheck.status, 'valid');
  assert.equal(nphx.invalidationTriggered, false);

  // 2. Current without justified approval -> approval_required for add
  const agrs = byId.get('TH-AGRS-002')!;
  assert.equal(agrs.evidenceStatus, 'current');
  assert.equal(agrs.gateDecision, 'approval_required');
  assert.equal(agrs.approvalCheck.status, 'missing');

  // 3. Stale / superseded by newer earnings result -> review_required + invalidation triggered
  const kgrd = byId.get('TH-KGRD-003')!;
  assert.equal(kgrd.evidenceStatus, 'review_required');
  assert.equal(kgrd.gateDecision, 'blocked');
  assert.equal(kgrd.invalidationTriggered, true);
  assert.equal(kgrd.supersedingResults.length, 1);
  assert.equal(kgrd.supersedingResults[0].resultId, 'RES-KGRD-Q3');
  assert.ok(kgrd.reasons.includes('newer_results_published'));
  assert.ok(kgrd.reasons.includes('invalidation_triggered'));

  // 4. Conflicting data across two sources for same period -> unknown
  const sbio = byId.get('TH-SBIO-004')!;
  assert.equal(sbio.evidenceStatus, 'unknown');
  assert.equal(sbio.gateDecision, 'blocked');
  assert.equal(sbio.conflicts.length, 1);
  assert.equal(sbio.conflicts[0].kind, 'conflicting_results');

  // 5. Missing required evidence fields -> unknown
  const vrbt = byId.get('TH-VRBT-005')!;
  assert.equal(vrbt.evidenceStatus, 'unknown');
  assert.equal(vrbt.gateDecision, 'blocked');
  assert.ok(vrbt.missingFields.includes('evidence.sourceUrl'));
  assert.ok(vrbt.missingFields.includes('evidence.publishedAt'));
  assert.ok(vrbt.missingFields.includes('evidence.invalidation.summary'));
});

test('newer result with same period but newer publishedAt triggers review_required', () => {
  const thesis: ThesisRecord = {
    thesisId: 'TH-DEMO-REV',
    companyId: 'DEMO_REV',
    companyName: 'Helios Microgrids Inc. (Demo)',
    ticker: 'HMGX',
    actionRequested: 'entry',
    thesisSummary: 'Gross margin stays above 40%.',
    evidence: {
      metric: 'gross_margin_pct',
      value: 43.0,
      unit: 'pct',
      period: 'FY2026-Q3',
      sourceUrl: 'https://example.invalid/filings/demo-hmgx/q3-prelim',
      publishedAt: '2026-11-01T12:00:00Z',
      invalidation: {
        summary: 'Invalidate if gross margin falls below 38%.',
        operator: '<',
        threshold: 38.0,
      },
    },
    approval: null,
  };
  const results: EarningsResultRecord[] = [
    {
      resultId: 'RES-HMGX-Q3-FINAL',
      companyId: 'DEMO_REV',
      metric: 'gross_margin_pct',
      value: 43.0,
      unit: 'pct',
      period: 'FY2026-Q3',
      sourceUrl: 'https://example.invalid/filings/demo-hmgx/q3-10q',
      publishedAt: '2026-11-10T16:00:00Z',
    },
  ];
  const evaluation = evaluateThesis(thesis, results);
  assert.equal(evaluation.evidenceStatus, 'review_required');
  assert.equal(evaluation.gateDecision, 'blocked');
  assert.equal(evaluation.invalidationTriggered, false);
  assert.equal(evaluation.supersedingResults[0].reason, 'newer_published_at');
});

test('thesis contradicting a single reported result for the same period yields unknown', () => {
  const thesis: ThesisRecord = {
    thesisId: 'TH-DEMO-CONFLICT',
    companyId: 'DEMO_CONF',
    companyName: 'Boreal Materials AG (Demo)',
    ticker: 'BMTL',
    actionRequested: 'add',
    thesisSummary: 'Operating margin exceeds 18%.',
    evidence: {
      metric: 'operating_margin_pct',
      value: 19.5,
      unit: 'pct',
      period: 'FY2026-Q3',
      sourceUrl: 'https://example.invalid/filings/demo-bmtl/q3-note',
      publishedAt: '2026-11-15T12:00:00Z',
      invalidation: { summary: 'Invalidate below 16% operating margin.' },
    },
    approval: null,
  };
  const results: EarningsResultRecord[] = [
    {
      resultId: 'RES-BMTL-Q3',
      companyId: 'DEMO_CONF',
      metric: 'operating_margin_pct',
      value: 17.2,
      unit: 'pct',
      period: 'FY2026-Q3',
      sourceUrl: 'https://example.invalid/filings/demo-bmtl/q3-10q',
      publishedAt: '2026-11-15T12:00:00Z',
    },
  ];
  const evaluation = evaluateThesis(thesis, results);
  assert.equal(evaluation.evidenceStatus, 'unknown');
  assert.equal(evaluation.gateDecision, 'blocked');
  assert.equal(evaluation.conflicts.length, 1);
  assert.equal(evaluation.conflicts[0].kind, 'thesis_result_conflict');
});

test('justified approval fails when digest mismatches or approval predates evidence', () => {
  const evidence = {
    metric: 'revenue_yoy_pct',
    value: 20.0,
    unit: 'pct',
    period: 'FY2026-Q3',
    sourceUrl: 'https://example.invalid/filings/demo-x/q3',
    publishedAt: '2026-11-18T12:00:00Z',
    invalidation: { summary: 'Invalidate below 12% YoY growth.' },
  };
  const digest = computeEvidenceDigest(evidence);

  const thesisPredated: ThesisRecord = {
    thesisId: 'TH-PREDATED',
    companyId: 'DEMO_X',
    companyName: 'Demo X Corp',
    ticker: 'DEMX',
    actionRequested: 'entry',
    thesisSummary: 'Growth thesis',
    evidence,
    approval: {
      approvedBy: 'reviewer',
      approvedAt: '2026-11-17T12:00:00Z',
      rationale: 'Approved before the filing was actually published.',
      evidenceDigest: digest,
    },
  };
  const evalPredated = evaluateThesis(thesisPredated, []);
  assert.equal(evalPredated.evidenceStatus, 'current');
  assert.equal(evalPredated.gateDecision, 'approval_required');
  assert.ok(evalPredated.approvalCheck.issues.includes('approval_predates_evidence'));

  const thesisWrongDigest: ThesisRecord = {
    ...thesisPredated,
    approval: {
      approvedBy: 'reviewer',
      approvedAt: '2026-11-19T12:00:00Z',
      rationale: 'Valid rationale length but mismatched digest from older evidence.',
      evidenceDigest: '0'.repeat(64),
    },
  };
  const evalWrongDigest = evaluateThesis(thesisWrongDigest, []);
  assert.equal(evalWrongDigest.gateDecision, 'approval_required');
  assert.ok(evalWrongDigest.approvalCheck.issues.includes('approval_evidence_digest_mismatch'));
});

test('period ranking orders quarters and fiscal years chronologically', () => {
  assert.ok(parsePeriodRank('FY2026-Q1')! < parsePeriodRank('FY2026-Q2')!);
  assert.ok(parsePeriodRank('FY2026-Q2')! < parsePeriodRank('FY2026-Q3')!);
  assert.ok(parsePeriodRank('FY2026-Q4')! < parsePeriodRank('FY2026-FY')!);
  assert.ok(parsePeriodRank('FY2026-FY')! < parsePeriodRank('FY2027-Q1')!);
  assert.equal(parsePeriodRank('Q3 2026'), null);
});

test('JSON and Markdown report renderers include required evidence metadata and CLI writes both files', () => {
  const fixture = loadDemoFixture();
  const report = evaluateEvidenceGate(fixture);

  const jsonText = renderJsonReport(report);
  const parsed = JSON.parse(jsonText);
  assert.equal(parsed.summary.total, 5);
  assert.equal(parsed.evaluations.length, 5);

  const mdText = renderMarkdownReport(report);
  assert.match(mdText, /# Earnings Evidence Gate Report/);
  assert.match(mdText, /TH-NPHX-001/);
  assert.match(mdText, /TH-KGRD-003/);
  assert.match(mdText, /review_required/);
  assert.match(mdText, /unknown/);
  assert.match(mdText, /Invalidation alert/);
  assert.match(mdText, /https:\/\/example\.invalid\/filings\/demo-kgrd\/fy2026-q3-10q/);

  const outDir = mkdtempSync(join(tmpdir(), 'evidence-gate-test-'));
  try {
    const stdout = execFileSync(
      process.execPath,
      [checkerPath, '--fixture', demoFixturePath, '--out-dir', outDir],
      { encoding: 'utf8' },
    );
    assert.match(stdout, /Evaluated 5 theses/);

    const writtenJson = JSON.parse(readFileSync(join(outDir, 'evidence-gate-report.json'), 'utf8'));
    const writtenMd = readFileSync(join(outDir, 'evidence-gate-report.md'), 'utf8');
    assert.equal(writtenJson.summary.total, 5);
    assert.match(writtenMd, /Nordlicht Photonics AG/);

    // --strict exits with code 2 when any thesis is blocked or approval_required
    assert.throws(
      () => execFileSync(process.execPath, [checkerPath, '--fixture', demoFixturePath, '--strict'], { encoding: 'utf8' }),
      (err: unknown) => typeof err === 'object' && err !== null && 'status' in err && (err as { status: number }).status === 2,
    );
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
