/**
 * Single-source-of-truth SKILL.md template generator.
 * Concise AXI-voice guidance for on-premise Oracle Exadata 19c RAC diagnostics.
 */

/**
 * Builds the authoritative root SKILL.md markdown content.
 *
 * @returns {string} Complete SKILL.md content
 */
export function buildSkillMarkdown() {
  return `---
name: oracle-exadata-axi
description: >
  Oracle Exadata 19c RAC performance tuning CLI (AXI) for Telco data engineering.
  Use when diagnosing Smart Scan offload passthrough, Storage Index efficiency, RAC Cache Fusion latency,
  Parallel Query (PX) downgrades or skew, AWR/ASH bottlenecks, CDR partition pruning, or temp/undo spills.
---

# oracle-exadata-axi

Use \`oracle-exadata-axi\` for on-premise Oracle Exadata 19c RAC performance diagnostics, AWR/ASH analysis, and guarded database inspection in compact TOON format.

## Workflow

1. Run \`oracle-exadata-axi\` (zero args) for cluster context and \`oracle-exadata-axi doctor\` to verify SQLcl, wallet, and TNS readiness.
   Check \`data_source:\` (\`demo\` offline; pass \`--live\` or set \`ORACLE_EXADATA_AXI_LIVE=1\` for live read-only SQL via SQLcl/SQL*Plus).
2. Parse real artifacts offline (zero DB required) with \`awr --file <report>\`, \`ash-viz --file <samples>\`, \`classify --file <telemetry>\`, \`antipatterns --file <pkg.pkb|sql>\`, and \`source --file <pkg.pkb>\` (all file commands except \`source\` support \`--file -\` stdin).
3. Use \`--fields\` first to keep context lean; pass \`--full\` only when truncated output needs expansion.
4. Run live read-only queries with \`oracle-exadata-axi query --sql "..."\`, \`list --kind <table>\`, \`inspect --kind table|package --name <name>\`, or \`source --name <pkg> --schema <owner>\` for PL/SQL source.
5. Safety guardrails: never pass \`--password\` on argv (\`EX_SECRET=8\`); pass \`--no-diag-pack\` if Diagnostics/Tuning Pack is unlicensed (\`ash\`, \`awr --live\`, \`xplan --history\`, and \`sqlmon\` are pack-gated, while \`spm\`, \`xplan\`, \`triage\`, \`smartscan\`, \`interconnect\`, \`waits\`, \`partitioning\`, and \`temp\` work without extra packs); pass \`--timeout <sec>\` to cap live SQL; write commands (\`create\`, \`drop\`, \`export\`, \`import\`, \`maintenance\`, \`kill\`) stay plan-only under \`--live\` and require \`--execute\` (plus \`--confirm <name>\` for destructive commands).

## Exadata 19c+ Accuracy Rules

- **Smart Scan offload ratio**: measure with \`io_cell_offload_returned_bytes / GREATEST(io_cell_offload_eligible_bytes, io_cell_uncompressed_bytes)\` (not \`io_interconnect_bytes\`, which includes non-offloaded I/O, and accounting for HCC decompression).
- **Reverse Offload & Smart I/O**: monitor \`cell physical IO bytes sent directly to DB node to balance CPU\` (CELLSRV CPU saturation forcing blocks back to DB nodes), \`cell physical IO bytes eligible for smart IOs\`, and \`enq: KO - fast object checkpoint\` stalls before direct-path scans.
- **Storage Indexes & Predicates**: Exadata Storage Indexes track min/max for up to 24 columns (8 guaranteed) per 1 MB region; \`TABLE ACCESS STORAGE FULL\` and \`INDEX STORAGE FAST FULL SCAN\` require predicate/direct-path eligibility without column-wrapping functions (\`TRUNC\`, \`REGEXP_LIKE\`, \`COALESCE\`).
- **Flash, PMEM/XRMEM & Smart Flash Log**: inspect \`cell RDMA reads\`, \`cell pmem cache read hits\` / \`cell xrmem cache read hits\`, \`CELL_FLASH_CACHE\` (\`KEEP\`/\`NONE\`), and \`log file parallel write\` / \`log file sync\` (Smart Flash Log has no separate sync wait event).
- **ASM & HCC Discipline**: check \`V$ASM_DISKGROUP.USABLE_FILE_MB\` (safe space after \`REQUIRED_MIRROR_FREE_MB\`) and \`V$ASM_ATTRIBUTE\` \`cell.smart_scan_capable = 'TRUE'\`; load HCC tables via set-based direct-path \`INSERT /*+ APPEND */ ... SELECT\` (never \`/*+ APPEND */\` inside a loop) and avoid heavy conventional \`UPDATE\` on HCC Compression Units.
- **SQL Monitor & Workarea**: aggregate \`GV$SQL_MONITOR\` across QC + PX servers grouped by \`(sql_id, sql_exec_id, sql_exec_start)\` and join \`GV$SQL_PLAN_MONITOR\` (\`workarea_max_tempseg\`, \`workarea_max_mem\`) since \`GV$SQL_MONITOR\` does not expose \`temp_space_allocated\` or \`pga_allocated\`.
- **RAC Cache Fusion, Stats & CDB**: query \`GV$SEGMENT_STATISTICS\` with \`statistic_name = 'gc buffer busy'\`, join \`DBA_TAB_STAT_PREFS\` for incremental stats preferences, use \`DBA_TAB_MODIFICATIONS\` (not \`CHAIN_CNT\`) for HCC DML churn, and join \`DBA_HIST_*\` views on \`con_id\` in multitenant CDBs.
- **PL/SQL in SQL predicates**: \`PRAGMA UDF\` reduces compute-node context switches, but Exadata \`CELLSRV\` cannot execute PL/SQL; inline pure SQL predicates for Smart Scan offload.
- **RAC cursor vs AWR scope**: \`xplan --live\` (\`DBMS_XPLAN.DISPLAY_CURSOR\`) inspects the connected RAC instance's cursor cache; pass \`--history\` for cluster-wide \`DBA_HIST_SQLSTAT\` plans.
- **ASH & Parallel accuracy**: \`DBA_HIST_ACTIVE_SESS_HISTORY\` uses 10s sampling (vs 1s \`V$ACTIVE_SESSION_HISTORY\`); \`PX Deq: Execution Msg\` / \`Table Q Normal\` / \`Join ACK\` are \`Idle\` waits; \`PX Deq Credit: send blkd\` is \`Other\`; \`GV$SESSION\` \`EVENT\` is only valid when \`STATE = 'WAITING'\`.
- **Read-only live execution**: \`query\` and all telemetry commands stay in \`data_source: demo\` unless \`--live\` (or \`ORACLE_EXADATA_AXI_LIVE=1\`) is explicitly passed.

## The 4 Core Telco Performance Pillars

- **Pillar 1: Exadata Storage & Offload** - \`smartscan\`, \`storage-index\`, \`flash-cache\`, \`iorm\`, \`hcc\`.
- **Pillar 2: RAC Cache Fusion & PX** - \`interconnect\`, \`cache-fusion\`, \`parallel\`.
- **Pillar 3: SQL & Plan Performance** - \`triage\`, \`awr\`, \`ash-viz\`, \`classify\`, \`antipatterns\`, \`top-sql\`, \`xplan\`, \`sqlmon\`, \`ash\`, \`spm\`, \`waits\`, \`source\` (PL/SQL).
- **Pillar 4: Partitioning & Temp/Undo** - \`partitioning\`, \`temp\`, \`stats\`, \`tablespace\`.

## Quick Commands

\`\`\`bash
oracle-exadata-axi
oracle-exadata-axi doctor
oracle-exadata-axi triage --live --fields inst_id,instance_name,active_sessions,top_wait
oracle-exadata-axi awr --file samples/awr-19c-sample.txt --section dbtime
oracle-exadata-axi ash-viz --minutes 30 --dimension wait_class
oracle-exadata-axi classify --workload billing
oracle-exadata-axi antipatterns --file path/to/pkg.pkb
oracle-exadata-axi source --file path/to/pkg.pkb --lines 1:200
oracle-exadata-axi smartscan --live
oracle-exadata-axi xplan --sql-id 8c7f9x2k1m4n9 --binds --history --live
oracle-exadata-axi inspect --kind table --schema TELCO --name CDR_DATA --live
oracle-exadata-axi source --name TELCO_PKG --schema TELCO --lines 1:200 --live
oracle-exadata-axi query --sql "SELECT instance_name, status FROM gv\\$instance" --live
oracle-exadata-axi hooks emit --agent antigravity
\`\`\`

## References

- [README.md](./README.md) - Goals, usage, custom targets, hooks, and attribution.
- [AXI_CATALOG_ENTRY.md](./AXI_CATALOG_ENTRY.md) - Community catalog registration entry.
- [samples/](./samples/) - Sample AWR, ASH, and telemetry inputs for \`awr\`, \`ash-viz\`, and \`classify\`.
`;
}
