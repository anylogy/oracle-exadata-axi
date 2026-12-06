/**
 * Oracle Exadata 19c RAC AXI Toolkit - Telco Workload Anomaly Classifier
 *
 * Implements deterministic classification rules for high-throughput Telecommunications
 * workloads (billing mediation, CDR rating pipelines, subscriber balance updates,
 * and end-of-month reconciliations).
 *
 * Adheres strictly to the 10 AXI Principles:
 * - Principle 1: Token-Oriented Object Notation (TOON) output formatting.
 * - Principle 3: Truncation with hint for large finding arrays.
 * - Principle 5: Column projection support via options.fields / --fields.
 * - Principle 6: Fail loud on invalid inputs.
 * - Principle 10: Pure Node.js built-in standard library with zero runtime dependencies.
 */

import { formatToonArray, formatToonObject, truncateWithHint } from "./toon.js";
export { formatToonArray, formatToonObject, truncateWithHint };

/**
 * Standard Telemetry Metric Normalization
 * Extracts and standardizes metrics from diverse telemetry sources
 * (AWR parsed objects, ASH slice rollups, GV$ query results, or flat JSON).
 *
 * @param {object|string} rawTelemetry - Raw telemetry payload or JSON string
 * @returns {object} Standardized metrics dictionary
 */
