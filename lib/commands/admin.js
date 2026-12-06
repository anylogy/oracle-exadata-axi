/**
 * Admin, discovery, live object list/inspect, query, and guarded lifecycle command handlers.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { findBinary, redactSecrets, sanitizeSecretColumns, sanitizeSecretField, validateReadOnlySql } from "../client.js";
import { buildCompileErrorsSql, buildExadataReadinessSql, buildSourceSql, validateLineRange, validateOracleIdent } from "../sql-catalog.js";
import { formatHelp, formatToonArray, toonScalar, truncateWithHint, validateFields } from "../toon.js";

export const DESCRIPTION = "Agent-facing Oracle Exadata 19c RAC performance tuning and diagnostic intelligence AXI for safe token-efficient CLI workflows";

const VERSION = "0.1.0";
const PREVIEW_LIMIT = 1200;
const RESULT_LIMIT = 1600;
const SOURCE_PREVIEW_LIMIT = 4000;

const SERVICE_DOMAINS = [
  { capability: "exadata-offload", domain: "Smart-Scan|Storage-Index|Flash-Cache|Smart-Flash-Log|IORM", use: "inspect cell offload ratios and storage cell performance" },
  { capability: "rac-concurrency", domain: "Interconnect|Cache-Fusion|Parallel-Query|QC-Coordination|LMS", use: "diagnose interconnect latency, hot blocks, and PX skew" },
  { capability: "sql-performance", domain: "Real-Time-SQL-Mon|AWR-ASH|SPM-Baselines|Telco-AntiPatterns", use: "mine SQL regressions, plan instability, and MSISDN mismatches" },
  { capability: "partitioning-storage", domain: "Range-Interval-Pruning|Unusable-Indexes|Incremental-Stats|Temp-Undo", use: "audit Telco CDR partitions, incremental synopses, and sort spills" },
  { capability: "connection", domain: "connect-identifiers|TNS|Easy-Connect|wallets|env-vars", use: "connect without exposing credentials or wallet paths" },
  { capability: "schemas-objects", domain: "users|schemas|tables|views|indexes|tablespaces|sequences|synonyms", use: "inspect and manage Oracle objects" },
  { capability: "plsql", domain: "packages|procedures|functions|triggers|invalid-objects", use: "inspect database code and compile invalids" },
  { capability: "data-movement", domain: "Data-Pump|expdp|impdp|SQL-spool", use: "plan and execute guarded export/import workflows" },
  { capability: "maintenance", domain: "gather-stats|rebuild-index|compile-invalid|purge-recyclebin", use: "plan and run guarded maintenance" },
  { capability: "local-dev", domain: "Docker-Compose|Oracle-XE|Oracle-Free|migrations", use: "orient local Oracle development" }
];

const RECOMMENDATIONS = {
  triage: [
    ["triage", "cluster-wide first response", "best first step during slow DB alerts", "oracle-exadata-axi triage"],
    ["antipatterns", "Telco SQL anti-patterns", "best when high CPU or buffer gets detected", "oracle-exadata-axi antipatterns"],
    ["smartscan", "Exadata offload savings", "best when I/O interconnect latency rises", "oracle-exadata-axi smartscan"]
  ],
  offload: [
    ["smartscan", "Smart Scan savings ratio", "best for evaluating full table scan offload", "oracle-exadata-axi smartscan"],
    ["storage-index", "Storage Index bytes saved", "best for verifying SI pruning on large scans", "oracle-exadata-axi storage-index"],
    ["hcc", "Hybrid Columnar Compression advisor", "best for sizing warm/cold CDR partitions", "oracle-exadata-axi hcc"]
  ],
  rac: [
    ["interconnect", "private interconnect latency", "best for gc cr/current block receive times", "oracle-exadata-axi interconnect"],
    ["cache-fusion", "hot block contention", "best for gc buffer busy acquire forensics", "oracle-exadata-axi cache-fusion"],
    ["parallel", "Parallel Query (PX) skew", "best for verifying batch workload instance balance", "oracle-exadata-axi parallel"]
  ],
  batch: [
    ["parallel", "Parallel Query (PX) DOP & skew", "best for long-running ETL and DWH jobs", "oracle-exadata-axi parallel"],
    ["temp", "Temp tablespace sort spills", "best for massive hash joins and aggregations", "oracle-exadata-axi temp"],
    ["partitioning", "Telco CDR partition pruning", "best for checking pruning and unusable indexes", "oracle-exadata-axi partitioning"]
  ],
  sql: [
    ["sqlmon", "Real-Time SQL Monitor", "best for active long-running query plan lines", "oracle-exadata-axi sqlmon"],
    ["ash", "ASH dimensional slice", "best for multi-instance wait event slicing", "oracle-exadata-axi ash --minutes 30"],
    ["spm", "SQL Plan Management advisor", "best for plan regression and baseline analysis", "oracle-exadata-axi spm"]
  ],
  inspect: [
    ["doctor", "client + connection readiness", "best first step before database work", "oracle-exadata-axi doctor"],
    ["objects", "schemas|tables|indexes", "best for understanding a schema", "oracle-exadata-axi list --kind tables --schema <schema>"],
    ["detail", "object-specific inspect", "best before mutation", "oracle-exadata-axi inspect --kind table --schema <schema> --name <name>"]
  ],
  schema: [
    ["discover", "SQL and migration directory detection", "best for app-managed schema", "oracle-exadata-axi discover"],
    ["tables", "table list", "best for object inventory", "oracle-exadata-axi list --kind tables --schema <schema>"],
    ["invalids", "invalid PL/SQL objects", "best after deployments", "oracle-exadata-axi list --kind packages --schema <schema>"]
  ],
  query: [
    ["safe-select", "read-only SQL", "best for lightweight inspection", "oracle-exadata-axi query --sql \"select * from dual\""],
    ["file", "SQL file execution plan", "best for repeatable scripts", "oracle-exadata-axi query --file <path>"],
    ["activity", "active sessions", "best for diagnosing blockers", "oracle-exadata-axi activity"]
  ],
  export: [
    ["datapump-schema", "expdp schema export", "best for Oracle-native dump files", "oracle-exadata-axi export --schema <schema> --file <name>.dmp"],
    ["sql-spool", "DBMS_METADATA SQL spool", "best for reviewable DDL", "oracle-exadata-axi export --schema <schema> --file schema.sql --format sql"]
  ],
  import: [
    ["datapump", "impdp guarded import", "best for dump files", "oracle-exadata-axi import --schema <schema> --file <name>.dmp --confirm <schema>"],
    ["sql", "SQL script restore", "best for reviewable SQL", "oracle-exadata-axi import --schema <schema> --file schema.sql --confirm <schema>"]
  ],
  maintenance: [
    ["stats", "DBMS_STATS gather", "best after data changes", "oracle-exadata-axi maintenance --action gather-stats --target <schema>"],
    ["invalids", "compile invalid objects", "best after deployments", "oracle-exadata-axi maintenance --action compile-invalid --target <schema>"],
    ["recyclebin", "purge recyclebin", "best after reviewed cleanup", "oracle-exadata-axi maintenance --action purge-recyclebin --confirm recyclebin"]
  ],
  "local-dev": [
    ["compose", "Docker Compose Oracle", "best for local XE/Free stacks", "oracle-exadata-axi discover"],
    ["migrations", "SQL migration folders", "best before schema work", "oracle-exadata-axi discover --full"],
    ["readiness", "SQL client readiness", "best before tests", "oracle-exadata-axi doctor"]
  ]
};

function collapseHome(filePath) {
  const home = process.env.HOME || os.homedir();
  return filePath && filePath.startsWith(home) ? `~${filePath.slice(home.length)}` : (filePath || "");
}

function displayPath(filePath, cwd) {
  const relative = path.relative(cwd, filePath);
  if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) return relative;
  return collapseHome(filePath);
}

function safeRead(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

function findFiles(root, predicate, maxDepth, depth = 0) {
  if (!root || depth > maxDepth) return [];
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files = [];
  for (const entry of entries) {
    if (["node_modules", ".git", "coverage"].includes(entry.name)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) files.push(...findFiles(full, predicate, maxDepth, depth + 1));
    else if (predicate(full)) files.push(full);
  }
  return files;
}

function isComposeFile(file) {
  return ["compose.yml", "compose.yaml", "docker-compose.yml", "docker-compose.yaml"].includes(path.basename(file));
}

function isOracleConfigFile(file) {
  const name = path.basename(file).toLowerCase();
  return ["liquibase.properties", "flyway.conf", "tnsnames.ora", "sqlnet.ora", "ojdbc.properties"].includes(name)
    || /changelog.*\.(ya?ml|xml|json|sql)$/i.test(name)
    || /flyway\.(toml|conf)$/i.test(name);
}

function isWalletFile(file) {
  const base = path.basename(file).toLowerCase();
  return ["tnsnames.ora", "sqlnet.ora", "cwallet.sso", "ewallet.p12", "ojdbc.properties"].includes(base)
    || /wallet.*\.zip$/i.test(base);
}

function discoverWorkspaceTargets(client) {
  const cwd = client.cwd;
  const targets = [];

  for (const cfg of ["oracle-exadata-axi.config.json", "oracle-axi.config.json"]) {
    const cfgPath = path.join(cwd, cfg);
    if (fs.existsSync(cfgPath)) {
      try {
        const json = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
        if (Array.isArray(json.targets)) {
          for (const t of json.targets) {
            targets.push({
              id: String(t.id || "custom-target"),
              type: t.type || "custom",
              source: cfg,
              detail: t.detail || "custom Oracle workflow",
              reason: t.reason || `${cfg} target`
            });
          }
        }
      } catch {}
    }
  }

  for (const envName of [".env", ".env.local", ".env.development", ".env.test"]) {
    const envPath = path.join(cwd, envName);
    if (fs.existsSync(envPath)) {
      const content = safeRead(envPath);
      if (/ORACLE_|TNS_ADMIN|TWO_TASK|CONNECT_STRING|EZCONNECT/i.test(content)) {
        targets.push({
          id: `env:${envName}`,
          type: "connection-env",
          source: envName,
          detail: "Oracle connection environment variables",
          reason: "Oracle env variables found"
        });
      }
    }
  }

  for (const file of findFiles(cwd, isComposeFile, 2)) {
    const content = safeRead(file);
    if (/oracle(?:[-_/]database)?|gvenzl\/oracle|container-registry\.oracle\.com\/database|oracle-xe|oracle-free/i.test(content)) {
      targets.push({
        id: `compose:${displayPath(file, cwd)}`,
        type: "compose-oracle",
        source: displayPath(file, cwd),
        detail: "Docker Compose Oracle container service",
        reason: "compose file references Oracle image"
      });
    }
  }

  for (const folder of ["migrations", "db/migrate", "db/migrations", "flyway", "liquibase", "ddl", "sql", "schema"]) {
    const folderPath = path.join(cwd, folder);
    if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {
      const sqlCount = findFiles(folderPath, f => f.endsWith(".sql"), 3).length;
      targets.push({
        id: `migrations:${folder}`,
        type: "migrations",
        source: folder,
        detail: `${sqlCount} sql files in ${folder}/`,
        reason: "migration or SQL directory found"
      });
    }
  }

  for (const file of findFiles(cwd, isOracleConfigFile, 3)) {
    const rel = displayPath(file, cwd);
    const base = path.basename(file).toLowerCase();
    const type = base.includes("liquibase") || base.includes("changelog")
      ? "liquibase"
      : base.includes("flyway")
        ? "flyway"
        : "wallet-config";
    targets.push({
      id: `config:${rel}`,
      type,
      source: rel,
      detail: `${type} configuration file`,
      reason: "Oracle tooling or TNS config found"
    });
  }

  for (const rootDir of [cwd, process.env.TNS_ADMIN, client.wallet && !String(client.wallet).startsWith("~") ? client.wallet : ""].filter(Boolean)) {
    const resolved = path.resolve(cwd, rootDir);
    for (const file of findFiles(resolved, isWalletFile, 2)) {
      const rel = displayPath(file, cwd);
      targets.push({
        id: `wallet:${rel}`,
        type: "wallet-config",
        source: rel,
        detail: "Oracle wallet or TNS config",
        reason: "wallet/TNS config found"
      });
    }
  }

  const seen = new Set();
  return targets.filter((t) => {
    if (seen.has(t.id)) return false;
    seen.add(t.id);
    return true;
  });
}

function parsePipeRows(output, fields) {
  return String(output || "")
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !/^SQL>/.test(l) && !/^Connected\./i.test(l) && !/^Disconnected/i.test(l))
    .map((line) => {
      const vals = line.split("|");
      return Object.fromEntries(fields.map((f, idx) => [f, sanitizeSecretField(f, vals[idx] ?? "")]));
    });
}

function sqlLiteral(value) {
  return `'${String(value ?? "").replaceAll("'", "''")}'`;
}

function failFields(check) {
  process.stdout.write(`error: unknown field ${toonScalar(check.invalid)}\n${formatHelp([`valid fields: ${check.allowed.join(", ")}`])}`);
  process.exit(2);
}

export function handleHome(client, options) {
  const defaultCols = ["inst_id", "instance_name", "host", "status", "role"];
  if (options.fields) {
    const check = validateFields(options.fields, defaultCols);
    if (!check.ok) failFields(check);
  }

  const exePath = collapseHome(path.resolve(process.argv[1] || "bin/oracle-exadata-axi.js"));
  const targets = discoverWorkspaceTargets(client);

  let dataSource = "demo";
  let database = "EXADATA_19C";
  let ready = client.isAvailable ? "ok" : "client_missing";
  let instances = [
    { inst_id: "1", instance_name: "TELCODB1", host: "exanode01", status: "OPEN", role: "PRIMARY" },
    { inst_id: "2", instance_name: "TELCODB2", host: "exanode02", status: "OPEN", role: "PRIMARY" },
    { inst_id: "3", instance_name: "TELCODB3", host: "exanode03", status: "OPEN", role: "PRIMARY" },
    { inst_id: "4", instance_name: "TELCODB4", host: "exanode04", status: "OPEN", role: "PRIMARY" }
  ];

  if (client.isLiveMode && client.isAvailable) {
    const homeRes = client.runPipeQuery(
      "SELECT i.inst_id || '|' || i.instance_name || '|' || i.host_name || '|' || i.status || '|' || d.database_role || '|' || d.name FROM gv$instance i CROSS JOIN v$database d ORDER BY i.inst_id",
      "home-inst"
    );
    if (homeRes.ok) {
      dataSource = "live";
      ready = "ok";
      const firstLine = (homeRes.stdout.split(/\r?\n/).find(l => l.includes("|")) || "").split("|");
      if (firstLine[5]) database = firstLine[5].trim();
      const parsedInst = parsePipeRows(homeRes.stdout, defaultCols);
      if (parsedInst.length > 0) instances = parsedInst;
    } else {
      ready = "error";
    }
  }

  const lines = [
    `bin: ${toonScalar(exePath)}`,
    `description: ${toonScalar(DESCRIPTION)}`,
    `version: ${VERSION}`,
    `data_source: ${dataSource}`,
    "oracle:",
    `  sql_client: ${collapseHome(client.sqlClient)}`,
    `  ready: ${ready}`,
    `  target: ${toonScalar(client.connectStr)}`,
    `  database: ${toonScalar(database)}`,
    `  cluster_nodes: ${instances.length}`,
    `targets_count: ${targets.length}`,
    formatToonArray("instances", defaultCols, instances, null, options.fields).trimEnd(),
    targets.length === 0
      ? "targets: 0 Oracle targets detected in this workspace"
      : formatToonArray("targets", ["id", "type", "source", "detail"], targets.slice(0, 8)).trimEnd(),
    formatHelp([
      "Run `oracle-exadata-axi doctor` to check SQLcl and wallet readiness",
      "Run `oracle-exadata-axi triage` for cluster-wide performance triage",
      "Run `oracle-exadata-axi smartscan` for Exadata Smart Scan offload ratios"
    ]).trimEnd()
  ];

  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
}

export function handleDoctor(client, options = {}) {
  const customClient = options["sql-client"] ? findBinary(options["sql-client"]) : "";
  const sqlclBin = customClient && !customClient.includes("sqlplus") ? customClient : findBinary(process.env.ODB_SQLCL_BIN || "sql");
  const sqlplusBin = customClient && customClient.includes("sqlplus") ? customClient : findBinary("sqlplus");
  const tnspingBin = findBinary("tnsping");
  const expdpBin = findBinary("expdp");
  const impdpBin = findBinary("impdp");
  const targets = discoverWorkspaceTargets(client);
  const walletFiles = targets.filter(t => t.type === "wallet-config");

  let readinessStatus = (sqlclBin || sqlplusBin) ? "ready_unverified" : "missing";
  let readinessDetail = (sqlclBin || sqlplusBin)
    ? "client present; pass `--live` to verify DB query"
    : "install SQLcl 25.2+ or Instant Client SQL*Plus";

  let exadataChecks = [];
  if (client.isLiveMode) {
    if (!client.isAvailable) {
      readinessStatus = "missing";
      readinessDetail = "SQLcl/SQL*Plus not found on PATH";
    } else {
      const probe = client.runPipeQuery("SELECT 'ok' FROM dual", "doctor");
      readinessStatus = probe.ok ? "ok" : "error";
      readinessDetail = probe.ok ? "query ok" : redactSecrets(String(probe.error || "connection failed").split("\n")[0]);
      if (probe.ok) {
        const exaSpec = buildExadataReadinessSql();
        const exaRes = client.runPipeQuery(exaSpec.sql, "doctor-exadata");
        if (exaRes.ok && exaRes.stdout) {
          const line = exaRes.stdout.split(/\r?\n/).find(l => l.includes("|"));
          if (line) {
            const parts = line.split("|").map(s => s.trim());
            if (parts.length >= 3 && /^\d+$/.test(parts[0])) {
              const cellCount = Number(parts[0]);
              const offloadVal = parts[1] || "UNKNOWN";
              const planDisplayVal = parts[2] || "UNKNOWN";
              exadataChecks = [
                {
                  check: "exadata_cells",
                  status: cellCount > 0 ? "ok" : "info",
                  detail: cellCount > 0 ? `${cellCount} storage cells visible via V$CELL` : "0 cells in V$CELL (non-Exadata or restricted)"
                },
                {
                  check: "cell_offload",
                  status: offloadVal === "TRUE" ? "ok" : (offloadVal === "FALSE" ? "warn" : "info"),
                  detail: `cell_offload_processing=${offloadVal}, plan_display=${planDisplayVal}`
                }
              ];
            }
          }
        }
      }
    }
  }

  const checks = [
    { check: "sqlcl", status: sqlclBin ? "ok" : "missing", detail: sqlclBin ? collapseHome(sqlclBin) : "install SQLcl 25.2+ (recommended -R 4)" },
    { check: "sqlplus", status: sqlplusBin ? "ok" : "missing", detail: sqlplusBin ? collapseHome(sqlplusBin) : "optional Instant Client SQL*Plus" },
    { check: "tnsping", status: tnspingBin ? "ok" : "missing", detail: tnspingBin ? "available" : "optional TNS readiness utility" },
    { check: "expdp", status: expdpBin ? "ok" : "missing", detail: "needed for Data Pump export" },
    { check: "impdp", status: impdpBin ? "ok" : "missing", detail: "needed for Data Pump import" },
    { check: "readiness", status: readinessStatus, detail: readinessDetail },
    ...exadataChecks,
    { check: "connection", status: client.hasInlinePassword ? "warn" : "ok", detail: client.hasInlinePassword ? `${client.connectStr} (prefer saved wallet dba_ai_conn)` : client.connectStr },
    { check: "wallet", status: (client.wallet || walletFiles.length > 0) ? "detected" : "none", detail: client.wallet || walletFiles.map(w => w.source).join("|") || "no wallet/TNS hints" },
    { check: "diag_pack_guard", status: client.noDiagPack ? "enabled" : "disabled", detail: client.noDiagPack ? "--no-diag-pack active" : "Diagnostics/Tuning Pack queries allowed" }
  ];

  const isReady = Boolean(sqlclBin || sqlplusBin) && (!client.isLiveMode || readinessStatus === "ok");
  const lines = [
    `summary: ${isReady ? "ready" : "attention-required"}`,
    `node_runtime: ${process.version}`,
    formatToonArray("checks", ["check", "status", "detail"], checks).trimEnd(),
    formatHelp([
      "Run `oracle-exadata-axi discover` to list workspace Oracle targets",
      "Run `oracle-exadata-axi triage --live` to inspect live cluster loads"
    ]).trimEnd()
  ];

  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
}

export function handleServices(options) {
  const allowed = ["capability", "domain", "use"];
  const fieldCheck = validateFields(options.fields, allowed);
  if (!fieldCheck.ok) failFields(fieldCheck);

  let list = SERVICE_DOMAINS;
  if (options.capability) {
    list = list.filter(s => s.capability.toLowerCase().includes(options.capability.toLowerCase()));
  }

  const lines = [`count: ${list.length} of ${SERVICE_DOMAINS.length} Oracle domains`];
  if (list.length === 0) {
    lines.push(`services: 0 Oracle domains found for ${toonScalar(options.capability)}`);
  } else {
    lines.push(formatToonArray("services", allowed, list, null, options.fields).trimEnd());
  }
  lines.push(formatHelp([
    "Run `oracle-exadata-axi recommend --goal <goal>` for goal-oriented suggestions",
    "Run `oracle-exadata-axi <command> --help` for subcommand reference"
  ]).trimEnd());

  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
}

export function handleRecommend(options) {
  const goal = (options.goal || "triage").toLowerCase();
  const goals = Object.keys(RECOMMENDATIONS);
  const recs = RECOMMENDATIONS[goal];
  if (!recs) {
    process.stdout.write(`error: unknown goal ${toonScalar(options.goal)}\n${formatHelp([`valid goals: ${goals.join(", ")}`])}`);
    process.exit(2);
  }

  const rows = recs.map(r => ({
    id: r[0],
    pattern: r[1],
    fit: r[2],
    command: r[3]
  }));

  const out = [
    `goal: ${goal}`,
    formatToonArray("paths", ["id", "pattern", "fit", "command"], rows).trimEnd(),
    formatHelp(["Run any recommended command above to begin analysis"]).trimEnd()
  ].join("\n") + "\n";

  process.stdout.write(out);
  process.exit(0);
}

export function handleDiscover(client, options = {}) {
  const allowed = ["id", "type", "source", "detail", "reason"];
  const defaultCols = ["id", "type", "source", "detail"];
  const fieldCheck = validateFields(options.fields, allowed);
  if (!fieldCheck.ok) failFields(fieldCheck);

  const discovered = discoverWorkspaceTargets(client).map(t => ({
    ...t,
    detail: options.full ? t.detail : (t.detail.length > 120 ? `${t.detail.slice(0, 120)}...` : t.detail),
    reason: options.full ? t.reason : (t.reason.length > 120 ? `${t.reason.slice(0, 120)}...` : t.reason)
  }));

  const lines = [`count: ${discovered.length} Oracle targets detected`];
  if (discovered.length === 0) {
    lines.push("targets: 0 Oracle targets detected in this workspace");
  } else {
    const cols = options.fields ? fieldCheck.fields : defaultCols;
    lines.push(formatToonArray("targets", cols, discovered).trimEnd());
  }
  lines.push(formatHelp([
    "Run `oracle-exadata-axi doctor` to check connection readiness",
    "Run `oracle-exadata-axi triage` to inspect cluster performance"
  ]).trimEnd());

  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(0);
}

function listSpec(kind, schemaArg) {
  const schema = sqlLiteral((schemaArg || "").toUpperCase());
  const ownerFilter = schemaArg ? ` owner = ${schema}` : " owner = user";
  const objectType = type => `SELECT owner || '|' || object_name || '|' || status FROM all_objects WHERE object_type = '${type}' AND${ownerFilter} ORDER BY owner, object_name`;
  const specs = {
    schemas: {
      fields: ["name", "status", "tablespace"],
      sql: "SELECT username || '|' || account_status || '|' || default_tablespace FROM dba_users ORDER BY username",
      fallbackFields: ["name", "common", "oracle_maintained"],
      fallbackSql: "SELECT username || '|' || common || '|' || oracle_maintained FROM all_users ORDER BY username"
    },
    users: {
      fields: ["name", "status", "tablespace"],
      sql: "SELECT username || '|' || account_status || '|' || default_tablespace FROM dba_users ORDER BY username",
      fallbackFields: ["name", "common", "oracle_maintained"],
      fallbackSql: "SELECT username || '|' || common || '|' || oracle_maintained FROM all_users ORDER BY username"
    },
    tables: { fields: ["schema", "name", "tablespace", "status"], sql: `SELECT owner || '|' || table_name || '|' || NVL(tablespace_name, 'NONE') || '|' || status FROM all_tables WHERE${ownerFilter} ORDER BY owner, table_name` },
    views: { fields: ["schema", "name"], sql: `SELECT owner || '|' || view_name FROM all_views WHERE${ownerFilter} ORDER BY owner, view_name` },
    indexes: { fields: ["schema", "name", "table", "status"], sql: `SELECT owner || '|' || index_name || '|' || table_name || '|' || status FROM all_indexes WHERE${ownerFilter} ORDER BY owner, index_name` },
    roles: {
      fields: ["name", "common", "inherited"],
      sql: "SELECT role || '|' || common || '|' || inherited FROM dba_roles ORDER BY role",
      fallbackFields: ["name"],
      fallbackSql: "SELECT role FROM session_roles ORDER BY role"
    },
    tablespaces: {
      fields: ["name", "status", "contents"],
      sql: "SELECT tablespace_name || '|' || status || '|' || contents FROM dba_tablespaces ORDER BY tablespace_name",
      fallbackFields: ["name", "status", "contents"],
      fallbackSql: "SELECT tablespace_name || '|' || status || '|' || contents FROM user_tablespaces ORDER BY tablespace_name"
    },
    sequences: { fields: ["schema", "name", "last_number"], sql: `SELECT sequence_owner || '|' || sequence_name || '|' || last_number FROM all_sequences WHERE${ownerFilter.replace("owner", "sequence_owner")} ORDER BY sequence_owner, sequence_name` },
    synonyms: { fields: ["schema", "name", "target_schema", "target"], sql: `SELECT owner || '|' || synonym_name || '|' || table_owner || '|' || table_name FROM all_synonyms WHERE${ownerFilter} ORDER BY owner, synonym_name` },
    packages: { fields: ["schema", "name", "status"], sql: objectType("PACKAGE") },
    procedures: { fields: ["schema", "name", "status"], sql: objectType("PROCEDURE") },
    functions: { fields: ["schema", "name", "status"], sql: objectType("FUNCTION") },
    triggers: { fields: ["schema", "name", "status"], sql: objectType("TRIGGER") },
    jobs: { fields: ["schema", "name", "enabled", "state"], sql: `SELECT owner || '|' || job_name || '|' || enabled || '|' || state FROM all_scheduler_jobs WHERE${ownerFilter} ORDER BY owner, job_name` }
  };
  return specs[kind] || null;
}

export function handleList(client, options) {
  const kind = (options.kind || "tables").toLowerCase();
  const schema = (options.schema || "APP").toUpperCase();
  const limit = parseInt(options.limit || "100", 10);
  const spec = listSpec(kind, options.schema);

  if (!spec) {
    const validKinds = "schemas, tables, views, indexes, users, roles, tablespaces, sequences, synonyms, packages, procedures, functions, triggers, jobs";
    process.stdout.write(`error: unknown list kind ${toonScalar(kind)}\n${formatHelp([`valid kinds: ${validKinds}`])}`);
    process.exit(2);
  }

  const fieldCheck = validateFields(options.fields, spec.fields);
  if (!fieldCheck.ok) failFields(fieldCheck);

  if (client.isLiveMode) {
    if (!client.isAvailable) {
      process.stdout.write(`error: live list requires SQLcl or SQL*Plus on PATH\n${formatHelp(["install SQLcl 25.2+ or omit `--live` for offline demo mode"])}`);
      process.exit(1);
    }
    let activeFields = spec.fields;
    let res = client.runPipeQuery(spec.sql, `list-${kind}`);
    if (!res.ok && spec.fallbackSql) {
      const fbRes = client.runPipeQuery(spec.fallbackSql, `list-${kind}-fallback`);
      if (fbRes.ok) {
        res = fbRes;
        activeFields = spec.fallbackFields;
      }
    }
    if (!res.ok) {
      process.stdout.write(`error: live list query failed: ${redactSecrets(String(res.error || "").split("\n")[0])}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor`"])}`);
      process.exit(1);
    }
    const rows = parsePipeRows(res.stdout, activeFields).slice(0, limit);
    if (rows.length === 0) {
      process.stdout.write(`${kind}: 0 rows found\n`);
      process.exit(0);
    }
    const out = [
      `count: ${rows.length} ${kind}`,
      `data_source: live`,
      formatToonArray(kind, activeFields, rows, null, options.fields).trimEnd(),
      formatHelp([`Run \`oracle-exadata-axi inspect --kind ${kind === "tables" ? "table" : "object"} --schema ${schema} --name <name> --live\` for details`]).trimEnd()
    ].join("\n") + "\n";
    process.stdout.write(out);
    process.exit(0);
  }

  let rows = [];
  if (kind === "tables") {
    rows = [
      { schema, name: "USERS", tablespace: "DATA", status: "VALID" },
      { schema, name: "ORDERS", tablespace: "DATA", status: "VALID" },
      { schema, name: "TELCO_CDR_2026", tablespace: "CDR_DATA", status: "PARTITIONED" }
    ];
  } else if (kind === "views") {
    rows = [
      { schema, name: "V_ACTIVE_USERS" },
      { schema, name: "V_DAILY_CDR_SUMMARY" }
    ];
  } else if (kind === "packages") {
    rows = [
      { schema, name: "PKG_USERS", status: "VALID" },
      { schema, name: "TELCO_PKG", status: "VALID" }
    ];
  } else if (kind === "roles") {
    rows = [
      { name: "CONNECT", common: "YES", inherited: "NO" },
      { name: "APP_ROLE", common: "NO", inherited: "NO" }
    ];
  } else if (kind === "tablespaces") {
    rows = [
      { name: "DATA", status: "ONLINE", contents: "PERMANENT" },
      { name: "CDR_DATA", status: "ONLINE", contents: "PERMANENT" }
    ];
  } else {
    rows = [Object.fromEntries(spec.fields.map((f, idx) => [f, idx === 0 ? schema : `${kind.toUpperCase()}_SAMPLE`]))];
  }

  rows = rows.slice(0, limit);
  const out = [
    `count: ${rows.length} ${kind}`,
    `data_source: demo`,
    formatToonArray(kind, spec.fields, rows, null, options.fields).trimEnd(),
    formatHelp([
      `Run \`oracle-exadata-axi inspect --kind ${kind === "tables" ? "table" : "object"} --schema ${schema} --name <name>\` for details`,
      "Run `oracle-exadata-axi triage` for cluster triage"
    ]).trimEnd()
  ].join("\n") + "\n";

  process.stdout.write(out);
  process.exit(0);
}

function inspectSpec(kind, name, schema = "") {
  const literal = sqlLiteral(String(name).toUpperCase());
  const owner = sqlLiteral(String(schema || "").toUpperCase());
  const ownerClause = schema ? ` AND owner = ${owner}` : "";
  const objectText = type => `SELECT owner || '|' || object_name || '|' || object_type || '|' || status || '|' || last_ddl_time FROM all_objects WHERE object_type = '${type}' AND object_name = ${literal}${ownerClause}`;
  const specs = {
    database: { sql: "SELECT name || '|' || open_mode || '|' || database_role || '|' || platform_name FROM v$database" },
    schema: {
      sql: `SELECT username || '|' || account_status || '|' || default_tablespace || '|' || temporary_tablespace FROM dba_users WHERE username = ${literal}`,
      fallbackSql: `SELECT username || '|' || user_id || '|' || common || '|' || oracle_maintained || '|' || TO_CHAR(created, 'YYYY-MM-DD') FROM all_users WHERE username = ${literal}`
    },
    user: {
      sql: `SELECT username || '|' || account_status || '|' || default_tablespace || '|' || temporary_tablespace FROM dba_users WHERE username = ${literal}`,
      fallbackSql: `SELECT username || '|' || user_id || '|' || common || '|' || oracle_maintained || '|' || TO_CHAR(created, 'YYYY-MM-DD') FROM all_users WHERE username = ${literal}`
    },
    table: { sql: `SELECT owner || '|' || table_name || '|' || column_name || '|' || data_type || '|' || nullable FROM all_tab_columns WHERE table_name = ${literal}${ownerClause} ORDER BY owner, column_id` },
    view: { sql: `SELECT owner || '|' || view_name || '|' || text_length || '|' || REPLACE(REPLACE(NVL(text_vc, ''), CHR(10), ' '), CHR(13), ' ') FROM all_views WHERE view_name = ${literal}${ownerClause}` },
    index: { sql: `SELECT owner || '|' || index_name || '|' || table_name || '|' || uniqueness || '|' || status FROM all_indexes WHERE index_name = ${literal}${ownerClause}` },
    role: {
      sql: `SELECT grantee || '|' || granted_role || '|' || admin_option || '|' || default_role FROM dba_role_privs WHERE grantee = ${literal} OR granted_role = ${literal} ORDER BY grantee, granted_role`,
      fallbackSql: `SELECT username || '|' || granted_role || '|' || admin_option || '|' || default_role FROM user_role_privs WHERE granted_role = ${literal} ORDER BY granted_role`
    },
    tablespace: {
      sql: `SELECT tablespace_name || '|' || status || '|' || contents || '|' || extent_management FROM dba_tablespaces WHERE tablespace_name = ${literal}`,
      fallbackSql: `SELECT tablespace_name || '|' || status || '|' || contents || '|' || extent_management FROM user_tablespaces WHERE tablespace_name = ${literal}`
    },
    sequence: { sql: `SELECT sequence_owner || '|' || sequence_name || '|' || min_value || '|' || max_value || '|' || increment_by || '|' || last_number FROM all_sequences WHERE sequence_name = ${literal}${schema ? ` AND sequence_owner = ${owner}` : ""}` },
    package: { sql: objectText("PACKAGE") },
    "package-body": { sql: objectText("PACKAGE BODY") },
    procedure: { sql: objectText("PROCEDURE") },
    function: { sql: objectText("FUNCTION") },
    trigger: { sql: `SELECT owner || '|' || trigger_name || '|' || table_owner || '.' || table_name || '|' || trigger_type || '|' || triggering_event || '|' || status FROM all_triggers WHERE trigger_name = ${literal}${ownerClause}` },
    job: { sql: `SELECT owner || '|' || job_name || '|' || enabled || '|' || state || '|' || job_action FROM all_scheduler_jobs WHERE job_name = ${literal}${ownerClause}` }
  };
  return specs[kind] || null;
}

export function handleInspect(client, options) {
  const kind = (options.kind || "table").toLowerCase();
  const name = (options.name || "USERS").toUpperCase();
  const schema = (options.schema || "APP").toUpperCase();
  const spec = inspectSpec(kind, name, options.schema);

  if (!spec) {
    const validKinds = "database, schema, table, view, index, user, role, tablespace, sequence, package, package-body, procedure, function, trigger, job";
    process.stdout.write(`error: unknown inspect kind ${toonScalar(kind)}\n${formatHelp([`valid kinds: ${validKinds}`])}`);
    process.exit(2);
  }

  if (client.isLiveMode) {
    if (!client.isAvailable) {
      process.stdout.write(`error: live inspect requires SQLcl or SQL*Plus on PATH\n${formatHelp(["install SQLcl 25.2+ or omit `--live` for offline demo mode"])}`);
      process.exit(1);
    }

    if (kind === "table") {
      const nameCheck = validateOracleIdent(name, "--name");
      if (!nameCheck.ok) {
        process.stdout.write(`error: ${nameCheck.error}\n${formatHelp(["Pass a valid Oracle table name"])}`);
        process.exit(2);
      }
      if (options.schema) {
        const schemaCheck = validateOracleIdent(options.schema, "--schema");
        if (!schemaCheck.ok) {
          process.stdout.write(`error: ${schemaCheck.error}\n${formatHelp(["Pass a valid Oracle schema name"])}`);
          process.exit(2);
        }
      }

      const ownerClause = options.schema ? ` AND t.owner = '${String(options.schema).toUpperCase()}'` : "";
      const metaSql = `SELECT t.owner || '|' || t.table_name || '|' || NVL(t.tablespace_name, 'NONE') || '|' || t.partitioned || '|' || NVL(pt.partitioning_type, 'NONE') || '|' || COALESCE(t.compression, pt.def_compression, 'DISABLED') || '|' || COALESCE(t.compress_for, pt.def_compress_for, 'NONE') || '|' || NVL(TO_CHAR(t.num_rows), 'N/A') || '|' || NVL(TO_CHAR(t.blocks), 'N/A') || '|' || NVL(TO_CHAR(t.last_analyzed, 'YYYY-MM-DD HH24:MI'), 'N/A') || '|' || COALESCE(t.cell_flash_cache, pt.def_cell_flash_cache, 'DEFAULT')
FROM all_tables t
LEFT JOIN all_part_tables pt ON t.owner = pt.owner AND t.table_name = pt.table_name
WHERE t.table_name = '${nameCheck.value}'${ownerClause}
FETCH FIRST 1 ROWS ONLY`;

      const metaRes = client.runPipeQuery(metaSql, "inspect-table-meta");
      const colRes = client.runPipeQuery(spec.sql, "inspect-table");
      if (!colRes.ok) {
        process.stdout.write(`error: live inspect query failed: ${redactSecrets(String(colRes.error || "").split("\n")[0])}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor`"])}`);
        process.exit(1);
      }

      const lines = [
        "inspect:",
        "  data_source: live",
        `  kind: ${toonScalar(kind)}`,
        `  name: ${toonScalar(name)}`
      ];

      if (metaRes.ok && metaRes.stdout) {
        const metaParts = (metaRes.stdout.split(/\r?\n/)[0] || "").split("|");
        if (metaParts.length >= 10) {
          lines.push(`  schema: ${toonScalar(metaParts[0].trim())}`);
          lines.push(`  tablespace: ${toonScalar(metaParts[2].trim())}`);
          lines.push(`  partitioned: ${toonScalar(metaParts[3].trim())}`);
          lines.push(`  partitioning_type: ${toonScalar(metaParts[4].trim())}`);
          lines.push(`  compression: ${toonScalar(metaParts[5].trim())}`);
          lines.push(`  compress_for: ${toonScalar(metaParts[6].trim())}`);
          lines.push(`  num_rows: ${toonScalar(metaParts[7].trim())}`);
          lines.push(`  blocks: ${toonScalar(metaParts[8].trim())}`);
          lines.push(`  last_analyzed: ${toonScalar(metaParts[9].trim())}`);
          if (metaParts.length >= 11) {
            lines.push(`  cell_flash_cache: ${toonScalar(metaParts[10].trim())}`);
          }
        }
      }

      const colLines = String(colRes.stdout || "").split(/\r?\n/).filter(l => l.includes("|"));
      if (colLines.length > 0) {
        lines.push(`  column_count: ${colLines.length}`);
        if (colLines.length > 255) {
          lines.push(`  row_chaining_risk: "HIGH (>255 columns causes intra-block row chaining; verify Exadata 19.3+ Smart In-Memory Columnar Cache)"`);
        }
        const lobCount = colLines.filter(l => {
          const dt = (l.split("|")[3] || "").trim().toUpperCase();
          return /^(CLOB|NCLOB|BLOB|LONG|LONG RAW|XMLTYPE)$/.test(dt);
        }).length;
        if (lobCount > 0) {
          lines.push(`  lob_columns: "${lobCount} (out-of-line LOBs bypass Smart Scan when projected via SELECT *)"`);
        }
      }

      const sanitized = sanitizeSecretColumns(colRes.stdout);
      const body = options.full ? sanitized : (sanitized.length > PREVIEW_LIMIT ? `${sanitized.slice(0, PREVIEW_LIMIT)}... (truncated, ${sanitized.length} chars total)` : sanitized);
      lines.push(`  output: ${toonScalar(body)}`);
      if (!options.full && sanitized.length > PREVIEW_LIMIT) {
        lines.push(formatHelp([`Run \`oracle-exadata-axi inspect --kind ${kind} --name ${name} --live --full\` for complete sanitized output`]).trimEnd());
      }
      process.stdout.write(`${lines.join("\n")}\n`);
      process.exit(0);
    }

    if (["package", "package-body", "procedure", "function", "trigger"].includes(kind)) {
      let res = client.runPipeQuery(spec.sql, `inspect-${kind}`);
    if (!res.ok && spec.fallbackSql) {
      const fbRes = client.runPipeQuery(spec.fallbackSql, `inspect-${kind}-fallback`);
      if (fbRes.ok) res = fbRes;
    }
      if (!res.ok) {
        process.stdout.write(`error: live inspect query failed: ${redactSecrets(String(res.error || "").split("\n")[0])}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor`"])}`);
        process.exit(1);
      }

      const srcSpec = buildSourceSql({
        name,
        schema: options.schema,
        type: kind === "package" ? "all" : kind
      }, "all_source");

      let rawSource = "";
      if (srcSpec.ok) {
        let srcRes = client.runPipeQuery(srcSpec.sql, "inspect-source");
        if (!srcRes.ok || !srcRes.stdout.trim()) {
          const dbaSpec = buildSourceSql({
            name,
            schema: options.schema,
            type: kind === "package" ? "all" : kind
          }, "dba_source");
          if (dbaSpec.ok) srcRes = client.runPipeQuery(dbaSpec.sql, "inspect-source-dba");
        }
        if (srcRes.ok && srcRes.stdout.trim()) {
          rawSource = formatPlsqlSourceLines(srcRes.stdout, name);
        }
      }

      const sanitizedMeta = sanitizeSecretColumns(res.stdout);
      const lines = [
        "inspect:",
        "  data_source: live",
        `  kind: ${toonScalar(kind)}`,
        `  name: ${toonScalar(name)}`,
        `  output: ${toonScalar(sanitizedMeta)}`
      ];

      if (rawSource) {
        const redactedSource = redactSecrets(rawSource);
        const body = options.full
          ? redactedSource
          : truncateWithHint(redactedSource, SOURCE_PREVIEW_LIMIT, `oracle-exadata-axi source --name ${name}${options.schema ? ` --schema ${schema}` : ""} --live`);
        lines.push("source:");
        lines.push(body.trimEnd());
      } else {
        lines.push(`source: 0 lines found for ${name}`);
      }

      process.stdout.write(`${lines.join("\n")}\n`);
      process.exit(0);
    }

    let res = client.runPipeQuery(spec.sql, `inspect-${kind}`);
    if (!res.ok && spec.fallbackSql) {
      const fbRes = client.runPipeQuery(spec.fallbackSql, `inspect-${kind}-fallback`);
      if (fbRes.ok) res = fbRes;
    }
    if (!res.ok) {
      process.stdout.write(`error: live inspect query failed: ${redactSecrets(String(res.error || "").split("\n")[0])}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor`"])}`);
      process.exit(1);
    }
    const sanitized = sanitizeSecretColumns(res.stdout);
    const body = options.full ? sanitized : (sanitized.length > PREVIEW_LIMIT ? `${sanitized.slice(0, PREVIEW_LIMIT)}... (truncated, ${sanitized.length} chars total)` : sanitized);
    const lines = [
      "inspect:",
      "  data_source: live",
      `  kind: ${toonScalar(kind)}`,
      `  name: ${toonScalar(name)}`,
      `  output: ${toonScalar(body)}`
    ];
    if (!options.full && sanitized.length > PREVIEW_LIMIT) {
      lines.push(formatHelp([`Run \`oracle-exadata-axi inspect --kind ${kind} --name ${name} --live --full\` for complete sanitized output`]).trimEnd());
    }
    process.stdout.write(`${lines.join("\n")}\n`);
    process.exit(0);
  }

  let out = `object_inspection:\n`;
  out += `  data_source: demo\n`;
  out += `  kind: ${kind}\n`;
  out += `  schema: ${schema}\n`;
  out += `  name: ${name}\n`;
  out += `  status: VALID\n`;

  if (kind === "table") {
    out += `  tablespace: DATA\n`;
    out += `  compression: QUERY HIGH (HCC)\n`;
    out += `  smart_scan_eligible: YES\n`;
    out += `  storage_index_enabled: YES\n\n`;

    const columns = [
      { column_name: "ID", data_type: "NUMBER", nullable: "N", indexed: "YES (PK)" },
      { column_name: "MSISDN", data_type: "VARCHAR2(15)", nullable: "N", indexed: "YES" },
      { column_name: "CREATED_AT", data_type: "TIMESTAMP", nullable: "N", indexed: "PARTITION_KEY" }
    ];

    out += formatToonArray("columns", ["column_name", "data_type", "nullable", "indexed"], columns);
    out += "\n";
    out += formatHelp([`Run \`oracle-exadata-axi antipatterns --schema ${schema}\` to check for datatype mismatch queries`]);
  } else if (["package", "package-body", "procedure", "function", "trigger"].includes(kind)) {
    out += `  note: "offline demo preview (no database queried); pass --live or analyze local files with antipatterns --file <path>"\n\n`;
    out += formatHelp([
      `Run \`oracle-exadata-axi source --name ${name} --schema ${schema} --live\` to read live PL/SQL source`,
      `Run \`oracle-exadata-axi antipatterns --file <path.pkb>\` to analyze a local PL/SQL file`
    ]);
  } else {
    out += `  note: "offline demo preview (no database queried); pass --live to inspect real database metadata"\n\n`;
    out += formatHelp([`Run \`oracle-exadata-axi inspect --kind ${kind} --name ${name} --schema ${schema} --live\` for live metadata`]);
  }

  process.stdout.write(out);
  process.exit(0);
}

function formatPlsqlSourceLines(rawStdout, objectName) {
  const lines = String(rawStdout || "")
    .split(/\r?\n/)
    .filter(l => l.trim() && !/^SQL>/.test(l.trim()) && !/^Connected\./i.test(l.trim()) && !/^Disconnected/i.test(l.trim()));

  const out = [];
  let currentSection = "";
  for (const line of lines) {
    const parts = line.split("|");
    if (parts.length < 4) {
      out.push(`  ${line}`);
      continue;
    }
    const owner = parts[0].trim();
    const type = parts[1].trim();
    const lineNo = parts[2].trim();
    const text = parts.slice(3).join("|");
    const section = `${owner}.${objectName} (${type})`;
    if (section !== currentSection) {
      currentSection = section;
      out.push(`  -- ${section}`);
    }
    out.push(`  ${lineNo}: ${text}`);
  }
  return out.join("\n");
}

export function handleSource(client, options) {
  if (options.file) {
    let range = null;
    if (options.lines) {
      const rangeCheck = validateLineRange(options.lines);
      if (!rangeCheck.ok) {
        process.stdout.write(`error: ${rangeCheck.error}\n${formatHelp(["Pass a valid line range (e.g. --lines 1:200)"])}`);
        process.exit(2);
      }
      range = rangeCheck;
    }

    const filePath = path.resolve(client.cwd, options.file);
    if (!fs.existsSync(filePath)) {
      process.stdout.write(`error: file not found ${toonScalar(options.file)}\n${formatHelp(["specify a valid PL/SQL or SQL file path"])}`);
      process.exit(1);
    }

    const rawMax = options["max-mb"] ?? process.env.ORACLE_EXADATA_AXI_MAX_FILE_MB;
    const maxMb = rawMax && /^\d+$/.test(String(rawMax)) && Number(rawMax) > 0 ? Number(rawMax) : 50;
    const stat = fs.statSync(filePath);
    if (stat.size > maxMb * 1024 * 1024) {
      const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
      process.stdout.write(`error: file ${toonScalar(options.file)} exceeds size limit (${sizeMb} MB > ${maxMb} MB)\n${formatHelp(["pass `--max-mb <n>` to raise the limit"])}`);
      process.exit(1);
    }

    const allLines = redactSecrets(fs.readFileSync(filePath, "utf8")).split(/\r?\n/);
    const start = range ? range.start : 1;
    const end = range ? Math.min(range.end, allLines.length) : allLines.length;
    const numbered = [];
    for (let idx = start; idx <= end; idx++) {
      numbered.push(`  ${idx}: ${allLines[idx - 1]}`);
    }
    const formatted = numbered.join("\n");
    const body = (options.full || options.lines)
      ? formatted
      : truncateWithHint(formatted, SOURCE_PREVIEW_LIMIT, `oracle-exadata-axi source --file ${options.file}`);

    const out = [
      "source:",
      "  data_source: file",
      `  file: ${toonScalar(displayPath(filePath, client.cwd))}`,
      `  total_lines: ${allLines.length}`,
      ...(options.lines ? [`  lines: ${options.lines}`] : []),
      body.trimEnd(),
      formatHelp([`Run \`oracle-exadata-axi antipatterns --file ${options.file}\` to analyze for Exadata/RAC anti-patterns`]).trimEnd()
    ].join("\n") + "\n";

    process.stdout.write(out);
    process.exit(0);
  }

  const allSpec = buildSourceSql(options, "all_source");
  if (!allSpec.ok) {
    process.stdout.write(`error: ${allSpec.error}\n${formatHelp(allSpec.help || ["Run `oracle-exadata-axi source --help` for usage"])}`);
    process.exit(2);
  }

  const name = allSpec.name;
  const schema = (options.schema || "TELCO").toUpperCase();
  const typeKey = allSpec.typeKey;

  if (client.isLiveMode) {
    if (!client.isAvailable) {
      process.stdout.write(`error: live source lookup requires SQLcl or SQL*Plus on PATH\n${formatHelp(["install SQLcl 25.2+ or omit `--live` for offline demo mode"])}`);
      process.exit(1);
    }

    let sourceView = "all_source";
    let res = client.runPipeQuery(allSpec.sql, "source");
    if (!res.ok || !res.stdout.trim()) {
      const dbaSpec = buildSourceSql(options, "dba_source");
      if (dbaSpec.ok) {
        const dbaRes = client.runPipeQuery(dbaSpec.sql, "source-dba");
        if (dbaRes.ok && dbaRes.stdout.trim()) {
          res = dbaRes;
          sourceView = "dba_source";
        }
      }
    }

    if (!res.ok) {
      process.stdout.write(`error: live source query failed: ${redactSecrets(String(res.error || "").split("\n")[0])}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor`"])}`);
      process.exit(1);
    }

    let errorsBlock = "";
    if (options.errors) {
      const errSpec = buildCompileErrorsSql(options, sourceView === "dba_source" ? "dba_errors" : "all_errors");
      if (errSpec.ok) {
        let errRes = client.runPipeQuery(errSpec.sql, "source-errors");
        if ((!errRes.ok || !errRes.stdout.trim()) && sourceView === "all_source") {
          const dbaErrSpec = buildCompileErrorsSql(options, "dba_errors");
          if (dbaErrSpec.ok) errRes = client.runPipeQuery(dbaErrSpec.sql, "source-dba-errors");
        }
        if (errRes.ok) {
          const errRows = errRes.stdout.trim() ? parsePipeRows(errRes.stdout, errSpec.columns) : [];
          errorsBlock = formatToonArray("compile_errors", errSpec.columns, errRows).trimEnd();
        }
      }
    }

    if (!res.stdout.trim()) {
      const emptyOut = [
        `source: 0 lines found for ${name}`,
        ...(errorsBlock ? [errorsBlock] : []),
        formatHelp([
          `Run \`oracle-exadata-axi list --kind packages --schema ${schema} --live\` to verify object name and owner`,
          "Confirm `SELECT ON SYS.DBA_SOURCE` or `ALL_SOURCE` visibility if querying another schema"
        ]).trimEnd()
      ].join("\n") + "\n";
      process.stdout.write(emptyOut);
      process.exit(0);
    }

    const formatted = redactSecrets(formatPlsqlSourceLines(res.stdout, name));
    const lineCount = formatted.split("\n").filter(l => /^\s+\d+:/.test(l)).length;
    const body = (options.full || options.lines)
      ? formatted
      : truncateWithHint(formatted, SOURCE_PREVIEW_LIMIT, `oracle-exadata-axi source --name ${name}${options.schema ? ` --schema ${schema}` : ""} --live`);

    const out = [
      "source:",
      "  data_source: live",
      `  view: ${sourceView}`,
      ...(options.schema ? [`  schema: ${schema}`] : []),
      `  name: ${name}`,
      `  type: ${typeKey}`,
      ...(options.lines ? [`  lines: ${options.lines}`] : []),
      `  line_count: ${lineCount}`,
      body.trimEnd(),
      ...(errorsBlock ? [errorsBlock] : [])
    ].join("\n") + "\n";

    process.stdout.write(out);
    process.exit(0);
  }

  const demoLines = [
    `  -- ${schema}.${name} (PACKAGE)`,
    `  1: CREATE OR REPLACE PACKAGE ${schema}.${name} AS`,
    `  2:   FUNCTION validate_subscriber(p_msisdn IN VARCHAR2) RETURN NUMBER;`,
    `  3:   PROCEDURE rate_cdr_batch(p_batch_id IN NUMBER);`,
    `  4: END ${name};`,
    `  -- ${schema}.${name} (PACKAGE BODY)`,
    `  1: CREATE OR REPLACE PACKAGE BODY ${schema}.${name} AS`,
    `  2:   FUNCTION validate_subscriber(p_msisdn IN VARCHAR2) RETURN NUMBER IS`,
    `  3:     v_cnt NUMBER;`,
    `  4:   BEGIN`,
    `  5:     SELECT COUNT(*) INTO v_cnt FROM subscribers WHERE msisdn = p_msisdn;`,
    `  6:     RETURN CASE WHEN v_cnt > 0 THEN 1 ELSE 0 END;`,
    `  7:   END validate_subscriber;`,
    `  8: END ${name};`
  ];

  let selected = demoLines;
  if (options.lines) {
    const [start, end] = options.lines.split(":").map(Number);
    selected = demoLines.filter((l) => {
      const m = l.match(/^\s+(\d+):/);
      if (!m) return true;
      const n = Number(m[1]);
      return n >= start && n <= end;
    });
  }

  const out = [
    "source:",
    "  data_source: demo",
    `  note: "offline demo sample (no database queried); pass --live or --file <path>"`,
    `  schema: ${schema}`,
    `  name: ${name}`,
    `  type: ${typeKey}`,
    ...(options.lines ? [`  lines: ${options.lines}`] : []),
    selected.join("\n"),
    formatHelp([
      `Run \`oracle-exadata-axi source --name ${name} --schema ${schema} --live\` to read live PL/SQL source`,
      `Pass \`--lines 1:200\` or \`--full\` for large package bodies`
    ]).trimEnd()
  ].join("\n") + "\n";

  process.stdout.write(out);
  process.exit(0);
}

function applyLimit(sql, limitValue) {
  if (!limitValue) return sql;
  const limit = parseInt(limitValue, 10);
  if (!Number.isInteger(limit) || limit < 1) return sql;
  if (/\b(fetch\s+first|rownum\s*<=)\b/i.test(sql)) return sql;
  return `SELECT * FROM (\n${sql.replace(/;+\s*$/, "")}\n) oracle_axi_limited FETCH FIRST ${limit} ROWS ONLY`;
}

export function handleQuery(client, options) {
  let sql = options.sql || null;
  if (!sql && options.file) {
    const filePath = path.resolve(client.cwd, options.file);
    if (!fs.existsSync(filePath)) {
      process.stdout.write(`error: file not found ${toonScalar(options.file)}\n${formatHelp(["specify a valid SQL file path"])}`);
      process.exit(1);
    }
    try {
      sql = fs.readFileSync(filePath, "utf8");
    } catch (e) {
      process.stdout.write(`error: failed to read file ${toonScalar(options.file)}: ${e.message}\n${formatHelp(["verify file permissions"])}`);
      process.exit(1);
    }
  }

  if (!sql) {
    process.stdout.write(`error: query requires either --sql "..." or --file <path>\n${formatHelp(['oracle-exadata-axi query --sql "select * from dual"'])}`);
    process.exit(2);
  }

  const check = validateReadOnlySql(sql);
  if (!check.ok) {
    process.stdout.write(`error: ${check.error}\n${formatHelp(["mutating DDL/DML, multi-statement SQL, and host directives are prohibited in query mode"])}`);
    process.exit(1);
  }

  const finalSql = applyLimit(sql, options.limit);
  if (client.isLiveMode) {
    if (!client.isAvailable) {
      process.stdout.write(`error: live query requires SQLcl or SQL*Plus on PATH\n${formatHelp(["install SQLcl 25.2+ or omit `--live` for offline demo mode"])}`);
      process.exit(1);
    }
    const res = client.runSql(finalSql, "query", { colsep: "|" });
    if (res.ok) {
      let out = sanitizeSecretColumns(res.stdout);
      if (!options.full && out.length > RESULT_LIMIT) {
        out = truncateWithHint(out, RESULT_LIMIT, "oracle-exadata-axi query");
      }
      process.stdout.write(`query_result:\n  data_source: live\n${out}\n`);
      process.exit(0);
    }
    const reason = redactSecrets(String(res.error || "execution failed").split("\n")[0]);
    process.stdout.write(`error: live query failed: ${reason}\n${formatHelp(["verify connection with `oracle-exadata-axi doctor` or omit `--live` for offline demo mode"])}`);
    process.exit(1);
  }

  let out = `query_result:\n`;
  out += `  status: simulated_result\n`;
  out += `  data_source: demo\n`;
  out += `  sql: ${toonScalar(redactSecrets(sql.slice(0, 100)))}\n`;
  out += `  rows[1]{dummy}:\n    X\n`;
  process.stdout.write(out);
  process.exit(0);
}

export function handleCreate(client, options) {
  const kind = (options.kind || "table").toLowerCase();
  const name = (options.name || "NEW_OBJECT").toUpperCase();
  const schema = (options.schema || "APP").toUpperCase();
  const plan = `CREATE ${kind.toUpperCase()} ${schema}.${name} (id NUMBER, name VARCHAR2(100));`;

  if (!options.execute) {
    let out = `create_plan:\n`;
    out += `  mode: dry-run\n`;
    out += `  kind: ${kind}\n`;
    out += `  target: ${schema}.${name}\n`;
    out += `  sql: "${plan}"\n\n`;
    out += formatHelp(["Run with `--execute` to apply this creation plan"]);
    process.stdout.write(out);
    process.exit(0);
  }

  if (client.isLiveMode) {
    let out = `create_result:\n`;
    out += `  status: manual_execution_required\n`;
    out += `  data_source: live\n`;
    out += `  mode: plan-only\n`;
    out += `  target: ${schema}.${name}\n`;
    out += `  sql: "${plan}"\n\n`;
    out += formatHelp(["oracle-exadata-axi enforces read-only sessions; execute the reviewed SQL manually as a privileged DBA"]);
    process.stdout.write(out);
    process.exit(0);
  }

  let out = `create_result:\n`;
  out += `  status: simulated_executed\n`;
  out += `  data_source: demo\n`;
  out += `  target: ${schema}.${name}\n`;
  out += `  result: "Object created successfully"\n`;
  process.stdout.write(out);
  process.exit(0);
}

export function handleDrop(client, options) {
  const kind = (options.kind || "table").toLowerCase();
  const name = (options.name || "TARGET_OBJECT").toUpperCase();
  const schema = (options.schema || "APP").toUpperCase();
  const confirm = options.confirm ? options.confirm.toUpperCase() : null;

  if (!options.execute || confirm !== name) {
    let out = `drop_plan:\n`;
    out += `  mode: dry-run (blocked)\n`;
    out += `  kind: ${kind}\n`;
    out += `  target: ${schema}.${name}\n`;
    out += `  destructive: true\n`;
    out += `  sql: "DROP ${kind.toUpperCase()} ${schema}.${name};"\n\n`;
    out += formatHelp([`Destructive operation requires \`--execute --confirm ${name}\``]);
    process.stdout.write(out);
    process.exit(1);
  }

  if (client.isLiveMode) {
    let out = `drop_result:\n`;
    out += `  status: manual_execution_required\n`;
    out += `  data_source: live\n`;
    out += `  mode: plan-only\n`;
    out += `  target: ${schema}.${name}\n`;
    out += `  sql: "DROP ${kind.toUpperCase()} ${schema}.${name};"\n\n`;
    out += formatHelp(["oracle-exadata-axi enforces read-only sessions; execute the reviewed DROP statement manually as a privileged DBA"]);
    process.stdout.write(out);
    process.exit(0);
  }

  let out = `drop_result:\n`;
  out += `  status: simulated_executed\n`;
  out += `  data_source: demo\n`;
  out += `  target: ${schema}.${name}\n`;
  out += `  result: "Object dropped successfully"\n`;
  process.stdout.write(out);
  process.exit(0);
}

export function handleExport(client, options) {
  const schema = (options.schema || "APP").toUpperCase();
  const file = options.file || `${schema.toLowerCase()}.dmp`;

  if (!options.execute) {
    let out = `export_plan:\n`;
    out += `  mode: dry-run\n`;
    out += `  schema: ${schema}\n`;
    out += `  dump_file: ${file}\n`;
    out += `  command: "expdp DIRECTORY=DATA_PUMP_DIR DUMPFILE=${file} SCHEMAS=${schema}"\n\n`;
    out += formatHelp(["Run with `--execute` to trigger Data Pump export"]);
    process.stdout.write(out);
    process.exit(0);
  }

  if (client.isLiveMode) {
    let out = `export_result:\n`;
    out += `  status: manual_execution_required\n`;
    out += `  data_source: live\n`;
    out += `  mode: plan-only\n`;
    out += `  file: ${file}\n`;
    out += `  command: "expdp DIRECTORY=DATA_PUMP_DIR DUMPFILE=${file} SCHEMAS=${schema}"\n\n`;
    out += formatHelp(["Run the reviewed Data Pump export command directly on the database host"]);
    process.stdout.write(out);
    process.exit(0);
  }

  let out = `export_result:\n`;
  out += `  status: simulated_executed\n`;
  out += `  data_source: demo\n`;
  out += `  file: ${file}\n`;
  out += `  result: "Export completed successfully"\n`;
  process.stdout.write(out);
  process.exit(0);
}

export function handleImport(client, options) {
  const schema = (options.schema || "APP").toUpperCase();
  const file = options.file || `${schema.toLowerCase()}.dmp`;
  const confirm = options.confirm ? options.confirm.toUpperCase() : null;

  if (!options.execute || confirm !== schema) {
    let out = `import_plan:\n`;
    out += `  mode: dry-run (blocked)\n`;
    out += `  schema: ${schema}\n`;
    out += `  dump_file: ${file}\n`;
    out += `  command: "impdp DIRECTORY=DATA_PUMP_DIR DUMPFILE=${file} SCHEMAS=${schema}"\n\n`;
    out += formatHelp([`Import requires \`--execute --confirm ${schema}\` to prevent accidental overwrite`]);
    process.stdout.write(out);
    process.exit(1);
  }

  if (client.isLiveMode) {
    let out = `import_result:\n`;
    out += `  status: manual_execution_required\n`;
    out += `  data_source: live\n`;
    out += `  mode: plan-only\n`;
    out += `  schema: ${schema}\n`;
    out += `  command: "impdp DIRECTORY=DATA_PUMP_DIR DUMPFILE=${file} SCHEMAS=${schema}"\n\n`;
    out += formatHelp(["Run the reviewed Data Pump import command directly on the database host"]);
    process.stdout.write(out);
    process.exit(0);
  }

  let out = `import_result:\n`;
  out += `  status: simulated_executed\n`;
  out += `  data_source: demo\n`;
  out += `  schema: ${schema}\n`;
  out += `  result: "Import completed successfully"\n`;
  process.stdout.write(out);
  process.exit(0);
}

export function handleMaintenance(client, options) {
  const action = (options.action || "gather-stats").toLowerCase();
  const target = (options.target || "APP").toUpperCase();
  const confirm = options.confirm;
  const actionCommandMap = {
    "gather-stats": `EXEC DBMS_STATS.GATHER_SCHEMA_STATS(ownname => '${target}', estimate_percent => DBMS_STATS.AUTO_SAMPLE_SIZE, cascade => TRUE);`,
    "rebuild-index": `ALTER INDEX ${target} REBUILD ONLINE;`,
    "compile-invalid": `EXEC UTL_RECOMP.RECOMP_PARALLEL(4, '${target}');`,
    "purge-recyclebin": "PURGE RECYCLEBIN;"
  };
  const callSql = actionCommandMap[action];
  if (!callSql) {
    process.stdout.write(`error: unknown maintenance action ${toonScalar(action)}\n${formatHelp(["valid actions: gather-stats, rebuild-index, compile-invalid, purge-recyclebin"])}`);
    process.exit(2);
  }

  if (action === "purge-recyclebin" && (!options.execute || confirm !== "recyclebin")) {
    let out = `maintenance_plan:\n`;
    out += `  mode: dry-run (blocked)\n`;
    out += `  action: purge-recyclebin\n`;
    out += `  command: "${callSql}"\n\n`;
    out += formatHelp(["Purging recyclebin requires `--execute --confirm recyclebin`"]);
    process.stdout.write(out);
    process.exit(1);
  }

  if (!options.execute) {
    let out = `maintenance_plan:\n`;
    out += `  mode: dry-run\n`;
    out += `  action: ${action}\n`;
    out += `  target: ${target}\n`;
    out += `  call: "${callSql}"\n\n`;
    out += formatHelp(["Run with `--execute` to apply maintenance"]);
    process.stdout.write(out);
    process.exit(0);
  }

  if (client.isLiveMode) {
    let out = `maintenance_result:\n`;
    out += `  status: manual_execution_required\n`;
    out += `  data_source: live\n`;
    out += `  mode: plan-only\n`;
    out += `  action: ${action}\n`;
    out += `  target: ${target}\n`;
    out += `  call: "${callSql}"\n\n`;
    out += formatHelp(["oracle-exadata-axi enforces read-only sessions; execute the reviewed maintenance command manually"]);
    process.stdout.write(out);
    process.exit(0);
  }

  let out = `maintenance_result:\n`;
  out += `  status: simulated_executed\n`;
  out += `  data_source: demo\n`;
  out += `  action: ${action}\n`;
  out += `  target: ${target}\n`;
  out += `  call: "${callSql}"\n`;
  out += `  result: "Maintenance operation completed successfully"\n`;
  process.stdout.write(out);
  process.exit(0);
}

export function handleKill(client, options) {
  const sid = options.sid;
  const serial = options.serial || "1";
  const instId = options["inst-id"] ? String(options["inst-id"]).trim() : "";
  const confirm = options.confirm;
  const sessionTuple = instId ? `${sid},${serial},@${instId}` : `${sid},${serial}`;
  const killCmd = `ALTER SYSTEM KILL SESSION '${sessionTuple}' IMMEDIATE;`;

  if (!sid) {
    process.stdout.write(`error: kill command requires --sid <sid>\n${formatHelp(["oracle-exadata-axi kill --sid 482 --serial 19201 [--inst-id 3] --execute --confirm 482"])}`);
    process.exit(2);
  }

  if (!options.execute || confirm !== sid) {
    let out = `kill_plan:\n`;
    out += `  mode: dry-run (blocked)\n`;
    out += `  sid: ${sid}\n`;
    out += `  serial: ${serial}\n`;
    if (instId) out += `  inst_id: ${instId}\n`;
    out += `  command: "${killCmd}"\n\n`;
    out += formatHelp([`Killing a session requires \`--execute --confirm ${sid}\``]);
    process.stdout.write(out);
    process.exit(1);
  }

  if (client.isLiveMode) {
    let out = `kill_result:\n`;
    out += `  status: manual_execution_required\n`;
    out += `  data_source: live\n`;
    out += `  mode: plan-only\n`;
    out += `  sid: ${sid}\n`;
    out += `  serial: ${serial}\n`;
    if (instId) out += `  inst_id: ${instId}\n`;
    out += `  command: "${killCmd}"\n\n`;
    out += formatHelp(["oracle-exadata-axi enforces read-only sessions; execute the reviewed ALTER SYSTEM command manually as a DBA"]);
    process.stdout.write(out);
    process.exit(0);
  }

  let out = `kill_result:\n`;
  out += `  status: simulated_executed\n`;
  out += `  data_source: demo\n`;
  out += `  sid: ${sid}\n`;
  if (instId) out += `  inst_id: ${instId}\n`;
  out += `  result: "Session ${sessionTuple} terminated"\n`;
  process.stdout.write(out);
  process.exit(0);
}
