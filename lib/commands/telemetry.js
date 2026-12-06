/**
 * Exadata, RAC, SQL, and Partitioning telemetry command handlers.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { redactSecrets, sanitizeSecretField } from "../client.js";
import { formatLiveToon, parseLiveSqlOutput } from "../live-toon.js";
import { analyzePlsqlSource, formatPlsqlAnalysisToon } from "../plsql-analyzer.js";
import { buildAsmDiskgroupsSql, buildFlashCachePinnedSql, buildLiveSql, buildXplanBindsSql, buildXplanHistorySql, buildXplanTextSql, LIVE_SQL_CATALOG } from "../sql-catalog.js";
import { formatHelp, formatToonArray, toonScalar, truncateWithHint, validateFields } from "../toon.js";

const PREVIEW_LIMIT = 1200;
const LIVE_RESULT_LIMIT = 2400;

export { LIVE_SQL_CATALOG };

export const PACK_LICENSED_COMMANDS = {
  ash: "Oracle Diagnostics Pack",
  sqlmon: "Oracle Tuning Pack"
};

function ensureFieldsValid(options, allowedColumns) {
  if (!options.fields) return allowedColumns;
  const check = validateFields(options.fields, allowedColumns);
  if (!check.ok) {
    process.stdout.write(`error: unknown field \`${check.invalid}\`\n${formatHelp([`valid fields: ${check.allowed.join(", ")}`])}`);
    process.exit(2);
  }
  return check.fields;
}

function renderTelemetryTable(name, columns, rows, totalCount = null, requestedFields = null) {
  if (requestedFields) {
    const check = validateFields(requestedFields, columns);
    if (!check.ok) {
      process.stdout.write(`error: unknown field \`${check.invalid}\`\n${formatHelp([`valid fields: ${check.allowed.join(", ")}`])}`);
      process.exit(2);
    }
  }
  return formatToonArray(name, columns, rows, totalCount, requestedFields);
}

function tryRunLiveTelemetry(cmdName, client, options, { exitAfter = true } = {}) {
  if (!client || !client.isLiveMode) return false;

  if (client.noDiagPack && PACK_LICENSED_COMMANDS[cmdName]) {
    process.stdout.write(`error: \`${cmdName}\` in --live mode requires ${PACK_LICENSED_COMMANDS[cmdName]} (blocked by --no-diag-pack)\n${formatHelp(["use non-pack live commands (triage, smartscan, interconnect, waits, partitioning, temp, xplan, spm) or omit --no-diag-pack if licensed"])}`);
    process.exit(1);
  }

  const built = buildLiveSql(cmdName, options);
  if (!built.ok) {
    process.stdout.write(`error: ${built.error}\n${formatHelp(built.help || [`Run \`oracle-exadata-axi ${cmdName} --help\` for usage`])}`);
    process.exit(2);
  }

  if (!client.isAvailable) {
    process.stdout.write(`error: live mode requires SQLcl or SQL*Plus on PATH\n${formatHelp(["install SQLcl 25.2+ or omit `--live` for offline demo mode"])}`);
    process.exit(1);
  }

  const res = cmdName === "xplan"
    ? client.runSql(built.sql, cmdName)
    : client.runPipeQuery(built.sql, cmdName);
  if (!res.ok) {
    const reason = redactSecrets(String(res.error || "execution failed").split("\n")[0]);
    process.stdout.write(`error: live execution failed for \`${cmdName}\`: ${reason}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor` or omit `--live` for offline demo mode"])}`);
    process.exit(1);
  }

  if (cmdName !== "xplan" && options.fields) {
    const parsedLive = parseLiveSqlOutput(res.stdout, built.columns);
    const allowed = Object.keys(parsedLive.metrics).length > 0
      ? Object.keys(parsedLive.metrics)
      : (parsedLive.rows.length > 0 ? Object.keys(parsedLive.rows[0]) : built.columns);
    ensureFieldsValid(options, allowed);
  }

  const out = formatLiveToon(
    cmdName,
    { sql_query: `catalog:${cmdName}`, connection: client.connectStr, sql_client: client.sqlClient },
    res.stdout,
    { fields: options.fields, full: options.full, limit: LIVE_RESULT_LIMIT, columns: built.columns }
  );

  process.stdout.write(out);
  if (exitAfter) process.exit(0);
  return true;
}

export function handleTriage(client, options) {
  tryRunLiveTelemetry("triage", client, options);
  ensureFieldsValid(options, ["inst_id", "cpu_pct", "active_sessions", "top_wait", "blockers"]);
  const limit = parseInt(options.limit || "5", 10);
  const rows = [
    { inst_id: "1", cpu_pct: "42%", active_sessions: "18", top_wait: "cell smart table scan", blockers: "0" },
    { inst_id: "2", cpu_pct: "38%", active_sessions: "14", top_wait: "cell smart table scan", blockers: "0" },
    { inst_id: "3", cpu_pct: "65%", active_sessions: "28", top_wait: "PX Deq Credit: send blkd", blockers: "1" },
    { inst_id: "4", cpu_pct: "40%", active_sessions: "15", top_wait: "cell smart table scan", blockers: "0" }
  ].slice(0, limit);

  let out = `triage_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_active_sessions: 75\n`;
  out += `  cross_node_blockers: 1 (Instance 3, SID 482)\n`;
  out += `  top_cluster_wait: cell smart table scan (68% DB Time)\n\n`;

  out += renderTelemetryTable("instances", ["inst_id", "cpu_pct", "active_sessions", "top_wait", "blockers"], rows, null, options.fields);
  out += `\nhelp[2]:\n`;
  out += `  Run \`oracle-exadata-axi parallel\` to investigate Parallel Query (PX) skew on Instance 3\n`;
  out += `  Run \`oracle-exadata-axi antipatterns\` to check for non-offloaded queries\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleSmartScan(client, options) {
  tryRunLiveTelemetry("smartscan", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { sql_id: "8c7f9x2k1m4n9", eligible_gb: "450.2", returned_gb: "12.4", offload_pct: "97.2%", passthrough_reason: "NONE" },
    { sql_id: "1v4b7n9m2k8x3", eligible_gb: "320.0", returned_gb: "8.1", offload_pct: "97.5%", passthrough_reason: "NONE" },
    { sql_id: "4m9k2x7f8c1v3", eligible_gb: "180.5", returned_gb: "178.2", offload_pct: "1.3%", passthrough_reason: "PLSQL_FUNCTION_IN_WHERE" },
    { sql_id: "7x2k9m4n8c1v5", eligible_gb: "140.0", returned_gb: "138.5", offload_pct: "1.1%", passthrough_reason: "SERIAL_DIRECT_READ_DISABLED" }
  ].slice(0, limit);

  let out = `smartscan_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  cluster_eligible_scan_gb: 1090.7\n`;
  out += `  cluster_returned_gb: 337.2\n`;
  out += `  overall_offload_efficiency: 69.1%\n`;
  out += `  non_offloaded_sql_count: 2 queries flagged\n\n`;

  out += renderTelemetryTable("smartscan_queries", ["sql_id", "eligible_gb", "returned_gb", "offload_pct", "passthrough_reason"], rows, null, options.fields);
  out += `\nhelp[2]:\n`;
  out += `  Run \`oracle-exadata-axi sqlmon --sql-id 4m9k2x7f8c1v3\` to inspect plan lines preventing offload\n`;
  out += `  Run \`oracle-exadata-axi antipatterns\` for full Telco anti-pattern diagnosis\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleStorageIndex(client, options) {
  tryRunLiveTelemetry("storage-index", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { cell_name: "cell01", scan_gb: "420.5", si_saved_gb: "385.2", si_efficiency: "91.6%", status: "OPTIMAL" },
    { cell_name: "cell02", scan_gb: "418.0", si_saved_gb: "380.0", si_efficiency: "90.9%", status: "OPTIMAL" },
    { cell_name: "cell03", scan_gb: "425.1", si_saved_gb: "392.4", si_efficiency: "92.3%", status: "OPTIMAL" }
  ].slice(0, limit);

  let out = `storage_index_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_scanned_gb: 1263.6\n`;
  out += `  total_si_saved_gb: 1157.6\n`;
  out += `  average_si_savings_pct: 91.6%\n\n`;

  out += renderTelemetryTable("storage_index_cells", ["cell_name", "scan_gb", "si_saved_gb", "si_efficiency", "status"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi smartscan\` to correlate SI savings with overall offload ratio\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleFlashCache(client, options) {
  if (tryRunLiveTelemetry("flash-cache", client, options, { exitAfter: false })) {
    if (!options.fields) {
      const pinSpec = buildFlashCachePinnedSql();
      const pinRes = client.runPipeQuery(pinSpec.sql, "flash-cache-pinned");
      if (pinRes.ok && pinRes.stdout) {
        const pinRows = pinRes.stdout
          .split(/\r?\n/)
          .map(l => l.trim())
          .filter(l => l.includes("|"))
          .map(l => l.split("|"))
          .filter(p => p.length === 4 && ["KEEP", "NONE"].includes(p[3].trim().toUpperCase()))
          .map(p => ({
            owner: p[0].trim(),
            segment_name: p[1].trim(),
            seg_type: p[2].trim(),
            cell_flash_cache: p[3].trim().toUpperCase()
          }));
        if (pinRows.length > 0) {
          process.stdout.write(formatToonArray("flash_cache_pinned", pinSpec.columns, pinRows));
        }
      }
    }
    process.exit(0);
  }
  let out = `flash_cache_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  flash_cache_read_hit_pct: 94.2%\n`;
  out += `  smart_flash_log_sync_wait_ms: 0.42ms (optimal < 1.0ms)\n`;
  out += `  flash_cache_keep_size_gb: 128.0\n`;
  out += `  write_back_flash_cache: enabled\n\n`;

  out += `help[1]:\n`;
  out += `  Run \`oracle-exadata-axi triage\` for real-time cluster session wait events\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleIorm(client, options) {
  if (tryRunLiveTelemetry("iorm", client, options, { exitAfter: false })) {
    process.stdout.write(formatHelp([
      "Note: GV$RSRC_PLAN / GV$RSRC_CONSUMER_GROUP shows intra-DB and CDB-PDB DBRM plans; inter-database IORM plans live on storage cells (`CellCLI> LIST IORMPLAN DETAIL`)"
    ]));
    process.exit(0);
  }
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { consumer_group: "ETL_BATCH", shares: "60", limit_pct: "80%", avg_wait_ms: "0.35", status: "OPTIMAL" },
    { consumer_group: "REPORTING_DWH", shares: "30", limit_pct: "60%", avg_wait_ms: "0.48", status: "OPTIMAL" },
    { consumer_group: "INTERACTIVE_MED", shares: "10", limit_pct: "40%", avg_wait_ms: "0.12", status: "LOW_LATENCY" }
  ].slice(0, limit);

  let out = `iorm_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  objective: AUTO (HIGH_THROUGHPUT)\n`;
  out += `  status: ACTIVE\n`;
  out += `  cells_configured: 14 cells\n\n`;

  out += renderTelemetryTable("iorm_consumer_groups", ["consumer_group", "shares", "limit_pct", "avg_wait_ms", "status"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi smartscan\` to inspect cell offload ratios\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleInterconnect(client, options) {
  tryRunLiveTelemetry("interconnect", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { inst_id: "1", iface: "re0", speed_gbps: "100", gc_cr_recv_ms: "0.26", gc_blocks_lost: "0" },
    { inst_id: "2", iface: "re0", speed_gbps: "100", gc_cr_recv_ms: "0.28", gc_blocks_lost: "0" },
    { inst_id: "3", iface: "re0", speed_gbps: "100", gc_cr_recv_ms: "0.31", gc_blocks_lost: "0" },
    { inst_id: "4", iface: "re0", speed_gbps: "100", gc_cr_recv_ms: "0.27", gc_blocks_lost: "0" }
  ].slice(0, limit);

  let out = `interconnect_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  protocol: RoCE (RDMA over Converged Ethernet)\n`;
  out += `  avg_gc_cr_receive_time: 0.28ms (optimal < 1.0ms)\n`;
  out += `  total_gc_blocks_lost: 0\n\n`;

  out += renderTelemetryTable("interconnect_nodes", ["inst_id", "iface", "speed_gbps", "gc_cr_recv_ms", "gc_blocks_lost"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi cache-fusion\` to check for hot block contention\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleCacheFusion(client, options) {
  tryRunLiveTelemetry("cache-fusion", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { owner: "TELCO", object_name: "CDR_ACTIVE_SESSIONS", object_type: "TABLE", gc_busy_waits: "420", avg_wait_ms: "1.2" },
    { owner: "TELCO", object_name: "SUBSCRIBER_BALANCE", object_type: "TABLE", gc_busy_waits: "185", avg_wait_ms: "0.9" }
  ].slice(0, limit);

  let out = `cache_fusion_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_gc_buffer_busy_waits: 605\n`;
  out += `  top_hot_object: TELCO.CDR_ACTIVE_SESSIONS\n\n`;

  out += renderTelemetryTable("hot_objects", ["owner", "object_name", "object_type", "gc_busy_waits", "avg_wait_ms"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi parallel\` to ensure batch jobs use instance affinity\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleParallel(client, options) {
  tryRunLiveTelemetry("parallel", client, options);
  const limit = parseInt(options.limit || "5", 10);
  const rows = [
    { sql_id: "9m4n8c1v7x2k3", qc_inst: "3", req_dop: "16", actual_dop: "16", server_skew: "inst1:4,inst2:4,inst3:4,inst4:4", status: "EXECUTING" },
    { sql_id: "2k8x3v4b7n9m1", qc_inst: "3", req_dop: "32", actual_dop: "8", server_skew: "inst3:8 (downgraded)", status: "DOWNGRADED_PGA_LIMIT" }
  ].slice(0, limit);

  let out = `parallel_query_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  active_qc_coordinators: 2\n`;
  out += `  total_active_px_slaves: 24\n`;
  out += `  downgraded_queries: 1 (SQL_ID: 2k8x3v4b7n9m1 - PGA limit reached)\n\n`;

  out += renderTelemetryTable("parallel_executions", ["sql_id", "qc_inst", "req_dop", "actual_dop", "server_skew", "status"], rows, null, options.fields);
  out += `\nhelp[2]:\n`;
  out += `  Run \`oracle-exadata-axi sqlmon --sql-id 2k8x3v4b7n9m1\` for parallel execution plan details\n`;
  out += `  Run \`oracle-exadata-axi temp\` to check temp tablespace allocation for PX slaves\n`;

  process.stdout.write(out);
  process.exit(0);
}

async function readBoundedSourceInput(displayPath, cwd, options) {
  const rawMax = options["max-mb"] ?? process.env.ORACLE_EXADATA_AXI_MAX_FILE_MB;
  const maxMb = rawMax && /^\d+$/.test(String(rawMax)) && Number(rawMax) > 0 ? Number(rawMax) : 50;
  const maxBytes = maxMb * 1024 * 1024;

  if (displayPath === "-") {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of process.stdin) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        const sizeMb = (totalBytes / (1024 * 1024)).toFixed(1);
        process.stdout.write(`error: stdin input exceeds size limit (${sizeMb} MB > ${maxMb} MB)\n${formatHelp(["pass `--max-mb <n>` to raise the limit"])}`);
        process.exit(1);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  const filePath = path.resolve(cwd, displayPath);
  if (!fs.existsSync(filePath)) {
    process.stdout.write(`error: file not found ${toonScalar(displayPath)}\n${formatHelp(["specify a valid .pkb, .pks, or .sql file path"])}`);
    process.exit(1);
  }
  const stat = fs.statSync(filePath);
  if (stat.size > maxBytes) {
    const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
    process.stdout.write(`error: file ${toonScalar(displayPath)} exceeds size limit (${sizeMb} MB > ${maxMb} MB)\n${formatHelp(["pass `--max-mb <n>` to raise the limit"])}`);
    process.exit(1);
  }
  return fs.readFileSync(filePath, "utf8");
}

export async function handleAntiPatterns(client, options) {
  if (options.file) {
    const text = await readBoundedSourceInput(options.file, client.cwd, options);
    const limit = options.limit ? parseInt(options.limit, 10) : undefined;
    const report = analyzePlsqlSource(text, { file: options.file, limit });
    const out = formatPlsqlAnalysisToon(report, { fields: options.fields });
    if (out && typeof out === "object" && out.error) {
      process.stdout.write(out.error);
      process.exit(2);
    }
    process.stdout.write(out);
    process.exit(0);
  }

  tryRunLiveTelemetry("antipatterns", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { sql_id: "5v8n2m9k1x4c7", issue_type: "MSISDN_DATATYPE_MISMATCH", impact: "Full Table Scan (VARCHAR2 converted to NUMBER)", detail: "WHERE MSISDN = 905321234567" },
    { sql_id: "4m9k2x7f8c1v3", issue_type: "NON_OFFLOADED_PLSQL", impact: "Smart Scan Disabled", detail: "WHERE TELCO_PKG.VALIDATE_SUBSCRIBER(MSISDN)=1" },
    { sql_id: "8c1v3m9k2x7f4", issue_type: "ROW_BY_ROW_CURSOR_LOOP", impact: "High Buffer Gets / Context Switches", detail: "2.4M iterations in mediation loop" }
  ].slice(0, limit);

  let out = `antipattern_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_flagged_queries: 3\n`;
  out += `  msisdn_type_mismatches: 1\n`;
  out += `  non_offloadable_predicates: 1\n`;
  out += `  row_by_row_loops: 1\n\n`;

  out += renderTelemetryTable("flagged_sql", ["sql_id", "issue_type", "impact", "detail"], rows, null, options.fields);
  out += `\nhelp[2]:\n`;
  out += `  Run \`oracle-exadata-axi sqlmon --sql-id 5v8n2m9k1x4c7\` to inspect execution plan\n`;
  out += `  Run \`oracle-exadata-axi partitioning --table CDR_DATA\` to check partition pruning\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handlePartitioning(client, options) {
  tryRunLiveTelemetry("partitioning", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { table_name: "TELCO_CDR_2026", partition_name: "P20260823", partition_position: "235", status: "VALID", pruning_efficiency: "100% (KEY-RANGE)" },
    { table_name: "TELCO_CDR_2026", partition_name: "P20260824", partition_position: "236", status: "VALID", pruning_efficiency: "100% (KEY-RANGE)" }
  ].slice(0, limit);

  let out = `partitioning_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  table: TELCO.TELCO_CDR_2026\n`;
  out += `  partition_type: RANGE-INTERVAL (DAILY)\n`;
  out += `  unusable_indexes: 0\n`;
  out += `  partition_pruning: optimal\n\n`;

  out += renderTelemetryTable("partitions", ["table_name", "partition_name", "partition_position", "status", "pruning_efficiency"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi stats --table TELCO_CDR_2026\` to check incremental statistics synopses\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleTemp(client, options) {
  tryRunLiveTelemetry("temp", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { sid_serial: "482,19201", inst_id: "3", username: "ETL_USER", sql_id: "9m4n8c1v7x2k3", temp_mb: "14250", tablespace: "TEMP" },
    { sid_serial: "125,48201", inst_id: "1", username: "REPORT_USER", sql_id: "1v4b7n9m2k8x3", temp_mb: "4800", tablespace: "TEMP" }
  ].slice(0, limit);

  let out = `temp_space_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_temp_allocated_mb: 65536\n`;
  out += `  current_temp_used_mb: 19050 (29.1%)\n`;
  out += `  active_spilling_sessions: 2\n`;
  out += `  undo_retention_sec: 14400 (4 hours)\n\n`;

  out += renderTelemetryTable("temp_consumers", ["sid_serial", "inst_id", "username", "sql_id", "temp_mb", "tablespace"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi sqlmon --sql-id 9m4n8c1v7x2k3\` to inspect hash join spill lines\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleStats(client, options) {
  tryRunLiveTelemetry("stats", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { table_name: "TELCO_CDR_2026", incremental_pref: "TRUE", synopses_count: "236", stale_partitions: "0", status: "OPTIMAL" },
    { table_name: "SUBSCRIBER_PROFILES", incremental_pref: "FALSE", synopses_count: "N/A", stale_partitions: "0", status: "FRESH" }
  ].slice(0, limit);

  let out = `stats_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  incremental_stats_configured: YES\n`;
  out += `  high_churn_tables_audited: 2\n`;
  out += `  stale_partitions: 0\n\n`;

  out += renderTelemetryTable("statistics_health", ["table_name", "incremental_pref", "synopses_count", "stale_partitions", "status"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi antipatterns\` to check for optimizer plan skew\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleHcc(client, options) {
  tryRunLiveTelemetry("hcc", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { table_name: "TELCO_CDR_2025", partition: "P202512", current_compression: "BASIC", candidate_compression: "QUERY HIGH", estimated_savings_pct: "78%" },
    { table_name: "TELCO_CDR_2024", partition: "P202412", current_compression: "NONE", candidate_compression: "ARCHIVE HIGH", estimated_savings_pct: "91%" }
  ].slice(0, limit);

  let out = `hcc_compression_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  candidate_partitions: 2\n`;
  out += `  potential_storage_savings_tb: 4.8 TB\n\n`;

  out += renderTelemetryTable("hcc_candidates", ["table_name", "partition", "current_compression", "candidate_compression", "estimated_savings_pct"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi smartscan\` to observe decompression offload during scans\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleTopSql(client, options) {
  tryRunLiveTelemetry("top-sql", client, options);
  const limit = parseInt(options.limit || "5", 10);
  const rows = [
    { sql_id: "8c7f9x2k1m4n9", executions: "450", elapsed_sec: "124.5", cpu_sec: "42.1", buffer_gets: "12800", offload_pct: "97.2%" },
    { sql_id: "1v4b7n9m2k8x3", executions: "120", elapsed_sec: "98.2", cpu_sec: "31.0", buffer_gets: "9400", offload_pct: "97.5%" },
    { sql_id: "5v8n2m9k1x4c7", executions: "18000", elapsed_sec: "840.1", cpu_sec: "780.4", buffer_gets: "4820000", offload_pct: "0.0%" }
  ].slice(0, limit);

  let out = `top_sql_summary:\n  data_source: demo\n\n`;
  out += renderTelemetryTable("top_sql", ["sql_id", "executions", "elapsed_sec", "cpu_sec", "buffer_gets", "offload_pct"], rows, null, options.fields);
  out += `\nhelp[2]:\n`;
  out += `  Run \`oracle-exadata-axi sqlmon --sql-id 8c7f9x2k1m4n9\` for Real-Time SQL Monitoring\n`;
  out += `  Run \`oracle-exadata-axi spm --sql-id 5v8n2m9k1x4c7\` to check SQL Plan Management baselines\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleSqlMon(client, options) {
  tryRunLiveTelemetry("sqlmon", client, options);
  const sqlId = options["sql-id"] || "8c7f9x2k1m4n9";
  let planReport = `SQL_ID: ${sqlId} | Status: DONE (ALL ROWS) | Duration: 12.4s | DOP: 16 | Offload: 97.2%\n`;
  planReport += `Plan Lines:\n`;
  planReport += `  0: SELECT STATEMENT (Estimated Rows: 14M, Actual Rows: 14.2M)\n`;
  planReport += `  1:   HASH GROUP BY (Memory: 128MB, Elapsed: 2.1s)\n`;
  planReport += `  2:     PX COORDINATOR (Elapsed: 0.1s)\n`;
  planReport += `  3:       PX SEND QC (RANDOM) (Elapsed: 0.2s)\n`;
  planReport += `  4:         HASH JOIN (Memory: 450MB, Temp Spill: 0MB)\n`;
  planReport += `  5:           TABLE ACCESS STORAGE FULL SUBSCRIBER_PROFILES (Cell Offload: 96.8%)\n`;
  planReport += `  6:           TABLE ACCESS STORAGE FULL TELCO_CDR_2026 (Cell Offload: 97.5%)\n`;

  if (options.full) {
    process.stdout.write(`sql_monitor_report:\n  data_source: demo\n${planReport}\n`);
  } else {
    const preview = truncateWithHint(planReport, PREVIEW_LIMIT, `oracle-exadata-axi sqlmon --sql-id ${sqlId}`);
    process.stdout.write(`sql_monitor_report:\n  data_source: demo\n${preview}\n`);
  }
  process.exit(0);
}

export function handleXplan(client, options) {
  if (client && client.isLiveMode) {
    if (options.history && client.noDiagPack) {
      process.stdout.write(`error: \`xplan --history\` in --live mode requires Oracle Diagnostics Pack (blocked by --no-diag-pack)\n${formatHelp(["omit --history to pull base DBMS_XPLAN.DISPLAY_CURSOR and --binds without Diagnostics Pack"])}`);
      process.exit(1);
    }

    const built = buildLiveSql("xplan", options);
    if (!built.ok) {
      process.stdout.write(`error: ${built.error}\n${formatHelp(built.help || ["Run `oracle-exadata-axi xplan --help` for usage"])}`);
      process.exit(2);
    }

    if (!client.isAvailable) {
      process.stdout.write(`error: live mode requires SQLcl or SQL*Plus on PATH\n${formatHelp(["install SQLcl 25.2+ or omit `--live` for offline demo mode"])}`);
      process.exit(1);
    }

    const planRes = client.runSql(built.sql, "xplan");
    if (!planRes.ok) {
      const reason = redactSecrets(String(planRes.error || "execution failed").split("\n")[0]);
      process.stdout.write(`error: live execution failed for \`xplan\`: ${reason}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor` or omit `--live` for offline demo mode"])}`);
      process.exit(1);
    }

    let out = formatLiveToon(
      "xplan",
      { sql_query: "catalog:xplan", connection: client.connectStr, sql_client: client.sqlClient },
      planRes.stdout,
      { full: options.full, limit: LIVE_RESULT_LIMIT }
    );

    const sqlId = String(options["sql-id"]).trim();

    if (options.text) {
      const textSpec = buildXplanTextSql(sqlId);
      if (textSpec.ok) {
        const textRes = client.runPipeQuery(textSpec.sql, "xplan-text");
        if (textRes.ok && textRes.stdout) {
          const parts = (textRes.stdout.split(/\r?\n/)[0] || "").split("|");
          const snippet = redactSecrets(parts.slice(1).join("|").trim());
          if (snippet) out += `sql_text: ${toonScalar(snippet)}\n`;
        }
      }
    }

    if (options.binds) {
      const bindsSpec = buildXplanBindsSql(sqlId);
      if (bindsSpec.ok) {
        const bindsRes = client.runPipeQuery(bindsSpec.sql, "xplan-binds");
        if (bindsRes.ok) {
          const parsedBinds = parseLiveSqlOutput(bindsRes.stdout, bindsSpec.columns);
          const rows = parsedBinds.rows.map(r => ({
            ...r,
            value_string: /(password|pwd|secret|token|key|auth|credential)/i.test(String(r.name || ""))
              ? "<redacted>"
              : sanitizeSecretField("value_string", r.value_string)
          }));
          out += formatToonArray("sql_binds", bindsSpec.columns, rows);
        }
      }
    }

    if (options.history) {
      const histSpec = buildXplanHistorySql(sqlId);
      if (histSpec.ok) {
        const histRes = client.runPipeQuery(histSpec.sql, "xplan-history");
        if (histRes.ok) {
          const parsedHist = parseLiveSqlOutput(histRes.stdout, histSpec.columns);
          out += formatToonArray("plan_history", histSpec.columns, parsedHist.rows);
        }
      }
    }

    out += formatHelp([
      "Note: DBMS_XPLAN.DISPLAY_CURSOR inspects the connected RAC instance's cursor cache; pass `--history` for cluster-wide AWR plan history"
    ]);
    process.stdout.write(out);
    process.exit(0);
  }

  const fmtKey = String(options.format || "allstats").toLowerCase();
  if (!["basic", "typical", "allstats", "outline"].includes(fmtKey)) {
    process.stdout.write(`error: invalid --format \`${options.format}\` for \`xplan\`\n${formatHelp(["valid formats: basic, typical, allstats, outline"])}`);
    process.exit(2);
  }

  const sqlId = options["sql-id"] || "8c7f9x2k1m4n9";
  const child = options.child ?? "0";
  const report = [
    `SQL_ID  ${sqlId}, child number ${child} (format: ${fmtKey})`,
    `--------------------------------------------------------------------------------`,
    `| Id  | Operation                    | Name           | Rows  | Bytes | Cost |`,
    `--------------------------------------------------------------------------------`,
    `|   0 | SELECT STATEMENT             |                |       |       | 4820 |`,
    `|   1 |  HASH GROUP BY               |                | 12400 |  682K | 4820 |`,
    `|   2 |   PX COORDINATOR             |                |       |       |      |`,
    `|   3 |    PX SEND QC (RANDOM)       | :TQ10000       | 12400 |  682K | 4820 |`,
    `|   4 |     PARTITION RANGE SINGLE   |                |  1.4M |   77M | 4820 |`,
    `|*  5 |      TABLE ACCESS STORAGE FULL| TELCO_CDR_2026 |  1.4M |   77M | 4820 |`,
    `--------------------------------------------------------------------------------`,
    `Predicate Information (identified by operation id):`,
    `   5 - storage("CALL_DATE">=TIMESTAMP' 2026-12-01 00:00:00')`
  ].join("\n");

  const body = options.full
    ? report
    : truncateWithHint(report, PREVIEW_LIMIT, `oracle-exadata-axi xplan --sql-id ${sqlId}`);

  const parts = [
    "xplan:",
    "  data_source: demo",
    `  sql_id: ${sqlId}`,
    `  child: ${child}`,
    `  format: ${fmtKey}`,
    body
  ];

  if (options.text) {
    parts.push(`sql_text: "SELECT /*+ PARALLEL(8) */ subscriber_id, SUM(duration_sec) FROM telco.telco_cdr_2026 WHERE call_date >= :b1 AND msisdn = :b2 GROUP BY subscriber_id"`);
  }

  if (options.binds) {
    parts.push(formatToonArray("sql_binds", ["inst_id", "child_number", "name", "position", "datatype_string", "was_captured", "value_string", "last_captured"], [
      { inst_id: "1", child_number: child, name: ":B1", position: "1", datatype_string: "TIMESTAMP", was_captured: "YES", value_string: "2026-12-01 00:00:00", last_captured: "2026-12-06 02:10" },
      { inst_id: "1", child_number: child, name: ":B2", position: "2", datatype_string: "NUMBER", was_captured: "YES", value_string: "905321234567", last_captured: "2026-12-06 02:10" }
    ]).trimEnd());
  }

  if (options.history) {
    parts.push(formatToonArray("plan_history", ["plan_hash_value", "executions", "avg_elapsed_ms", "avg_cpu_ms", "avg_gets", "avg_offload_pct", "first_seen", "last_seen"], [
      { plan_hash_value: "104928192", executions: "420", avg_elapsed_ms: "285.4", avg_cpu_ms: "94.2", avg_gets: "12800", avg_offload_pct: "97.2", first_seen: "2026-12-01 00:00", last_seen: "2026-12-05 23:00" },
      { plan_hash_value: "392019281", executions: "18", avg_elapsed_ms: "4820.1", avg_cpu_ms: "4120.5", avg_gets: "4820000", avg_offload_pct: "0.0", first_seen: "2026-12-06 01:00", last_seen: "2026-12-06 02:00" }
    ]).trimEnd());
  }

  parts.push(formatHelp([
    `Run \`oracle-exadata-axi xplan --sql-id ${sqlId} --live\` for live DBMS_XPLAN.DISPLAY_CURSOR (connected RAC instance cursor cache)`,
    `Run \`oracle-exadata-axi spm --sql-id ${sqlId}\` to check SQL Plan Management baselines`
  ]).trimEnd());

  process.stdout.write(`${parts.join("\n")}\n`);
  process.exit(0);
}

