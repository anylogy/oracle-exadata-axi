import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyAnomalies,
  classifySmartScanPassthrough,
  classifyPxQcSkew,
  classifyGcBufferBusy,
  classifyCommitLatencySurge,
  formatAnomalyToon,
  formatBytes,
  formatToonArray,
  formatToonObject,
  normalizeTelemetry,
  simulateTelcoTelemetry,
  truncateWithHint,
  ANOMALY_RULES
} from "../lib/anomaly-classifier.js";

describe("Anomaly Classifier - Helper Functions", () => {
  it("formatBytes formats binary units accurately", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(1024), "1.0 KB");
    assert.equal(formatBytes(10 * 1024 * 1024), "10.0 MB");
    assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024), "2.5 GB");
    assert.equal(formatBytes(4 * 1024 * 1024 * 1024 * 1024), "4.0 TB");
    assert.equal(formatBytes(null), "0 B");
    assert.equal(formatBytes(undefined), "0 B");
    assert.equal(formatBytes(NaN), "0 B");
  });

  it("formatToonArray formats headers, CSV values, and handles projection", () => {
    const rows = [
      { id: "EXA-1", sev: "CRITICAL", msg: "Pass, through" },
      { id: "RAC-2", sev: "WARNING", msg: 'Contains "quotes"' }
    ];
    const out = formatToonArray("test_table", ["id", "sev", "msg"], rows);
    assert.match(out, /^test_table\[2\]\{id,sev,msg\}:\n/);
    assert.match(out, /  EXA-1,CRITICAL,"Pass, through"\n/);
    assert.match(out, /  RAC-2,WARNING,"Contains \\"quotes\\""\n/);
    // Empty array
    const emptyOut = formatToonArray("empty_table", ["id"], []);
    assert.equal(emptyOut, "empty_table: 0 results found\n");

    // Fields projection as comma-separated string
    const projString = formatToonArray("test_table", ["id", "sev", "msg"], rows, 10, "id,sev");
    assert.match(projString, /^count: 2 of 10 total\ntest_table\[2\]\{id,sev\}:\n/);
    assert.match(projString, /  EXA-1,CRITICAL\n/);

    // Fields projection as array
    const projArr = formatToonArray("test_table", ["id", "sev", "msg"], rows, null, ["sev"]);
    assert.match(projArr, /^test_table\[2\]\{sev\}:\n/);
    assert.match(projArr, /  CRITICAL\n/);
  });

  it("formatToonObject formats key-values with projection support", () => {
    const data = { db: "ORCL", aas: 14.5, nodes: 4 };
    const out = formatToonObject("instance_info", data);
    assert.equal(out, "instance_info:\n  db: ORCL\n  aas: 14.5\n  nodes: 4\n");

    // Projection
    const projOut = formatToonObject("instance_info", data, "db,nodes");
    assert.equal(projOut, "instance_info:\n  db: ORCL\n  nodes: 4\n");

    // Null safety
    assert.equal(formatToonObject("null_info", null), "null_info: 0 results found\n");
  });

  it("truncateWithHint truncates long output and appends full flag hint", () => {
    const longStr = "A".repeat(5000);
    const trunc = truncateWithHint(longStr, 100, "oracle-exadata-axi classify");
    assert.ok(trunc.length < 500);
    assert.match(trunc, /\.\.\. \(truncated, 5000 chars total\)/);
    assert.match(trunc, /help\[1\]: Run `oracle-exadata-axi classify --full` to view complete output/);

    const shortStr = "Short text";
    assert.equal(truncateWithHint(shortStr, 100), shortStr);
  });
});

