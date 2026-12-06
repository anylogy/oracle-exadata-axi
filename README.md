# oracle-exadata-axi

Agent-facing on-premise Oracle Exadata 19c RAC performance tuning AXI for diagnosing Smart Scan offload passthrough, Storage Index efficiency, RAC Cache Fusion latency, Parallel Query (PX) skew, Telco SQL anti-patterns, AWR/ASH bottlenecks, and CDR partition/temp health through token-efficient CLI workflows.

The project follows the AXI creation guidelines installed with `npx skills add kunchenguid/axi`.

## Goals

- Show live or demo Exadata RAC cluster context with `oracle-exadata-axi`, not help text.
- Use compact TOON-style stdout (`~40%` token savings over JSON) across `--help`, tables, and errors.
- Keep every command non-interactive with deterministic exit codes (`0` ok, `1` error/blocked, `2` usage, `8` secret).
- Fail loudly on unknown flags and unknown `--fields` columns before side effects.
- Default to offline `data_source: demo` or read-only `--live` SQLcl (`-R 4`) / SQL*Plus (`-R 3`) with `SET TRANSACTION READ ONLY`.
- Reject plaintext `--password` on CLI argv (`EX_SECRET=8`) and prefer saved SQLcl wallet connections (`dba_ai_conn`).
- Enforce `--no-diag-pack` licensing guards, `--timeout <sec>`, `--max-mb <n>`, and redacted `--audit-log` trails.
- Require `--execute` for mutations and `--confirm <exact-name>` for destructive operations.
- Truncate long SQL, inspect, and live telemetry output by default with a `--full` escape hatch.
- Redact passwords, connect strings, wallets, JWTs, and secret-like SQL result columns automatically.

## Usage

```sh
npm test
./bin/oracle-exadata-axi.js
./bin/oracle-exadata-axi.js doctor
./bin/oracle-exadata-axi.js services
./bin/oracle-exadata-axi.js discover
./bin/oracle-exadata-axi.js recommend --goal offload
./bin/oracle-exadata-axi.js triage --live
./bin/oracle-exadata-axi.js awr --file samples/awr-19c-sample.txt --section dbtime
./bin/oracle-exadata-axi.js ash-viz --minutes 30 --dimension wait_class
./bin/oracle-exadata-axi.js classify --workload billing
./bin/oracle-exadata-axi.js antipatterns --file path/to/pkg.pkb
./bin/oracle-exadata-axi.js source --file path/to/pkg.pkb --lines 1:200
./bin/oracle-exadata-axi.js smartscan --live
./bin/oracle-exadata-axi.js xplan --sql-id 8c7f9x2k1m4n9 --binds --history --live
./bin/oracle-exadata-axi.js list --kind tables --schema APP --live
./bin/oracle-exadata-axi.js inspect --kind table --schema TELCO --name CDR_DATA --live
./bin/oracle-exadata-axi.js source --name TELCO_PKG --schema TELCO --lines 1:200 --live
./bin/oracle-exadata-axi.js query --sql "select instance_name, status from gv\$instance" --live
./bin/oracle-exadata-axi.js create --kind table --schema APP --name USERS
./bin/oracle-exadata-axi.js export --schema APP --file app.dmp
```

Mutating operations are dry-run by default and remain plan-only (`status: manual_execution_required`) under `--live`.
Add `--execute` only after reviewing the generated SQL or command.
Destructive operations also require `--confirm <exact-name>`.

## Exadata RAC Domains

- **Exadata Storage & Offload:** Smart Scan savings, Storage Index efficiency, Smart Flash Cache/Log, IORM, Hybrid Columnar Compression (HCC).
- **RAC Cache Fusion & PX:** Private interconnect health, `gc buffer busy acquire` hot blocks, Parallel Query (PX) DOP downgrades and slave skew.
- **SQL & Plan Performance:** Cluster triage, AWR text/HTML parsing, multi-dimensional ASH slicing, Telco anomaly classification, static PL/SQL & SQL file anti-pattern analysis (`antipatterns --file`), `DBMS_XPLAN` (`xplan`), Real-Time SQL Monitor, SPM baselines.
- **Partitioning & Temp/Undo:** Telco CDR partition pruning, unusable indexes, incremental statistics synopses, temp sort spills, ASM/tablespace headroom.
- **Oracle Operations & Safety:** Saved wallet connections (`dba_ai_conn`), schema/object listing & inspection, PL/SQL source reading (`source` / `plsql` and `inspect --kind package`), capped read-only `query`, Data Pump export/import plans, guarded maintenance.

## Custom Targets

`oracle-exadata-axi.config.json` can define project-specific on-premise workflows:

```json
{
  "targets": [
    {
      "id": "exadata-rac-triage",
      "type": "custom",
      "detail": "on-premise 4-node Exadata 19c RAC diagnostic target"
    }
  ]
}
```

## Hooks and Skill

Install ambient `SessionStart` context hooks across Antigravity, Pi Agent, Claude, Codex, and OpenCode:

```sh
oracle-exadata-axi hooks install --agent all --scope user --execute
oracle-exadata-axi hooks emit --agent antigravity
```

Generate or verify installable Agent Skill guidance:

```sh
npm run skill:generate
npm run skill:check
```

## AXI Catalog Entry

See [AXI_CATALOG_ENTRY.md](./AXI_CATALOG_ENTRY.md) for the `kunchenguid/axi` community catalog entry:

- AXI: `oracle-exadata-axi`
- Author: `haluktutuk`
- Domain: `Oracle Exadata RAC`
- Link: `https://github.com/anylogy/oracle-exadata-axi`

## License & Attribution

- **Original Toolkit & Extensions:** MIT License - see [LICENSE](./LICENSE).
- **Upstream Attribution:** Derived from [Shreyas70773/oracle-dba-agentic-skills](https://github.com/Shreyas70773/oracle-dba-agentic-skills) by **Shreyas Sunil** (MIT License).
