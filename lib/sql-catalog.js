/**
 * Self-contained read-only SQL catalog and parameter-validated query builders
 * for live on-premise Oracle Exadata 19c/23ai RAC SQL and cluster tuning.
 */

export function validateSqlId(val) {
  const s = String(val ?? "").trim();
  return /^[A-Za-z0-9]{13}$/.test(s) ? { ok: true, value: s } : { ok: false, error: `invalid --sql-id \`${s}\` (expected 13 alphanumeric characters)` };
}

export function validateOracleIdent(val, flagName = "identifier") {
  const s = String(val ?? "").trim().toUpperCase();
  return /^[A-Za-z][A-Za-z0-9_$#]{0,127}$/.test(s)
    ? { ok: true, value: s }
    : { ok: false, error: `invalid ${flagName} \`${val}\` (must start with a letter and contain only A-Z, 0-9, _, $, #)` };
}

export function validateNonNegInt(val, flagName = "--child") {
  const s = String(val ?? "").trim();
  if (!/^\d+$/.test(s)) {
    return { ok: false, error: `invalid ${flagName} \`${val}\` (expected non-negative integer)` };
  }
  return { ok: true, value: Number(s) };
}

export function validateLineRange(val) {
  const s = String(val ?? "").trim();
  const m = s.match(/^(\d+):(\d+)$/);
  if (!m) {
    return { ok: false, error: `invalid --lines \`${val}\` (expected <start>:<end>, e.g. 1:200)` };
  }
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (start < 1 || end < start) {
    return { ok: false, error: `invalid --lines \`${val}\` (expected 1 <= start <= end)` };
  }
  return { ok: true, start, end };
}

export const PLSQL_TYPE_MAP = {
  all: null,
  package: "PACKAGE",
  "package-body": "PACKAGE BODY",
  procedure: "PROCEDURE",
  function: "FUNCTION",
  trigger: "TRIGGER",
  type: "TYPE",
  "type-body": "TYPE BODY"
};

export function buildSourceSql(options = {}, viewName = "all_source") {
  if (!options.name) {
    return { ok: false, error: "--name is required for `source`", help: ["Run `oracle-exadata-axi source --name TELCO_PKG --schema TELCO --live`"] };
  }
  const nameCheck = validateOracleIdent(options.name, "--name");
  if (!nameCheck.ok) {
    return { ok: false, error: nameCheck.error, help: ["Pass a valid Oracle PL/SQL object name"] };
  }

  const view = viewName === "dba_source" ? "dba_source" : "all_source";
  const clauses = [`name = '${nameCheck.value}'`];

  if (options.schema) {
    const schemaCheck = validateOracleIdent(options.schema, "--schema");
    if (!schemaCheck.ok) {
      return { ok: false, error: schemaCheck.error, help: ["Pass a valid Oracle schema name"] };
    }
    clauses.push(`owner = '${schemaCheck.value}'`);
  }

  const typeKey = String(options.type || "all").toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PLSQL_TYPE_MAP, typeKey)) {
    return {
      ok: false,
      error: `invalid --type \`${options.type}\` for \`source\``,
      help: [`valid types: ${Object.keys(PLSQL_TYPE_MAP).join(", ")}`]
    };
  }
  const mappedType = PLSQL_TYPE_MAP[typeKey];
  if (mappedType) {
    clauses.push(`type = '${mappedType}'`);
  } else {
    clauses.push("type IN ('PACKAGE','PACKAGE BODY','PROCEDURE','FUNCTION','TRIGGER','TYPE','TYPE BODY')");
  }

  if (options.lines) {
    const rangeCheck = validateLineRange(options.lines);
    if (!rangeCheck.ok) {
      return { ok: false, error: rangeCheck.error, help: ["Pass a valid line range (e.g. --lines 1:200)"] };
    }
    clauses.push(`line BETWEEN ${rangeCheck.start} AND ${rangeCheck.end}`);
  }

  return {
    ok: true,
    name: nameCheck.value,
    typeKey,
    sql: `SELECT owner || '|' || type || '|' || line || '|' || RTRIM(text, CHR(10) || CHR(13))
FROM ${view}
WHERE ${clauses.join(" AND ")}
ORDER BY owner, CASE type WHEN 'PACKAGE' THEN 1 WHEN 'PACKAGE BODY' THEN 2 WHEN 'TYPE' THEN 3 WHEN 'TYPE BODY' THEN 4 ELSE 5 END, type, line`
  };
}

export function buildCompileErrorsSql(options = {}, viewName = "all_errors") {
  const nameCheck = validateOracleIdent(options.name, "--name");
  if (!nameCheck.ok) return nameCheck;
  const view = viewName === "dba_errors" ? "dba_errors" : "all_errors";
  const clauses = [`name = '${nameCheck.value}'`];
  if (options.schema) {
    const schemaCheck = validateOracleIdent(options.schema, "--schema");
    if (!schemaCheck.ok) return schemaCheck;
    clauses.push(`owner = '${schemaCheck.value}'`);
  }
  return {
    ok: true,
    columns: ["owner", "type", "line", "position", "text"],
    sql: `SELECT owner || '|' || type || '|' || line || '|' || position || '|' || REPLACE(REPLACE(text, CHR(10), ' '), CHR(13), ' ')
FROM ${view}
WHERE ${clauses.join(" AND ")}
ORDER BY owner, type, sequence
FETCH FIRST 30 ROWS ONLY`
  };
}

const ORDER_BY_MAP = {
  elapsed: "elapsed_time DESC",
  cpu: "cpu_time DESC",
  gets: "buffer_gets DESC",
  offload: "io_cell_offload_eligible_bytes DESC"
};

const ASH_DIM_MAP = {
  wait_class: "CASE WHEN session_state = 'ON CPU' THEN 'CPU' ELSE NVL(wait_class, 'Other') END",
  event: "CASE WHEN session_state = 'ON CPU' THEN 'ON CPU' ELSE NVL(event, 'ON CPU') END",
  sql_id: "NVL(sql_id, 'NONE')",
  module: "NVL(module, 'NONE')",
  inst_id: "TO_CHAR(inst_id)"
};

const XPLAN_FORMAT_MAP = {
  basic: "BASIC +PREDICATE",
  typical: "TYPICAL +ADAPTIVE +PREDICATE +PROJECTION +NOTE",
  allstats: "ALLSTATS LAST +COST +BYTES +ADAPTIVE +PREDICATE +OUTLINE +PEEKED_BINDS +NOTE",
  outline: "TYPICAL +PREDICATE +OUTLINE +ALIAS +NOTE"
};