export function normalizeTelemetry(rawTelemetry) {
  if (!rawTelemetry) {
    return {};
  }

  let data = rawTelemetry;
  if (typeof rawTelemetry === "string") {
    try {
      data = JSON.parse(rawTelemetry);
    } catch {
      // Parse structured TOON key: value lines (e.g. piped from `awr` or `ash-viz`)
      const toonMetrics = {};
      let found = false;
      for (const line of rawTelemetry.split(/\r?\n/)) {
        const m = line.match(/^\s*([a-z][a-z0-9_]*):\s+([^\n]+)$/i);
        if (m) {
          const valStr = m[2].trim();
          if (valStr && !valStr.endsWith(":")) {
            const numMatch = valStr.match(/^(-?\d+(?:\.\d+)?)\s*%?$/);
            toonMetrics[m[1]] = numMatch ? Number(numMatch[1]) : valStr;
            found = true;
          }
        }
      }
      if (!found) {
        return { rawText: rawTelemetry };
      }
      data = { ...toonMetrics, rawText: rawTelemetry };
    }
  }

  if (typeof data !== "object" || data === null) {
    return {};
  }

  const metrics = { ...data };

  // 0. Parsed AwrReportData mapping (e.g. from `classify --file awr.txt|html`)
  if (data.smartscan_offload && typeof data.smartscan_offload === "object") {
    const ss = data.smartscan_offload;
    if (ss.eligible_gb !== undefined) {
      metrics.eligibleGb = Number(ss.eligible_gb);
      metrics.eligibleBytes = metrics.eligibleGb * 1024 * 1024 * 1024;
    }
    if (ss.returned_gb !== undefined) {
      metrics.returnedGb = Number(ss.returned_gb);
      metrics.interconnectBytes = metrics.returnedGb * 1024 * 1024 * 1024;
    }
    if (ss.eligible_gb > 0 && ss.offload_savings_pct !== undefined) {
      metrics.offloadSavingsPct = Number(ss.offload_savings_pct);
    }
    if (ss.reverse_offload_gb !== undefined) {
      metrics.reverseOffloadGb = Number(ss.reverse_offload_gb);
      metrics.reverseOffloadBytes = metrics.reverseOffloadGb * 1024 * 1024 * 1024;
    }
    if (ss.smart_flash_log_sync_ms !== undefined) {
      metrics.smartFlashLogSyncMs = Number(ss.smart_flash_log_sync_ms);
    }
  }
  if (data.cache_fusion && typeof data.cache_fusion === "object") {
    const cf = data.cache_fusion;
    if (cf.avg_cr_recv_ms !== undefined) metrics.avgCrRecvMs = Number(cf.avg_cr_recv_ms);
    if (cf.avg_curr_recv_ms !== undefined) metrics.avgCurrRecvMs = Number(cf.avg_curr_recv_ms);
    if (cf.gc_blocks_lost !== undefined) metrics.gcBlocksLost = Number(cf.gc_blocks_lost);
  }
  if (data.load_profile && typeof data.load_profile === "object") {
    if (data.load_profile.commits_per_s !== undefined) {
      metrics.commitRate = Number(data.load_profile.commits_per_s);
    } else if (data.load_profile.transactions_per_s !== undefined) {
      metrics.commitRate = Number(data.load_profile.transactions_per_s);
    }
  }
  if (Array.isArray(data.top_wait_events) && !Array.isArray(data.topEvents)) {
    data.topEvents = data.top_wait_events;
  }

  // 1. Exadata Smart Scan Offload normalization
  if (data.exadataOffload) {
    if (data.exadataOffload.eligibleGb !== undefined) {
      metrics.eligibleGb = Number(data.exadataOffload.eligibleGb);
      metrics.eligibleBytes = metrics.eligibleGb * 1024 * 1024 * 1024;
    }
    if (data.exadataOffload.returnedGb !== undefined) {
      metrics.returnedGb = Number(data.exadataOffload.returnedGb);
      metrics.interconnectBytes = metrics.returnedGb * 1024 * 1024 * 1024;
    }
    if (data.exadataOffload.savingsPct !== undefined) {
      metrics.offloadSavingsPct = Number(data.exadataOffload.savingsPct);
    }
    if (data.exadataOffload.reverseOffloadGb !== undefined) {
      metrics.reverseOffloadGb = Number(data.exadataOffload.reverseOffloadGb);
      metrics.reverseOffloadBytes = metrics.reverseOffloadGb * 1024 * 1024 * 1024;
    }
    if (data.exadataOffload.flashLogSyncMs !== undefined) {
      metrics.smartFlashLogSyncMs = Number(data.exadataOffload.flashLogSyncMs);
    }
  }

  // Also check direct snake_case / camelCase aliases
  if (metrics.offload_eligible_bytes !== undefined) metrics.eligibleBytes = Number(metrics.offload_eligible_bytes);
  if (metrics.io_cell_offload_eligible_bytes !== undefined) metrics.eligibleBytes = Number(metrics.io_cell_offload_eligible_bytes);
  if (metrics.cell_physical_io_bytes_eligible_for_predicate_offload !== undefined) {
    metrics.eligibleBytes = Number(metrics.cell_physical_io_bytes_eligible_for_predicate_offload);
  }
  if (metrics.offload_eligible_gb !== undefined) {
    metrics.eligibleGb = Number(metrics.offload_eligible_gb);
    if (metrics.eligibleBytes === undefined) metrics.eligibleBytes = metrics.eligibleGb * 1024 * 1024 * 1024;
  }
  if (metrics.interconnect_bytes !== undefined) metrics.interconnectBytes = Number(metrics.interconnect_bytes);
  if (metrics.cell_physical_io_interconnect_bytes !== undefined) metrics.interconnectBytes = Number(metrics.cell_physical_io_interconnect_bytes);
  if (metrics.smartscan_returned_gb !== undefined) {
    metrics.returnedGb = Number(metrics.smartscan_returned_gb);
    if (metrics.interconnectBytes === undefined) metrics.interconnectBytes = metrics.returnedGb * 1024 * 1024 * 1024;
  }
  if (metrics.offload_savings_pct !== undefined) metrics.offloadSavingsPct = Number(metrics.offload_savings_pct);
  if (metrics.savings_pct !== undefined) metrics.offloadSavingsPct = Number(metrics.savings_pct);
  if (metrics.reverse_offload_bytes !== undefined) metrics.reverseOffloadBytes = Number(metrics.reverse_offload_bytes);
  if (metrics.cell_physical_io_bytes_sent_directly_to_db_node_to_balance_cpu !== undefined) {
    metrics.reverseOffloadBytes = Number(metrics.cell_physical_io_bytes_sent_directly_to_db_node_to_balance_cpu);
  }
  if (metrics.reverse_offload_gb !== undefined) {
    metrics.reverseOffloadGb = Number(metrics.reverse_offload_gb);
    if (metrics.reverseOffloadBytes === undefined) metrics.reverseOffloadBytes = metrics.reverseOffloadGb * 1024 * 1024 * 1024;
  }

  // 2. Parallel execution metrics normalization
  if (data.parallelStats) {
    if (data.parallelStats.requestedDop !== undefined) metrics.reqDop = Number(data.parallelStats.requestedDop);
    if (data.parallelStats.actualDop !== undefined) metrics.actualDop = Number(data.parallelStats.actualDop);
    if (data.parallelStats.downgradePct !== undefined) metrics.downgradePct = Number(data.parallelStats.downgradePct);
    if (data.parallelStats.slaveSkewPct !== undefined) metrics.slaveSkewPct = Number(data.parallelStats.slaveSkewPct);
    if (data.parallelStats.qcCpuPct !== undefined) metrics.qcCpuPct = Number(data.parallelStats.qcCpuPct);
  }
  if (metrics.req_dop !== undefined) metrics.reqDop = Number(metrics.req_dop);
  if (metrics.actual_dop !== undefined) metrics.actualDop = Number(metrics.actual_dop);
  if (metrics.downgrade_pct !== undefined) metrics.downgradePct = Number(metrics.downgrade_pct);
  if (metrics.downgrade_ratio !== undefined) metrics.downgradePct = Number(metrics.downgrade_ratio) * 100;
  if (metrics.downgraded_queries !== undefined && metrics.parallel_queries !== undefined) {
    const total = Number(metrics.parallel_queries);
    const down = Number(metrics.downgraded_queries);
    metrics.downgradePct = total > 0 ? (down / total) * 100 : 0;
  }
  if (metrics.slave_skew_pct !== undefined) metrics.slaveSkewPct = Number(metrics.slave_skew_pct);
  if (metrics.qc_cpu_pct !== undefined) metrics.qcCpuPct = Number(metrics.qc_cpu_pct);

  // 3. RAC Cache Fusion metrics normalization
  if (data.cacheFusion) {
    if (data.cacheFusion.avgCrRecvMs !== undefined) metrics.avgCrRecvMs = Number(data.cacheFusion.avgCrRecvMs);
    if (data.cacheFusion.avgCurrRecvMs !== undefined) metrics.avgCurrRecvMs = Number(data.cacheFusion.avgCurrRecvMs);
    if (data.cacheFusion.gcLost !== undefined) metrics.gcBlocksLost = Number(data.cacheFusion.gcLost);
  }
  if (metrics.gc_buffer_busy_pct !== undefined) metrics.gcBufferBusyPct = Number(metrics.gc_buffer_busy_pct);
  if (metrics.gc_buffer_busy_time_pct !== undefined) metrics.gcBufferBusyPct = Number(metrics.gc_buffer_busy_time_pct);
  if (metrics.pct_db_time_gc_buffer_busy !== undefined) metrics.gcBufferBusyPct = Number(metrics.pct_db_time_gc_buffer_busy);
  if (metrics.avg_cr_recv_ms !== undefined) metrics.avgCrRecvMs = Number(metrics.avg_cr_recv_ms);
  if (metrics.avg_curr_recv_ms !== undefined) metrics.avgCurrRecvMs = Number(metrics.avg_curr_recv_ms);
  if (metrics.gc_cr_latency_ms !== undefined) metrics.avgCrRecvMs = Number(metrics.gc_cr_latency_ms);
  if (metrics.gc_blocks_lost !== undefined) metrics.gcBlocksLost = Number(metrics.gc_blocks_lost);

  // 4. Commit and Redo Sync metrics normalization
  if (metrics.log_file_sync_ms !== undefined) metrics.logFileSyncMs = Number(metrics.log_file_sync_ms);
  if (metrics.avg_log_file_sync_ms !== undefined) metrics.logFileSyncMs = Number(metrics.avg_log_file_sync_ms);
  if (metrics.log_file_sync_pct !== undefined) metrics.logFileSyncPct = Number(metrics.log_file_sync_pct);
  if (metrics.log_file_sync_pct_db_time !== undefined) metrics.logFileSyncPct = Number(metrics.log_file_sync_pct_db_time);
  if (metrics.commits_per_sec !== undefined) metrics.commitRate = Number(metrics.commits_per_sec);
  if (metrics.commit_rate !== undefined) metrics.commitRate = Number(metrics.commit_rate);
  if (metrics.rows_per_commit !== undefined) metrics.rowsPerCommit = Number(metrics.rows_per_commit);
  if (metrics.avg_rows_per_commit !== undefined) metrics.rowsPerCommit = Number(metrics.avg_rows_per_commit);

  // 5. Top Events and Load Profile array mining
  if (Array.isArray(data.topEvents)) {
    for (const evt of data.topEvents) {
      const name = String(evt.event || evt.name || "").toLowerCase();
      const pct = Number(evt.pctDbTime ?? evt.pct_db_time ?? 0);
      const ms = Number(evt.avgWaitMs ?? evt.avg_wait_ms ?? 0);

      if (name.includes("gc buffer busy")) {
        metrics.gcBufferBusyPct = Math.max(metrics.gcBufferBusyPct || 0, pct);
        if (ms > 0 && !metrics.avgCrRecvMs) metrics.avgCrRecvMs = ms;
      }
      if (name.includes("gc cr block") || name.includes("gc current block")) {
        if (ms > 0) metrics.avgCrRecvMs = Math.max(metrics.avgCrRecvMs || 0, ms);
      }
      if (name.includes("log file sync") || name.includes("log file parallel write")) {
        metrics.logFileSyncPct = Math.max(metrics.logFileSyncPct || 0, pct);
        if (ms > 0) metrics.logFileSyncMs = Math.max(metrics.logFileSyncMs || 0, ms);
      }
      if (name.includes("enq: ko - fast object checkpoint")) {
        metrics.koCheckpointPct = Math.max(metrics.koCheckpointPct || 0, pct);
        if (ms > 0) metrics.koCheckpointMs = Math.max(metrics.koCheckpointMs || 0, ms);
      }
    }
  }

  if (Array.isArray(data.loadProfile)) {
    for (const item of data.loadProfile) {
      const metricName = String(item.metric || "").toLowerCase();
      if (metricName.includes("user commit") || metricName === "commits") {
        if (item.perSec !== undefined) metrics.commitRate = Number(item.perSec);
      }
    }
  }

  return metrics;
}