export function handleAsh(client, options) {
  tryRunLiveTelemetry("ash", client, options);
  const minutes = options.minutes || "30";
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { wait_class: "User I/O", event: "cell smart table scan", active_sessions: "14.2", pct_db_time: "68%" },
    { wait_class: "Cluster", event: "gc cr block 2-way", active_sessions: "2.1", pct_db_time: "10%" },
    { wait_class: "CPU", event: "ON CPU", active_sessions: "3.4", pct_db_time: "16%" },
    { wait_class: "Other", event: "PX Deq Credit: send blkd", active_sessions: "1.2", pct_db_time: "6%" }
  ].slice(0, limit);

  let out = `ash_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  time_window_minutes: ${minutes}\n`;
  out += `  avg_active_sessions (AAS): 20.9\n\n`;

  out += renderTelemetryTable("ash_wait_events", ["wait_class", "event", "active_sessions", "pct_db_time"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi smartscan\` to optimize top User I/O wait events\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleSpm(client, options) {
  tryRunLiveTelemetry("spm", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { sql_id: "5v8n2m9k1x4c7", plan_hash_value: "392019281", baseline_name: "SQL_PLAN_5v8n2m9", enabled: "YES", accepted: "YES", status: "VERIFIED" },
    { sql_id: "8c7f9x2k1m4n9", plan_hash_value: "104928192", baseline_name: "SQL_PLAN_8c7f9x2", enabled: "YES", accepted: "YES", status: "OPTIMAL_OFFLOAD" }
  ].slice(0, limit);

  let out = `spm_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  verified_baselines: 2\n`;
  out += `  unaccepted_regressions: 0\n\n`;

  out += renderTelemetryTable("sql_plan_baselines", ["sql_id", "plan_hash_value", "baseline_name", "enabled", "accepted", "status"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi top-sql\` to check runtime performance of baseline queries\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleWaits(client, options) {
  tryRunLiveTelemetry("waits", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { event: "cell smart table scan", wait_class: "User I/O", total_waits: "482010", time_waited_s: "8420.2", avg_wait_ms: "17.4" },
    { event: "gc cr block 2-way", wait_class: "Cluster", total_waits: "94200", time_waited_s: "1240.5", avg_wait_ms: "0.28" },
    { event: "log file sync", wait_class: "Commit", total_waits: "18420", time_waited_s: "420.1", avg_wait_ms: "0.42" },
    { event: "PX Deq Credit: send blkd", wait_class: "Other", total_waits: "42010", time_waited_s: "890.3", avg_wait_ms: "2.1" }
  ].slice(0, limit);

  let out = `wait_event_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_db_time_sec: 14200.5\n`;
  out += `  db_cpu_ratio: 62.4%\n`;
  out += `  top_wait_category: User I/O (cell smart scan)\n\n`;

  out += renderTelemetryTable("wait_events", ["event", "wait_class", "total_waits", "time_waited_s", "avg_wait_ms"], rows, null, options.fields);
  out += `\nhelp[2]:\n`;
  out += `  Run \`oracle-exadata-axi smartscan\` to investigate cell offload ratios\n`;
  out += `  Run \`oracle-exadata-axi triage\` to check active session blockers\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleTablespace(client, options) {
  if (tryRunLiveTelemetry("tablespace", client, options, { exitAfter: false })) {
    if (!options.fields) {
      const asmSpec = buildAsmDiskgroupsSql();
      const asmRes = client.runPipeQuery(asmSpec.sql, "tablespace-asm");
      if (asmRes.ok && asmRes.stdout) {
        const asmRows = asmRes.stdout
          .split(/\r?\n/)
          .map(l => l.trim())
          .filter(l => l.includes("|"))
          .map(l => l.split("|"))
          .filter(p => p.length === 8 && /^(EXTERN|NORMAL|HIGH|FLEX|EXTEND)$/i.test(p[1].trim()))
          .map(p => Object.fromEntries(asmSpec.columns.map((c, idx) => [c, p[idx].trim()])));
        if (asmRows.length > 0) {
          process.stdout.write(formatToonArray("asm_diskgroups", asmSpec.columns, asmRows));
        }
      }
    }
    process.exit(0);
  }
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { tablespace_name: "CDR_DATA_2026", used_gb: "14200.0", total_gb: "18000.0", pct_used: "78.9%", status: "ONLINE" },
    { tablespace_name: "SUBSCRIBER_DATA", used_gb: "8400.0", total_gb: "10000.0", pct_used: "84.0%", status: "ONLINE" },
    { tablespace_name: "TEMP", used_gb: "18.6", total_gb: "64.0", pct_used: "29.1%", status: "ONLINE" },
    { tablespace_name: "UNDOTBS1", used_gb: "42.1", total_gb: "128.0", pct_used: "32.9%", status: "ONLINE" }
  ].slice(0, limit);

  let out = `tablespace_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  total_allocated_gb: 48200.0\n`;
  out += `  total_used_gb: 36800.0 (76.3%)\n`;
  out += `  asm_free_headroom_tb: 28.4 TB\n\n`;

  out += renderTelemetryTable("tablespaces", ["tablespace_name", "used_gb", "total_gb", "pct_used", "status"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi temp\` to inspect temp sort spills during batch joins\n`;

  process.stdout.write(out);
  process.exit(0);
}

export function handleActivity(client, options) {
  tryRunLiveTelemetry("activity", client, options);
  const limit = parseInt(options.limit || "10", 10);
  const rows = [
    { sid: "482", inst_id: "3", user: "ETL_USER", sql_id: "9m4n8c1v7x2k3", status: "ACTIVE", wait_event: "cell smart table scan", blockers: "0" },
    { sid: "125", inst_id: "1", user: "APP_USER", sql_id: "5v8n2m9k1x4c7", status: "ACTIVE", wait_event: "ON CPU", blockers: "0" }
  ].slice(0, limit);

  let out = `activity_summary:\n`;
  out += `  data_source: demo\n`;
  out += `  active_sessions: 2\n`;
  out += `  blocking_chains: 0\n\n`;

  out += renderTelemetryTable("sessions", ["sid", "inst_id", "user", "sql_id", "status", "wait_event", "blockers"], rows, null, options.fields);
  out += `\nhelp[1]:\n`;
  out += `  Run \`oracle-exadata-axi triage\` for complete multi-instance health triage\n`;

  process.stdout.write(out);
  process.exit(0);
}