describe("Anomaly Classifier - Telemetry Normalization", () => {
  it("normalizes empty or invalid input safely", () => {
    assert.deepEqual(normalizeTelemetry(null), {});
    assert.deepEqual(normalizeTelemetry(undefined), {});
    assert.deepEqual(normalizeTelemetry(""), {});
    assert.deepEqual(normalizeTelemetry("{not valid json"), { rawText: "{not valid json" });
  });

  it("normalizes JSON string input", () => {
    const jsonStr = JSON.stringify({
      offload_eligible_bytes: 10737418240,
      interconnect_bytes: 9663676416,
      offload_savings_pct: 10.0
    });
    const norm = normalizeTelemetry(jsonStr);
    assert.equal(norm.eligibleBytes, 10737418240);
    assert.equal(norm.interconnectBytes, 9663676416);
    assert.equal(norm.offloadSavingsPct, 10.0);
  });

  it("normalizes nested AWR report model structures", () => {
    const awrPayload = {
      exadataOffload: {
        eligibleGb: 20.0,
        returnedGb: 18.0,
        savingsPct: 10.0,
        flashLogSyncMs: 3.5
      },
      parallelStats: {
        requestedDop: 32,
        actualDop: 1,
        downgradePct: 96.8,
        slaveSkewPct: 75.0,
        qcCpuPct: 89.0
      },
      cacheFusion: {
        avgCrRecvMs: 2.8,
        avgCurrRecvMs: 3.1,
        gcLost: 4
      },
      topEvents: [
        { event: "gc buffer busy acquire", pctDbTime: 22.5, avgWaitMs: 3.2 },
        { event: "log file sync", pctDbTime: 18.0, avgWaitMs: 4.1 }
      ],
      loadProfile: [
        { metric: "User commits", perSec: 6200 }
      ]
    };

    const norm = normalizeTelemetry(awrPayload);
    assert.equal(norm.eligibleGb, 20.0);
    assert.equal(norm.eligibleBytes, 20.0 * 1024 * 1024 * 1024);
    assert.equal(norm.returnedGb, 18.0);
    assert.equal(norm.interconnectBytes, 18.0 * 1024 * 1024 * 1024);
    assert.equal(norm.offloadSavingsPct, 10.0);
    assert.equal(norm.smartFlashLogSyncMs, 3.5);
    assert.equal(norm.reqDop, 32);
    assert.equal(norm.actualDop, 1);
    assert.equal(norm.downgradePct, 96.8);
    assert.equal(norm.slaveSkewPct, 75.0);
    assert.equal(norm.qcCpuPct, 89.0);
    assert.equal(norm.avgCrRecvMs, 2.8); // from cacheFusion model
    assert.equal(norm.gcBufferBusyPct, 22.5);
    assert.equal(norm.gcBlocksLost, 4);
    assert.equal(norm.logFileSyncPct, 18.0);
    assert.equal(norm.logFileSyncMs, 4.1);
    assert.equal(norm.commitRate, 6200);
  });
});