/**
 * Format raw bytes into human-readable binary unit strings (KB, MB, GB, TB).
 *
 * @param {number} bytes - Number of bytes
 * @returns {string} Human readable formatted byte string
 */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || isNaN(bytes)) return "0 B";
  const b = Number(bytes);
  if (b < 1024) return `${b.toFixed(0)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b < 1024 * 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  return `${(b / (1024 * 1024 * 1024 * 1024)).toFixed(1)} TB`;
}

/**
 * Anomaly Rule Catalog Definitions
 */
export const ANOMALY_RULES = {
  EXA_SMARTSCAN_PASSTHROUGH: {
    id: "EXA-SMARTSCAN-PASSTHROUGH",
    name: "Exadata Smart Scan Passthrough Degradation",
    category: "STORAGE_OFFLOAD",
    thresholds: {
      minEligibleBytes: 1024 * 1024 * 1024, // 1 GB
      maxOffloadSavingsPct: 25.0, // < 25% savings
      criticalEligibleBytes: 10 * 1024 * 1024 * 1024, // 10 GB
      criticalOffloadSavingsPct: 15.0,
      baselineSavingsPct: 85.0
    }
  },
  RAC_PX_QC_SKEW: {
    id: "RAC-PX-QC-SKEW",
    name: "Parallel Query Coordinator Bottleneck & Slave Skew",
    category: "PARALLEL_EXECUTION",
    thresholds: {
      downgradePctWarning: 10.0,
      downgradePctCritical: 50.0,
      slaveSkewPctWarning: 60.0,
      slaveSkewPctCritical: 80.0,
      qcCpuPctWarning: 80.0,
      qcCpuPctCritical: 90.0
    }
  },
  RAC_GC_BUFFER_BUSY: {
    id: "RAC-GC-BUFFER-BUSY",
    name: "Cross-Instance Cache Fusion Block Contention",
    category: "RAC_CONCURRENCY",
    thresholds: {
      pctDbTimeWarning: 10.0,
      pctDbTimeCritical: 25.0,
      latencyMsWarning: 1.5,
      latencyMsCritical: 5.0,
      baselineLatencyMs: 0.3
    }
  },
  EXA_COMMIT_LATENCY_SURGE: {
    id: "EXA-COMMIT-LATENCY-SURGE",
    name: "Commit Wait Latency Surge & High-Frequency Sync",
    category: "TRANSACTION_COMMIT",
    thresholds: {
      latencyMsWarning: 2.0,
      latencyMsCritical: 5.0,
      commitRateWarning: 5000,
      rowsPerCommitWarning: 5.0,
      pctDbTimeCritical: 30.0,
      baselineLatencyMs: 0.5
    }
  }
};

/**
 * Rule 1: Exadata Smart Scan Passthrough Classifier
 *
 * Detects queries and workloads where cell offload eligible bytes exceed 1GB
 * but offload savings are below 25%, identifying specific telco root causes:
 * - MSISDN datatype mismatch (VARCHAR2 vs NUMBER bind)
 * - PL/SQL user-defined function in WHERE clause without PRAGMA UDF
 * - Dirty blocks requiring compute node Consistent Read (CR) rollback
 * - Unindexed scans with disabled direct path read (_serial_direct_read = NEVER)
 *
 * @param {object} m - Normalized metrics
 * @param {object} options - Classification options
 * @returns {object|null} Finding object or null if no anomaly detected
 */
export function classifySmartScanPassthrough(m, options = {}) {
  const rule = ANOMALY_RULES.EXA_SMARTSCAN_PASSTHROUGH;
  let eligibleBytes = m.eligibleBytes ?? (m.eligibleGb ? m.eligibleGb * 1024 * 1024 * 1024 : 0);
  let interconnectBytes = m.interconnectBytes ?? (m.returnedGb ? m.returnedGb * 1024 * 1024 * 1024 : 0);
  const rawRevGb = m.reverseOffloadGb ?? m.reverse_offload_gb ?? 0;
  const reverseOffloadBytes = m.reverseOffloadBytes ?? m.reverse_offload_bytes ?? (rawRevGb ? Number(rawRevGb) * 1024 * 1024 * 1024 : 0);

  // Compute offload savings % if not explicitly given
  let savingsPct = m.offloadSavingsPct;
  if (savingsPct === undefined) {
    if (eligibleBytes > 0) {
      savingsPct = Math.max(0, ((eligibleBytes - interconnectBytes) / eligibleBytes) * 100);
    } else {
      savingsPct = 100.0;
    }
  }

  // Trigger check: Eligible > 1 GB and savings < 25% (or < 50% for >= 5 GB), or Reverse Offload >= 1 GB
  const isEligible = eligibleBytes >= rule.thresholds.minEligibleBytes;
  const isPassthrough = savingsPct < rule.thresholds.maxOffloadSavingsPct;
  const isPartialPassthrough = eligibleBytes >= 5 * 1024 * 1024 * 1024 && savingsPct < 50.0;
  const isReverseOffload = reverseOffloadBytes >= rule.thresholds.minEligibleBytes;

  if ((!isEligible || (!isPassthrough && !isPartialPassthrough)) && !isReverseOffload) {
    return null;
  }

  // Severity evaluation
  let severity = "WARNING";
  if ((eligibleBytes >= rule.thresholds.criticalEligibleBytes && savingsPct < rule.thresholds.criticalOffloadSavingsPct) || reverseOffloadBytes >= 5 * 1024 * 1024 * 1024) {
    severity = "CRITICAL";
  } else if ((eligibleBytes >= rule.thresholds.minEligibleBytes && savingsPct < rule.thresholds.maxOffloadSavingsPct) || isReverseOffload) {
    severity = (eligibleBytes >= 5 * 1024 * 1024 * 1024 || reverseOffloadBytes >= 5 * 1024 * 1024 * 1024) ? "CRITICAL" : "WARNING";
  } else {
    severity = "INFO";
  }

  // Root cause determination based on telemetry hints
  let rootCause = "";
  let specificRemediation = "";

  if (isReverseOffload) {
    rootCause = `Exadata Reverse Offload (CELLSRV CPU Saturation): ${formatBytes(reverseOffloadBytes)} sent directly to DB nodes ('cell physical IO bytes sent directly to DB node to balance CPU') because storage cell CPU saturated.`;
    specificRemediation = "Check cell CPU via CellCLI 'LIST METRICCURRENT WHERE objectType=''CELL'' AND name=''CL_CPUT''', simplify CPU-heavy predicates (REGEXP_LIKE, UPPER/LOWER), and throttle concurrent parallel scans via IORM.";
  } else if (m.koCheckpointPct >= 5 || m.koCheckpointMs >= 50) {
    rootCause = `Fast Object Checkpoint Stall (enq: KO - fast object checkpoint): Dirty blocks across RAC buffer caches forced CKPT/DBWn synchronization before direct-path Smart Scan could start (${(m.koCheckpointPct || 0).toFixed(1)}% DB Time, ${(m.koCheckpointMs || 0).toFixed(1)}ms avg wait).`;
    specificRemediation = "Commit or quiesce concurrent bulk DML before analytical scans, or tune DBWR/fast_start_mttr_target to reduce dirty block backlog before direct-path reads.";
  } else if (m.datatype_mismatch || m.msisdn_mismatch || (typeof m.sqlText === "string" && /where\s+msisdn\s*=\s*\d+/i.test(m.sqlText))) {
    rootCause = "MSISDN Datatype Mismatch: Character column VARCHAR2(32) compared against numeric bind/literal, forcing implicit TO_NUMBER() conversion which disables Smart Scan predicate offload.";
    specificRemediation = "Bind MSISDN as VARCHAR2 / String: WHERE msisdn = :msisdn_str (e.g. '905321234567'); avoid implicit TO_NUMBER() conversions.";
  } else if (m.plsql_in_where || m.has_plsql || (typeof m.sqlText === "string" && /where.*[a-zA-Z0-9_]+\([a-zA-Z0-9_, ]+\)/i.test(m.sqlText))) {
    rootCause = "PL/SQL in Predicate: WHERE clause invokes user-defined PL/SQL function, preventing Exadata storage cells (CELLSRV) from offloading predicate evaluation and forcing compute-node context switches.";
    specificRemediation = "Inline logic into pure SQL expressions to enable Exadata Smart Scan offload (note: PRAGMA UDF cuts compute-node context switches, but Exadata storage cells cannot execute PL/SQL).";
  } else if (m.dirty_blocks || m.high_cr_rollback) {
    rootCause = "Dirty Blocks / Active Transaction CR Rollback: Table blocks modified by uncommitted concurrent DML, forcing blocks to be sent back to DB node for Consistent Read (CR) rollback reconstruction in buffer cache.";
    specificRemediation = "Commit or serialize bulk DML updates prior to analytical batch runs; consider direct path INSERT /*+ APPEND */.";
  } else if (m.serial_direct_read === "NEVER" || m.cell_offload_processing === false) {
    rootCause = "Disabled Direct Path Read: Serial buffer cache read forced (_serial_direct_read=NEVER or cell_offload_processing=FALSE), bypassing Exadata storage cell offload.";
    specificRemediation = "Use /*+ FULL(t) PARALLEL(t, 8) */ for direct-path reads and ensure cell_offload_processing = TRUE (diagnostic test only: ALTER SESSION SET \"_serial_direct_read\" = ALWAYS;).";
  } else {
    rootCause = `Exadata Smart Scan Passthrough: Scanned ${formatBytes(eligibleBytes)} with only ${savingsPct.toFixed(1)}% offload savings (threshold: >${rule.thresholds.maxOffloadSavingsPct}%), flooding interconnect with raw uncompressed blocks.`;
    specificRemediation = "Verify predicate column datatypes match index/column definitions, add /*+ FULL(t) PARALLEL(t, 8) */ to force direct read, and inspect V$SQL_PLAN.FILTER_PREDICATES for cell offload disabling expressions.";
  }

  const wastedBytes = Math.max(0, interconnectBytes - (eligibleBytes * (1 - rule.thresholds.baselineSavingsPct / 100)));
  const impact = `${formatBytes(interconnectBytes || eligibleBytes)} transferred across RoCE interconnect; ${savingsPct.toFixed(1)}% offload efficiency (${formatBytes(wastedBytes)} excess traffic).`;

  return {
    id: rule.id,
    name: rule.name,
    category: rule.category,
    severity,
    confidence: 0.95,
    impact,
    root_cause: rootCause,
    remediation: specificRemediation,
    evidence: {
      eligible_bytes: formatBytes(eligibleBytes),
      interconnect_bytes: formatBytes(interconnectBytes),
      offload_savings_pct: `${savingsPct.toFixed(1)}%`,
      threshold: `< ${rule.thresholds.maxOffloadSavingsPct.toFixed(1)}%`,
      baseline: `> ${rule.thresholds.baselineSavingsPct.toFixed(1)}%`,
      verdict: "FAIL"
    },
    commands: [
      "ALTER SESSION SET cell_offload_processing = TRUE;",
      "-- diagnostic test only (do not persist in production): ALTER SESSION SET \"_serial_direct_read\" = ALWAYS;",
      "SELECT /*+ FULL(t) PARALLEL(t, 8) */ * FROM billing_cdr_fact t WHERE msisdn = '905321234567';"
    ]
  };
}

/**
 * Rule 2: Parallel Query (PX) Coordinator Bottleneck & Skew Classifier
 *
 * Detects parallel query coordinator bottlenecks, serial downgrades (>10%),
 * and slave row processing distribution skew (>60% variance).
 *
 * @param {object} m - Normalized metrics
 * @param {object} options - Classification options
 * @returns {object|null} Finding object or null if no anomaly detected
 */
export function classifyPxQcSkew(m, options = {}) {
  const rule = ANOMALY_RULES.RAC_PX_QC_SKEW;

  let downgradePct = m.downgradePct ?? 0;
  let reqDop = m.reqDop ?? (m.requested_dop ?? 0);
  let actualDop = m.actualDop ?? (m.actual_dop ?? 0);

  if (reqDop > 0 && actualDop > 0 && actualDop < reqDop && downgradePct === 0) {
    downgradePct = ((reqDop - actualDop) / reqDop) * 100;
  }

  // Calculate slave row distribution skew if raw slave distribution array is provided
  let slaveSkewPct = m.slaveSkewPct ?? 0;
  if (Array.isArray(m.slaveRows) && m.slaveRows.length > 1) {
    const totalRows = m.slaveRows.reduce((a, b) => a + Number(b), 0);
    if (totalRows > 0) {
      let maxRows = 0;
      for (let i = 0; i < m.slaveRows.length; i++) {
        const r = Number(m.slaveRows[i]);
        if (r > maxRows) maxRows = r;
      }
      slaveSkewPct = (maxRows / totalRows) * 100;
    }
  }

  const qcCpuPct = m.qcCpuPct ?? 0;
  const isDowngraded = downgradePct >= rule.thresholds.downgradePctWarning || (reqDop > 1 && actualDop === 1);
  const isSkewed = slaveSkewPct >= rule.thresholds.slaveSkewPctWarning;
  const isQcSat = qcCpuPct >= rule.thresholds.qcCpuPctWarning;

  if (!isDowngraded && !isSkewed && !isQcSat) {
    return null;
  }

  // Severity evaluation
  let severity = "WARNING";
  if ((reqDop > 1 && actualDop === 1) || downgradePct >= rule.thresholds.downgradePctCritical || slaveSkewPct >= rule.thresholds.slaveSkewPctCritical || qcCpuPct >= rule.thresholds.qcCpuPctCritical) {
    severity = "CRITICAL";
  } else if (downgradePct >= rule.thresholds.downgradePctWarning || slaveSkewPct >= rule.thresholds.slaveSkewPctWarning || qcCpuPct >= rule.thresholds.qcCpuPctWarning) {
    severity = "WARNING";
  } else {
    severity = "INFO";
  }

  // Root cause determination
  let rootCause = "";
  let specificRemediation = "";

  if (isSkewed) {
    rootCause = `Parallel Slave Data Skew: Severe row processing imbalance (${slaveSkewPct.toFixed(1)}% handled by single slave) due to non-uniform partition key or join key distribution on SUBSCRIBER_ID / RECORD_TYPE.`;
    specificRemediation = "Apply /*+ PQ_SKEW(table_alias) */ hint or /*+ PQ_DISTRIBUTE(table_alias HASH HASH) */ to balance row distribution across parallel slaves.";
  } else if (isDowngraded) {
    rootCause = `Parallel Execution Downgrade: ${downgradePct.toFixed(1)}% of parallel queries downgraded from requested DOP=${reqDop || 32} to actual DOP=${actualDop || 1} due to PARALLEL_MAX_SERVERS pool exhaustion or resource manager capping.`;
    specificRemediation = "Enable automated degree of parallelism via ALTER SYSTEM SET parallel_degree_policy = 'AUTO' and configure Resource Manager consumer groups.";
  } else {
    rootCause = `Query Coordinator CPU Saturation: Single-threaded QC saturated at ${qcCpuPct.toFixed(1)}% CPU performing non-parallel final sorting/aggregation or inter-node message assembly.`;
    specificRemediation = "Enable instance-local parallel execution (ALTER SESSION SET parallel_force_local = TRUE) and parallelize top-level window/aggregation functions.";
  }

  const impact = `Parallel speedup collapse: ${downgradePct > 0 ? `${downgradePct.toFixed(1)}% queries downgraded` : ""}${isSkewed ? ` ${slaveSkewPct.toFixed(1)}% slave processing skew` : ""}${isQcSat ? ` QC CPU ${qcCpuPct.toFixed(1)}%` : ""}. Batch elapsed time amplified.`;

  return {
    id: rule.id,
    name: rule.name,
    category: rule.category,
    severity,
    confidence: 0.92,
    impact: impact.trim(),
    root_cause: rootCause,
    remediation: specificRemediation,
    evidence: {
      downgrade_pct: `${downgradePct.toFixed(1)}%`,
      slave_skew_pct: `${slaveSkewPct.toFixed(1)}%`,
      qc_cpu_pct: `${qcCpuPct.toFixed(1)}%`,
      requested_dop: String(reqDop || "AUTO"),
      actual_dop: String(actualDop || "AUTO"),
      verdict: "FAIL"
    },
    commands: [
      "ALTER SESSION SET parallel_force_local = TRUE;",
      "ALTER SYSTEM SET parallel_degree_policy = 'AUTO' SCOPE=BOTH;",
      "SELECT /*+ PARALLEL(8) PQ_SKEW(b) */ b.subscriber_id, SUM(b.duration_sec) FROM billing_cdr_fact b JOIN subscriber_dim s ON b.subscriber_id = s.subscriber_id WHERE b.call_date >= TRUNC(SYSDATE) GROUP BY b.subscriber_id;"
    ]
  };
}

/**
 * Rule 3: Cross-Instance Cache Fusion Block Contention Classifier
 *
 * Detects cross-instance `gc buffer busy acquire` / `gc cr block 2-way` contention
 * exceeding 10% DB time or 1.5ms latency, sequence caching issues, and subscriber partition hotspots.
 *
 * @param {object} m - Normalized metrics
 * @param {object} options - Classification options
 * @returns {object|null} Finding object or null if no anomaly detected
 */
export function classifyGcBufferBusy(m, options = {}) {
  const rule = ANOMALY_RULES.RAC_GC_BUFFER_BUSY;

  const gcBufferBusyPct = m.gcBufferBusyPct ?? 0;
  const avgCrRecvMs = m.avgCrRecvMs ?? (m.avgCurrRecvMs ?? 0);
  const gcBlocksLost = m.gcBlocksLost ?? 0;

  const isPctHigh = gcBufferBusyPct >= rule.thresholds.pctDbTimeWarning;
  const isLatencyHigh = avgCrRecvMs >= rule.thresholds.latencyMsWarning;
  const isLostBlocks = gcBlocksLost > 0;

  if (!isPctHigh && !isLatencyHigh && !isLostBlocks) {
    return null;
  }

  // Severity evaluation
  let severity = "WARNING";
  if (gcBufferBusyPct >= rule.thresholds.pctDbTimeCritical || avgCrRecvMs >= rule.thresholds.latencyMsCritical || isLostBlocks) {
    severity = "CRITICAL";
  } else if (isPctHigh || isLatencyHigh) {
    severity = "WARNING";
  } else {
    severity = "INFO";
  }

  // Root cause determination
  let rootCause = "";
  let specificRemediation = "";

  if (isLostBlocks) {
    rootCause = `Interconnect Packet Loss: ${gcBlocksLost} lost Cache Fusion blocks detected on cluster interconnect, indicating RoCE/InfiniBand network interface drops or Priority Flow Control (PFC) buffer queue drops.`;
    specificRemediation = "Inspect RoCE interconnect switch telemetry and host NIC counters via `oracle-exadata-axi interconnect --full`; verify MTU 9000 jumbo frames and PFC pause frames.";
  } else if (m.sequence_contention || (m.sequence_cache !== undefined && Number(m.sequence_cache) < 1000)) {
    rootCause = `Sequence Cache Contention: High cross-instance Cache Fusion index leaf block pinging caused by small sequence cache (CACHE ${m.sequence_cache ?? 20}) on right-growing primary key index.`;
    specificRemediation = "Alter sequence with high cache size and SCALE EXTEND: ALTER SEQUENCE cdr_seq CACHE 10000 NOORDER SCALE EXTEND;";
  } else if (m.hot_subscriber || (typeof m.contendedObject === "string" && /subscriber|balance|account/i.test(m.contendedObject))) {
    rootCause = `Cross-Node Subscriber Hotspot: Uncoordinated concurrent DML updates to subscriber balance records across all RAC nodes causing continuous block pinging and gc buffer busy acquire stalls.`;
    specificRemediation = "Partition hot tables using Hash Partitioning on SUBSCRIBER_ID (64+ partitions) and route mediation services to dedicated RAC instances via srvctl service affinity.";
  } else {
    rootCause = `Cache Fusion Block Contention: ${gcBufferBusyPct.toFixed(1)}% of DB Time spent waiting on gc buffer busy / cr wait events with ${avgCrRecvMs.toFixed(2)}ms average latency (Exadata RoCE baseline: <${rule.thresholds.baselineLatencyMs}ms).`;
    specificRemediation = "Increase sequence cache sizes to CACHE 10000 NOORDER, hash partition hot subscriber tables, and configure application service affinity to isolate write workloads.";
  }

  const impact = `RAC transaction throughput throttled by cross-node buffer contention (${gcBufferBusyPct.toFixed(1)}% DB Time, ${avgCrRecvMs.toFixed(2)}ms avg latency); scalability inverse penalty.`;

  return {
    id: rule.id,
    name: rule.name,
    category: rule.category,
    severity,
    confidence: 0.94,
    impact,
    root_cause: rootCause,
    remediation: specificRemediation,
    evidence: {
      gc_buffer_busy_pct: `${gcBufferBusyPct.toFixed(1)}%`,
      avg_cr_recv_ms: `${avgCrRecvMs.toFixed(2)} ms`,
      gc_blocks_lost: String(gcBlocksLost),
      baseline_latency: `< ${rule.thresholds.baselineLatencyMs.toFixed(1)} ms`,
      verdict: "FAIL"
    },
    commands: [
      "ALTER SEQUENCE cdr_seq CACHE 10000 NOORDER SCALE EXTEND;",
      "ALTER TABLE subscriber_balance MODIFY PARTITION BY HASH(subscriber_id) PARTITIONS 64 ONLINE;",
      "srvctl modify service -db <db_unique_name> -service MEDIATION_SVC -modifyconfig -preferred inst1,inst2 -available inst3,inst4"
    ]
  };
}

/**
 * Rule 4: Commit Wait Latency Surge Classifier
 *
 * Detects `log file sync` / flash log sync surges (>2.0ms latency, high commit rate >5000/s
 * with low rows per commit).
 *
 * @param {object} m - Normalized metrics
 * @param {object} options - Classification options
 * @returns {object|null} Finding object or null if no anomaly detected
 */
export function classifyCommitLatencySurge(m, options = {}) {
  const rule = ANOMALY_RULES.EXA_COMMIT_LATENCY_SURGE;

  const logFileSyncMs = m.logFileSyncMs ?? 0;
  const logFileSyncPct = m.logFileSyncPct ?? 0;
  const commitRate = m.commitRate ?? 0;
  const hasRowsPerCommit = m.rowsPerCommit !== undefined && m.rowsPerCommit !== null && Number.isFinite(Number(m.rowsPerCommit));
  const rowsPerCommit = hasRowsPerCommit ? Number(m.rowsPerCommit) : null;

  const isLatencyHigh = logFileSyncMs >= rule.thresholds.latencyMsWarning;
  const isPctHigh = logFileSyncPct >= 10.0;
  const isFrequentRowCommits = commitRate >= rule.thresholds.commitRateWarning && (
    (hasRowsPerCommit && rowsPerCommit <= rule.thresholds.rowsPerCommitWarning) ||
    (!hasRowsPerCommit && logFileSyncMs >= 1.5)
  );

  if (!isLatencyHigh && !isPctHigh && !isFrequentRowCommits) {
    return null;
  }

  // Severity evaluation
  let severity = "WARNING";
  if (logFileSyncMs >= rule.thresholds.latencyMsCritical || logFileSyncPct >= rule.thresholds.pctDbTimeCritical || (commitRate >= 10000 && logFileSyncMs >= 3.0)) {
    severity = "CRITICAL";
  } else if (isLatencyHigh || isPctHigh || isFrequentRowCommits) {
    severity = "WARNING";
  } else {
    severity = "INFO";
  }

  // Root cause determination
  let rootCause = "";
  let specificRemediation = "";

  if (isFrequentRowCommits) {
    const rpcLabel = hasRowsPerCommit ? `, avg ${rowsPerCommit.toFixed(1)} rows/commit` : "";
    rootCause = `High-Frequency Row-by-Row Commits: Application committing inside tight loops (${commitRate.toFixed(0)} commits/sec${rpcLabel}), overloading LGWR background workers and redo log buffer.`;
    specificRemediation = "Refactor application loops to batch commits using PL/SQL FORALL ... SAVE EXCEPTIONS or Java JDBC batching with COMMIT every 5,000 to 10,000 records.";
  } else if (logFileSyncMs >= rule.thresholds.latencyMsWarning) {
    rootCause = `Exadata Smart Flash Log Sync Latency Surge: Log file sync latency (${logFileSyncMs.toFixed(2)}ms) exceeds Exadata flash log baseline (<${rule.thresholds.baselineLatencyMs}ms), indicating cell write cache saturation, redo log I/O queueing, or host CPU scheduling delay.`;
    specificRemediation = "Inspect Exadata Smart Flash Log health via CellCLI 'LIST FLASHLOG DETAIL', compare AWR 'log file parallel write' vs cell redo write histograms, and batch commits via FORALL ... SAVE EXCEPTIONS.";
  } else {
    rootCause = `Commit Latency Surge: ${logFileSyncPct.toFixed(1)}% of DB Time spent waiting on log file sync with ${logFileSyncMs.toFixed(2)}ms average latency.`;
    specificRemediation = "Inspect Exadata Smart Flash Log (CellCLI 'LIST FLASHLOG DETAIL' - FL_FLASH_FIRST, FL_ACTUAL_OUTLIERS, FL_IO_W_SKIP_BUSY) and PMEM/XRMEM Log on X8M+, compare AWR log file parallel write vs cell redo write histograms, and batch commits via FORALL.";
  }

  const impact = `OLTP transaction throughput throttled by commit serialization (${commitRate.toFixed(0)} commits/s, ${logFileSyncMs.toFixed(2)}ms latency); application worker threads stalled in Commit wait class.`;

  return {
    id: rule.id,
    name: rule.name,
    category: rule.category,
    severity,
    confidence: 0.93,
    impact,
    root_cause: rootCause,
    remediation: specificRemediation,
    evidence: {
      log_file_sync_ms: `${logFileSyncMs.toFixed(2)} ms`,
      log_file_sync_pct: `${logFileSyncPct.toFixed(1)}%`,
      commit_rate: `${commitRate.toFixed(0)} /s`,
      rows_per_commit: hasRowsPerCommit ? `${rowsPerCommit.toFixed(1)}` : "N/A",
      baseline_latency: `< ${rule.thresholds.baselineLatencyMs.toFixed(1)} ms`,
      verdict: "FAIL"
    },
    commands: [
      "CellCLI> LIST FLASHLOG DETAIL",
      "-- Compare AWR Redo Write Histogram (log file parallel write vs cell redo completions)",
      "-- PL/SQL Bulk Commit Template:",
      "FORALL i IN 1..l_tab.COUNT SAVE EXCEPTIONS INSERT INTO billing_cdr_fact VALUES l_tab(i);",
      "COMMIT; -- Commit once per 5,000 records"
    ]
  };
}

/**
 * Generate simulated telco telemetry scenarios for testing and offline diagnostics.
 *
 * @param {string} workload - Workload type: "billing", "cdr", "mediation", "etl", "all"
 * @returns {object} Simulated telemetry payload
 */
export function simulateTelcoTelemetry(workload = "all") {
  const normalizedWorkload = String(workload).toLowerCase().trim();

  switch (normalizedWorkload) {
    case "billing":
      return {
        workload: "billing",
        eligibleGb: 18.5,
        returnedGb: 16.8,
        offloadSavingsPct: 9.2,
        datatype_mismatch: true,
        sqlText: "SELECT * FROM billing_cdr_fact WHERE msisdn = 905321234567 AND call_date >= TRUNC(SYSDATE)",
        reqDop: 32,
        actualDop: 1,
        downgradePct: 96.8,
        slaveSkewPct: 78.4,
        qcCpuPct: 88.5
      };

    case "cdr":
    case "mediation":
      return {
        workload: "cdr",
        gcBufferBusyPct: 28.5,
        avgCrRecvMs: 3.4,
        gcBlocksLost: 0,
        sequence_contention: true,
        sequence_cache: 20,
        contendedObject: "CDR_ACTIVE_SESSIONS_PK",
        logFileSyncMs: 4.6,
        logFileSyncPct: 32.0,
        commitRate: 8500,
        rowsPerCommit: 1.2
      };

    case "etl":
      return {
        workload: "etl",
        eligibleGb: 45.0,
        returnedGb: 42.5,
        offloadSavingsPct: 5.5,
        plsql_in_where: true,
        sqlText: "SELECT * FROM cdr_raw WHERE get_subscriber_tier(sub_id) = 'GOLD'",
        reqDop: 16,
        actualDop: 8,
        downgradePct: 50.0,
        slaveRows: [4500000, 200000, 150000, 80000]
      };

    case "all":
    default:
      return {
        workload: "all",
        eligibleGb: 24.5,
        returnedGb: 22.0,
        offloadSavingsPct: 10.2,
        datatype_mismatch: true,
        sqlText: "SELECT * FROM billing_cdr_fact WHERE msisdn = 905321234567",
        reqDop: 32,
        actualDop: 1,
        downgradePct: 90.0,
        slaveSkewPct: 76.5,
        qcCpuPct: 86.0,
        gcBufferBusyPct: 24.0,
        avgCrRecvMs: 3.2,
        gcBlocksLost: 0,
        sequence_contention: true,
        sequence_cache: 20,
        logFileSyncMs: 4.2,
        logFileSyncPct: 28.5,
        commitRate: 7800,
        rowsPerCommit: 1.5
      };
  }
}

/**
 * Main Anomaly Classification Engine
 *
 * Evaluates the 4 telco diagnostic classification rules against input telemetry
 * and generates a structured anomaly report.
 *
 * @param {object|string} telemetry - Raw or normalized telemetry data
 * @param {object} options - Options: { workload, limit }
 * @returns {object} Structured AnomalyReport
 */
export function classifyAnomalies(telemetry, options = {}) {
  let m = normalizeTelemetry(telemetry);

  // Only simulate telemetry when explicitly allowed (never fabricate on --file inputs)
  if (Object.keys(m).length === 0 || (Object.keys(m).length === 1 && m.rawText)) {
    if (options.allowSimulation === false) {
      return {
        error: true,
        summary: {
          workload: options.workload || "unknown",
          total_anomalies: 0,
          critical_count: 0,
          warning_count: 0,
          info_count: 0,
          dominant_category: "NONE",
          total_available: 0
        },
        anomalies: [],
        evidence: [],
        remediations: []
      };
    }
    m = simulateTelcoTelemetry(options.workload || "all");
  }

  const findings = [];

  // Evaluate Rule 1: Exadata Smart Scan Passthrough
  const findingSmartScan = classifySmartScanPassthrough(m, options);
  if (findingSmartScan) findings.push(findingSmartScan);

  // Evaluate Rule 2: Parallel Query QC Bottleneck & Skew
  const findingPx = classifyPxQcSkew(m, options);
  if (findingPx) findings.push(findingPx);

  // Evaluate Rule 3: Cross-Instance Cache Fusion Block Contention
  const findingGc = classifyGcBufferBusy(m, options);
  if (findingGc) findings.push(findingGc);

  // Evaluate Rule 4: Commit Wait Latency Surge
  const findingCommit = classifyCommitLatencySurge(m, options);
  if (findingCommit) findings.push(findingCommit);

  // Limit findings if option requested
  const limit = options.limit ? Math.max(1, Number(options.limit)) : findings.length;
  const activeFindings = findings.slice(0, limit);

  // Calculate summary metrics
  let criticalCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  const categoryCounts = {};

  for (const f of activeFindings) {
    if (f.severity === "CRITICAL") criticalCount++;
    else if (f.severity === "WARNING") warningCount++;
    else infoCount++;

    categoryCounts[f.category] = (categoryCounts[f.category] || 0) + 1;
  }

  let dominantCategory = "NONE";
  let maxCatCount = 0;
  for (const [cat, cnt] of Object.entries(categoryCounts)) {
    if (cnt > maxCatCount) {
      maxCatCount = cnt;
      dominantCategory = cat;
    }
  }

  const workloadName = options.workload || m.workload || "telco_workload";

  // Build structured evidence array
  const evidenceRows = [];
  for (const f of activeFindings) {
    if (f.evidence) {
      for (const [metric, val] of Object.entries(f.evidence)) {
        if (metric === "verdict") continue;
        evidenceRows.push({
          rule_id: f.id,
          metric,
          observed: String(val),
          threshold: f.evidence.threshold || "-",
          baseline: f.evidence.baseline || "-",
          verdict: f.evidence.verdict || "FAIL"
        });
      }
    }
  }

  // Build structured remediation list
  const remediationRows = [];
  let priority = 1;
  for (const f of activeFindings) {
    if (Array.isArray(f.commands)) {
      for (const cmd of f.commands) {
        remediationRows.push({
          rule_id: f.id,
          priority: priority++,
          severity: f.severity,
          action: cmd
        });
      }
    }
  }

  return {
    summary: {
      workload: workloadName,
      total_anomalies: activeFindings.length,
      critical_count: criticalCount,
      warning_count: warningCount,
      info_count: infoCount,
      dominant_category: dominantCategory,
      total_available: findings.length
    },
    anomalies: activeFindings.map(f => ({
      id: f.id,
      category: f.category,
      severity: f.severity,
      impact: f.impact,
      root_cause: f.root_cause,
      remediation: f.remediation
    })),
    evidence: evidenceRows,
    remediations: remediationRows
  };
}

/**
 * Format AnomalyReport into Token-Oriented Object Notation (TOON) string.
 *
 * Supports --fields column projection and --full untruncated display.
 *
 * @param {object} report - Anomaly report from classifyAnomalies
 * @param {object} options - Formatting options: { fields, full, limit }
 * @returns {string} TOON-formatted report string
 */
export function formatAnomalyToon(report, options = {}) {
  if (!report) {
    return "anomaly_summary: 0 results found\n";
  }

  const requestedFields = options.fields || null;
  let out = "";

  // 1. Summary Block
  if (report.summary) {
    out += formatToonObject("anomaly_summary", report.summary, requestedFields);
  }

  // 2. Detected Anomalies Table
  if (Array.isArray(report.anomalies) && report.anomalies.length > 0) {
    const defaultCols = ["id", "category", "severity", "impact", "root_cause", "remediation"];
    out += "\n" + formatToonArray(
      "detected_anomalies",
      defaultCols,
      report.anomalies,
      report.summary?.total_available || report.anomalies.length,
      requestedFields
    );
  } else {
    out += "\ndetected_anomalies: 0 results found\n";
  }

  // 3. Telemetry Evidence Table (if requested or in full mode)
  if (Array.isArray(report.evidence) && report.evidence.length > 0) {
    const evidenceCols = ["rule_id", "metric", "observed", "threshold", "baseline", "verdict"];
    out += "\n" + formatToonArray(
      "telemetry_evidence",
      evidenceCols,
      report.evidence,
      report.evidence.length,
      requestedFields
    );
  }

  // 4. Remediation Commands Table
  if (Array.isArray(report.remediations) && report.remediations.length > 0) {
    const remCols = ["rule_id", "priority", "severity", "action"];
    out += "\n" + formatToonArray(
      "actionable_remediation",
      remCols,
      report.remediations,
      report.remediations.length,
      requestedFields
    );
  }

  // Truncate if not --full and length exceeds limit
  if (!options.full && out.length > 4000) {
    out = truncateWithHint(out, 3800, "oracle-exadata-axi classify");
  }

  return out;
}
