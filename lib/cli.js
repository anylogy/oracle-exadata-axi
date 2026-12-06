/**
 * CLI argument parser, command registry, pure-TOON help text, and dispatch router.
 */
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { resolveClient } from "./client.js";
import { formatHelp, toonScalar } from "./toon.js";
import {
  DESCRIPTION,
  handleHome,
  handleDoctor,
  handleServices,
  handleRecommend,
  handleDiscover,
  handleList,
  handleInspect,
  handleSource,
  handleQuery,
  handleCreate,
  handleDrop,
  handleExport,
  handleImport,
  handleMaintenance,
  handleKill
} from "./commands/admin.js";
import { handleAwr, handleAshViz, handleClassify } from "./commands/analytics.js";
import {
  handleTriage,
  handleSmartScan,
  handleStorageIndex,
  handleFlashCache,
  handleIorm,
  handleInterconnect,
  handleCacheFusion,
  handleParallel,
  handleAntiPatterns,
  handlePartitioning,
  handleTemp,
  handleStats,
  handleHcc,
  handleTopSql,
  handleSqlMon,
  handleXplan,
  handleAsh,
  handleSpm,
  handleWaits,
  handleTablespace,
  handleActivity
} from "./commands/telemetry.js";
import { handleHooksEmit, handleHooksInstall, handleSkillGenerate } from "./commands/meta.js";

export const VERSION = "0.1.0";

const GLOBAL_VALUE_FLAGS = new Set(["--cwd", "--connect", "--user", "--wallet", "--tns-admin", "--service", "--sql-client", "--timeout", "--max-mb", "--audit-log"]);
const GLOBAL_BOOLEAN_FLAGS = new Set(["--help", "--live", "--no-diag-pack"]);
const POSITIVE_INT_FLAGS = new Set(["--limit", "--minutes", "--bucket", "--timeout", "--max-mb", "--inst-id"]);

export function usageError(message, helpItems, code = 2) {
  process.stdout.write(`error: ${message}\n${formatHelp(helpItems)}`);
  process.exit(code);
}

export function runtimeError(message, helpItems, code = 1) {
  process.stdout.write(`error: ${message}\n${formatHelp(helpItems)}`);
  process.exit(code);
}