function capLimit(rawLimit, defaultLimit = 20, maxLimit = 200) {
  if (rawLimit === undefined || rawLimit === null) return defaultLimit;
  const n = Number(rawLimit);
  if (!Number.isInteger(n) || n < 1) return defaultLimit;
  return Math.min(n, maxLimit);
}

function buildXplanSql(options = {}) {
  const sqlIdRaw = options["sql-id"];
  if (!sqlIdRaw) {
    return {
      ok: false,
      error: "--sql-id is required for `xplan --live`",
      help: ["Run `oracle-exadata-axi top-sql --live` to find a SQL_ID, then pass `--sql-id <13-char-id>`"]
    };
  }
  const idCheck = validateSqlId(sqlIdRaw);
  if (!idCheck.ok) {
    return { ok: false, error: idCheck.error, help: ["Provide a valid 13-character Oracle SQL_ID (e.g. 8c7f9x2k1m4n9)"] };
  }

  let childArg = "NULL";
  if (options.child !== undefined) {
    const childCheck = validateNonNegInt(options.child, "--child");
    if (!childCheck.ok) {
      return { ok: false, error: childCheck.error, help: ["Pass a non-negative child cursor number (e.g. --child 0)"] };
    }
    childArg = String(childCheck.value);
  }

  const fmtKey = String(options.format || "allstats").toLowerCase();
  const fmtSpec = XPLAN_FORMAT_MAP[fmtKey];
  if (!fmtSpec) {
    return { ok: false, error: `invalid --format \`${options.format}\` for \`xplan\``, help: [`valid formats: ${Object.keys(XPLAN_FORMAT_MAP).join(", ")}`] };
  }

  return {
    ok: true,
    sql: `SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY_CURSOR('${idCheck.value}', ${childArg}, '${fmtSpec}'))`
  };
}

