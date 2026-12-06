import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { buildChildEnv, findBinary, validateReadOnlySql } from "../lib/client.js";
import { buildXplanHistorySql, LIVE_SQL_CATALOG } from "../lib/sql-catalog.js";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "bin", "oracle-exadata-axi.js");
const dbaCli = path.join(root, "bin", "oracle-dba-axi.js");

function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "oracle-exadata-axi-"));
}

function run(args, options = {}) {
  const cwd = options.cwd ?? tempWorkspace();
  const env = { ...process.env, ...(options.env ?? {}) };
  const targetCli = options.useDbaCli ? dbaCli : cli;
  return spawnSync(targetCli, args, { cwd, env, encoding: "utf8", input: options.input });
}

test("version fast-path returns immediately with bare version", () => {
  for (const flag of ["-v", "-V", "--version"]) {
    const res = run([flag]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout.trim(), "0.1.0");
    assert.equal(res.stderr, "");
  }
});

test("home view (zero args) shows cluster context and TOON output without help dump", () => {
  const res = run([]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^bin: /);
  assert.match(res.stdout, /description: "?Agent-facing Oracle Exadata/);
  assert.match(res.stdout, /version: 0\.1\.0/);
  assert.match(res.stdout, /database: EXADATA_19C/);
  assert.match(res.stdout, /instances\[4\]{inst_id,instance_name,host,status,role}:/);
  assert.match(res.stdout, /TELCODB1/);
  assert.match(res.stdout, /help\[3\]:/);
  assert.doesNotMatch(res.stdout, /^usage:/);
});

test("doctor view reports structured checks and readiness summary", () => {
  const res = run(["doctor"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^summary: (ready|attention-required)/m);
  assert.match(res.stdout, /checks\[\d+\]{check,status,detail}:/);
  assert.match(res.stdout, /sqlcl/);
  assert.match(res.stdout, /diag_pack_guard/);
});

test("services lists all performance tuning pillars in TOON format", () => {
  const res = run(["services"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /services\[\d+\]{capability,domain,use}:/);
  assert.match(res.stdout, /exadata-offload/);
  assert.match(res.stdout, /rac-concurrency/);
  assert.match(res.stdout, /sql-performance/);
  assert.match(res.stdout, /partitioning-storage/);
  assert.match(res.stdout, /connection/);
});

test("services supports --fields column filtering", () => {
  const res = run(["services", "--fields", "capability,use"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /services\[\d+\]{capability,use}:/);
  assert.doesNotMatch(res.stdout, /{capability,domain,use}/);
});

test("recommend returns goal-oriented next action recommendations", () => {
  for (const goal of ["triage", "offload", "rac", "batch", "sql", "inspect", "schema", "query", "maintenance", "local-dev"]) {
    const res = run(["recommend", "--goal", goal]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, new RegExp(`goal: ${goal}`));
    assert.match(res.stdout, /paths\[\d+\]{id,pattern,fit,command}:/);
    assert.match(res.stdout, /oracle-exadata-axi/);
  }
});

test("discover detects env, compose, migrations, and target configs", () => {
  const cwd = tempWorkspace();
  fs.mkdirSync(path.join(cwd, "migrations"));
  fs.writeFileSync(path.join(cwd, ".env"), "ORACLE_CONNECT_STRING=user/pwd@db.example.com/FREEPDB1\n");
  fs.writeFileSync(path.join(cwd, "docker-compose.yml"), "services:\n  db:\n    image: gvenzl/oracle-free:23\n");
  fs.writeFileSync(path.join(cwd, "migrations", "001_init.sql"), "create table users(id number);\n");

  const res = run(["discover"], { cwd });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /targets\[\d+\]{id,type,source,detail}:/);
  assert.match(res.stdout, /env/);
  assert.match(res.stdout, /compose/);
  assert.match(res.stdout, /migrations/);
});

test("triage returns multi-instance performance snapshot and blockers", () => {
  const res = run(["triage"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /triage_summary:/);
  assert.match(res.stdout, /cross_node_blockers: 1/);
  assert.match(res.stdout, /instances\[4\]{inst_id,cpu_pct,active_sessions,top_wait,blockers}:/);
  assert.match(res.stdout, /cell smart table scan/);
});

test("smartscan inspects cell offload ratios and non-offloadable SQL", () => {
  const res = run(["smartscan"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /smartscan_summary:/);
  assert.match(res.stdout, /smartscan_queries\[4\]{sql_id,eligible_gb,returned_gb,offload_pct,passthrough_reason}:/);
  assert.match(res.stdout, /PLSQL_FUNCTION_IN_WHERE/);
});

test("storage-index and si alias analyze SI bytes saved", () => {
  for (const cmd of ["storage-index", "si"]) {
    const res = run([cmd]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /storage_index_summary:/);
    assert.match(res.stdout, /average_si_savings_pct: 91\.6%/);
    assert.match(res.stdout, /storage_index_cells\[3\]{cell_name,scan_gb,si_saved_gb,si_efficiency,status}:/);
  }
});

test("flash-cache evaluates flash cache read hit rate and commit sync latency", () => {
  const res = run(["flash-cache"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /flash_cache_summary:/);
  assert.match(res.stdout, /flash_cache_read_hit_pct: 94\.2%/);
  assert.match(res.stdout, /smart_flash_log_sync_wait_ms: 0\.42ms/);
});

test("iorm evaluates IORM objective and consumer group shares", () => {
  const res = run(["iorm"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /iorm_summary:/);
  assert.match(res.stdout, /objective: AUTO/);
  assert.match(res.stdout, /iorm_consumer_groups\[3\]{consumer_group,shares,limit_pct,avg_wait_ms,status}:/);
  assert.match(res.stdout, /ETL_BATCH/);
});

test("interconnect and rac alias verify RoCE private NICs and latency", () => {
  for (const cmd of ["interconnect", "rac"]) {
    const res = run([cmd]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /interconnect_summary:/);
    assert.match(res.stdout, /protocol: RoCE/);
    assert.match(res.stdout, /interconnect_nodes\[4\]{inst_id,iface,speed_gbps,gc_cr_recv_ms,gc_blocks_lost}:/);
  }
});

test("cache-fusion isolates hot objects triggering gc buffer busy acquire", () => {
  const res = run(["cache-fusion"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /cache_fusion_summary:/);
  assert.match(res.stdout, /hot_objects\[2\]{owner,object_name,object_type,gc_busy_waits,avg_wait_ms}:/);
  assert.match(res.stdout, /CDR_ACTIVE_SESSIONS/);
});

test("parallel and px alias detect coordinator allocation and slave skew", () => {
  for (const cmd of ["parallel", "px"]) {
    const res = run([cmd]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /parallel_query_summary:/);
    assert.match(res.stdout, /downgraded_queries: 1/);
    assert.match(res.stdout, /parallel_executions\[2\]{sql_id,qc_inst,req_dop,actual_dop,server_skew,status}:/);
  }
});

test("antipatterns detects MSISDN type mismatches and non-offloaded queries", () => {
  const res = run(["antipatterns"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /antipattern_summary:/);
  assert.match(res.stdout, /msisdn_type_mismatches: 1/);
  assert.match(res.stdout, /flagged_sql\[3\]{sql_id,issue_type,impact,detail}:/);
  assert.match(res.stdout, /MSISDN_DATATYPE_MISMATCH/);
});

test("partitioning verifies Telco CDR partition pruning and unusable indexes", () => {
  const res = run(["partitioning", "--table", "TELCO_CDR_2026"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /partitioning_summary:/);
  assert.match(res.stdout, /unusable_indexes: 0/);
  assert.match(res.stdout, /partitions\[2\]{table_name,partition_name,partition_position,status,pruning_efficiency}:/);
});

test("temp inspects temp tablespace sort spills and undo retention", () => {
  const res = run(["temp"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /temp_space_summary:/);
  assert.match(res.stdout, /active_spilling_sessions: 2/);
  assert.match(res.stdout, /temp_consumers\[2\]{sid_serial,inst_id,username,sql_id,temp_mb,tablespace}:/);
});

test("stats audits incremental statistics synopses on high-churn tables", () => {
  const res = run(["stats", "--table", "TELCO_CDR_2026"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /stats_summary:/);
  assert.match(res.stdout, /incremental_stats_configured: YES/);
  assert.match(res.stdout, /statistics_health\[2\]{table_name,incremental_pref,synopses_count,stale_partitions,status}:/);
});

test("hcc analyzes Hybrid Columnar Compression sizing candidates", () => {
  const res = run(["hcc"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /hcc_compression_summary:/);
  assert.match(res.stdout, /potential_storage_savings_tb: 4\.8 TB/);
  assert.match(res.stdout, /hcc_candidates\[2\]{table_name,partition,current_compression,candidate_compression,estimated_savings_pct}:/);
});

test("top-sql lists top consumers across RAC", () => {
  const res = run(["top-sql", "--limit", "3"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /top_sql\[3\]{sql_id,executions,elapsed_sec,cpu_sec,buffer_gets,offload_pct}:/);
});

test("sqlmon reports Real-Time SQL Monitoring plan lines", () => {
  const res = run(["sqlmon", "--sql-id", "8c7f9x2k1m4n9", "--full"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /sql_monitor_report:/);
  assert.match(res.stdout, /HASH JOIN/);
  assert.match(res.stdout, /TABLE ACCESS STORAGE FULL/);
});

test("ash performs multi-dimensional wait event slicing", () => {
  const res = run(["ash", "--minutes", "15"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /ash_summary:/);
  assert.match(res.stdout, /ash_wait_events\[4\]{wait_class,event,active_sessions,pct_db_time}:/);
});

test("spm checks SQL Plan Management baseline stability", () => {
  const res = run(["spm"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /spm_summary:/);
  assert.match(res.stdout, /sql_plan_baselines\[2\]{sql_id,plan_hash_value,baseline_name,enabled,accepted,status}:/);
});

test("waits decomposes system wait events and DB CPU ratio", () => {
  const res = run(["waits"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /wait_event_summary:/);
  assert.match(res.stdout, /db_cpu_ratio: 62\.4%/);
  assert.match(res.stdout, /wait_events\[4\]{event,wait_class,total_waits,time_waited_s,avg_wait_ms}:/);
});

test("tablespace and tbs alias report space usage and ASM headroom", () => {
  for (const cmd of ["tablespace", "tbs"]) {
    const res = run([cmd]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /tablespace_summary:/);
    assert.match(res.stdout, /asm_free_headroom_tb: 28\.4 TB/);
    assert.match(res.stdout, /tablespaces\[4\]{tablespace_name,used_gb,total_gb,pct_used,status}:/);
  }
});

test("list displays tables, views, packages, and roles", () => {
  for (const kind of ["tables", "views", "packages", "roles"]) {
    const res = run(["list", "--kind", kind, "--schema", "APP"]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, new RegExp(`${kind}\\[\\d+\\]`));
  }
});

test("inspect returns detailed object schema, storage, and Smart Scan readiness", () => {
  const res = run(["inspect", "--kind", "table", "--schema", "APP", "--name", "USERS"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /object_inspection:/);
  assert.match(res.stdout, /compression: QUERY HIGH \(HCC\)/);
  assert.match(res.stdout, /columns\[3\]{column_name,data_type,nullable,indexed}:/);
});

test("activity displays active sessions and blocker counts", () => {
  const res = run(["activity"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /activity_summary:/);
  assert.match(res.stdout, /sessions\[2\]{sid,inst_id,user,sql_id,status,wait_event,blockers}:/);
});

test("create is dry-run by default and applies with --execute", () => {
  const dry = run(["create", "--kind", "table", "--name", "CDR_STAGING"]);
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /mode: dry-run/);
  assert.match(dry.stdout, /CREATE TABLE/);

  const applied = run(["create", "--kind", "table", "--name", "CDR_STAGING", "--execute"]);
  assert.equal(applied.status, 0);
  assert.match(applied.stdout, /status: simulated_executed/);
  assert.match(applied.stdout, /data_source: demo/);
});

test("drop requires --execute and --confirm to prevent accidental loss", () => {
  const blocked = run(["drop", "--kind", "table", "--name", "OLD_CDR"]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /mode: dry-run \(blocked\)/);

  const applied = run(["drop", "--kind", "table", "--name", "OLD_CDR", "--execute", "--confirm", "OLD_CDR"]);
  assert.equal(applied.status, 0);
  assert.match(applied.stdout, /status: simulated_executed/);
  assert.match(applied.stdout, /data_source: demo/);
});

test("export and import enforce dry-run and confirmation guards", () => {
  const expDry = run(["export", "--schema", "TELCO"]);
  assert.equal(expDry.status, 0);
  assert.match(expDry.stdout, /mode: dry-run/);

  const expApp = run(["export", "--schema", "TELCO", "--execute"]);
  assert.equal(expApp.status, 0);
  assert.match(expApp.stdout, /status: simulated_executed/);
  assert.match(expApp.stdout, /data_source: demo/);

  const impBlocked = run(["import", "--schema", "TELCO", "--file", "telco.dmp"]);
  assert.equal(impBlocked.status, 1);
  assert.match(impBlocked.stdout, /mode: dry-run \(blocked\)/);

  const impApp = run(["import", "--schema", "TELCO", "--file", "telco.dmp", "--execute", "--confirm", "TELCO"]);
  assert.equal(impApp.status, 0);
  assert.match(impApp.stdout, /status: simulated_executed/);
  assert.match(impApp.stdout, /data_source: demo/);
});

test("maintenance supports gather-stats and guarded purge-recyclebin", () => {
  const stats = run(["maintenance", "--action", "gather-stats", "--target", "TELCO", "--execute"]);
  assert.equal(stats.status, 0);
  assert.match(stats.stdout, /status: simulated_executed/);
  assert.match(stats.stdout, /data_source: demo/);

  const purgeBlocked = run(["maintenance", "--action", "purge-recyclebin", "--execute"]);
  assert.equal(purgeBlocked.status, 1);
  assert.match(purgeBlocked.stdout, /mode: dry-run \(blocked\)/);

  const purgeApp = run(["maintenance", "--action", "purge-recyclebin", "--execute", "--confirm", "recyclebin"]);
  assert.equal(purgeApp.status, 0);
  assert.match(purgeApp.stdout, /status: simulated_executed/);
  assert.match(purgeApp.stdout, /data_source: demo/);
});

test("kill requires --sid, --execute and --confirm", () => {
  const missing = run(["kill"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stdout, /error: kill command requires --sid/);

  const blocked = run(["kill", "--sid", "482", "--execute"]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /mode: dry-run \(blocked\)/);

  const applied = run(["kill", "--sid", "482", "--serial", "19201", "--execute", "--confirm", "482"]);
  assert.equal(applied.status, 0);
  assert.match(applied.stdout, /status: simulated_executed/);
  assert.match(applied.stdout, /data_source: demo/);
  assert.match(applied.stdout, /Session 482,19201 terminated/);
});

test("fail loud on unknown flag with exit code 2 and valid flag list (Principle 6)", () => {
  const res = run(["triage", "--invalid-flag"]);
  assert.equal(res.status, 2);
  assert.match(res.stdout, /error: unknown flag --invalid-flag for `triage`/);
  assert.match(res.stdout, /help\[\d+\]:/);
  assert.match(res.stdout, /valid flags for `triage`:/);
});

test("fail loud on unknown command with exit code 2 (Principle 6)", () => {
  const res = run(["nonexistent_command"]);
  assert.equal(res.status, 2);
  assert.match(res.stdout, /error: unknown command nonexistent_command/);
  assert.match(res.stdout, /help\[\d+\]:/);
  assert.match(res.stdout, /valid commands:/);
});

test("query rejects mutating statements and enforces read-only (Principle 6)", () => {
  const res = run(["query", "--sql", "DROP TABLE users"]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /error: query command is restricted to read-only SELECT/);
});

test("query executes safe read-only SQL statements", () => {
  const res = run(["query", "--sql", "SELECT * FROM dual"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /query_result:/);
});

test("hooks install preview by default and execute on opt-in (Principle 7)", () => {
  const fakeHome = tempWorkspace();
  const preview = run(["hooks", "install"], { env: { HOME: fakeHome } });
  assert.equal(preview.status, 0);
  assert.match(preview.stdout, /dry_run: true/);
  assert.match(preview.stdout, /files\[5\]\{agent,path,status\}:/);
  assert.match(preview.stdout, /claude/);

  const applied = run(["hooks", "install", "--execute"], { env: { HOME: fakeHome } });
  assert.equal(applied.status, 0);
  assert.match(applied.stdout, /dry_run: false/);
  assert.match(applied.stdout, /files\[5\]\{agent,path,status\}:/);

  const hooksFile = path.join(fakeHome, ".gemini", "config", "hooks.json");
  assert.ok(fs.existsSync(hooksFile));
  const parsed = JSON.parse(fs.readFileSync(hooksFile, "utf8"));
  assert.equal(parsed.hooks, undefined);
  assert.equal(parsed["oracle-exadata-axi"].SessionStart[0].type, "command");
  assert.match(parsed["oracle-exadata-axi"].SessionStart[0].command, /hooks emit --agent antigravity/);

  const claudeFile = path.join(fakeHome, ".claude", "settings.json");
  assert.ok(fs.existsSync(claudeFile));
  const claudeParsed = JSON.parse(fs.readFileSync(claudeFile, "utf8"));
  assert.match(claudeParsed.hooks.SessionStart[0].hooks[0].command, /hooks emit --agent raw/);
});

test("skill generate verify passes with --check", () => {
  const check = run(["skill", "generate", "--check"]);
  assert.equal(check.status, 0);
  assert.match(check.stdout, /skill: up-to-date/);
});

test("oracle-dba-axi alias functions identically to oracle-exadata-axi", () => {
  const res = run(["triage"], { useDbaCli: true });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /triage_summary:/);
  assert.match(res.stdout, /instances\[4\]/);
});

test("awr command default invocation returns TOON formatted sections", () => {
  const res = run(["awr"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /snapshot_summary:/);
  assert.match(res.stdout, /db_time_breakdown:/);
  assert.match(res.stdout, /load_profile:/);
  assert.match(res.stdout, /top_foreground_waits\[\d+\]{event,wait_class,waits,total_time_s,avg_wait_ms,pct_db_time}:/);
  assert.match(res.stdout, /cache_fusion_metrics:/);
  assert.match(res.stdout, /exadata_smartscan:/);
});

test("awr command parses text AWR report from file", () => {
  const fixture = path.join(root, "samples", "awr-19c-sample.txt");
  const res = run(["awr", "--file", fixture]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /snapshot_summary:/);
  assert.match(res.stdout, /db_name: TELCODB/);
  assert.match(res.stdout, /top_foreground_waits\[\d+\]/);
});

test("awr command parses HTML AWR report from file", () => {
  const fixture = path.join(root, "samples", "awr-19c-sample.html");
  const res = run(["awr", "--file", fixture, "--format", "html"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /snapshot_summary:/);
  assert.match(res.stdout, /db_name: TELCODB/);
  assert.match(res.stdout, /exadata_smartscan:/);
});

test("awr command supports --section filtering", () => {
  const fixture = path.join(root, "samples", "awr-19c-sample.txt");
  const dbtime = run(["awr", "--file", fixture, "--section", "dbtime"]);
  assert.equal(dbtime.status, 0);
  assert.match(dbtime.stdout, /db_time_breakdown:/);
  assert.doesNotMatch(dbtime.stdout, /top_foreground_waits/);

  const waits = run(["awr", "--file", fixture, "--section", "waits"]);
  assert.equal(waits.status, 0);
  assert.match(waits.stdout, /top_foreground_waits\[\d+\]/);
  assert.doesNotMatch(waits.stdout, /load_profile:/);

  const smartscan = run(["awr", "--file", fixture, "--section", "smartscan"]);
  assert.equal(smartscan.status, 0);
  assert.match(smartscan.stdout, /exadata_smartscan:/);
});

test("awr command supports --fields column filtering", () => {
  const fixture = path.join(root, "samples", "awr-19c-sample.txt");
  const res = run(["awr", "--file", fixture, "--section", "waits", "--fields", "event,pct_db_time"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /top_foreground_waits\[\d+\]{event,pct_db_time}:/);
});

test("awr command supports --begin-snap and --end-snap range", () => {
  const res = run(["awr", "--begin-snap", "1000", "--end-snap", "1001"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /snapshot_summary:/);
  assert.match(res.stdout, /begin_snap: 1000/);
  assert.match(res.stdout, /end_snap: 1001/);
});

test("awr command rejects mismatched or invalid snapshot bounds", () => {
  const single = run(["awr", "--begin-snap", "1000"]);
  assert.equal(single.status, 1);
  assert.match(single.stdout, /error: both --begin-snap and --end-snap must be specified together/);

  const inverted = run(["awr", "--begin-snap", "2000", "--end-snap", "1000"]);
  assert.equal(inverted.status, 1);
  assert.match(inverted.stdout, /error: invalid snapshot range/);
});

test("awr command exits 1 on non-existent file", () => {
  const res = run(["awr", "--file", "nonexistent_awr.txt"]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /error: file not found `nonexistent_awr.txt`/);
});

test("awr command --help outputs TOON reference", () => {
  const res = run(["awr", "--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^usage: oracle-exadata-axi awr/m);
  assert.match(res.stdout, /global_flags\[/);
});

test("ash-viz and ashv alias return TOON formatted ASH slices and heatmap", () => {
  for (const cmd of ["ash-viz", "ashv"]) {
    const res = run([cmd]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /ash_viz_summary:/);
    assert.match(res.stdout, /ash_instance_activity\[\d+\]/);
    assert.match(res.stdout, /ash_instance_heatmap\[\d+\]/);
    assert.match(res.stdout, /ash_top_sql\[\d+\]/);
    assert.match(res.stdout, /ash_wait_events\[\d+\]/);
  }
});

test("ash-viz parses CSV and JSON fixture files", () => {
  const csvFile = path.join(root, "samples", "ash-samples.csv");
  const resCsv = run(["ash-viz", "--file", csvFile]);
  assert.equal(resCsv.status, 0);
  assert.match(resCsv.stdout, /ash_viz_summary:/);

  const jsonFile = path.join(root, "samples", "ash-samples.json");
  const resJson = run(["ash-viz", "--file", jsonFile]);
  assert.equal(resJson.status, 0);
  assert.match(resJson.stdout, /ash_viz_summary:/);
});

test("ash-viz supports --dimension slicing", () => {
  for (const dim of ["inst_id", "sql_id", "event", "wait_class", "module"]) {
    const res = run(["ash-viz", "--dimension", dim]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /ash_viz_summary:/);
  }
});

test("ash-viz supports --minutes, --bucket, and --fields filtering", () => {
  const res = run(["ash-viz", "--minutes", "15", "--bucket", "60", "--dimension", "event", "--fields", "event,aas,pct_total"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /ash_wait_events\[\d+\]{event,aas,pct_total}:/);
});

test("ash-viz exits 1 on non-existent file", () => {
  const res = run(["ash-viz", "--file", "nonexistent_ash.csv"]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /error: file not found `nonexistent_ash.csv`/);
});

test("ash-viz --help outputs TOON reference", () => {
  const res = run(["ash-viz", "--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^usage: oracle-exadata-axi ash-viz/m);
  assert.match(res.stdout, /global_flags\[/);
});

test("classify, anomaly, and diagnose aliases classify telco anomalies in TOON format", () => {
  for (const cmd of ["classify", "anomaly", "diagnose"]) {
    const res = run([cmd]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /anomaly_summary:/);
    assert.match(res.stdout, /detected_anomalies\[\d+\]/);
    assert.match(res.stdout, /telemetry_evidence\[\d+\]/);
    assert.match(res.stdout, /actionable_remediation\[\d+\]/);
  }
});

test("classify supports --workload filtering", () => {
  for (const wl of ["billing", "etl", "cdr", "mediation", "all"]) {
    const res = run(["classify", "--workload", wl]);
    assert.equal(res.status, 0);
    assert.match(res.stdout, /anomaly_summary:/);
    assert.match(res.stdout, /workload: /);
  }
});

test("classify loads telemetry file and limits finding count", () => {
  const fixture = path.join(root, "samples", "telemetry-anomalies.json");
  const res = run(["classify", "--file", fixture, "--limit", "2"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /anomaly_summary:/);
  assert.match(res.stdout, /detected_anomalies\[2/);
});

test("classify supports --fields projection", () => {
  const res = run(["classify", "--fields", "id,category,severity"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /detected_anomalies\[\d+\]{id,category,severity}:/);
});

test("classify exits 1 on non-existent file", () => {
  const res = run(["classify", "--file", "nonexistent_telemetry.json"]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /error: file not found `nonexistent_telemetry.json`/);
});

test("classify --help outputs TOON reference", () => {
  const res = run(["classify", "--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^usage: oracle-exadata-axi classify/m);
  assert.match(res.stdout, /global_flags\[/);
});

test("hooks emit outputs valid Antigravity SessionStart JSON envelope and raw TOON", () => {
  const res = run(["hooks", "emit"]);
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.ok(Array.isArray(parsed.injectSteps));
  const msg = parsed.injectSteps[0]?.systemMessage?.systemMessage;
  assert.match(msg, /^oracle_exadata_context:/);
  assert.match(msg, /help\[2\]:/);

  const legacy = run(["--hook-antigravity"]);
  assert.equal(legacy.status, 0);
  const legacyParsed = JSON.parse(legacy.stdout);
  assert.ok(Array.isArray(legacyParsed.injectSteps));

  const raw = run(["hooks", "emit", "--agent", "raw"]);
  assert.equal(raw.status, 0);
  assert.match(raw.stdout, /^oracle_exadata_context:/);
});

test("hooks install supports project scope and rejects invalid --agent", () => {
  const cwd = tempWorkspace();
  const res = run(["hooks", "install", "--agent", "antigravity", "--scope", "project", "--execute"], { cwd });
  assert.equal(res.status, 0);
  const projHooks = path.join(cwd, ".agents", "hooks.json");
  assert.ok(fs.existsSync(projHooks));
  const parsed = JSON.parse(fs.readFileSync(projHooks, "utf8"));
  assert.equal(parsed["oracle-exadata-axi"].SessionStart[0].type, "command");

  const bad = run(["hooks", "install", "--agent", "bogus"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stdout, /error: invalid --agent bogus/);
});

test("query --file exits 1 cleanly on missing file without stack trace", () => {
  const res = run(["query", "--file", "/nonexistent_axi_query.sql"]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /error: file not found/);
  assert.doesNotMatch(res.stderr, /Error:/);
});

test("invalid positive integer flags fail loudly with exit code 2", () => {
  for (const args of [["triage", "--limit", "abc"], ["triage", "--limit", "0"], ["ash-viz", "--minutes=-5"], ["ash-viz", "--bucket", "0"]]) {
    const res = run(args);
    assert.equal(res.status, 2);
    assert.match(res.stdout, /error: invalid value/);
  }
  const negRes = run(["ash-viz", "--minutes", "-5"]);
  assert.equal(negRes.status, 2);
});

test("offline telemetry outputs tag data_source: demo", () => {
  const home = run([]);
  assert.equal(home.status, 0);
  assert.match(home.stdout, /data_source: demo/);

  const triage = run(["triage"]);
  assert.equal(triage.status, 0);
  assert.match(triage.stdout, /data_source: demo/);
});

test("root SKILL.md has valid YAML frontmatter <= 1024 chars", () => {
  const f = path.join(root, "SKILL.md");
  const text = fs.readFileSync(f, "utf8");
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(m, `Missing YAML frontmatter in ${f}`);
  const nameMatch = m[1].match(/^name:\s*(.+)$/m);
  const descMatch = m[1].match(/^description:\s*(?:>\s*\n([\s\S]*)|(.+))$/m);
  const desc = descMatch ? (descMatch[1] || descMatch[2] || "").replace(/\s+/g, " ").trim() : "";
  assert.ok(nameMatch && nameMatch[1].trim(), `Missing name in ${f}`);
  assert.ok(desc.length > 0 && desc.length <= 1024, `Description length ${desc.length} out of bounds in ${f}`);
});

test("every SQL entry in LIVE_SQL_CATALOG is a non-empty read-only SELECT/WITH query", () => {
  const entries = Object.entries(LIVE_SQL_CATALOG);
  assert.ok(entries.length >= 20);
  for (const [cmd, spec] of entries) {
    assert.ok(Array.isArray(spec.columns) && spec.columns.length >= 1, `Missing columns for ${cmd}`);
    assert.match(spec.sql.trim(), /^(SELECT|WITH)\b/i, `Non-SELECT SQL for ${cmd}`);
  }
});

test("--live executes mapped domain SQL via mock SQLcl, truncates, and supports --full", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "SQLcl: Release 25.2.0.0"
  exit 0
fi
cat >/dev/null
python3 -c 'print("ROW_DATA_" + ("X" * 3000))'
`,
    { mode: 0o755 }
  );

  const res = run(["triage", "--live", "--sql-client", mockSql]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^triage_live:\n/);
  assert.match(res.stdout, /data_source: live/);
  assert.match(res.stdout, /ROW_DATA_/);
  assert.match(res.stdout, /\.\.\. \(truncated,/);
  assert.match(res.stdout, /oracle-exadata-axi triage --live --full/);

  const fullRes = run(["smartscan", "--live", "--full", "--sql-client", mockSql]);
  assert.equal(fullRes.status, 0);
  assert.match(fullRes.stdout, /^smartscan_live:\n/);
  assert.doesNotMatch(fullRes.stdout, /\.\.\. \(truncated,/);
});

test("--live fails loudly with exit code 1 on SQL/connection errors", () => {
  const dir = tempWorkspace();
  const failingSql = path.join(dir, "sql");
  fs.writeFileSync(
    failingSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "SQLcl: Release 25.2.0.0"
  exit 0
fi
echo "ORA-12541: TNS:no listener"
exit 1
`,
    { mode: 0o755 }
  );

  const triageFail = run(["triage", "--live", "--sql-client", failingSql]);
  assert.equal(triageFail.status, 1);
  assert.match(triageFail.stdout, /error: live execution failed for `triage`/);
  assert.doesNotMatch(triageFail.stdout, /data_source: demo/);

  const queryFail = run(["query", "--live", "--sql", "SELECT 1 FROM dual", "--sql-client", failingSql]);
  assert.equal(queryFail.status, 1);
  assert.match(queryFail.stdout, /error: live query failed:/);
});

test("sqlplus client never elevates dba_ai_conn to / as sysdba", () => {
  const dir = tempWorkspace();
  const mockSqlPlus = path.join(dir, "sqlplus");
  const argsLog = path.join(dir, "args.txt");
  fs.writeFileSync(
    mockSqlPlus,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "SQL*Plus: Release 19.0.0.0.0"
  exit 0
fi
printf '%s\n' "$@" > "${argsLog}"
echo "OK_FROM_SQLPLUS"
exit 0
`,
    { mode: 0o755 }
  );

  const res = run(["triage", "--live", "--sql-client", mockSqlPlus]);
  assert.equal(res.status, 0);
  const recorded = fs.readFileSync(argsLog, "utf8");
  assert.match(recorded, /-L/);
  assert.match(recorded, /dba_ai_conn/);
  assert.doesNotMatch(recorded, /sysdba/);
});

test("on-premise Exadata scope excludes cloud/hyperscaler capabilities and discovery", () => {
  const svc = run(["services"]);
  assert.equal(svc.status, 0);
  assert.doesNotMatch(svc.stdout, /cloud-managed|OCI-Autonomous/i);

  const cwd = tempWorkspace();
  fs.writeFileSync(path.join(cwd, "main.tf"), 'resource "oci_database_autonomous_database" "db" {}\n');
  const disc = run(["discover"], { cwd });
  assert.equal(disc.status, 0);
  assert.doesNotMatch(disc.stdout, /oci-autonomous/i);

  const recHelp = run(["recommend", "--help"]);
  assert.equal(recHelp.status, 0);
  assert.doesNotMatch(recHelp.stdout, /\|cloud\b/);

  const discHelp = run(["discover", "--help"]);
  assert.equal(discHelp.status, 0);
  assert.doesNotMatch(discHelp.stdout, /\bOCI\b/);
});

test("plaintext --password on CLI argv is rejected with exit code 8 (EX_SECRET)", () => {
  for (const args of [
    ["doctor", "--password", "SuperSecret123"],
    ["triage", "--password=SuperSecret123"]
  ]) {
    const res = run(args);
    assert.equal(res.status, 8);
    assert.match(res.stdout, /EX_SECRET=8/);
    assert.doesNotMatch(res.stdout, /SuperSecret123/);
  }
});

test("query enforces strict read-only SQL and blocks bypasses", () => {
  for (const badSql of [
    "SELECT 1 FROM dual; DROP TABLE cdr_data;",
    "WITH FUNCTION f RETURN NUMBER IS PRAGMA AUTONOMOUS_TRANSACTION; BEGIN EXECUTE IMMEDIATE 'DROP TABLE t'; RETURN 1; END; SELECT f FROM dual",
    "SELECT * FROM dual FOR UPDATE",
    "SELECT 1 FROM dual\n!id",
    "SELECT 1 FROM dual\nHOST ls",
    "SELECT 1 FROM dual\nSPOOL /tmp/out.txt"
  ]) {
    const res = run(["query", "--sql", badSql]);
    assert.equal(res.status, 1, `Expected block for SQL: ${badSql}`);
  }

  for (const goodSql of [
    "/* comment */ SELECT 'DROP;UPDATE' FROM dual",
    "SELECT 1 -- line comment\nFROM dual;"
  ]) {
    const res = run(["query", "--sql", goodSql]);
    assert.equal(res.status, 0, `Expected allow for SQL: ${goodSql}`);
  }
});

test("connect string with newline or semicolon is rejected cleanly in --live mode", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(mockSql, "#!/usr/bin/env bash\necho 'SQLcl: Release 25.2'\nexit 0\n", { mode: 0o755 });

  for (const badConn of ["dba_ai_conn\n!id", "dba_ai_conn;DROP"]) {
    const res = run(["triage", "--live", "--sql-client", mockSql, "--connect", badConn]);
    assert.equal(res.status, 1);
    assert.match(res.stdout, /invalid connect identifier/);
  }
});

test("live mode passes -R 4, DBMS_APPLICATION_INFO, SET TRANSACTION READ ONLY, and writes audit log", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  const argsLog = path.join(dir, "sql_args.txt");
  const stdinLog = path.join(dir, "sql_stdin.txt");
  const auditLog = path.join(dir, "audit", "axi.log");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "SQLcl: Release 25.2.0.0"
  exit 0
fi
printf '%s\n' "$@" > "${argsLog}"
cat > "${stdinLog}"
echo "LIVE_OK"
exit 0
`,
    { mode: 0o755 }
  );

  const res = run([
    "query", "--live", "--sql", "SELECT 1 FROM dual",
    "--sql-client", mockSql, "--audit-log", auditLog
  ]);
  assert.equal(res.status, 0);
  const args = fs.readFileSync(argsLog, "utf8");
  const stdin = fs.readFileSync(stdinLog, "utf8");
  assert.match(args, /-R\n4/);
  assert.match(stdin, /DBMS_APPLICATION_INFO\.SET_MODULE\('oracle-exadata-axi', 'query'\)/);
  assert.match(stdin, /SET TRANSACTION READ ONLY;/);

  const auditText = fs.readFileSync(auditLog, "utf8");
  assert.match(auditText, /cli=oracle-exadata-axi cmd=query mode=live connection=dba_ai_conn status=ok duration_ms=\d+/);
});

test("sqlplus client passes -R 3 and -L without sysdba", () => {
  const dir = tempWorkspace();
  const mockSqlPlus = path.join(dir, "sqlplus");
  const argsLog = path.join(dir, "sp_args.txt");
  fs.writeFileSync(
    mockSqlPlus,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQL*Plus: Release 19.0.0.0.0"; exit 0; fi
printf '%s\n' "$@" > "${argsLog}"
echo "OK"
exit 0
`,
    { mode: 0o755 }
  );
  const res = run(["triage", "--live", "--sql-client", mockSqlPlus]);
  assert.equal(res.status, 0);
  const args = fs.readFileSync(argsLog, "utf8");
  assert.match(args, /-R\n3/);
  assert.match(args, /-L/);
  assert.doesNotMatch(args, /sysdba/);
});

test("--no-diag-pack blocks Diagnostics/Tuning Pack commands in --live mode", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(mockSql, "#!/usr/bin/env bash\necho 'SQLcl: Release 25.2'\nexit 0\n", { mode: 0o755 });

  const ashRes = run(["ash", "--live", "--no-diag-pack", "--sql-client", mockSql]);
  assert.equal(ashRes.status, 1);
  assert.match(ashRes.stdout, /Oracle Diagnostics Pack/);

  const sqlmonRes = run(["sqlmon", "--live", "--no-diag-pack", "--sql-client", mockSql]);
  assert.equal(sqlmonRes.status, 1);
  assert.match(sqlmonRes.stdout, /Oracle Tuning Pack/);

  const triageRes = run(["triage", "--live", "--no-diag-pack", "--sql-client", mockSql]);
  assert.equal(triageRes.status, 0);
});

test("lazy client probing spawns zero subprocesses for offline commands", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  const probeLog = path.join(dir, "probes.log");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
echo "probed" >> "${probeLog}"
echo "SQLcl: Release 25.2.0.0"
exit 0
`,
    { mode: 0o755 }
  );

  for (const args of [
    ["services", "--sql-client", mockSql],
    ["recommend", "--sql-client", mockSql],
    ["awr", "--sql-client", mockSql],
    ["ash-viz", "--sql-client", mockSql],
    ["triage", "--sql-client", mockSql]
  ]) {
    const res = run(args);
    assert.equal(res.status, 0);
  }
  assert.equal(fs.existsSync(probeLog), false, "Expected zero -V probes for offline commands");

  const docRes = run(["doctor", "--live", "--sql-client", mockSql]);
  assert.equal(docRes.status, 0);
  const probes = fs.readFileSync(probeLog, "utf8").trim().split("\n");
  assert.ok(probes.length >= 1);
});

test("--max-mb guards large AWR files and invalid --timeout/--max-mb exit 2", () => {
  const dir = tempWorkspace();
  const bigFile = path.join(dir, "big-awr.txt");
  fs.writeFileSync(bigFile, "A".repeat(1200 * 1024));

  const blocked = run(["awr", "--file", bigFile, "--max-mb", "1"]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /exceeds size limit/);

  const allowed = run(["awr", "--file", bigFile, "--max-mb", "2"]);
  assert.equal(allowed.status, 0);

  for (const args of [["triage", "--timeout", "0"], ["awr", "--max-mb", "abc"]]) {
    const res = run(args);
    assert.equal(res.status, 2);
    assert.match(res.stdout, /error: invalid value/);
  }
});

test("live mode converts KEYVAL and SQLcl JSON output to TOON with --fields projection", () => {
  const dir = tempWorkspace();
  const keyvalSql = path.join(dir, "sql-kv");
  fs.writeFileSync(
    keyvalSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2"; exit 0; fi
cat >/dev/null
echo "KEYVAL offload_pct=96.5"
echo "KEYVAL non_offloaded=1"
echo "KEYVAL status=OPTIMAL"
`,
    { mode: 0o755 }
  );

  const kvRes = run(["smartscan", "--live", "--fields", "offload_pct,status", "--sql-client", keyvalSql]);
  assert.equal(kvRes.status, 0);
  assert.match(kvRes.stdout, /smartscan_metrics:/);
  assert.match(kvRes.stdout, /  offload_pct: 96\.5/);
  assert.match(kvRes.stdout, /  status: OPTIMAL/);
  assert.doesNotMatch(kvRes.stdout, /non_offloaded:/);

  const jsonSql = path.join(dir, "sql-json");
  fs.writeFileSync(
    jsonSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2"; exit 0; fi
cat >/dev/null
echo '{"results":[{"items":[{"inst_id":1,"status":"OPEN","cpu_pct":42}]}]}'
`,
    { mode: 0o755 }
  );

  const jsonRes = run(["triage", "--live", "--fields", "inst_id,cpu_pct", "--sql-client", jsonSql]);
  assert.equal(jsonRes.status, 0);
  assert.match(jsonRes.stdout, /triage_rows\[1\]\{inst_id,cpu_pct\}:/);
  assert.match(jsonRes.stdout, /  1,42/);
});

test("stdin (--file -) works for awr, ash-viz, classify, and awr | classify pipeline", () => {
  const awrText = fs.readFileSync(path.join(root, "samples", "awr-19c-sample.txt"), "utf8");
  const awrRes = run(["awr", "--file", "-"], { input: awrText });
  assert.equal(awrRes.status, 0);
  assert.match(awrRes.stdout, /snapshot_summary:/);

  const pipeRes = run(["classify", "--file", "-"], { input: awrRes.stdout });
  assert.equal(pipeRes.status, 0);
  assert.match(pipeRes.stdout, /anomaly_summary:/);

  const ashJson = fs.readFileSync(path.join(root, "samples", "ash-samples.json"), "utf8");
  const ashRes = run(["ash-viz", "--file", "-"], { input: ashJson });
  assert.equal(ashRes.status, 0);
  assert.match(ashRes.stdout, /ash_viz_summary:/);
});

test("awr --begin-snap --end-snap --live executes generateAwrSql and respects --no-diag-pack", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  const stdinLog = path.join(dir, "awr_stdin.sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2"; exit 0; fi
cat > "${stdinLog}"
echo "KEYVAL snap_window=100-101"
`,
    { mode: 0o755 }
  );

  const res = run(["awr", "--begin-snap", "100", "--end-snap", "101", "--live", "--sql-client", mockSql]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /awr_live:/);
  assert.match(res.stdout, /snap_window: 100-101/);
  const sqlSent = fs.readFileSync(stdinLog, "utf8");
  assert.match(sqlSent, /dba_hist_snapshot/);
  assert.match(sqlSent, /100/);
  assert.match(sqlSent, /101/);

  const blocked = run(["awr", "--begin-snap", "100", "--end-snap", "101", "--live", "--no-diag-pack", "--sql-client", mockSql]);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /Oracle Diagnostics Pack/);
});

test("VERSION parity across package.json, bin/oracle-exadata-axi.js, and lib/cli.js", async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const binSrc = fs.readFileSync(cli, "utf8");
  const binMatch = binSrc.match(/const VERSION = "([^"]+)";/);
  assert.ok(binMatch, "bin/oracle-exadata-axi.js should declare VERSION");
  const { VERSION } = await import("../lib/cli.js");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(binMatch[1], pkg.version);
  assert.equal(VERSION, pkg.version);
});

test("root --help emits pure TOON commands table", () => {
  const res = run(["--help"]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^bin: /);
  assert.match(res.stdout, /version: 0\.1\.0/);
  assert.match(res.stdout, /commands\[\d+\]\{name,description\}:/);
  assert.match(res.stdout, /examples\[4\]:/);
});

test("discover emits honest empty zero-state and supports --fields projection", () => {
  const emptyDir = tempWorkspace();
  const emptyRes = run(["discover"], { cwd: emptyDir });
  assert.equal(emptyRes.status, 0);
  assert.match(emptyRes.stdout, /count: 0 Oracle targets detected/);
  assert.match(emptyRes.stdout, /targets: 0 Oracle targets detected in this workspace/);

  const populated = tempWorkspace();
  fs.writeFileSync(path.join(populated, ".env"), "ORACLE_CONNECT_STRING=dba_ai_conn\n");
  fs.writeFileSync(
    path.join(populated, "oracle-exadata-axi.config.json"),
    JSON.stringify({ targets: [{ id: "telco-rac", type: "custom", detail: "4-node Exadata 19c" }] })
  );
  const res = run(["discover", "--fields", "id,reason"], { cwd: populated });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /targets\[\d+\]\{id,reason\}:/);
  assert.match(res.stdout, /telco-rac/);
});

test("strict validation rejects unknown --fields, --goal, and --kind with exit code 2", () => {
  const badField = run(["services", "--fields", "capability,bogus_col"]);
  assert.equal(badField.status, 2);
  assert.match(badField.stdout, /error: unknown field bogus_col/);
  assert.match(badField.stdout, /help\[1\]:\n\s+valid fields: capability, domain, use/);

  const badTelemetryField = run(["triage", "--fields", "inst_id,nonexistent"]);
  assert.equal(badTelemetryField.status, 2);
  assert.match(badTelemetryField.stdout, /error: unknown field `nonexistent`/);

  const badGoal = run(["recommend", "--goal", "unknown_goal"]);
  assert.equal(badGoal.status, 2);
  assert.match(badGoal.stdout, /error: unknown goal unknown_goal/);

  const badList = run(["list", "--kind", "bogus_kind"]);
  assert.equal(badList.status, 2);
  assert.match(badList.stdout, /error: unknown list kind bogus_kind/);

  const badInspect = run(["inspect", "--kind", "bogus_kind", "--name", "USERS"]);
  assert.equal(badInspect.status, 2);
  assert.match(badInspect.stdout, /error: unknown inspect kind bogus_kind/);
});

test("live home, doctor, list, inspect, and query secret-column redaction via mock SQLcl", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "SQLcl: Release 25.2.0.0"
  exit 0
fi
input="$(cat)"
case "$input" in
  *"SELECT 'ok' FROM dual"*) echo "ok" ;;
  *"CROSS JOIN v\\$database"*) echo "1|TELCODB1|exanode01|OPEN|PRIMARY|TELCODB"; echo "2|TELCODB2|exanode02|OPEN|PRIMARY|TELCODB" ;;
  *"FROM v\\$database"*) echo "TELCODB|PRIMARY" ;;
  *"FROM gv\\$instance"*) echo "1|TELCODB1|exanode01|OPEN|ACTIVE"; echo "2|TELCODB2|exanode02|OPEN|ACTIVE" ;;
  *"FROM all_tables"*) echo "TELCO|CDR_DATA|CDR_DATA|VALID" ;;
  *"FROM all_tab_columns"*) echo "TELCO|CDR_DATA|ID|NUMBER|N"; echo "TELCO|CDR_DATA|API_TOKEN|VARCHAR2|Y" ;;
  *"select password"*) echo "password|api_token|status"; echo "SuperSecret99|tok_live_123|ok" ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );

  const homeLive = run(["--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(homeLive.status, 0);
  assert.match(homeLive.stdout, /data_source: live/);
  assert.match(homeLive.stdout, /database: TELCODB/);
  assert.match(homeLive.stdout, /cluster_nodes: 2/);

  const docLive = run(["doctor", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(docLive.status, 0);
  assert.match(docLive.stdout, /summary: ready/);
  assert.match(docLive.stdout, /readiness,ok,query ok/);

  const listLive = run(["list", "--kind", "tables", "--schema", "TELCO", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(listLive.status, 0);
  assert.match(listLive.stdout, /count: 1 tables/);
  assert.match(listLive.stdout, /CDR_DATA/);

  const inspectLive = run(["inspect", "--kind", "table", "--schema", "TELCO", "--name", "CDR_DATA", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(inspectLive.status, 0);
  assert.match(inspectLive.stdout, /data_source: live/);
  assert.match(inspectLive.stdout, /API_TOKEN/);

  const queryRedacted = run(["query", "--sql", "select password, api_token, status from app_users", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(queryRedacted.status, 0);
  assert.doesNotMatch(queryRedacted.stdout, /SuperSecret99/);
  assert.doesNotMatch(queryRedacted.stdout, /tok_live_123/);
  assert.match(queryRedacted.stdout, /<redacted>\|<redacted>\|ok/);
});

test("xplan, live filter parameters, and enriched inspect table --live", () => {
  const xplanDemo = run(["xplan", "--sql-id", "8c7f9x2k1m4n9", "--child", "0", "--format", "outline"]);
  assert.equal(xplanDemo.status, 0);
  assert.match(xplanDemo.stdout, /^xplan:\n/);
  assert.match(xplanDemo.stdout, /TABLE ACCESS STORAGE FULL/);

  const planAlias = run(["plan", "--help"]);
  assert.equal(planAlias.status, 0);
  assert.match(planAlias.stdout, /^usage: oracle-exadata-axi xplan/m);

  // Strict parameter validation fails with exit code 2 before spawning SQLcl
  assert.equal(run(["xplan", "--live", "--sql-id", "bad_id"]).status, 2);
  assert.equal(run(["xplan", "--live", "--sql-id", "8c7f9x2k1m4n9", "--child", "-1"]).status, 2);
  assert.equal(run(["xplan", "--format", "bogus"]).status, 2);
  assert.equal(run(["top-sql", "--live", "--order-by", "bogus"]).status, 2);
  assert.equal(run(["antipatterns", "--live", "--schema", "BAD;DROP"]).status, 2);
  assert.equal(run(["ash", "--live", "--dimension", "bogus"]).status, 2);
  assert.equal(run(["partitioning", "--live", "--table", "BAD-TBL"]).status, 2);

  // Verify hcc SQL uses table_owner (not owner)
  assert.match(LIVE_SQL_CATALOG.hcc.sql, /table_owner/);

  const dir = tempWorkspace();
  const sqlLog = path.join(dir, "captured.sql");
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "SQLcl: Release 25.2.0.0"
  exit 0
fi
input="$(cat)"
echo "$input" >> "${sqlLog}"
case "$input" in
  *"DBMS_XPLAN.DISPLAY_CURSOR"*) echo "Plan hash value: 123456789" ;;
  *"FROM all_tables t"*) echo "TELCO|CDR_DATA|CDR_TBS|YES|RANGE|ENABLED|QUERY HIGH|50000000|1200000|2026-12-06 02:00" ;;
  *"FROM all_tab_columns"*) echo "TELCO|CDR_DATA|ID|NUMBER|N" ;;
  *) echo "KEYVAL rows=1" ;;
esac
`,
    { mode: 0o755 }
  );

  // xplan works even with --no-diag-pack
  const xplanLive = run(["xplan", "--sql-id", "8c7f9x2k1m4n9", "--child", "0", "--format", "outline", "--live", "--no-diag-pack", "--sql-client", mockSql], { cwd: dir });
  assert.equal(xplanLive.status, 0);
  assert.match(xplanLive.stdout, /xplan_live:/);
  assert.match(xplanLive.stdout, /Plan hash value: 123456789/);

  // inspect table --live includes Exadata compression and partitioning metadata
  const inspectTable = run(["inspect", "--kind", "table", "--schema", "TELCO", "--name", "CDR_DATA", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(inspectTable.status, 0);
  assert.match(inspectTable.stdout, /tablespace: CDR_TBS/);
  assert.match(inspectTable.stdout, /partitioning_type: RANGE/);
  assert.match(inspectTable.stdout, /compress_for: QUERY HIGH/);

  // Filtered live tuning queries
  assert.equal(run(["sqlmon", "--sql-id", "8c7f9x2k1m4n9", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["spm", "--sql-id", "8c7f9x2k1m4n9", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["top-sql", "--order-by", "cpu", "--limit", "5", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["ash", "--minutes", "120", "--dimension", "sql_id", "--sql-id", "8c7f9x2k1m4n9", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["antipatterns", "--schema", "TELCO", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["partitioning", "--schema", "TELCO", "--table", "CDR_DATA", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["stats", "--schema", "TELCO", "--table", "CDR_DATA", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);
  assert.equal(run(["hcc", "--schema", "TELCO", "--table", "CDR_DATA", "--live", "--sql-client", mockSql], { cwd: dir }).status, 0);

      const captured = fs.readFileSync(sqlLog, "utf8");
  assert.match(captured, /DBMS_XPLAN\.DISPLAY_CURSOR\('8c7f9x2k1m4n9', 0, 'TYPICAL \+PREDICATE \+OUTLINE \+ALIAS \+NOTE'\)/);
  assert.match(captured, /WHERE sql_id = '8c7f9x2k1m4n9'/);
  assert.match(captured, /ORDER BY cpu_time DESC/);
  assert.match(captured, /NUMTODSINTERVAL\(120, 'MINUTE'\)/);
  assert.match(captured, /s\.parsing_schema_name = 'TELCO'/);
});

test("structured live TOON tables, xplan --binds/--history/--text, hooks --if-oracle, and plan-only --live writes", () => {
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  const probeLog = path.join(dir, "hook-probes.log");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then
  echo "hook-probed" >> "${probeLog}"
  echo "SQLcl: Release 25.2.0.0"
  exit 0
fi
input="$(cat)"
case "$input" in
  *"DBMS_XPLAN.DISPLAY_CURSOR"*) echo "Plan hash value: 104928192" ;;
  *"FROM gv\\$sqlstats"*) echo "8c7f9x2k1m4n9|SELECT /*+ PARALLEL(8) */ * FROM telco_cdr" ;;
  *"FROM gv\\$sql_bind_capture"*)
    echo "1|0|:B1|1|VARCHAR2(32)|YES|905321234567|2026-12-06 02:10"
    echo "1|0|:PWD|2|VARCHAR2(32)|YES|SuperSecretBind|2026-12-06 02:10"
    ;;
  *"FROM dba_hist_sqlstat"*) echo "104928192|420|285.4|94.2|12800|97.2|2026-12-01 00:00|2026-12-05 23:00" ;;
  *"FROM gv\\$instance i"*)
    echo "1 | TELCODB1 | OPEN | 12 | 0 | cell smart table scan"
    echo "2 | TELCODB2 | OPEN | 8 | 0 | ON CPU"
    ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );

  // 1. Structured TOON table from pipe-delimited live triage + --fields projection
  const triageLive = run(["triage", "--live", "--fields", "inst_id,instance_name,top_wait", "--sql-client", mockSql], { cwd: dir });
  assert.equal(triageLive.status, 0);
  assert.match(triageLive.stdout, /triage_rows\[2\]\{inst_id,instance_name,top_wait\}:/);
  assert.match(triageLive.stdout, /1,TELCODB1,cell smart table scan/);
  assert.equal(run(["triage", "--live", "--fields", "inst_id,bogus", "--sql-client", mockSql], { cwd: dir }).status, 2);

  // 2. xplan --binds --history --text (offline & live) + bind redaction + --no-diag-pack guard
  const xplanOffline = run(["xplan", "--sql-id", "8c7f9x2k1m4n9", "--binds", "--history", "--text"]);
  assert.equal(xplanOffline.status, 0);
  assert.match(xplanOffline.stdout, /sql_text:/);
  assert.match(xplanOffline.stdout, /sql_binds\[2\]/);
  assert.match(xplanOffline.stdout, /plan_history\[2\]/);

  const xplanLive = run(["xplan", "--sql-id", "8c7f9x2k1m4n9", "--binds", "--history", "--text", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(xplanLive.status, 0);
  assert.match(xplanLive.stdout, /sql_text: "?SELECT \/\*\+ PARALLEL\(8\) \*\/ \* FROM telco_cdr/);
  assert.match(xplanLive.stdout, /sql_binds\[2\]/);
  assert.doesNotMatch(xplanLive.stdout, /SuperSecretBind/);
  assert.match(xplanLive.stdout, /:PWD,2,VARCHAR2\(32\),YES,<redacted>/);
  assert.match(xplanLive.stdout, /plan_history\[1\]/);

  const xplanHistoryBlocked = run(["xplan", "--sql-id", "8c7f9x2k1m4n9", "--history", "--live", "--no-diag-pack", "--sql-client", mockSql], { cwd: dir });
  assert.equal(xplanHistoryBlocked.status, 1);
  assert.match(xplanHistoryBlocked.stdout, /Oracle Diagnostics Pack/);

  // 3. hooks emit is subprocess-free and respects --if-oracle
  fs.rmSync(probeLog, { force: true });
  const cleanDir = tempWorkspace();
  const cleanEmit = run(["hooks", "emit", "--agent", "raw", "--if-oracle"], {
    cwd: cleanDir,
    env: { ORACLE_CONNECT_STRING: "", TNS_ADMIN: "", PATH: `${dir}${path.delimiter}${process.env.PATH}` }
  });
  assert.equal(cleanEmit.status, 0);
  assert.equal(cleanEmit.stdout, "");
  assert.equal(fs.existsSync(probeLog), false, "hooks emit should not spawn sql -V");

  fs.writeFileSync(path.join(cleanDir, ".env"), "ORACLE_CONNECT_STRING=dba_ai_conn\n");
  const oracleEmit = run(["hooks", "emit", "--agent", "raw", "--if-oracle"], { cwd: cleanDir });
  assert.equal(oracleEmit.status, 0);
  assert.match(oracleEmit.stdout, /workspace_oracle_detected: true/);

  // 4. Write commands stay plan-only under --live --execute
  const liveCreate = run(["create", "--kind", "table", "--schema", "TELCO", "--name", "CDR_TEST", "--live", "--execute"]);
  assert.equal(liveCreate.status, 0);
  assert.match(liveCreate.stdout, /status: manual_execution_required/);
  assert.match(liveCreate.stdout, /mode: plan-only/);

  const liveKill = run(["kill", "--sid", "482", "--serial", "19201", "--live", "--execute", "--confirm", "482"]);
  assert.equal(liveKill.status, 0);
  assert.match(liveKill.stdout, /status: manual_execution_required/);
  assert.match(liveKill.stdout, /mode: plan-only/);
});

test("source (plsql alias) and inspect --kind package read PL/SQL source with dba_source fallback", () => {
  const demo = run(["source", "--name", "TELCO_PKG", "--schema", "TELCO"]);
  assert.equal(demo.status, 0);
  assert.match(demo.stdout, /^source:\n/);
  assert.match(demo.stdout, /CREATE OR REPLACE PACKAGE TELCO\.TELCO_PKG/);

  const plsqlAlias = run(["plsql", "--help"]);
  assert.equal(plsqlAlias.status, 0);
  assert.match(plsqlAlias.stdout, /^usage: oracle-exadata-axi source/m);

  const linesFiltered = run(["source", "--name", "TELCO_PKG", "--lines", "1:2"]);
  assert.equal(linesFiltered.status, 0);
  assert.match(linesFiltered.stdout, /lines: 1:2/);
  assert.doesNotMatch(linesFiltered.stdout, /5:/);

  // Strict validation rejects missing/invalid flags with exit code 2
  assert.equal(run(["source"]).status, 2);
  assert.equal(run(["source", "--name", "BAD;DROP"]).status, 2);
  assert.equal(run(["source", "--name", "TELCO_PKG", "--type", "bogus"]).status, 2);
  assert.equal(run(["source", "--name", "TELCO_PKG", "--lines", "50:10"]).status, 2);

  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2"; exit 0; fi
input="$(cat)"
case "$input" in
  *"FROM all_source"*) exit 0 ;;
  *"FROM dba_source"*)
    echo "TELCO|PACKAGE|1|CREATE OR REPLACE PACKAGE TELCO_PKG AS"
    echo "TELCO|PACKAGE BODY|1|CREATE OR REPLACE PACKAGE BODY TELCO_PKG AS -- password=LeakInComment"
    echo "TELCO|PACKAGE BODY|2|  PROCEDURE run_batch IS BEGIN NULL; END;"
    ;;
  *"FROM all_errors"*|*"FROM dba_errors"*)
    echo "TELCO|PACKAGE BODY|2|15|PLS-00201: identifier 'X' must be declared"
    ;;
  *"FROM all_objects"*)
    echo "TELCO|TELCO_PKG|PACKAGE|INVALID|2026-12-06"
    ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );

  // Live source falls back to dba_source, redacts secrets, and prints compile_errors
  const liveSource = run(["source", "--name", "TELCO_PKG", "--schema", "TELCO", "--errors", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(liveSource.status, 0);
  assert.match(liveSource.stdout, /view: dba_source/);
  assert.match(liveSource.stdout, /TELCO\.TELCO_PKG \(PACKAGE BODY\)/);
  assert.doesNotMatch(liveSource.stdout, /LeakInComment/);
  assert.match(liveSource.stdout, /password=\[REDACTED\]/);
  assert.match(liveSource.stdout, /compile_errors\[1\]\{owner,type,line,position,text\}:/);
  assert.match(liveSource.stdout, /PLS-00201/);

  // inspect --kind package --live includes both object metadata and PL/SQL source
  const inspectPkg = run(["inspect", "--kind", "package", "--schema", "TELCO", "--name", "TELCO_PKG", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(inspectPkg.status, 0);
  assert.match(inspectPkg.stdout, /kind: package/);
  assert.match(inspectPkg.stdout, /source:/);
  assert.match(inspectPkg.stdout, /CREATE OR REPLACE PACKAGE TELCO_PKG AS/);
});

test("antipatterns --file, source --file, kind-aware inspect offline, and Instant Client LD_LIBRARY_PATH", () => {
  const dir = tempWorkspace();
  const pkb = path.join(dir, "telco_dwh_pkg.pkb");
  fs.writeFileSync(
    pkb,
    `CREATE OR REPLACE PACKAGE BODY telco_dwh_pkg AS
  PROCEDURE run_load IS
  BEGIN
    FOR r IN (SELECT * FROM stage_tbl WHERE TRUNC(dt) = DATE '2026-12-01') LOOP
      INSERT INTO tgt_tbl VALUES (r.id);
      COMMIT;
    END LOOP;
  END;
END telco_dwh_pkg;
`
  );

  // 1. antipatterns --file and --file -
  const apFile = run(["antipatterns", "--file", pkb, "--fields", "rule_id,severity,line"]);
  assert.equal(apFile.status, 0);
  assert.match(apFile.stdout, /plsql_analysis_summary:/);
  assert.match(apFile.stdout, /data_source: file/);
  assert.match(apFile.stdout, /EXA-PLSQL-RBAR/);
  assert.match(apFile.stdout, /EXA-COMMIT-IN-LOOP/);

  const apStdin = run(["antipatterns", "--file", "-"], { input: fs.readFileSync(pkb, "utf8") });
  assert.equal(apStdin.status, 0);
  assert.match(apStdin.stdout, /EXA-PLSQL-RBAR/);

  // 2. source --file (no --name required)
  const srcFile = run(["source", "--file", pkb, "--lines", "1:3"]);
  assert.equal(srcFile.status, 0);
  assert.match(srcFile.stdout, /data_source: file/);
  assert.match(srcFile.stdout, /1: CREATE OR REPLACE PACKAGE BODY telco_dwh_pkg AS/);
  assert.doesNotMatch(srcFile.stdout, /4: /);

  // 3. inspect --kind package-body offline does not emit table columns or HCC compression
  const inspPkg = run(["inspect", "--kind", "package-body", "--name", "TELCO_DWH_PKG", "--schema", "TELCO_ETL"]);
  assert.equal(inspPkg.status, 0);
  assert.match(inspPkg.stdout, /kind: package-body/);
  assert.doesNotMatch(inspPkg.stdout, /QUERY HIGH/);
  assert.doesNotMatch(inspPkg.stdout, /MSISDN/);

  // 4. findBinary & buildChildEnv inject LD_LIBRARY_PATH when libsqlplus.so exists
  const icDir = path.join(dir, "instantclient");
  fs.mkdirSync(icDir);
  const fakeSqlPlus = path.join(icDir, "sqlplus");
  fs.writeFileSync(fakeSqlPlus, "#!/bin/sh\necho Release 19.23\n", { mode: 0o755 });
  fs.writeFileSync(path.join(icDir, "libsqlplus.so"), "");
  const childEnv = buildChildEnv(fakeSqlPlus);
  const libVar = process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : "LD_LIBRARY_PATH";
  assert.ok((childEnv[libVar] || "").includes(icDir));

  // Verify findBinary finds ~/instantclient/sqlplus even with minimal PATH=/usr/bin:/bin
  const savedPath = process.env.PATH;
  const savedHome = process.env.HOME;
  try {
    process.env.PATH = "/usr/bin:/bin";
    process.env.HOME = dir;
    assert.equal(findBinary("sqlplus"), fakeSqlPlus);
  } finally {
    process.env.PATH = savedPath;
    process.env.HOME = savedHome;
  }
});

test("Oracle 19c+ accuracy regressions: client.js, sql-catalog.js, admin.js, awr --live, and kill --inst-id", () => {
  // 1. SQL catalog fixes: waits uses time_waited / 100, parallel joins gv$session, xplan history orders by aggregate,
  //    offload uses io_cell_offload_returned_bytes, temp/tablespace join dba_tablespaces.block_size, iorm uses gv$rsrc_consumer_group
  assert.match(LIVE_SQL_CATALOG.waits.sql, /time_waited\) \/ 100/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.waits.sql, /time_waited_micro/);
  assert.match(LIVE_SQL_CATALOG.parallel.sql, /JOIN gv\$session/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.parallel.sql, /MAX\(status\)/);
  assert.match(LIVE_SQL_CATALOG["top-sql"].sql, /io_cell_offload_returned_bytes/);
  assert.match(LIVE_SQL_CATALOG.sqlmon.sql, /io_cell_offload_returned_bytes/);
  assert.match(LIVE_SQL_CATALOG.antipatterns.sql, /io_cell_offload_returned_bytes/);
  assert.match(LIVE_SQL_CATALOG.temp.sql, /t\.block_size/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.temp.sql, /8192/);
  assert.match(LIVE_SQL_CATALOG.tablespace.sql, /t\.block_size/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.tablespace.sql, /8192/);
  assert.match(LIVE_SQL_CATALOG.triage.sql, /s\.state = 'WAITING'/);
  assert.match(LIVE_SQL_CATALOG.activity.sql, /state = 'WAITING'/);
  assert.match(LIVE_SQL_CATALOG.iorm.sql, /gv\$rsrc_consumer_group/);
  assert.match(LIVE_SQL_CATALOG.iorm.sql, /gv\$iostat_consumer_group/);
  assert.equal(LIVE_SQL_CATALOG.spm.pack, undefined);

  const dir = tempWorkspace();
  const stdinLog = path.join(dir, "stdin_all.sql");
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2.0.0"; exit 0; fi
input="$(cat)"
echo "$input" >> "${stdinLog}"
case "$input" in
  *"FROM dba_users"*) echo "ORA-00942: table or view does not exist"; exit 1 ;;
  *"FROM all_users"*) echo "TELCO|NO|N" ;;
  *"FROM all_views"*) echo "TELCO|V_CDR|42|SELECT id FROM cdr_data" ;;
  *"FROM all_triggers"*) echo "TELCO|TRG_CDR|TELCO.CDR_DATA|BEFORE EACH ROW|INSERT|ENABLED" ;;
  *"FROM dba_hist_snapshot"*) echo "42002|1|2026-12-06 01:00|2026-12-06 02:00" ;;
  *"FROM all_source"*)
    echo "TELCO|PACKAGE BODY|1|CREATE OR REPLACE PACKAGE BODY P AS"
    echo "TELCO|PACKAGE BODY|2|  -- ORA-20005 handled intentionally"
    echo "TELCO|PACKAGE BODY|3|END P;"
    ;;
  *"FROM dba_sql_plan_baselines"*) echo "SQL_H1|PLAN_1|YES|YES|NO|MANUAL-LOAD|YES|2026-12-06 02:00" ;;
  *"SELECT 1 FROM dual WHERE 1=0"*) exit 0 ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );

  // 2. spm --live is allowed under --no-diag-pack
  const spmNoPack = run(["spm", "--live", "--no-diag-pack", "--sql-client", mockSql], { cwd: dir });
  assert.equal(spmNoPack.status, 0);
  assert.match(spmNoPack.stdout, /SQL_H1/);

  // 3. list --kind users --live falls back from dba_users to all_users
  const listUsers = run(["list", "--kind", "users", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(listUsers.status, 0);
  assert.match(listUsers.stdout, /users\[1\]\{name,common,oracle_maintained\}:/);
  assert.match(listUsers.stdout, /TELCO,NO,N/);

  // 4. inspect --kind view|trigger --live avoids LONG columns
  const inspView = run(["inspect", "--kind", "view", "--schema", "TELCO", "--name", "V_CDR", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(inspView.status, 0);
  assert.match(inspView.stdout, /SELECT id FROM cdr_data/);

  const inspTrg = run(["inspect", "--kind", "trigger", "--schema", "TELCO", "--name", "TRG_CDR", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(inspTrg.status, 0);
  assert.match(inspTrg.stdout, /BEFORE EACH ROW/);

  // 5. awr --live without snaps lists snapshots instead of crashing
  const awrSnaps = run(["awr", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(awrSnaps.status, 0);
  assert.match(awrSnaps.stdout, /awr_rows\[1\]\{snap_id,inst_id,begin_time,end_time\}:/);
  assert.match(awrSnaps.stdout, /42002,1/);

  // 6. Zero-row live query & PL/SQL source mentioning ORA-20005 in comment succeed
  const emptyQuery = run(["query", "--sql", "SELECT 1 FROM dual WHERE 1=0", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(emptyQuery.status, 0);

  const oraInComment = run(["source", "--name", "P", "--schema", "TELCO", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(oraInComment.status, 0);
  assert.match(oraInComment.stdout, /ORA-20005 handled intentionally/);

  // 7. Trailing semicolon auto-appended and LONG/TRIMOUT set
  const sent = fs.readFileSync(stdinLog, "utf8");
  assert.match(sent, /TRIMOUT ON LONG 2000000 LONGCHUNKSIZE 2000000/);
  assert.match(sent, /FROM all_users ORDER BY username;\nEXIT;/);

  // 8. maintenance action-specific SQL & kill --inst-id
  const rebuildPlan = run(["maintenance", "--action", "rebuild-index", "--target", "TELCO.IDX_CDR"]);
  assert.equal(rebuildPlan.status, 0);
  assert.match(rebuildPlan.stdout, /ALTER INDEX TELCO\.IDX_CDR REBUILD ONLINE;/);

  const compilePlan = run(["maintenance", "--action", "compile-invalid", "--target", "TELCO"]);
  assert.equal(compilePlan.status, 0);
  assert.match(compilePlan.stdout, /UTL_RECOMP\.RECOMP_PARALLEL\(4, 'TELCO'\)/);

  const killRac = run(["kill", "--sid", "482", "--serial", "19201", "--inst-id", "3", "--execute", "--confirm", "482"]);
  assert.equal(killRac.status, 0);
  assert.match(killRac.stdout, /482,19201,@3/);
});

test("Pass-2 Oracle 19c+ accuracy regressions: sqlmon, cache-fusion, stats, hcc, triage, parallel, query, client", () => {
  // 1. sqlmon aggregates across QC + PX servers by (sql_id, sql_exec_id, sql_exec_start) and joins gv$sql_plan_monitor cluster-wide
  assert.match(LIVE_SQL_CATALOG.sqlmon.sql, /GROUP BY sql_id, sql_exec_id, sql_exec_start/);
  assert.match(LIVE_SQL_CATALOG.sqlmon.sql, /gv\$sql_plan_monitor/);
  assert.match(LIVE_SQL_CATALOG.sqlmon.sql, /workarea_max_tempseg/);
  assert.match(LIVE_SQL_CATALOG.sqlmon.sql, /workarea_max_mem/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.sqlmon.sql, /temp_space_allocated|pga_allocated/);

  // 2. cache-fusion uses 'gc buffer busy' (not nonexistent 'gc buffer busy waits')
  assert.match(LIVE_SQL_CATALOG["cache-fusion"].sql, /statistic_name = 'gc buffer busy'/);
  assert.doesNotMatch(LIVE_SQL_CATALOG["cache-fusion"].sql, /'gc buffer busy waits'/);
  assert.match(LIVE_SQL_CATALOG["cache-fusion"].sql, /HAVING SUM\(value\) > 0/);

  // 3. storage-index and flash-cache use only valid 19c V$SYSSTAT names
  assert.doesNotMatch(LIVE_SQL_CATALOG["storage-index"].sql, /minmax predicate|bloom filter/);
  assert.match(LIVE_SQL_CATALOG["storage-index"].sql, /cell blocks helped by minscn optimization/);
  assert.doesNotMatch(LIVE_SQL_CATALOG["flash-cache"].sql, /'cell flash log writes'/);
  assert.match(LIVE_SQL_CATALOG["flash-cache"].sql, /cell flash cache read hits for smart IO/);

  // 4. triage guards idle instances (s.sid IS NULL) and parallel excludes QC row
  assert.match(LIVE_SQL_CATALOG.triage.sql, /WHEN s\.sid IS NULL THEN NULL/);
  assert.match(LIVE_SQL_CATALOG.parallel.sql, /px\.qcinst_id IS NOT NULL AND px\.server_set IS NOT NULL/);

  // 5. antipatterns catches single-run ETL/DWH scans and RBAR loops, and accounts for HCC uncompressed bytes
  assert.doesNotMatch(LIVE_SQL_CATALOG.antipatterns.sql, /WHERE s\.executions > 10\b/);
  assert.match(LIVE_SQL_CATALOG.antipatterns.sql, /io_cell_uncompressed_bytes/);
  assert.match(LIVE_SQL_CATALOG["top-sql"].sql, /io_cell_uncompressed_bytes/);

  // 6. stats uses dba_tab_stat_prefs (no per-row DBMS_STATS.GET_PREFS), hcc uses dba_tab_modifications (no chain_cnt)
  assert.match(LIVE_SQL_CATALOG.stats.sql, /dba_tab_stat_prefs/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.stats.sql, /DBMS_STATS\.GET_PREFS/);
  assert.match(LIVE_SQL_CATALOG.hcc.sql, /dba_tab_modifications/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.hcc.sql, /chain_cnt/);

  // 7. activity includes RAC blocking_instance and final_blocker; spm includes force_matching_signature; xplan includes +COST +BYTES
  assert.match(LIVE_SQL_CATALOG.activity.sql, /blocking_instance/);
  assert.match(LIVE_SQL_CATALOG.activity.sql, /final_blocking_session/);
  assert.match(LIVE_SQL_CATALOG.spm.buildSql({ "sql-id": "8c7f9x2k1m4n9" }).sql, /force_matching_signature/);
  assert.match(LIVE_SQL_CATALOG.xplan.sql, /\+COST \+BYTES/);

  // 8. top-sql and sqlmon offline emit data_source: demo
  const topOffline = run(["top-sql"]);
  assert.equal(topOffline.status, 0);
  assert.match(topOffline.stdout, /data_source: demo/);
  const sqlmonOffline = run(["sqlmon"]);
  assert.equal(sqlmonOffline.status, 0);
  assert.match(sqlmonOffline.stdout, /data_source: demo/);

  // 9. query without --live NEVER spawns SQLcl/SQL*Plus even when sql binary is on PATH
  const dir = tempWorkspace();
  const spawnMarker = path.join(dir, "spawned.log");
  const probeSql = path.join(dir, "sql");
  fs.writeFileSync(
    probeSql,
    `#!/usr/bin/env bash
echo "SPAWNED $*" >> "${spawnMarker}"
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2.0.0"; exit 0; fi
cat >/dev/null
echo "SHOULD_NOT_RUN"
`,
    { mode: 0o755 }
  );
  const queryOffline = run(["query", "--sql", "SELECT 1 FROM dual", "--sql-client", probeSql], { cwd: dir });
  assert.equal(queryOffline.status, 0);
  assert.match(queryOffline.stdout, /data_source: demo/);
  assert.equal(fs.existsSync(spawnMarker), false, "offline query must never spawn sql binary");

  // 10. client.js sends SET DEFINE OFF, exception-safe SET_MODULE, ROLLBACK, allows ORA-01555 data rows on status 0, and awr --live formats TOON
  const sentLog = path.join(dir, "sent_pass2.sql");
  const mockSql = path.join(dir, "mock_sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2.0.0"; exit 0; fi
input="$(cat)"
echo "$input" >> "${sentLog}"
case "$input" in
  *"v\\$diag_alert_ext"*) echo "ORA-01555: snapshot too old" ;;
  *"WITH snap_bounds AS"*) echo "SNAPSHOT_SUMMARY|2026-12-06 01:00:00|2026-12-06 02:00:00|60|2" ;;
  *"FROM all_views"*) echo "TELCO|V_PIPE|10|SELECT 'a|b' FROM dual" ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );

  const alertQuery = run(["query", "--sql", "SELECT message_text FROM v$diag_alert_ext", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(alertQuery.status, 0);
  assert.match(alertQuery.stdout, /ORA-01555: snapshot too old/);

  const awrLive = run(["awr", "--begin-snap", "100", "--end-snap", "101", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(awrLive.status, 0);
  assert.match(awrLive.stdout, /awr_rows\[1\]\{metric_type,metric_name,detail,value,extra\}:/);

  const viewPipe = run(["inspect", "--kind", "view", "--schema", "TELCO", "--name", "V_PIPE", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(viewPipe.status, 0);
  assert.match(viewPipe.stdout, /SELECT 'a\|b' FROM dual/);

  const sent = fs.readFileSync(sentLog, "utf8");
  assert.match(sent, /SET DEFINE OFF/);
  assert.match(sent, /EXCEPTION WHEN OTHERS THEN NULL/);
  assert.match(sent, /ROLLBACK;\nSET TRANSACTION READ ONLY;/);
});

test("Pass-3 Oracle 19c+ accuracy regressions: ORA-22818 temp, TABLE ACCESS FULL, MISSING stats, partition HCC, TNS_ADMIN, q-quotes, home", () => {
  // 1. temp uses CROSS JOIN v$parameter (no scalar subquery inside SUM) and joins serial# = session_num
  assert.match(LIVE_SQL_CATALOG.temp.sql, /CROSS JOIN \(SELECT TO_NUMBER\(value\) AS db_block_size FROM v\$parameter/);
  assert.match(LIVE_SQL_CATALOG.temp.sql, /s\.serial# = u\.session_num/);
  assert.doesNotMatch(LIVE_SQL_CATALOG.temp.sql, /SUM\(u\.blocks \* NVL\(t\.block_size, \(SELECT/);

  // 2. antipatterns catches TABLE ACCESS ... FULL (incl. STORAGE FULL) and INDEX ... FAST FULL SCAN for OFFLOAD_BYPASSED
  assert.match(LIVE_SQL_CATALOG.antipatterns.sql, /p\.operation = 'TABLE ACCESS' AND p\.options LIKE '%FULL%'/);
  assert.match(LIVE_SQL_CATALOG.antipatterns.sql, /p\.operation = 'INDEX' AND p\.options LIKE '%FAST FULL SCAN%'/);

  // 3. stats catches stale_stats IS NULL ('MISSING'), hcc joins dba_tab_modifications by partition_name
  assert.match(LIVE_SQL_CATALOG.stats.sql, /s\.stale_stats IS NULL/);
  assert.match(LIVE_SQL_CATALOG.stats.sql, /NVL\(s\.stale_stats, 'MISSING'\)/);
  assert.match(LIVE_SQL_CATALOG.hcc.sql, /m\.partition_name = p\.partition_name/);

  // 4. parallel joins s.serial# = px.serial# and xplan --history joins con_id
  assert.match(LIVE_SQL_CATALOG.parallel.sql, /s\.serial# = px\.serial#/);
  assert.match(LIVE_SQL_CATALOG.parallel.sql, /px\.qcserial#/);
  assert.match(buildXplanHistorySql("8c7f9x2k1m4n9").sql, /s\.con_id = sn\.con_id/);

  // 5. buildChildEnv exports TNS_ADMIN when provided and validateReadOnlySql handles q'[...]' and rejects SCRIPT/LIQUIBASE
  const dir = tempWorkspace();
  const envWithTns = buildChildEnv("sql", dir);
  assert.equal(envWithTns.TNS_ADMIN, dir);
  assert.equal(validateReadOnlySql("SELECT q'[it's ok]' FROM dual").ok, true);
  assert.equal(validateReadOnlySql("SELECT q'[unterminated FROM dual").ok, false);
  assert.equal(validateReadOnlySql("SCRIPT\nSELECT 1 FROM dual").ok, false);
  assert.equal(validateReadOnlySql("LIQUIBASE status\nSELECT 1 FROM dual").ok, false);

  // 6. home --live uses single CROSS JOIN query for real database_role
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2.0.0"; exit 0; fi
input="$(cat)"
case "$input" in
  *"CROSS JOIN v\\$database"*) echo "1|PRODDB1|exanode01|OPEN|PHYSICAL STANDBY|PRODDB" ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );
  const homeLive = run(["--live", "--tns-admin", dir, "--sql-client", mockSql], { cwd: dir });
  assert.equal(homeLive.status, 0);
  assert.match(homeLive.stdout, /database: PRODDB/);
  assert.match(homeLive.stdout, /1,PRODDB1,exanode01,OPEN,PHYSICAL STANDBY/);
});

test("Pass-4 Exadata-specific regressions: Reverse Offload, PMEM/XRMEM, IORM plan, ASM headroom, Flash Cache KEEP, doctor V$CELL, wide-table/LOB inspect", () => {
  // 1. smartscan tracks Reverse Offload, smart IOs, and optimized file creation
  assert.match(LIVE_SQL_CATALOG.smartscan.sql, /cell physical IO bytes sent directly to DB node to balance CPU/);
  assert.match(LIVE_SQL_CATALOG.smartscan.sql, /cell physical IO bytes eligible for smart IOs/);
  assert.match(LIVE_SQL_CATALOG.smartscan.sql, /cell physical write IO bytes saved during optimized file creation/);

  // 2. storage-index tracks data/txn layers and HCC CUs; flash-cache tracks RDMA/PMEM/XRMEM and Flash Log wait events
  assert.match(LIVE_SQL_CATALOG["storage-index"].sql, /cell blocks processed by data layer/);
  assert.match(LIVE_SQL_CATALOG["storage-index"].sql, /cell CUs sent uncompressed/);
  assert.match(LIVE_SQL_CATALOG["flash-cache"].sql, /cell RDMA reads/);
  assert.match(LIVE_SQL_CATALOG["flash-cache"].sql, /cell pmem cache read hits/);
  assert.match(LIVE_SQL_CATALOG["flash-cache"].sql, /cell xrmem cache read hits/);
  assert.match(LIVE_SQL_CATALOG["flash-cache"].sql, /log file parallel write/);

  // 3. iorm joins gv$rsrc_plan; hcc includes blocks; xplan --history includes cell_uncompressed_bytes_delta
  assert.match(LIVE_SQL_CATALOG.iorm.sql, /gv\$rsrc_plan/);
  assert.match(LIVE_SQL_CATALOG.hcc.sql, /blocks/);
  assert.match(buildXplanHistorySql("8c7f9x2k1m4n9").sql, /cell_uncompressed_bytes_delta/);

  // 4. Live companion telemetry: doctor V$CELL, tablespace ASM usable_file_gb, flash-cache KEEP, inspect cell_flash_cache & >255 cols + LOBs
  const dir = tempWorkspace();
  const mockSql = path.join(dir, "sql");
  fs.writeFileSync(
    mockSql,
    `#!/usr/bin/env bash
if [ "$1" = "-V" ]; then echo "SQLcl: Release 25.2.0.0"; exit 0; fi
input="$(cat)"
case "$input" in
  *"SELECT 'ok' FROM dual"*) echo "ok" ;;
  *"FROM v\\$cell"*) echo "14|TRUE|AUTO" ;;
  *"FROM dba_tablespace_usage_metrics"*) echo "DATA|1000.0|2000.0|50.0" ;;
  *"FROM v\\$asm_diskgroup"*) echo "DATA|HIGH|CONNECTED|102400|20480|10240|3413.3|TRUE" ;;
  *"FROM gv\\$sysstat"*) echo "1|cell RDMA reads|980000" ;;
  *"FROM dba_tables"*) echo "TELCO|HOT_LOOKUP|TABLE|KEEP" ;;
  *"FROM all_tables t"*) echo "TELCO|WIDE_CDR|CDR_TBS|YES|RANGE|ENABLED|QUERY HIGH|1000000|50000|2026-12-06 02:00|KEEP" ;;
  *"FROM all_tab_columns"*)
    i=1
    while [ "$i" -le 259 ]; do
      echo "TELCO|WIDE_CDR|COL_\${i}|NUMBER|Y"
      i=$((i + 1))
    done
    echo "TELCO|WIDE_CDR|RAW_PAYLOAD|CLOB|Y"
    ;;
  *) echo "ok" ;;
esac
`,
    { mode: 0o755 }
  );

  const docLive = run(["doctor", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(docLive.status, 0);
  assert.match(docLive.stdout, /exadata_cells,ok,14 storage cells visible via V\$CELL/);
  assert.match(docLive.stdout, /cell_offload,ok,"cell_offload_processing=TRUE, plan_display=AUTO"/);

  const tbsLive = run(["tablespace", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(tbsLive.status, 0);
  assert.match(tbsLive.stdout, /asm_diskgroups\[1\]\{name,type,state,total_gb,free_gb,req_mirror_gb,usable_file_gb,smart_scan_capable\}:/);
  assert.match(tbsLive.stdout, /DATA,HIGH,CONNECTED,102400,20480,10240,3413\.3,TRUE/);

  const fcLive = run(["flash-cache", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(fcLive.status, 0);
  assert.match(fcLive.stdout, /flash_cache_pinned\[1\]\{owner,segment_name,seg_type,cell_flash_cache\}:/);
  assert.match(fcLive.stdout, /TELCO,HOT_LOOKUP,TABLE,KEEP/);

  const inspLive = run(["inspect", "--kind", "table", "--schema", "TELCO", "--name", "WIDE_CDR", "--live", "--sql-client", mockSql], { cwd: dir });
  assert.equal(inspLive.status, 0);
  assert.match(inspLive.stdout, /cell_flash_cache: KEEP/);
  assert.match(inspLive.stdout, /column_count: 260/);
  assert.match(inspLive.stdout, /row_chaining_risk:/);
  assert.match(inspLive.stdout, /lob_columns:/);
});

test("AXI Principle 6 & 10 polish: fail loud on unknown short flags/positional args and collapse $HOME on sql_client", () => {
  const badShort = run(["triage", "-z"]);
  assert.equal(badShort.status, 2);
  assert.match(badShort.stdout, /error: unknown flag -z for `triage`/);

  const extraArg = run(["triage", "--limit", "5", "extra_arg"]);
  assert.equal(extraArg.status, 2);
  assert.match(extraArg.stdout, /error: unexpected argument extra_arg for `triage`/);

  const home = process.env.HOME || os.homedir();
  const fakeInHome = fs.mkdtempSync(path.join(home, ".axi-test-"));
  try {
    const sqlBin = path.join(fakeInHome, "sql");
    fs.writeFileSync(sqlBin, "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });
    const homeRes = run(["--sql-client", sqlBin]);
    assert.equal(homeRes.status, 0);
    assert.match(homeRes.stdout, /sql_client: ~\//);
    assert.doesNotMatch(homeRes.stdout, new RegExp(`sql_client: ${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  } finally {
    fs.rmSync(fakeInHome, { recursive: true, force: true });
  }
});