export const COMMANDS = {
  home: { value: new Set(["--fields"]), boolean: new Set(["--help"]), help: helpHome },
  doctor: { value: new Set(), boolean: new Set(["--help"]), help: helpDoctor },
  services: { value: new Set(["--capability", "--fields"]), boolean: new Set(["--help"]), help: helpServices },
  recommend: { value: new Set(["--goal"]), boolean: new Set(["--help"]), help: helpRecommend },
  discover: { value: new Set(["--fields"]), boolean: new Set(["--full", "--help"]), help: helpDiscover },
  triage: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpTriage },
  awr: { value: new Set(["--file", "--begin-snap", "--end-snap", "--format", "--section", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpAwr },
  "ash-viz": { value: new Set(["--file", "--minutes", "--dimension", "--bucket", "--fields"]), boolean: new Set(["--full", "--help", "--ascii"]), help: helpAshViz },
  classify: { value: new Set(["--file", "--workload", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpClassify },
  smartscan: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpSmartScan },
  "storage-index": { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpStorageIndex },
  "flash-cache": { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpFlashCache },
  iorm: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpIorm },
  interconnect: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpInterconnect },
  "cache-fusion": { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpCacheFusion },
  parallel: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpParallel },
  antipatterns: { value: new Set(["--file", "--schema", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpAntiPatterns },
  partitioning: { value: new Set(["--table", "--schema", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpPartitioning },
  temp: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpTemp },
  stats: { value: new Set(["--table", "--schema", "--kind", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpStats },
  hcc: { value: new Set(["--table", "--schema", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpHcc },
  "top-sql": { value: new Set(["--order-by", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpTopSql },
  sqlmon: { value: new Set(["--sql-id", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpSqlMon },
  xplan: { value: new Set(["--sql-id", "--child", "--format"]), boolean: new Set(["--binds", "--history", "--text", "--full", "--help"]), help: helpXplan },
  ash: { value: new Set(["--minutes", "--dimension", "--sql-id", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpAsh },
  spm: { value: new Set(["--sql-id", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpSpm },
  waits: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpWaits },
  tablespace: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpTablespace },
  list: { value: new Set(["--kind", "--schema", "--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpList },
  inspect: { value: new Set(["--kind", "--name", "--schema"]), boolean: new Set(["--full", "--help"]), help: helpInspect },
  source: { value: new Set(["--file", "--name", "--schema", "--type", "--lines"]), boolean: new Set(["--errors", "--full", "--help"]), help: helpSource },
  query: { value: new Set(["--sql", "--file", "--limit"]), boolean: new Set(["--full", "--help"]), help: helpQuery },
  activity: { value: new Set(["--limit", "--fields"]), boolean: new Set(["--full", "--help"]), help: helpActivity },
  create: { value: new Set(["--kind", "--name", "--schema", "--sql", "--file"]), boolean: new Set(["--execute", "--help"]), help: helpCreate },
  drop: { value: new Set(["--kind", "--name", "--schema", "--confirm"]), boolean: new Set(["--execute", "--help"]), help: helpDrop },
  export: { value: new Set(["--schema", "--database", "--file", "--format"]), boolean: new Set(["--execute", "--help"]), help: helpExport },
  import: { value: new Set(["--schema", "--database", "--file", "--format", "--confirm"]), boolean: new Set(["--execute", "--help"]), help: helpImport },
  maintenance: { value: new Set(["--action", "--target", "--confirm"]), boolean: new Set(["--execute", "--help"]), help: helpMaintenance },
  kill: { value: new Set(["--sid", "--serial", "--inst-id", "--confirm"]), boolean: new Set(["--execute", "--help"]), help: helpKill },
  "hooks emit": { value: new Set(["--agent"]), boolean: new Set(["--if-oracle", "--help"]), help: helpHooksEmit },
  "hooks install": { value: new Set(["--agent", "--scope"]), boolean: new Set(["--execute", "--help"]), help: helpHooksInstall },
  "skill generate": { value: new Set(["--output"]), boolean: new Set(["--check", "--help"]), help: helpSkillGenerate }
};

export const ALIASES = {
  si: "storage-index",
  rac: "interconnect",
  px: "parallel",
  tbs: "tablespace",
  ashv: "ash-viz",
  plan: "xplan",
  plsql: "source",
  anomaly: "classify",
  diagnose: "classify"
};

export function parseArgs(rawArgs) {
  if (rawArgs.length === 1 && rawArgs[0] === "--hook-antigravity") {
    return { command: "hooks emit", options: { _: [], agent: "antigravity" } };
  }

  const commandTokens = [];
  let i = 0;

  while (i < rawArgs.length && !rawArgs[i].startsWith("-")) {
    commandTokens.push(rawArgs[i]);
    i++;
  }

  let command = commandTokens.join(" ");
  if (command === "") command = "home";

  if (ALIASES[command]) {
    command = ALIASES[command];
  }

  if (!COMMANDS[command] && commandTokens.length >= 2) {
    const twoWord = `${commandTokens[0]} ${commandTokens[1]}`;
    if (COMMANDS[twoWord]) {
      command = twoWord;
      i = 2;
    }
  }

  const spec = COMMANDS[command];
  if (!spec) {
    const suggestions = Object.keys(COMMANDS).filter(c => c !== "home");
    return {
      error: `error: unknown command ${toonScalar(command)}\n${formatHelp([`valid commands: ${suggestions.join(", ")}`, "Run `oracle-exadata-axi --help` for available commands"])}`,
      exitCode: 2
    };
  }

  const options = { _: [] };
  for (let j = i; j < rawArgs.length; j++) {
    const arg = rawArgs[j];
    if (arg === "--help" || arg === "-h") {
      return { help: true, helpText: spec.help() };
    }

    if (arg.startsWith("--")) {
      const eqIdx = arg.indexOf("=");
      const flagName = eqIdx !== -1 ? arg.slice(0, eqIdx) : arg;
      let flagVal = eqIdx !== -1 ? arg.slice(eqIdx + 1) : null;

      if (flagName === "--password") {
        return {
          error: `error: plaintext --password on CLI argv is prohibited (EX_SECRET=8)\n${formatHelp(["save credentials in SQLcl wallet (`sql /nolog` -> `conn -save dba_ai_conn -savepwd ...`) and pass `--connect dba_ai_conn`"])}`,
          exitCode: 8
        };
      }

      const isKnownValue = spec.value.has(flagName) || GLOBAL_VALUE_FLAGS.has(flagName);
      const isKnownBoolean = spec.boolean.has(flagName) || GLOBAL_BOOLEAN_FLAGS.has(flagName);

      if (!isKnownValue && !isKnownBoolean) {
        const validFlags = Array.from(new Set([...spec.value, ...spec.boolean, ...GLOBAL_BOOLEAN_FLAGS])).sort();
        return {
          error: `error: unknown flag ${flagName} for \`${command}\`\n${formatHelp([`valid flags for \`${command}\`: ${validFlags.join(", ")}`])}`,
          exitCode: 2
        };
      }

      if (isKnownBoolean) {
        if (flagVal !== null) {
          return {
            error: `error: ${flagName} does not take a value\n${formatHelp([`Run \`oracle-exadata-axi ${command} --help\` for examples`])}`,
            exitCode: 2
          };
        }
        options[flagName.slice(2)] = true;
      } else {
        if (flagVal === null) {
          const nextArg = rawArgs[j + 1];
          if (j + 1 >= rawArgs.length || (nextArg.startsWith("-") && !(flagName === "--file" && nextArg === "-"))) {
            return {
              error: `error: flag ${flagName} requires a value\n${formatHelp([`Run \`oracle-exadata-axi ${command} --help\` for usage`])}`,
              exitCode: 2
            };
          }
          j++;
          flagVal = rawArgs[j];
        }

        if (POSITIVE_INT_FLAGS.has(flagName) && (!/^\d+$/.test(flagVal) || Number(flagVal) <= 0)) {
          return {
            error: `error: invalid value ${toonScalar(flagVal)} for ${flagName} (expected positive integer)\n${formatHelp([`Run \`oracle-exadata-axi ${command} --help\` for usage`])}`,
            exitCode: 2
          };
        }

        options[flagName.slice(2)] = flagVal;
      }
    } else if (arg.startsWith("-") && arg !== "-") {
      const validFlags = Array.from(new Set([...spec.value, ...spec.boolean, ...GLOBAL_BOOLEAN_FLAGS])).sort();
      return {
        error: `error: unknown flag ${arg} for \`${command}\`\n${formatHelp([`valid flags for \`${command}\`: ${validFlags.join(", ")}`])}`,
        exitCode: 2
      };
    } else {
      return {
        error: `error: unexpected argument ${toonScalar(arg)} for \`${command}\`\n${formatHelp([`Run \`oracle-exadata-axi ${command} --help\` for usage`])}`,
        exitCode: 2
      };
    }
  }

  return { command, options };
}

export async function main() {
  const argv = process.argv.slice(2);
  const parsed = parseArgs(argv);

  if (parsed.error) {
    process.stdout.write(parsed.error);
    process.exit(parsed.exitCode ?? 2);
  }

  if (parsed.help) {
    process.stdout.write(parsed.helpText);
    process.exit(0);
  }

  const client = resolveClient(parsed.options);

  switch (parsed.command) {
    case "home": return handleHome(client, parsed.options);
    case "doctor": return handleDoctor(client, parsed.options);
    case "services": return handleServices(parsed.options);
    case "recommend": return handleRecommend(parsed.options);
    case "discover": return handleDiscover(client, parsed.options);
    case "triage": return handleTriage(client, parsed.options);
    case "awr": return handleAwr(client, parsed.options);
    case "ash-viz": return handleAshViz(client, parsed.options);
    case "classify": return handleClassify(client, parsed.options);
    case "smartscan": return handleSmartScan(client, parsed.options);
    case "storage-index": return handleStorageIndex(client, parsed.options);
    case "flash-cache": return handleFlashCache(client, parsed.options);
    case "iorm": return handleIorm(client, parsed.options);
    case "interconnect": return handleInterconnect(client, parsed.options);
    case "cache-fusion": return handleCacheFusion(client, parsed.options);
    case "parallel": return handleParallel(client, parsed.options);
    case "antipatterns": return handleAntiPatterns(client, parsed.options);
    case "partitioning": return handlePartitioning(client, parsed.options);
    case "temp": return handleTemp(client, parsed.options);
    case "stats": return handleStats(client, parsed.options);
    case "hcc": return handleHcc(client, parsed.options);
    case "top-sql": return handleTopSql(client, parsed.options);
    case "sqlmon": return handleSqlMon(client, parsed.options);
    case "xplan": return handleXplan(client, parsed.options);
    case "ash": return handleAsh(client, parsed.options);
    case "spm": return handleSpm(client, parsed.options);
    case "waits": return handleWaits(client, parsed.options);
    case "tablespace": return handleTablespace(client, parsed.options);
    case "list": return handleList(client, parsed.options);
    case "inspect": return handleInspect(client, parsed.options);
    case "source": return handleSource(client, parsed.options);
    case "query": return handleQuery(client, parsed.options);
    case "activity": return handleActivity(client, parsed.options);
    case "create": return handleCreate(client, parsed.options);
    case "drop": return handleDrop(client, parsed.options);
    case "export": return handleExport(client, parsed.options);
    case "import": return handleImport(client, parsed.options);
    case "maintenance": return handleMaintenance(client, parsed.options);
    case "kill": return handleKill(client, parsed.options);
    case "hooks emit": return handleHooksEmit(client, parsed.options);
    case "hooks install": return handleHooksInstall(parsed.options);
    case "skill generate": return handleSkillGenerate(parsed.options);
    default:
      usageError(`unknown command ${toonScalar(parsed.command)}`, ["Run `oracle-exadata-axi --help` for available commands"]);
  }
}

function collapseHome(filePath) {
  const home = process.env.HOME || os.homedir();
  return filePath && filePath.startsWith(home) ? `~${filePath.slice(home.length)}` : (filePath || "");
}

function helpHome() {
  const binPath = collapseHome(path.resolve(process.argv[1] || "bin/oracle-exadata-axi.js"));
  return [
    `bin: ${toonScalar(binPath)}`,
    `description: ${toonScalar(DESCRIPTION)}`,
    `version: ${VERSION}`,
    "commands[41]{name,description}:",
    "  doctor,Verify SQL client wallet connection and Exadata readiness",
    "  services,List Exadata RAC performance tuning capability domains",
    "  recommend,Suggest goal-oriented next action workflows",
    "  discover,Scan project for env compose migrations Liquibase Flyway and wallets",
    "  triage,Cluster-wide first response performance triage",
    "  awr,Decompose AWR reports or query historical DBA_HIST views",
    "  ash-viz,Multi-dimensional ASH slicer sparklines and timeline heatmaps",
    "  classify,Detect and classify Telco workload performance anomalies",
    "  smartscan,Exadata Smart Scan offload efficiency and savings ratio",
    "  storage-index,Storage Index bytes saved and passthrough analysis",
    "  flash-cache,Smart Flash Cache hit rate and Flash Log sync latency",
    "  iorm,IORM consumer group allocation and wait times",
    "  interconnect,Private interconnect health and gc receive latency",
    "  cache-fusion,Hot block contention gc buffer busy acquire",
    "  parallel,Parallel Query DOP allocation skew and downgrades",
    "  antipatterns,Telco SQL anti-patterns MSISDN mismatch and loops",
    "  partitioning,Telco CDR partition pruning and unusable index audit",
    "  temp,Temp tablespace sort spills and hash join memory pressure",
    "  stats,Incremental statistics synopsis health on high-churn tables",
    "  hcc,Hybrid Columnar Compression sizing advisor",
    "  top-sql,Top SQL by CPU elapsed time buffer gets and offload",
    "  sqlmon,Real-Time SQL Monitoring GV$SQL_MONITOR report",
    "  xplan,Display live DBMS_XPLAN.DISPLAY_CURSOR execution plan with predicates and outline",
    "  ash,Active Session History multi-dimensional slicing",
    "  spm,SQL Plan Management baseline stability advisor",
    "  waits,System wait event and DB Time breakdown across RAC",
    "  tablespace,Tablespace utilization and ASM diskgroup headroom",
    "  list,List schemas tables views indexes roles tablespaces packages and jobs",
    "  inspect,Inspect object schema columns storage compression and Smart Scan",
    "  source,Read PL/SQL package procedure function trigger or type source code",
    "  query,Execute safe read-only SELECT query with capped TOON output",
    "  activity,Inspect active sessions and blocker chains across RAC",
    "  create,Plan or execute object creation with --execute",
    "  drop,Guarded object drop with --execute and --confirm",
    "  export,Plan or execute Data Pump or SQL spool export",
    "  import,Plan or execute guarded Data Pump or SQL import",
    "  maintenance,Plan or execute stats index compile or recyclebin maintenance",
    "  kill,Guarded session kill with --execute and --confirm",
    "  hooks emit,Emit SessionStart ambient context for Antigravity Pi or raw",
    "  hooks install,Install ambient context session hooks across agents",
    "  skill generate,Generate or check single-source-of-truth SKILL.md",
    "examples[4]:",
    "  oracle-exadata-axi",
    "  oracle-exadata-axi triage --live",
    "  oracle-exadata-axi awr --file samples/awr-19c-sample.txt --section dbtime",
    "  oracle-exadata-axi inspect --kind table --schema TELCO --name CDR_DATA"
  ].join("\n") + "\n";
}

function helpUsage(usage, description, extraExamples = []) {
  const defaultExample = usage.replace(/\s?\[.*?\]/g, "").replace(/<[^>]+>/g, "example");
  const examples = [defaultExample, ...extraExamples].slice(0, 3);
  return [
    `usage: ${usage}`,
    `description: ${description}`,
    "global_flags[12]{name,default,description}:",
    "  --cwd,\".\",Workspace root",
    "  --connect,\"$ORACLE_CONNECT_STRING|dba_ai_conn\",Saved SQLcl connection or connect identifier",
    "  --user,\"$ORACLE_USER|DBA_AI\",Oracle user",
    "  --wallet,\"$TNS_ADMIN|~/.dbtools\",Oracle wallet or TNS config path",
    "  --tns-admin,\"$TNS_ADMIN\",Oracle network config directory",
    "  --service,\"\",Oracle service alias",
    "  --sql-client,\"$ODB_SQLCL_BIN|sql\",SQL client binary path or name",
    "  --live,false,Execute read-only SQL against Oracle via SQLcl/SQL*Plus",
    "  --no-diag-pack,false,Block Diagnostics and Tuning Pack views",
    "  --timeout,\"10\",Live SQL execution timeout in seconds",
    "  --max-mb,\"50\",Maximum input file size in MB for awr/ash-viz/classify",
    "  --audit-log,\"\",Append redacted structured audit lines for --live runs",
    `examples[${examples.length}]:`,
    ...examples.map(e => `  ${e}`)
  ].join("\n") + "\n";
}

function helpAwr() {
  return helpUsage(
    "oracle-exadata-axi awr [--file <path>] [--format text|html] [--section all|dbtime|load|waits|rac|smartscan|sql] [--begin-snap <id>] [--end-snap <id>] [--fields <list>] [--full]",
    "Decompose Oracle AWR reports (text or HTML) or query historical AWR views into TOON format",
    ["oracle-exadata-axi awr --file samples/awr-19c-sample.txt --section dbtime"]
  );
}
function helpAshViz() {
  return helpUsage(
    "oracle-exadata-axi ash-viz [--file <path>] [--minutes <n>] [--dimension inst_id|sql_id|event|wait_class|module|action] [--bucket <sec>] [--fields <list>] [--ascii] [--full]",
    "Multi-dimensional Active Session History (ASH) slicer, sparklines, and timeline heatmaps",
    ["oracle-exadata-axi ash-viz --minutes 30 --dimension wait_class"]
  );
}
function helpClassify() {
  return helpUsage(
    "oracle-exadata-axi classify [--file <path>] [--workload billing|cdr|mediation|etl|all] [--limit <n>] [--fields <list>] [--full]",
    "Detect and classify Telco workload performance anomalies with diagnostics and remediation",
    ["oracle-exadata-axi classify --workload billing"]
  );
}
function helpDoctor() {
  return helpUsage("oracle-exadata-axi doctor", "Verify SQL client, wallet, connection, and Exadata readiness");
}
function helpServices() {
  return helpUsage("oracle-exadata-axi services [--capability <name>] [--fields <list>]", "List Exadata RAC performance tuning capability domains");
}
function helpRecommend() {
  return helpUsage(
    "oracle-exadata-axi recommend --goal <triage|offload|rac|batch|sql|inspect|schema|query|export|import|maintenance|local-dev>",
    "Suggest goal-oriented next action workflows"
  );
}
function helpDiscover() {
  return helpUsage("oracle-exadata-axi discover [--fields <list>] [--full]", "Scan workspace for env, compose, migrations, Liquibase, Flyway, and wallet configs");
}
function helpTriage() {
  return helpUsage("oracle-exadata-axi triage [--limit <n>] [--fields <list>] [--full]", "Instant cluster-wide performance triage across all RAC instances");
}
function helpSmartScan() {
  return helpUsage("oracle-exadata-axi smartscan [--limit <n>] [--fields <list>] [--full]", "Inspect Exadata Smart Scan offload ratios and non-offloadable queries");
}
function helpStorageIndex() {
  return helpUsage("oracle-exadata-axi storage-index [--limit <n>] [--fields <list>] [--full]", "Analyze Storage Index bytes saved and passthrough reasons");
}
function helpFlashCache() {
  return helpUsage("oracle-exadata-axi flash-cache [--limit <n>] [--fields <list>] [--full]", "Evaluate Smart Flash Cache hit rates and Smart Flash Log commit latencies");
}
function helpIorm() {
  return helpUsage("oracle-exadata-axi iorm [--limit <n>] [--fields <list>] [--full]", "Inspect Exadata IORM resource allocation, consumer group shares, and wait times");
}
function helpInterconnect() {
  return helpUsage("oracle-exadata-axi interconnect [--limit <n>] [--fields <list>] [--full]", "Inspect RAC private interconnect interfaces, bandwidth, and latency");
}
function helpCacheFusion() {
  return helpUsage("oracle-exadata-axi cache-fusion [--limit <n>] [--fields <list>] [--full]", "Detect hot objects causing gc buffer busy acquire contention in Cache Fusion");
}
function helpParallel() {
  return helpUsage("oracle-exadata-axi parallel [--limit <n>] [--fields <list>] [--full]", "Analyze Parallel Query (PX/DOP) coordinator allocation, server skew, and downgrades");
}
function helpAntiPatterns() {
  return helpUsage("oracle-exadata-axi antipatterns [--file <path.pkb|pks|sql|->] [--schema <name>] [--limit <n>] [--fields <list>] [--full]", "Detect Exadata/RAC SQL and PL/SQL anti-patterns in live DB or local source files");
}
function helpPartitioning() {
  return helpUsage("oracle-exadata-axi partitioning [--table <name>] [--schema <name>] [--limit <n>] [--fields <list>] [--full]", "Validate Telco CDR partition pruning and unusable indexes");
}
function helpTemp() {
  return helpUsage("oracle-exadata-axi temp [--limit <n>] [--fields <list>] [--full]", "Inspect temporary tablespace sort spills and undo retention pressure");
}
function helpStats() {
  return helpUsage("oracle-exadata-axi stats [--table <name>] [--schema <name>] [--kind <type>] [--limit <n>] [--fields <list>] [--full]", "Audit incremental statistics synopses on high-churn partitioned tables");
}
function helpHcc() {
  return helpUsage("oracle-exadata-axi hcc [--table <name>] [--schema <name>] [--limit <n>] [--fields <list>] [--full]", "Analyze candidate partitions for Hybrid Columnar Compression (HCC)");
}
function helpTopSql() {
  return helpUsage("oracle-exadata-axi top-sql [--order-by cpu|elapsed|gets|offload] [--limit <n>] [--fields <list>] [--full]", "List top SQL queries across RAC by CPU, Elapsed Time, Buffer Gets, or Offload");
}
function helpSqlMon() {
  return helpUsage("oracle-exadata-axi sqlmon [--sql-id <id>] [--limit <n>] [--fields <list>] [--full]", "Generate Real-Time SQL Monitoring report for active or long-running queries");
}
function helpXplan() {
  return helpUsage("oracle-exadata-axi xplan --sql-id <id> [--child <n>] [--format basic|typical|allstats|outline] [--binds] [--history] [--text] [--full]", "Display DBMS_XPLAN.DISPLAY_CURSOR execution plan, captured binds, and AWR plan history");
}
function helpAsh() {
  return helpUsage("oracle-exadata-axi ash [--minutes <n>] [--dimension wait_class|sql_id|module|event|inst_id] [--sql-id <id>] [--limit <n>] [--fields <list>] [--full]", "Perform multi-dimensional Active Session History (ASH) slicing");
}
function helpSpm() {
  return helpUsage("oracle-exadata-axi spm [--sql-id <id>] [--limit <n>] [--fields <list>] [--full]", "Inspect SQL Plan Management baselines and unaccepted plan regressions");
}
function helpWaits() {
  return helpUsage("oracle-exadata-axi waits [--limit <n>] [--fields <list>] [--full]", "Decompose system wait events, DB Time, and foreground latency across RAC");
}
function helpTablespace() {
  return helpUsage("oracle-exadata-axi tablespace [--limit <n>] [--fields <list>] [--full]", "Monitor tablespace utilization, growth rates, and ASM diskgroup free headroom");
}
function helpList() {
  return helpUsage("oracle-exadata-axi list --kind <schemas|tables|views|indexes|users|roles|tablespaces|sequences|synonyms|packages|procedures|functions|triggers|jobs> [--schema <name>] [--limit <n>] [--fields <list>] [--full]", "List Oracle database objects in TOON format");
}
function helpInspect() {
  return helpUsage("oracle-exadata-axi inspect --kind <database|schema|table|view|index|user|role|tablespace|sequence|package|package-body|procedure|function|trigger|job> --name <name> [--schema <name>] [--full]", "Inspect object schema, columns, PL/SQL source, storage, compression, and Smart Scan readiness");
}
function helpSource() {
  return helpUsage(
    "oracle-exadata-axi source [--file <path> | --name <name> [--schema <owner>]] [--type all|package|package-body|procedure|function|trigger|type|type-body] [--lines <start:end>] [--errors] [--full]",
    "Read PL/SQL source code from a local file or live Oracle dictionary (with compile errors)",
    ["oracle-exadata-axi source --file path/to/pkg.pkb --lines 1:200", "oracle-exadata-axi source --name TELCO_PKG --schema TELCO --lines 1:200 --live"]
  );
}
function helpQuery() {
  return helpUsage("oracle-exadata-axi query --sql <select_sql>|--file <path.sql> [--limit <n>] [--full]", "Execute safe read-only SELECT or WITH query with capped TOON output");
}
function helpActivity() {
  return helpUsage("oracle-exadata-axi activity [--limit <n>] [--fields <list>] [--full]", "Inspect active sessions and blocker chains across RAC nodes");
}
function helpCreate() {
  return helpUsage("oracle-exadata-axi create --kind <user|table|index|tablespace|role|sequence|view> --name <name> [--schema <schema>] [--sql <sql>|--file <path>] [--execute]", "Plan or execute guarded object creation");
}
function helpDrop() {
  return helpUsage("oracle-exadata-axi drop --kind <user|table|index|tablespace|role|sequence|view> --name <name> [--schema <schema>] --confirm <name> [--execute]", "Plan or execute guarded object drop");
}
function helpExport() {
  return helpUsage("oracle-exadata-axi export --schema <schema>|--database <name> --file <path> [--format datapump|sql] [--execute]", "Plan or execute Data Pump or SQL spool export");
}
function helpImport() {
  return helpUsage("oracle-exadata-axi import --schema <schema>|--database <name> --file <path> --confirm <name> [--format datapump|sql] [--execute]", "Plan or execute guarded Data Pump or SQL import");
}
function helpMaintenance() {
  return helpUsage("oracle-exadata-axi maintenance --action <gather-stats|rebuild-index|compile-invalid|purge-recyclebin> [--target <name>] [--confirm <target>] [--execute]", "Plan or execute guarded maintenance operations");
}
function helpKill() {
  return helpUsage("oracle-exadata-axi kill --sid <sid> [--serial <serial>] [--inst-id <n>] --confirm <sid> [--execute]", "Plan or execute guarded session termination");
}
function helpHooksEmit() {
  return helpUsage("oracle-exadata-axi hooks emit [--agent antigravity|pi|raw] [--if-oracle]", "Emit SessionStart ambient context payload for supported agent harnesses");
}
function helpHooksInstall() {
  return helpUsage("oracle-exadata-axi hooks install [--agent all|antigravity|pi|claude|codex|opencode] [--scope user|project] [--execute]", "Install or preview ambient context session hooks");
}
function helpSkillGenerate() {
  return helpUsage("oracle-exadata-axi skill generate [--output <path>] [--check]", "Generate or verify the single-source-of-truth SKILL.md");
}