describe("Anomaly Classifier - Rule 1: EXA-SMARTSCAN-PASSTHROUGH", () => {
  it("detects CRITICAL smart scan passthrough with low savings on large volume", () => {
    const metrics = {
      eligibleBytes: 15 * 1024 * 1024 * 1024, // 15 GB
      interconnectBytes: 13.5 * 1024 * 1024 * 1024,
      offloadSavingsPct: 10.0,
      datatype_mismatch: true
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "EXA-SMARTSCAN-PASSTHROUGH");
    assert.equal(finding.category, "STORAGE_OFFLOAD");
    assert.equal(finding.severity, "CRITICAL");
    assert.match(finding.root_cause, /MSISDN Datatype Mismatch/);
    assert.match(finding.remediation, /VARCHAR2/);
    assert.equal(finding.evidence.offload_savings_pct, "10.0%");
  });

  it("detects WARNING when eligible > 1GB and savings < 25%", () => {
    const metrics = {
      eligibleGb: 2.5,
      returnedGb: 2.0,
      savings_pct: 20.0
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "EXA-SMARTSCAN-PASSTHROUGH");
    assert.equal(finding.severity, "WARNING");
  });

  it("identifies PL/SQL in WHERE and explains CELLSRV vs PRAGMA UDF", () => {
    const metrics = {
      eligibleGb: 12.0,
      offloadSavingsPct: 8.0,
      plsql_in_where: true,
      sqlText: "SELECT * FROM billing_cdr WHERE calc_tax(amount) > 100"
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.ok(finding);
    assert.match(finding.root_cause, /CELLSRV|PL\/SQL/);
    assert.match(finding.remediation, /PRAGMA UDF/);
    assert.match(finding.remediation, /cannot execute PL\/SQL/i);
  });

  it("identifies dirty blocks / active transaction CR rollback", () => {
    const metrics = {
      eligibleGb: 8.0,
      offloadSavingsPct: 12.0,
      dirty_blocks: true
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.ok(finding);
    assert.match(finding.root_cause, /Dirty Blocks/);
  });

  it("identifies disabled direct path read (_serial_direct_read=NEVER)", () => {
    const metrics = {
      eligibleGb: 5.0,
      offloadSavingsPct: 0.0,
      serial_direct_read: "NEVER"
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.ok(finding);
    assert.match(finding.root_cause, /Disabled Direct Path Read/);
    assert.match(finding.remediation, /_serial_direct_read/);
  });

  it("returns null when offload savings are high (> 25%)", () => {
    const metrics = {
      eligibleGb: 50.0,
      returnedGb: 2.5,
      offloadSavingsPct: 95.0
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.equal(finding, null);
  });

  it("returns null when eligible bytes are below 1GB threshold", () => {
    const metrics = {
      eligibleBytes: 500 * 1024 * 1024, // 500 MB
      offloadSavingsPct: 5.0
    };
    const finding = classifySmartScanPassthrough(metrics);
    assert.equal(finding, null);
  });
});

describe("Anomaly Classifier - Rule 2: RAC-PX-QC-SKEW", () => {
  it("detects CRITICAL parallel query downgrade to serial (DOP 32 -> 1)", () => {
    const metrics = {
      reqDop: 32,
      actualDop: 1,
      downgradePct: 96.8
    };
    const finding = classifyPxQcSkew(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "RAC-PX-QC-SKEW");
    assert.equal(finding.category, "PARALLEL_EXECUTION");
    assert.equal(finding.severity, "CRITICAL");
    assert.match(finding.root_cause, /Parallel Execution Downgrade/);
    assert.match(finding.remediation, /parallel_degree_policy/);
  });

  it("detects slave row processing distribution skew > 60%", () => {
    const metrics = {
      slaveRows: [8000000, 500000, 300000, 200000] // Slave 0 processed 88.8% of rows
    };
    const finding = classifyPxQcSkew(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "RAC-PX-QC-SKEW");
    assert.equal(finding.severity, "CRITICAL"); // > 80% skew is CRITICAL
    assert.match(finding.root_cause, /Parallel Slave Data Skew/);
    assert.match(finding.remediation, /PQ_SKEW/);
  });

  it("detects WARNING when query coordinator CPU is saturated", () => {
    const metrics = {
      qcCpuPct: 84.5
    };
    const finding = classifyPxQcSkew(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "RAC-PX-QC-SKEW");
    assert.equal(finding.severity, "WARNING");
    assert.match(finding.root_cause, /Query Coordinator CPU/);
  });

  it("returns null for balanced parallel query with no downgrade", () => {
    const metrics = {
      reqDop: 16,
      actualDop: 16,
      downgradePct: 0.0,
      slaveRows: [250000, 250000, 250000, 250000],
      qcCpuPct: 25.0
    };
    const finding = classifyPxQcSkew(metrics);
    assert.equal(finding, null);
  });
});

describe("Anomaly Classifier - Rule 3: RAC-GC-BUFFER-BUSY", () => {
  it("detects CRITICAL cross-instance Cache Fusion contention (>25% DB Time)", () => {
    const metrics = {
      gcBufferBusyPct: 31.5,
      avgCrRecvMs: 3.8
    };
    const finding = classifyGcBufferBusy(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "RAC-GC-BUFFER-BUSY");
    assert.equal(finding.category, "RAC_CONCURRENCY");
    assert.equal(finding.severity, "CRITICAL");
    assert.match(finding.impact, /RAC transaction throughput throttled/);
  });

  it("detects CRITICAL interconnect packet loss when gc blocks lost > 0", () => {
    const metrics = {
      gcBlocksLost: 15,
      avgCrRecvMs: 2.2
    };
    const finding = classifyGcBufferBusy(metrics);
    assert.ok(finding);
    assert.equal(finding.severity, "CRITICAL");
    assert.match(finding.root_cause, /Interconnect Packet Loss/);
    assert.match(finding.remediation, /MTU 9000/);
  });

  it("identifies sequence cache contention", () => {
    const metrics = {
      gcBufferBusyPct: 15.0,
      avgCrRecvMs: 2.0,
      sequence_contention: true,
      sequence_cache: 20
    };
    const finding = classifyGcBufferBusy(metrics);
    assert.ok(finding);
    assert.match(finding.root_cause, /Sequence Cache Contention/);
    assert.match(finding.remediation, /CACHE 10000 NOORDER SCALE EXTEND/);
  });

  it("uses srvctl modify service (never invalid DBMS_SERVICE preferred/available) and safe Flash Log diagnostics", () => {
    const gcFinding = classifyGcBufferBusy({
      gcBufferBusyPct: 20.0,
      avgCrRecvMs: 3.0,
      contendedObject: "SUBSCRIBER_BALANCE"
    });
    assert.ok(gcFinding);
    assert.match(gcFinding.commands.join("\n"), /srvctl modify service/);
    assert.doesNotMatch(gcFinding.commands.join("\n"), /DBMS_SERVICE\.MODIFY_SERVICE\('MEDIATION_SVC', preferred/);

    const commitFinding = classifyCommitLatencySurge({
      logFileSyncMs: 4.5,
      logFileSyncPct: 22.0,
      commitRate: 1200
    });
    assert.ok(commitFinding);
    assert.match(commitFinding.commands.join("\n"), /LIST FLASHLOG DETAIL/);
    assert.doesNotMatch(commitFinding.remediation + commitFinding.commands.join("\n"), /_high_priority_processes/);
  });

  it("returns null for healthy Cache Fusion baseline (<0.3ms, <5% DB time)", () => {
    const metrics = {
      gcBufferBusyPct: 2.1,
      avgCrRecvMs: 0.22,
      gcBlocksLost: 0
    };
    const finding = classifyGcBufferBusy(metrics);
    assert.equal(finding, null);
  });
});

describe("Anomaly Classifier - Rule 4: EXA-COMMIT-LATENCY-SURGE", () => {
  it("detects CRITICAL commit latency surge (>5.0ms latency)", () => {
    const metrics = {
      logFileSyncMs: 5.8,
      logFileSyncPct: 28.0,
      commitRate: 3500
    };
    const finding = classifyCommitLatencySurge(metrics);
    assert.ok(finding);
    assert.equal(finding.id, "EXA-COMMIT-LATENCY-SURGE");
    assert.equal(finding.category, "TRANSACTION_COMMIT");
    assert.equal(finding.severity, "CRITICAL");
    assert.match(finding.root_cause, /Smart Flash Log Sync Latency Surge/);
  });

  it("detects high-frequency row-by-row commit loops (>5000 commits/s, <5 rows/commit)", () => {
    const metrics = {
      commitRate: 8200,
      rowsPerCommit: 1.0,
      logFileSyncMs: 2.8
    };
    const finding = classifyCommitLatencySurge(metrics);
    assert.ok(finding);
    assert.equal(finding.severity, "WARNING");
    assert.match(finding.root_cause, /High-Frequency Row-by-Row Commits/);
    assert.match(finding.remediation, /FORALL \.\.\. SAVE EXCEPTIONS/);
  });

  it("returns null for batched commits with healthy flash log latency", () => {
    const metrics = {
      logFileSyncMs: 0.35,
      logFileSyncPct: 3.2,
      commitRate: 400,
      rowsPerCommit: 5000
    };
    const finding = classifyCommitLatencySurge(metrics);
    assert.equal(finding, null);
  });
});

describe("Anomaly Classifier - Workload Presets & Multi-Rule Engine", () => {
  it("simulates billing workload triggering smart scan and parallel skew anomalies", () => {
    const telemetry = simulateTelcoTelemetry("billing");
    const report = classifyAnomalies(telemetry, { workload: "billing" });
    assert.equal(report.summary.workload, "billing");
    assert.ok(report.summary.total_anomalies >= 2);
    const ruleIds = report.anomalies.map(a => a.id);
    assert.ok(ruleIds.includes("EXA-SMARTSCAN-PASSTHROUGH"));
    assert.ok(ruleIds.includes("RAC-PX-QC-SKEW"));
  });

  it("simulates cdr/mediation workload triggering commit surge and Cache Fusion contention", () => {
    const telemetry = simulateTelcoTelemetry("cdr");
    const report = classifyAnomalies(telemetry, { workload: "cdr" });
    assert.equal(report.summary.workload, "cdr");
    assert.ok(report.summary.total_anomalies >= 2);
    const ruleIds = report.anomalies.map(a => a.id);
    assert.ok(ruleIds.includes("RAC-GC-BUFFER-BUSY"));
    assert.ok(ruleIds.includes("EXA-COMMIT-LATENCY-SURGE"));
  });

  it("simulates etl workload triggering smart scan and parallel slave skew", () => {
    const telemetry = simulateTelcoTelemetry("etl");
    const report = classifyAnomalies(telemetry, { workload: "etl" });
    assert.equal(report.summary.workload, "etl");
    assert.ok(report.summary.total_anomalies >= 2);
  });

  it("simulates composite 'all' workload triggering all 4 classification rules", () => {
    const report = classifyAnomalies(null, { workload: "all" });
    assert.equal(report.summary.total_anomalies, 4);
    assert.ok(report.summary.critical_count >= 1);
    assert.ok(report.summary.dominant_category !== "NONE");
    assert.equal(report.anomalies.length, 4);
    assert.ok(report.evidence.length >= 4);
    assert.ok(report.remediations.length >= 4);
  });

  it("respects options.limit to cap returned anomaly findings", () => {
    const report = classifyAnomalies(null, { limit: 2 });
    assert.equal(report.summary.total_anomalies, 2);
    assert.equal(report.anomalies.length, 2);
    assert.equal(report.summary.total_available, 4);
  });
});

describe("Anomaly Classifier - TOON Output Formatter", () => {
  it("formats comprehensive TOON report with all sections", () => {
    const report = classifyAnomalies(null, { workload: "all" });
    const toonText = formatAnomalyToon(report, { full: true });

    // Verify sections present
    assert.match(toonText, /^anomaly_summary:\n/);
    assert.match(toonText, /  total_anomalies: 4\n/);
    assert.match(toonText, /\ndetected_anomalies\[4\]\{id,category,severity,impact,root_cause,remediation\}:\n/);
    assert.match(toonText, /\ntelemetry_evidence\[\d+\]\{rule_id,metric,observed,threshold,baseline,verdict\}:\n/);
    assert.match(toonText, /\nactionable_remediation\[\d+\]\{rule_id,priority,severity,action\}:\n/);
  });

  it("supports --fields / options.fields column projection", () => {
    const report = classifyAnomalies(null, { workload: "billing" });
    const toonText = formatAnomalyToon(report, { fields: "id,severity,impact" });

    assert.match(toonText, /detected_anomalies\[\d+\]\{id,severity,impact\}:\n/);
    assert.doesNotMatch(toonText, /root_cause/);
  });

  it("handles empty or null anomaly reports gracefully", () => {
    assert.equal(formatAnomalyToon(null), "anomaly_summary: 0 results found\n");
    const emptyReport = { summary: { total_anomalies: 0 }, anomalies: [] };
    const emptyToon = formatAnomalyToon(emptyReport);
    assert.match(emptyToon, /anomaly_summary:\n  total_anomalies: 0\n/);
    assert.match(emptyToon, /detected_anomalies: 0 results found\n/);
  });

  it("handles unmatched fields projection by falling back to default columns", () => {
    const report = classifyAnomalies(null, { workload: "billing" });
    const toonText = formatAnomalyToon(report, { fields: "non_existent_column,also_unknown" });
    assert.match(toonText, /detected_anomalies\[\d+\]\{id,category,severity,impact,root_cause,remediation\}:\n/);
  });

  it("applies truncation with hint when output is large and full is false", () => {
    const report = classifyAnomalies(null, { workload: "all" });
    // Create artificially large impact/root_cause strings to trigger truncation
    for (const an of report.anomalies) {
      an.root_cause = "Detailed diagnostic explanation. ".repeat(60);
    }
    const truncatedToon = formatAnomalyToon(report, { full: false });
    assert.match(truncatedToon, /\.\.\. \(truncated/);
    assert.match(truncatedToon, /help\[1\]: Run `oracle-exadata-axi classify --full`/);

    const fullToon = formatAnomalyToon(report, { full: true });
    assert.doesNotMatch(fullToon, /\.\.\. \(truncated/);
  });
});

describe("Anomaly Classifier - Boundary Conditions & Mathematical Resilience", () => {
  it("handles exact threshold boundaries for Rule 1", () => {
    // Exactly 1 GB eligible and exactly 25% savings -> not triggered (< 25% triggers)
    const exactBoundary = {
      eligibleBytes: 1024 * 1024 * 1024,
      offloadSavingsPct: 25.0
    };
    assert.equal(classifySmartScanPassthrough(exactBoundary), null);

    // Exactly 1 GB eligible and 24.9% savings -> triggered WARNING
    const justBelow = {
      eligibleBytes: 1024 * 1024 * 1024,
      offloadSavingsPct: 24.9
    };
    const finding = classifySmartScanPassthrough(justBelow);
    assert.ok(finding);
    assert.equal(finding.severity, "WARNING");
  });

  it("handles exact threshold boundaries for Rule 2", () => {
    // Exactly 10% downgrade -> triggered WARNING
    const boundaryDowngrade = { downgradePct: 10.0 };
    const finding1 = classifyPxQcSkew(boundaryDowngrade);
    assert.ok(finding1);
    assert.equal(finding1.severity, "WARNING");

    // Downgrade 9.9% -> not triggered
    const belowDowngrade = { downgradePct: 9.9 };
    assert.equal(classifyPxQcSkew(belowDowngrade), null);
  });

  it("handles exact threshold boundaries for Rule 3", () => {
    // Exactly 1.5ms latency -> triggered WARNING
    const boundaryLatency = { avgCrRecvMs: 1.5 };
    const finding1 = classifyGcBufferBusy(boundaryLatency);
    assert.ok(finding1);
    assert.equal(finding1.severity, "WARNING");

    // Latency 1.49ms with low % -> not triggered
    const belowLatency = { avgCrRecvMs: 1.49, gcBufferBusyPct: 4.0 };
    assert.equal(classifyGcBufferBusy(belowLatency), null);
  });

  it("handles exact threshold boundaries for Rule 4", () => {
    // Exactly 2.0ms latency -> triggered WARNING
    const boundaryCommit = { logFileSyncMs: 2.0 };
    const finding = classifyCommitLatencySurge(boundaryCommit);
    assert.ok(finding);
    assert.equal(finding.severity, "WARNING");

    // Commit rate 5000 with 5.0 rows/commit -> triggered WARNING
    const boundaryRate = { commitRate: 5000, rowsPerCommit: 5.0 };
    const finding2 = classifyCommitLatencySurge(boundaryRate);
    assert.ok(finding2);
  });

  it("handles zero division safely across all mathematical formulas", () => {
    const zeroMetrics = {
      eligibleBytes: 0,
      interconnectBytes: 0,
      parallel_queries: 0,
      downgraded_queries: 0,
      slaveRows: [0, 0, 0],
      commitRate: 0,
      rowsPerCommit: 0
    };
    const report = classifyAnomalies(zeroMetrics);
    assert.ok(report);
    assert.equal(typeof report.summary.total_anomalies, "number");
  });

  it("Pass-2 accuracy: does not fabricate rowsPerCommit=1.0 on healthy high-throughput OLTP and fails when allowSimulation=false", () => {
    const healthyOltp = classifyCommitLatencySurge({
      commitRate: 9000,
      logFileSyncMs: 0.3,
      logFileSyncPct: 2.0
    });
    assert.equal(healthyOltp, null);

    const unrecognized = classifyAnomalies("random unrecognized log text", { allowSimulation: false });
    assert.equal(unrecognized.error, true);
    assert.equal(unrecognized.summary.total_anomalies, 0);
  });

  it("Pass-4 Exadata anomalies: detects Reverse Offload (CELLSRV CPU) and enq: KO - fast object checkpoint stalls", () => {
    const revFinding = classifySmartScanPassthrough({
      eligibleGb: 100,
      returnedGb: 15,
      offloadSavingsPct: 85,
      reverse_offload_gb: 8.5
    });
    assert.ok(revFinding);
    assert.equal(revFinding.severity, "CRITICAL");
    assert.match(revFinding.root_cause, /Reverse Offload/);
    assert.match(revFinding.remediation, /LIST METRICCURRENT/);

    const koReport = classifyAnomalies({
      eligibleGb: 20,
      returnedGb: 18,
      topEvents: [
        { event: "enq: KO - fast object checkpoint", pctDbTime: 18.0, avgWaitMs: 95.0 }
      ]
    });
    const koFinding = koReport.anomalies.find(a => a.id === "EXA-SMARTSCAN-PASSTHROUGH");
    assert.ok(koFinding);
    assert.match(koFinding.root_cause, /enq: KO - fast object checkpoint/);
  });
});