function buildSqlMonSql(options = {}) {
  const limit = capLimit(options.limit, 20);
  let where = "";
  if (options["sql-id"]) {
    const idCheck = validateSqlId(options["sql-id"]);
    if (!idCheck.ok) return { ok: false, error: idCheck.error, help: ["Provide a valid 13-character Oracle SQL_ID"] };
    where = `\n  WHERE sql_id = '${idCheck.value}'`;
  }
  return {
    ok: true,
    sql: `SELECT agg.inst_id, agg.sql_id, agg.sql_exec_id, agg.status,
       agg.elapsed_sec, agg.cpu_sec, agg.px_servers,
       agg.eligible_gb, agg.returned_gb, agg.interconnect_gb, agg.offload_pct,
       ROUND(NVL(pm.temp_bytes, 0) / 1048576, 1) AS temp_mb,
       ROUND(NVL(pm.pga_bytes, 0) / 1048576, 1) AS pga_mb
FROM (
  SELECT sql_id, sql_exec_id, sql_exec_start,
         NVL(MIN(CASE WHEN px_server# IS NULL THEN inst_id END), MIN(inst_id)) AS inst_id,
         NVL(MAX(CASE WHEN px_server# IS NULL THEN status END), MAX(status)) AS status,
         ROUND(SUM(elapsed_time) / 1e6, 2) AS elapsed_sec,
         ROUND(SUM(cpu_time) / 1e6, 2) AS cpu_sec,
         MAX(NVL(px_servers_allocated, 0)) AS px_servers,
         ROUND(SUM(io_cell_offload_eligible_bytes) / 1073741824, 2) AS eligible_gb,
         ROUND(SUM(io_cell_offload_returned_bytes) / 1073741824, 2) AS returned_gb,
         ROUND(SUM(io_interconnect_bytes) / 1073741824, 2) AS interconnect_gb,
         ROUND((1 - SUM(io_cell_offload_returned_bytes) / NULLIF(GREATEST(SUM(io_cell_offload_eligible_bytes), SUM(NVL(io_cell_uncompressed_bytes, 0))), 0)) * 100, 1) AS offload_pct
  FROM gv$sql_monitor${where}
  GROUP BY sql_id, sql_exec_id, sql_exec_start
) agg
LEFT JOIN (
  SELECT sql_id, sql_exec_id, sql_exec_start,
         SUM(NVL(workarea_max_tempseg, 0)) AS temp_bytes,
         SUM(NVL(workarea_max_mem, 0)) AS pga_bytes
  FROM gv$sql_plan_monitor${where}
  GROUP BY sql_id, sql_exec_id, sql_exec_start
) pm ON pm.sql_id = agg.sql_id AND pm.sql_exec_id = agg.sql_exec_id AND pm.sql_exec_start = agg.sql_exec_start
ORDER BY agg.sql_exec_start DESC
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildAntiPatternsSql(options = {}) {
  const limit = capLimit(options.limit, 20);
  let schemaClause = "\n  AND s.parsing_schema_name NOT IN ('SYS', 'SYSTEM')";
  if (options.schema) {
    const sc = validateOracleIdent(options.schema, "--schema");
    if (!sc.ok) return { ok: false, error: sc.error, help: ["Pass a valid schema name (e.g. --schema TELCO)"] };
    schemaClause = `\n  AND s.parsing_schema_name = '${sc.value}'`;
  }
  return {
    ok: true,
    sql: `SELECT s.sql_id, s.parsing_schema_name AS parsing_schema,
       CASE
         WHEN EXISTS (
           SELECT 1 FROM gv$sql_plan p
           WHERE p.inst_id = s.inst_id AND p.sql_id = s.sql_id AND p.child_number = s.child_number
             AND (p.filter_predicates LIKE '%INTERNAL_FUNCTION%' OR p.access_predicates LIKE '%INTERNAL_FUNCTION%')
         ) THEN 'IMPLICIT_CONVERSION'
         WHEN s.io_cell_offload_eligible_bytes = 0 AND s.physical_read_bytes > 104857600 AND EXISTS (
           SELECT 1 FROM gv$sql_plan p
           WHERE p.inst_id = s.inst_id AND p.sql_id = s.sql_id AND p.child_number = s.child_number
             AND (
               (p.operation = 'TABLE ACCESS' AND p.options LIKE '%FULL%')
               OR (p.operation = 'INDEX' AND p.options LIKE '%FAST FULL SCAN%')
             )
         ) THEN 'OFFLOAD_BYPASSED'
         WHEN s.io_cell_offload_eligible_bytes > 1073741824 AND s.io_cell_offload_returned_bytes / NULLIF(GREATEST(s.io_cell_offload_eligible_bytes, NVL(s.io_cell_uncompressed_bytes, 0)), 0) > 0.75 THEN 'SMARTSCAN_PASSTHROUGH'
         WHEN s.executions > 1000 AND s.rows_processed / GREATEST(s.executions, 1) <= 2 AND s.buffer_gets > 100000 THEN 'ROW_BY_ROW_LOOP'
         ELSE 'HIGH_BUFFER_GETS'
       END AS issue_type,
       s.executions,
       ROUND(s.buffer_gets / GREATEST(s.executions, 1)) AS gets_per_exec,
       ROUND((1 - s.io_cell_offload_returned_bytes / NULLIF(GREATEST(s.io_cell_offload_eligible_bytes, NVL(s.io_cell_uncompressed_bytes, 0)), 0)) * 100, 1) AS offload_pct,
       SUBSTR(REPLACE(REPLACE(REPLACE(s.sql_text, CHR(10), ' '), CHR(13), ' '), '|', ' '), 1, 80) AS sql_snippet
FROM gv$sql s
WHERE (s.buffer_gets > 100000 OR s.physical_read_bytes > 104857600 OR s.io_cell_offload_eligible_bytes > 1073741824)${schemaClause}
ORDER BY s.buffer_gets DESC
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildTopSql(options = {}) {
  const limit = capLimit(options.limit, 20);
  const key = String(options["order-by"] || "elapsed").toLowerCase();
  const orderCol = ORDER_BY_MAP[key];
  if (!orderCol) {
    return { ok: false, error: `invalid --order-by \`${options["order-by"]}\``, help: [`valid values: ${Object.keys(ORDER_BY_MAP).join(", ")}`] };
  }
  return {
    ok: true,
    sql: `SELECT inst_id, sql_id, executions, ROUND(elapsed_time / 1e6, 2) AS elapsed_sec,
       ROUND(cpu_time / 1e6, 2) AS cpu_sec, buffer_gets,
       ROUND((1 - io_cell_offload_returned_bytes / NULLIF(GREATEST(io_cell_offload_eligible_bytes, NVL(io_cell_uncompressed_bytes, 0)), 0)) * 100, 1) AS offload_pct
FROM gv$sqlstats
ORDER BY ${orderCol}
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildAshSql(options = {}) {
  const limit = capLimit(options.limit, 25);
  const minutes = capLimit(options.minutes, 15, 1440);
  const dimKey = String(options.dimension || "wait_class").toLowerCase();
  const dimExpr = ASH_DIM_MAP[dimKey];
  if (!dimExpr) {
    return { ok: false, error: `invalid --dimension \`${options.dimension}\``, help: [`valid dimensions: ${Object.keys(ASH_DIM_MAP).join(", ")}`] };
  }
  let sqlFilter = "";
  if (options["sql-id"]) {
    const idCheck = validateSqlId(options["sql-id"]);
    if (!idCheck.ok) return { ok: false, error: idCheck.error, help: ["Provide a valid 13-character Oracle SQL_ID"] };
    sqlFilter = `\n  AND sql_id = '${idCheck.value}'`;
  }
  return {
    ok: true,
    sql: `SELECT inst_id, ${dimExpr} AS dimension_value, COUNT(*) AS sample_count
FROM gv$active_session_history
WHERE sample_time > SYSTIMESTAMP - NUMTODSINTERVAL(${minutes}, 'MINUTE')
  AND session_type = 'FOREGROUND'${sqlFilter}
GROUP BY inst_id, ${dimExpr}
ORDER BY sample_count DESC
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildSpmSql(options = {}) {
  const limit = capLimit(options.limit, 25);
  if (options["sql-id"]) {
    const idCheck = validateSqlId(options["sql-id"]);
    if (!idCheck.ok) return { ok: false, error: idCheck.error, help: ["Provide a valid 13-character Oracle SQL_ID"] };
    return {
      ok: true,
      sql: `SELECT DISTINCT b.sql_handle, b.plan_name, b.enabled, b.accepted, b.fixed,
       b.origin, b.reproduced,
       NVL(TO_CHAR(b.last_executed, 'YYYY-MM-DD HH24:MI'), 'NEVER') AS last_executed
FROM dba_sql_plan_baselines b
JOIN gv$sqlstats s ON b.signature IN (s.exact_matching_signature, s.force_matching_signature)
WHERE s.sql_id = '${idCheck.value}'
ORDER BY b.accepted DESC, b.enabled DESC
FETCH FIRST ${limit} ROWS ONLY`
    };
  }
  return {
    ok: true,
    sql: `SELECT sql_handle, plan_name, enabled, accepted, fixed,
       origin, reproduced,
       NVL(TO_CHAR(last_executed, 'YYYY-MM-DD HH24:MI'), 'NEVER') AS last_executed
FROM dba_sql_plan_baselines
ORDER BY created DESC
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildPartitioningSql(options = {}) {
  const limit = capLimit(options.limit, 25);
  const filters = ["pt.owner NOT IN ('SYS', 'SYSTEM')"];
  if (options.schema) {
    const sc = validateOracleIdent(options.schema, "--schema");
    if (!sc.ok) return { ok: false, error: sc.error, help: ["Pass a valid schema name"] };
    filters.push(`pt.owner = '${sc.value}'`);
  }
  if (options.table) {
    const tc = validateOracleIdent(options.table, "--table");
    if (!tc.ok) return { ok: false, error: tc.error, help: ["Pass a valid table name"] };
    filters.push(`pt.table_name = '${tc.value}'`);
  }
  return {
    ok: true,
    sql: `SELECT pt.owner, pt.table_name, pt.partitioning_type, pt.partition_count,
       NVL(u.unusable_count, 0) AS unusable_indexes
FROM dba_part_tables pt
LEFT JOIN (
  SELECT table_owner, table_name, COUNT(*) AS unusable_count
  FROM (
    SELECT table_owner, table_name
    FROM dba_indexes
    WHERE status = 'UNUSABLE'
    UNION ALL
    SELECT i.table_owner, i.table_name
    FROM dba_ind_partitions ip
    JOIN dba_indexes i ON ip.index_owner = i.owner AND ip.index_name = i.index_name
    WHERE ip.status = 'UNUSABLE'
    UNION ALL
    SELECT i.table_owner, i.table_name
    FROM dba_ind_subpartitions isp
    JOIN dba_indexes i ON isp.index_owner = i.owner AND isp.index_name = i.index_name
    WHERE isp.status = 'UNUSABLE'
  )
  GROUP BY table_owner, table_name
) u ON pt.owner = u.table_owner AND pt.table_name = u.table_name
WHERE ${filters.join(" AND ")}
ORDER BY unusable_indexes DESC, pt.partition_count DESC
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildStatsSql(options = {}) {
  const limit = capLimit(options.limit, 25);
  const filters = ["s.object_type = 'TABLE'", "s.owner NOT IN ('SYS', 'SYSTEM')"];
  if (options.schema) {
    const sc = validateOracleIdent(options.schema, "--schema");
    if (!sc.ok) return { ok: false, error: sc.error, help: ["Pass a valid schema name"] };
    filters.push(`s.owner = '${sc.value}'`);
  } else {
    filters.push("(s.stale_stats = 'YES' OR s.stale_stats IS NULL OR NVL(sp.stale_partitions, 0) > 0)");
  }
  if (options.table) {
    const tc = validateOracleIdent(options.table, "--table");
    if (!tc.ok) return { ok: false, error: tc.error, help: ["Pass a valid table name"] };
    filters.push(`s.table_name = '${tc.value}'`);
  }
  return {
    ok: true,
    sql: `SELECT s.owner, s.table_name, s.num_rows,
       NVL(s.stale_stats, 'MISSING') AS stale_stats,
       NVL(sp.stale_partitions, 0) AS stale_partitions,
       NVL(s.stattype_locked, 'NONE') AS locked,
       NVL(p.preference_value, 'DEFAULT') AS incremental_pref,
       TO_CHAR(s.last_analyzed, 'YYYY-MM-DD HH24:MI') AS last_analyzed
FROM dba_tab_statistics s
LEFT JOIN (
  SELECT owner, table_name, COUNT(*) AS stale_partitions
  FROM dba_tab_statistics
  WHERE object_type = 'PARTITION' AND (stale_stats = 'YES' OR stale_stats IS NULL)
  GROUP BY owner, table_name
) sp ON s.owner = sp.owner AND s.table_name = sp.table_name
LEFT JOIN dba_tab_stat_prefs p
  ON p.owner = s.owner AND p.table_name = s.table_name AND p.preference_name = 'INCREMENTAL'
WHERE ${filters.join(" AND ")}
ORDER BY s.num_rows DESC NULLS LAST
FETCH FIRST ${limit} ROWS ONLY`
  };
}

function buildHccSql(options = {}) {
  const limit = capLimit(options.limit, 25);
  const partFilters = ["p.table_owner NOT IN ('SYS', 'SYSTEM')"];
  const tabFilters = ["t.partitioned = 'NO'", "t.owner NOT IN ('SYS', 'SYSTEM')"];
  if (options.schema) {
    const sc = validateOracleIdent(options.schema, "--schema");
    if (!sc.ok) return { ok: false, error: sc.error, help: ["Pass a valid schema name"] };
    partFilters.push(`p.table_owner = '${sc.value}'`);
    tabFilters.push(`t.owner = '${sc.value}'`);
  }
  if (options.table) {
    const tc = validateOracleIdent(options.table, "--table");
    if (!tc.ok) return { ok: false, error: tc.error, help: ["Pass a valid table name"] };
    partFilters.push(`p.table_name = '${tc.value}'`);
    tabFilters.push(`t.table_name = '${tc.value}'`);
  }
  return {
    ok: true,
    sql: `SELECT owner, table_name, scope, partition_count, compression, compress_for, blocks, dml_updates_deletes
FROM (
  SELECT p.table_owner AS owner, p.table_name, 'PARTITIONED' AS scope, COUNT(*) AS partition_count,
         NVL(p.compression, 'DISABLED') AS compression, NVL(p.compress_for, 'NONE') AS compress_for,
         SUM(NVL(p.blocks, 0)) AS blocks,
         SUM(NVL(m.dml_updates_deletes, 0)) AS dml_updates_deletes
  FROM dba_tab_partitions p
  LEFT JOIN (
    SELECT table_owner, table_name, partition_name, SUM(NVL(updates, 0) + NVL(deletes, 0)) AS dml_updates_deletes
    FROM dba_tab_modifications
    WHERE partition_name IS NOT NULL
    GROUP BY table_owner, table_name, partition_name
  ) m ON m.table_owner = p.table_owner AND m.table_name = p.table_name AND m.partition_name = p.partition_name
  WHERE ${partFilters.join(" AND ")}
  GROUP BY p.table_owner, p.table_name, p.compression, p.compress_for
  UNION ALL
  SELECT t.owner, t.table_name, 'TABLE' AS scope, 0 AS partition_count,
         NVL(t.compression, 'DISABLED') AS compression, NVL(t.compress_for, 'NONE') AS compress_for,
         NVL(t.blocks, 0) AS blocks,
         NVL(m.dml_updates_deletes, 0) AS dml_updates_deletes
  FROM dba_tables t
  LEFT JOIN (
    SELECT table_owner, table_name, SUM(NVL(updates, 0) + NVL(deletes, 0)) AS dml_updates_deletes
    FROM dba_tab_modifications
    WHERE partition_name IS NULL
    GROUP BY table_owner, table_name
  ) m ON m.table_owner = t.owner AND m.table_name = t.table_name
  WHERE ${tabFilters.join(" AND ")}
)
ORDER BY blocks DESC, partition_count DESC, dml_updates_deletes DESC, owner, table_name
FETCH FIRST ${limit} ROWS ONLY`
  };
}

export const LIVE_SQL_CATALOG = {
  triage: {
    columns: ["inst_id", "instance_name", "status", "active_sessions", "blocked_sessions", "top_wait"],
    sql: `SELECT i.inst_id, i.instance_name, i.status,
       COUNT(s.sid) AS active_sessions,
       COUNT(CASE WHEN s.blocking_session IS NOT NULL THEN 1 END) AS blocked_sessions,
       NVL(STATS_MODE(CASE WHEN s.sid IS NULL THEN NULL WHEN s.state = 'WAITING' THEN s.event ELSE 'ON CPU' END), 'IDLE') AS top_wait
FROM gv$instance i
LEFT JOIN gv$session s
  ON i.inst_id = s.inst_id
 AND s.status = 'ACTIVE'
 AND s.type = 'USER'
 AND (s.state <> 'WAITING' OR s.wait_class <> 'Idle')
GROUP BY i.inst_id, i.instance_name, i.status
ORDER BY i.inst_id`
  },
  smartscan: {
    columns: ["inst_id", "metric", "gb_value"],
    sql: `SELECT inst_id, name AS metric, ROUND(value / 1073741824, 2) AS gb_value
FROM gv$sysstat
WHERE name IN (
  'physical read total bytes',
  'cell physical IO interconnect bytes',
  'cell physical IO bytes eligible for predicate offload',
  'cell physical IO bytes eligible for smart IOs',
  'cell physical IO interconnect bytes returned by smart scan',
  'cell physical IO bytes sent directly to DB node to balance CPU',
  'cell physical IO bytes saved by storage index',
  'cell physical IO bytes saved by columnar cache',
  'cell physical write IO bytes saved during optimized file creation',
  'cell IO uncompressed bytes'
)
ORDER BY inst_id, name`
  },
  "storage-index": {
    columns: ["inst_id", "metric", "metric_value", "unit"],
    sql: `SELECT inst_id, name AS metric,
       CASE WHEN name LIKE '%bytes%' THEN ROUND(value / 1073741824, 2) ELSE value END AS metric_value,
       CASE WHEN name LIKE '%bytes%' THEN 'GB' WHEN name LIKE '%CUs%' THEN 'CUS' ELSE 'BLOCKS' END AS unit
FROM gv$sysstat
WHERE name IN (
  'cell physical IO bytes saved by storage index',
  'cell physical IO bytes eligible for predicate offload',
  'cell physical IO bytes saved by columnar cache',
  'cell IO uncompressed bytes',
  'cell blocks helped by minscn optimization',
  'cell blocks helped by commit cache',
  'cell blocks processed by cache layer',
  'cell blocks processed by data layer',
  'cell blocks processed by txn layer',
  'cell CUs sent uncompressed',
  'cell CUs sent head piece'
)
ORDER BY inst_id, name`
  },
  "flash-cache": {
    columns: ["inst_id", "metric", "value"],
    sql: `SELECT inst_id, name AS metric, value
FROM gv$sysstat
WHERE name IN (
  'cell flash cache read hits',
  'cell flash cache read hits for smart IO',
  'cell flash cache read hits for temp IO',
  'cell RDMA reads',
  'cell pmem cache read hits',
  'cell xrmem cache read hits',
  'cell physical IO bytes saved by columnar cache',
  'physical read total IO requests',
  'physical read requests optimized',
  'physical read total bytes optimized',
  'physical read total bytes',
  'redo writes'
)
UNION ALL
SELECT inst_id, event || ' (avg_ms)' AS metric,
       ROUND(time_waited_micro / NULLIF(total_waits, 0) / 1000, 3) AS value
FROM gv$system_event
WHERE event IN (
  'log file parallel write',
  'log file sync',
  'cell single block physical read: flash cache',
  'cell single block physical read: pmem cache',
  'cell single block physical read: xrmem cache',
  'cell single block physical read: RDMA'
)
  AND total_waits > 0
ORDER BY inst_id, metric`
  },
  iorm: {
    columns: ["inst_id", "active_plan", "consumer_group", "active_sessions", "cpu_wait_ms", "consumed_cpu_ms", "io_waits", "io_wait_ms", "small_read_mb", "large_read_mb"],
    buildSql: (opts = {}) => ({
      ok: true,
      sql: `SELECT cg.inst_id, NVL(p.name, 'NONE') AS active_plan, cg.name AS consumer_group, cg.active_sessions,
       cg.cpu_wait_time AS cpu_wait_ms,
       NVL(cg.consumed_cpu_time, 0) AS consumed_cpu_ms,
       NVL(io.number_of_waits, 0) AS io_waits,
       NVL(io.wait_time, 0) AS io_wait_ms,
       ROUND(NVL(io.small_read_megabytes, 0), 1) AS small_read_mb,
       ROUND(NVL(io.large_read_megabytes, 0), 1) AS large_read_mb
FROM gv$rsrc_consumer_group cg
LEFT JOIN gv$rsrc_plan p
  ON p.inst_id = cg.inst_id AND p.con_id = cg.con_id AND p.is_top_plan = 'TRUE'
LEFT JOIN gv$iostat_consumer_group io
  ON io.inst_id = cg.inst_id AND io.consumer_group_id = cg.id AND io.con_id = cg.con_id
ORDER BY NVL(io.wait_time, 0) + cg.cpu_wait_time DESC, cg.active_sessions DESC
FETCH FIRST ${capLimit(opts.limit, 20)} ROWS ONLY`
    }),
    sql: `SELECT cg.inst_id, NVL(p.name, 'NONE') AS active_plan, cg.name AS consumer_group, cg.active_sessions,
       cg.cpu_wait_time AS cpu_wait_ms,
       NVL(cg.consumed_cpu_time, 0) AS consumed_cpu_ms,
       NVL(io.number_of_waits, 0) AS io_waits,
       NVL(io.wait_time, 0) AS io_wait_ms,
       ROUND(NVL(io.small_read_megabytes, 0), 1) AS small_read_mb,
       ROUND(NVL(io.large_read_megabytes, 0), 1) AS large_read_mb
FROM gv$rsrc_consumer_group cg
LEFT JOIN gv$rsrc_plan p
  ON p.inst_id = cg.inst_id AND p.con_id = cg.con_id AND p.is_top_plan = 'TRUE'
LEFT JOIN gv$iostat_consumer_group io
  ON io.inst_id = cg.inst_id AND io.consumer_group_id = cg.id AND io.con_id = cg.con_id
ORDER BY NVL(io.wait_time, 0) + cg.cpu_wait_time DESC, cg.active_sessions DESC
FETCH FIRST 20 ROWS ONLY`
  },
  interconnect: {
    columns: ["inst_id", "name", "ip_address", "is_public", "avg_gc_cr_recv_ms", "avg_gc_curr_recv_ms", "gc_blocks_lost"],
    sql: `SELECT ci.inst_id, ci.name, ci.ip_address, ci.is_public,
       NVL(ROUND(10 * st.cr_time / NULLIF(st.cr_blks, 0), 2), 0) AS avg_gc_cr_recv_ms,
       NVL(ROUND(10 * st.curr_time / NULLIF(st.curr_blks, 0), 2), 0) AS avg_gc_curr_recv_ms,
       NVL(st.gc_lost, 0) AS gc_blocks_lost
FROM gv$cluster_interconnects ci
LEFT JOIN (
  SELECT inst_id,
         SUM(CASE WHEN name = 'gc cr block receive time' THEN value ELSE 0 END) AS cr_time,
         SUM(CASE WHEN name = 'gc cr blocks received' THEN value ELSE 0 END) AS cr_blks,
         SUM(CASE WHEN name = 'gc current block receive time' THEN value ELSE 0 END) AS curr_time,
         SUM(CASE WHEN name = 'gc current blocks received' THEN value ELSE 0 END) AS curr_blks,
         SUM(CASE WHEN name = 'gc blocks lost' THEN value ELSE 0 END) AS gc_lost
  FROM gv$sysstat
  WHERE name IN (
    'gc cr block receive time', 'gc cr blocks received',
    'gc current block receive time', 'gc current blocks received',
    'gc blocks lost'
  )
  GROUP BY inst_id
) st ON ci.inst_id = st.inst_id
ORDER BY ci.inst_id, ci.name`
  },
  "cache-fusion": {
    columns: ["inst_id", "owner", "object_name", "object_type", "gc_buffer_busy_waits", "gc_cr_recv", "gc_curr_recv"],
    buildSql: (opts = {}) => ({
      ok: true,
      sql: `SELECT inst_id, owner, object_name, object_type,
       SUM(CASE WHEN statistic_name = 'gc buffer busy' THEN value ELSE 0 END) AS gc_buffer_busy_waits,
       SUM(CASE WHEN statistic_name = 'gc cr blocks received' THEN value ELSE 0 END) AS gc_cr_recv,
       SUM(CASE WHEN statistic_name = 'gc current blocks received' THEN value ELSE 0 END) AS gc_curr_recv
FROM gv$segment_statistics
WHERE statistic_name IN ('gc buffer busy', 'gc cr blocks received', 'gc current blocks received')
GROUP BY inst_id, owner, object_name, object_type
HAVING SUM(value) > 0
ORDER BY gc_buffer_busy_waits DESC, (gc_cr_recv + gc_curr_recv) DESC
FETCH FIRST ${capLimit(opts.limit, 20)} ROWS ONLY`
    }),
    sql: `SELECT inst_id, owner, object_name, object_type,
       SUM(CASE WHEN statistic_name = 'gc buffer busy' THEN value ELSE 0 END) AS gc_buffer_busy_waits,
       SUM(CASE WHEN statistic_name = 'gc cr blocks received' THEN value ELSE 0 END) AS gc_cr_recv,
       SUM(CASE WHEN statistic_name = 'gc current blocks received' THEN value ELSE 0 END) AS gc_curr_recv
FROM gv$segment_statistics
WHERE statistic_name IN ('gc buffer busy', 'gc cr blocks received', 'gc current blocks received')
GROUP BY inst_id, owner, object_name, object_type
HAVING SUM(value) > 0
ORDER BY gc_buffer_busy_waits DESC, (gc_cr_recv + gc_curr_recv) DESC
FETCH FIRST 20 ROWS ONLY`
  },
  parallel: {
    columns: ["inst_id", "qcsid", "sql_id", "req_dop", "actual_dop", "px_servers", "dop_status"],
    sql: `SELECT px.qcinst_id AS inst_id, px.qcsid,
       NVL(MAX(s.sql_id), 'NONE') AS sql_id,
       NVL(px.req_degree, 0) AS req_dop,
       NVL(px.degree, 0) AS actual_dop,
       COUNT(*) AS px_servers,
       CASE WHEN px.degree < px.req_degree THEN 'DOWNGRADED' ELSE 'FULL_DOP' END AS dop_status
FROM gv$px_session px
JOIN gv$session s ON s.inst_id = px.inst_id AND s.sid = px.sid AND s.serial# = px.serial#
WHERE px.qcinst_id IS NOT NULL AND px.server_set IS NOT NULL
GROUP BY px.qcinst_id, px.qcsid, px.qcserial#, px.req_degree, px.degree
ORDER BY px_servers DESC`
  },
  antipatterns: {
    columns: ["sql_id", "parsing_schema", "issue_type", "executions", "gets_per_exec", "offload_pct", "sql_snippet"],
    buildSql: buildAntiPatternsSql,
    sql: buildAntiPatternsSql().sql
  },
  partitioning: {
    columns: ["owner", "table_name", "partitioning_type", "partition_count", "unusable_indexes"],
    buildSql: buildPartitioningSql,
    sql: buildPartitioningSql().sql
  },
  temp: {
    columns: ["inst_id", "sid", "username", "sql_id", "tablespace", "gb_used"],
    buildSql: (opts = {}) => ({
      ok: true,
      sql: `SELECT u.inst_id,
       NVL(TO_CHAR(s.sid), 'NONE') AS sid,
       NVL(s.username, u.username) AS username,
       COALESCE(s.sql_id, u.sql_id_tempseg, u.sql_id, 'NONE') AS sql_id,
       u.tablespace,
       ROUND(SUM(u.blocks * NVL(t.block_size, p.db_block_size)) / 1073741824, 2) AS gb_used
FROM gv$tempseg_usage u
CROSS JOIN (SELECT TO_NUMBER(value) AS db_block_size FROM v$parameter WHERE name = 'db_block_size') p
LEFT JOIN dba_tablespaces t ON t.tablespace_name = u.tablespace
LEFT JOIN gv$session s ON s.inst_id = u.inst_id AND s.saddr = u.session_addr AND s.serial# = u.session_num
GROUP BY u.inst_id, s.sid, NVL(s.username, u.username), COALESCE(s.sql_id, u.sql_id_tempseg, u.sql_id, 'NONE'), u.tablespace
ORDER BY gb_used DESC
FETCH FIRST ${capLimit(opts.limit, 20)} ROWS ONLY`
    }),
    sql: `SELECT u.inst_id,
       NVL(TO_CHAR(s.sid), 'NONE') AS sid,
       NVL(s.username, u.username) AS username,
       COALESCE(s.sql_id, u.sql_id_tempseg, u.sql_id, 'NONE') AS sql_id,
       u.tablespace,
       ROUND(SUM(u.blocks * NVL(t.block_size, p.db_block_size)) / 1073741824, 2) AS gb_used
FROM gv$tempseg_usage u
CROSS JOIN (SELECT TO_NUMBER(value) AS db_block_size FROM v$parameter WHERE name = 'db_block_size') p
LEFT JOIN dba_tablespaces t ON t.tablespace_name = u.tablespace
LEFT JOIN gv$session s ON s.inst_id = u.inst_id AND s.saddr = u.session_addr AND s.serial# = u.session_num
GROUP BY u.inst_id, s.sid, NVL(s.username, u.username), COALESCE(s.sql_id, u.sql_id_tempseg, u.sql_id, 'NONE'), u.tablespace
ORDER BY gb_used DESC
FETCH FIRST 20 ROWS ONLY`
  },
  stats: {
    columns: ["owner", "table_name", "num_rows", "stale_stats", "stale_partitions", "locked", "incremental_pref", "last_analyzed"],
    buildSql: buildStatsSql,
    sql: buildStatsSql().sql
  },
  hcc: {
    columns: ["owner", "table_name", "scope", "partition_count", "compression", "compress_for", "blocks", "dml_updates_deletes"],
    buildSql: buildHccSql,
    sql: buildHccSql().sql
  },
  "top-sql": {
    columns: ["inst_id", "sql_id", "executions", "elapsed_sec", "cpu_sec", "buffer_gets", "offload_pct"],
    buildSql: buildTopSql,
    sql: buildTopSql().sql
  },
  sqlmon: {
    pack: "Oracle Tuning Pack",
    columns: ["inst_id", "sql_id", "sql_exec_id", "status", "elapsed_sec", "cpu_sec", "px_servers", "eligible_gb", "returned_gb", "interconnect_gb", "offload_pct", "temp_mb", "pga_mb"],
    buildSql: buildSqlMonSql,
    sql: buildSqlMonSql().sql
  },
  xplan: {
    columns: ["plan_table_output"],
    buildSql: buildXplanSql,
    sql: "SELECT plan_table_output FROM TABLE(DBMS_XPLAN.DISPLAY_CURSOR('8c7f9x2k1m4n9', NULL, 'ALLSTATS LAST +COST +BYTES +ADAPTIVE +PREDICATE +OUTLINE +PEEKED_BINDS +NOTE'))"
  },
  ash: {
    pack: "Oracle Diagnostics Pack",
    columns: ["inst_id", "dimension_value", "sample_count"],
    buildSql: buildAshSql,
    sql: buildAshSql().sql
  },
  spm: {
    columns: ["sql_handle", "plan_name", "enabled", "accepted", "fixed", "origin", "reproduced", "last_executed"],
    buildSql: buildSpmSql,
    sql: buildSpmSql().sql
  },
  waits: {
    columns: ["inst_id", "wait_class", "total_waits", "time_waited_sec", "fg_time_waited_sec"],
    sql: `SELECT inst_id, wait_class, SUM(total_waits) AS total_waits,
       ROUND(SUM(time_waited) / 100, 2) AS time_waited_sec,
       ROUND(SUM(time_waited_fg) / 100, 2) AS fg_time_waited_sec
FROM gv$system_wait_class
WHERE wait_class <> 'Idle'
GROUP BY inst_id, wait_class
ORDER BY time_waited_sec DESC`
  },
  tablespace: {
    columns: ["tablespace_name", "used_gb", "tablespace_gb", "used_pct"],
    sql: `SELECT m.tablespace_name,
       ROUND(m.used_space * (t.block_size / 1073741824), 2) AS used_gb,
       ROUND(m.tablespace_size * (t.block_size / 1073741824), 2) AS tablespace_gb,
       ROUND(m.used_percent, 2) AS used_pct
FROM dba_tablespace_usage_metrics m
JOIN dba_tablespaces t ON t.tablespace_name = m.tablespace_name
ORDER BY m.used_percent DESC`
  },
  activity: {
    columns: ["inst_id", "sid", "serial#", "username", "sql_id", "last_call_et", "wait_class", "event", "blocking_session", "final_blocker"],
    buildSql: (opts = {}) => ({
      ok: true,
      sql: `SELECT inst_id, sid, serial#, username, NVL(sql_id, 'NONE') AS sql_id, last_call_et,
       CASE WHEN state = 'WAITING' THEN NVL(wait_class, 'Other') ELSE 'CPU' END AS wait_class,
       SUBSTR(CASE WHEN state = 'WAITING' THEN NVL(event, 'ON CPU') ELSE 'ON CPU' END, 1, 50) AS event,
       CASE WHEN blocking_session IS NOT NULL THEN NVL(TO_CHAR(blocking_instance), TO_CHAR(inst_id)) || ':' || blocking_session ELSE 'NONE' END AS blocking_session,
       CASE WHEN final_blocking_session IS NOT NULL THEN NVL(TO_CHAR(final_blocking_instance), TO_CHAR(inst_id)) || ':' || final_blocking_session ELSE 'NONE' END AS final_blocker
FROM gv$session
WHERE type = 'USER' AND status = 'ACTIVE' AND (state <> 'WAITING' OR wait_class <> 'Idle')
ORDER BY last_call_et DESC
FETCH FIRST ${capLimit(opts.limit, 25)} ROWS ONLY`
    }),
    sql: `SELECT inst_id, sid, serial#, username, NVL(sql_id, 'NONE') AS sql_id, last_call_et,
       CASE WHEN state = 'WAITING' THEN NVL(wait_class, 'Other') ELSE 'CPU' END AS wait_class,
       SUBSTR(CASE WHEN state = 'WAITING' THEN NVL(event, 'ON CPU') ELSE 'ON CPU' END, 1, 50) AS event,
       CASE WHEN blocking_session IS NOT NULL THEN NVL(TO_CHAR(blocking_instance), TO_CHAR(inst_id)) || ':' || blocking_session ELSE 'NONE' END AS blocking_session,
       CASE WHEN final_blocking_session IS NOT NULL THEN NVL(TO_CHAR(final_blocking_instance), TO_CHAR(inst_id)) || ':' || final_blocking_session ELSE 'NONE' END AS final_blocker
FROM gv$session
WHERE type = 'USER' AND status = 'ACTIVE' AND (state <> 'WAITING' OR wait_class <> 'Idle')
ORDER BY last_call_et DESC
FETCH FIRST 25 ROWS ONLY`
  }
};

export function buildXplanBindsSql(sqlId) {
  const idCheck = validateSqlId(sqlId);
  if (!idCheck.ok) return idCheck;
  return {
    ok: true,
    columns: ["inst_id", "child_number", "name", "position", "datatype_string", "was_captured", "value_string", "last_captured"],
    sql: `SELECT inst_id || '|' || child_number || '|' || name || '|' || position || '|' || datatype_string || '|' || was_captured || '|' || REPLACE(REPLACE(REPLACE(NVL(value_string, 'NULL'), CHR(10), ' '), CHR(13), ' '), '|', ' ') || '|' || NVL(TO_CHAR(last_captured, 'YYYY-MM-DD HH24:MI'), 'N/A')
FROM gv$sql_bind_capture
WHERE sql_id = '${idCheck.value}'
ORDER BY inst_id, child_number, position
FETCH FIRST 50 ROWS ONLY`
  };
}

export function buildXplanHistorySql(sqlId) {
  const idCheck = validateSqlId(sqlId);
  if (!idCheck.ok) return idCheck;
  return {
    ok: true,
    columns: ["plan_hash_value", "executions", "avg_elapsed_ms", "avg_cpu_ms", "avg_gets", "avg_offload_pct", "first_seen", "last_seen"],
    sql: `SELECT s.plan_hash_value || '|' || SUM(s.executions_delta) || '|' ||
       ROUND(SUM(s.elapsed_time_delta) / GREATEST(SUM(s.executions_delta), 1) / 1000, 2) || '|' ||
       ROUND(SUM(s.cpu_time_delta) / GREATEST(SUM(s.executions_delta), 1) / 1000, 2) || '|' ||
       ROUND(SUM(s.buffer_gets_delta) / GREATEST(SUM(s.executions_delta), 1)) || '|' ||
       NVL(TO_CHAR(ROUND((1 - SUM(s.io_offload_return_bytes_delta) / NULLIF(GREATEST(SUM(s.io_offload_elig_bytes_delta), SUM(NVL(s.cell_uncompressed_bytes_delta, 0))), 0)) * 100, 1)), 'N/A') || '|' ||
       TO_CHAR(MIN(sn.begin_interval_time), 'YYYY-MM-DD HH24:MI') || '|' ||
       TO_CHAR(MAX(sn.end_interval_time), 'YYYY-MM-DD HH24:MI')
FROM dba_hist_sqlstat s
JOIN dba_hist_snapshot sn ON s.dbid = sn.dbid AND s.con_id = sn.con_id AND s.instance_number = sn.instance_number AND s.snap_id = sn.snap_id
WHERE s.sql_id = '${idCheck.value}'
  AND sn.dbid = (SELECT dbid FROM v$database)
GROUP BY s.plan_hash_value
ORDER BY SUM(s.elapsed_time_delta) / GREATEST(SUM(s.executions_delta), 1) DESC
FETCH FIRST 20 ROWS ONLY`
  };
}

export function buildXplanTextSql(sqlId) {
  const idCheck = validateSqlId(sqlId);
  if (!idCheck.ok) return idCheck;
  return {
    ok: true,
    sql: `SELECT sql_id || '|' || SUBSTR(REPLACE(REPLACE(sql_fulltext, CHR(10), ' '), CHR(13), ' '), 1, 2000)
FROM gv$sqlstats
WHERE sql_id = '${idCheck.value}'
FETCH FIRST 1 ROWS ONLY`
  };
}

export function buildAsmDiskgroupsSql() {
  return {
    ok: true,
    columns: ["name", "type", "state", "total_gb", "free_gb", "req_mirror_gb", "usable_file_gb", "smart_scan_capable"],
    sql: `SELECT dg.name || '|' || dg.type || '|' || dg.state || '|' ||
       ROUND(dg.total_mb / 1024, 1) || '|' ||
       ROUND(dg.free_mb / 1024, 1) || '|' ||
       ROUND(dg.required_mirror_free_mb / 1024, 1) || '|' ||
       ROUND(dg.usable_file_mb / 1024, 1) || '|' ||
       NVL(a.value, 'UNKNOWN')
FROM v$asm_diskgroup dg
LEFT JOIN v$asm_attribute a
  ON a.group_number = dg.group_number AND a.name = 'cell.smart_scan_capable'
ORDER BY dg.usable_file_mb ASC, dg.name`
  };
}

export function buildFlashCachePinnedSql() {
  return {
    ok: true,
    columns: ["owner", "segment_name", "seg_type", "cell_flash_cache"],
    sql: `SELECT owner || '|' || table_name || '|TABLE|' || cell_flash_cache
FROM dba_tables
WHERE cell_flash_cache IS NOT NULL AND cell_flash_cache <> 'DEFAULT'
UNION ALL
SELECT owner || '|' || index_name || '|INDEX|' || cell_flash_cache
FROM dba_indexes
WHERE cell_flash_cache IS NOT NULL AND cell_flash_cache <> 'DEFAULT'
FETCH FIRST 50 ROWS ONLY`
  };
}

export function buildExadataReadinessSql() {
  return {
    ok: true,
    sql: `SELECT (SELECT COUNT(*) FROM v$cell) || '|' ||
       NVL((SELECT value FROM v$parameter WHERE name = 'cell_offload_processing'), 'UNKNOWN') || '|' ||
       NVL((SELECT value FROM v$parameter WHERE name = 'cell_offload_plan_display'), 'UNKNOWN')
FROM dual`
  };
}

export function buildLiveSql(cmdName, options = {}) {
  const entry = LIVE_SQL_CATALOG[cmdName];
  if (!entry) {
    return { ok: false, error: `no live SQL catalog entry for \`${cmdName}\``, help: ["omit `--live` for offline demo mode"] };
  }
  if (typeof entry.buildSql === "function") {
    const built = entry.buildSql(options);
    if (!built.ok) return built;
    return { ok: true, sql: built.sql, columns: entry.columns, pack: entry.pack || null };
  }
  return { ok: true, sql: entry.sql, columns: entry.columns, pack: entry.pack || null };
}
