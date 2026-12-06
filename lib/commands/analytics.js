/**
 * Analytics command handlers: awr, ash-viz, classify.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseAwr, generateAwrSql, formatAwrToon, isHtml } from "../awr-parser.js";
import { generateAwrSnapshotsSql } from "../awr-sql.js";
import { sliceAsh, formatAshVizToon } from "../ash-visualizer.js";
import { classifyAnomalies, formatAnomalyToon } from "../anomaly-classifier.js";
import { redactSecrets } from "../client.js";
import { formatLiveToon } from "../live-toon.js";
import { formatHelp } from "../toon.js";

const ROOT_DIR = path.resolve(import.meta.dirname, "..", "..");
const DEFAULT_MAX_FILE_MB = 50;

async function readBoundedFile(filePath, displayPath, options, notFoundHelp) {
  const rawMax = options["max-mb"] ?? process.env.ORACLE_EXADATA_AXI_MAX_FILE_MB;
  const maxMb = rawMax && /^\d+$/.test(String(rawMax)) && Number(rawMax) > 0 ? Number(rawMax) : DEFAULT_MAX_FILE_MB;
  const maxBytes = maxMb * 1024 * 1024;

  if (displayPath === "-") {
    try {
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
    } catch (e) {
      process.stdout.write(`error: failed to read stdin: ${e.message}\n`);
      process.exit(1);
    }
  }

  if (!fs.existsSync(filePath)) {
    process.stdout.write(`error: file not found \`${displayPath}\`\n${formatHelp([notFoundHelp])}`);
    process.exit(1);
  }
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > maxBytes) {
      const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
      process.stdout.write(`error: file \`${displayPath}\` exceeds size limit (${sizeMb} MB > ${maxMb} MB)\n${formatHelp(["pass `--max-mb <n>` to raise the limit"])}`);
      process.exit(1);
    }
    return fs.readFileSync(filePath, "utf8");
  } catch (e) {
    process.stdout.write(`error: failed to read file \`${displayPath}\`: ${e.message}\n`);
    process.exit(1);
  }
}

export async function handleAwr(client, options) {
  let content = "";

  if (options.file) {
    const filePath = path.resolve(options.file);
    content = await readBoundedFile(filePath, options.file, options, "specify a valid AWR report file path");
  } else if (options["begin-snap"] !== undefined || options["end-snap"] !== undefined) {
    if (options["begin-snap"] === undefined || options["end-snap"] === undefined) {
      process.stdout.write(`error: both --begin-snap and --end-snap must be specified together\nhelp: run \`oracle-exadata-axi awr --help\` for usage\n`);
      process.exit(1);
    }
    const begin = Number(options["begin-snap"]);
    const end = Number(options["end-snap"]);
    if (!Number.isFinite(begin) || !Number.isFinite(end) || begin <= 0 || end <= 0 || begin >= end) {
      process.stdout.write(`error: invalid snapshot range (begin-snap: ${options["begin-snap"]}, end-snap: ${options["end-snap"]})\nhelp: begin-snap must be positive and strictly less than end-snap\n`);
      process.exit(1);
    }

    if (client && client.isLiveMode) {
      if (client.noDiagPack) {
        process.stdout.write(`error: \`awr\` in --live mode requires Oracle Diagnostics Pack (blocked by --no-diag-pack)\nhelp: parse an exported report with \`oracle-exadata-axi awr --file <report>\` or omit --no-diag-pack if licensed\n`);
        process.exit(1);
      }
      if (!client.isAvailable) {
        process.stdout.write(`error: live mode requires SQLcl or SQL*Plus on PATH\nhelp: install SQLcl 25.2+ or omit \`--live\` for offline demo mode\n`);
        process.exit(1);
      }
      const sql = generateAwrSql({ beginSnap: begin, endSnap: end });
      const res = client.runPipeQuery(sql, "awr");
      if (!res.ok) {
        const reason = redactSecrets(String(res.error || "execution failed").split("\n")[0]);
        process.stdout.write(`error: live execution failed for \`awr\`: ${reason}\nhelp: verify connection with \`oracle-exadata-axi doctor\` or omit \`--live\` for offline demo mode\n`);
        process.exit(1);
      }
      const out = formatLiveToon(
        "awr",
        { connection: client.connectStr, sql_client: client.sqlClient },
        res.stdout,
        { fields: options.fields, full: options.full, columns: ["metric_type", "metric_name", "detail", "value", "extra"] }
      );
      process.stdout.write(out);
      process.exit(0);
    }

    const samplePath = path.join(ROOT_DIR, "samples", "awr-19c-sample.txt");
    if (fs.existsSync(samplePath)) {
      content = fs.readFileSync(samplePath, "utf8");
    }
  } else {
    if (client && client.isLiveMode) {
      if (client.noDiagPack) {
        process.stdout.write(`error: \`awr\` in --live mode requires Oracle Diagnostics Pack (blocked by --no-diag-pack)\nhelp: parse an exported report with \`oracle-exadata-axi awr --file <report>\` or omit --no-diag-pack if licensed\n`);
        process.exit(1);
      }
      if (!client.isAvailable) {
        process.stdout.write(`error: live mode requires SQLcl or SQL*Plus on PATH\nhelp: install SQLcl 25.2+ or omit \`--live\` for offline demo mode\n`);
        process.exit(1);
      }
      const sql = generateAwrSnapshotsSql(15);
      const res = client.runPipeQuery(sql, "awr-snapshots");
      if (!res.ok) {
        const reason = redactSecrets(String(res.error || "execution failed").split("\n")[0]);
        process.stdout.write(`error: live execution failed for \`awr\`: ${reason}\nhelp: verify connection with \`oracle-exadata-axi doctor\` or omit \`--live\` for offline demo mode\n`);
        process.exit(1);
      }
      const out = formatLiveToon(
        "awr",
        { sql_query: "dba_hist_snapshot", connection: client.connectStr, sql_client: client.sqlClient },
        res.stdout,
        { fields: options.fields, full: options.full, columns: ["snap_id", "inst_id", "begin_time", "end_time"] }
      );
      process.stdout.write(`${out}${formatHelp(["Run `oracle-exadata-axi awr --begin-snap <id> --end-snap <id> --live` to decompose a snapshot interval"])}`);
      process.exit(0);
    }

    const samplePath = path.join(ROOT_DIR, "samples", "awr-19c-sample.txt");
    if (fs.existsSync(samplePath)) {
      content = fs.readFileSync(samplePath, "utf8");
    }
  }

  const parsed = parseAwr(content, {
    format: options.format,
    section: options.section
  });

  if (options["begin-snap"] !== undefined && Number.isFinite(Number(options["begin-snap"]))) {
    parsed.meta.begin_snap = Number(options["begin-snap"]);
  }
  if (options["end-snap"] !== undefined && Number.isFinite(Number(options["end-snap"]))) {
    parsed.meta.end_snap = Number(options["end-snap"]);
  }

  const out = formatAwrToon(parsed, {
    fields: options.fields,
    full: options.full,
    section: options.section
  });

  process.stdout.write(out);
  process.exit(0);
}

export async function handleAshViz(client, options) {
  let rawData = null;

  if (options.file) {
    const filePath = path.resolve(options.file);
    rawData = await readBoundedFile(filePath, options.file, options, "specify a valid ASH data file path");
  } else {
    const sampleJson = path.join(ROOT_DIR, "samples", "ash-samples.json");
    const sampleCsv = path.join(ROOT_DIR, "samples", "ash-samples.csv");
    if (fs.existsSync(sampleJson)) {
      rawData = fs.readFileSync(sampleJson, "utf8");
    } else if (fs.existsSync(sampleCsv)) {
      rawData = fs.readFileSync(sampleCsv, "utf8");
    } else {
      rawData = [];
    }
  }

  const windowMinutes = options.minutes ? parseInt(options.minutes, 10) : undefined;
  const bucketSec = options.bucket ? parseInt(options.bucket, 10) : undefined;
  const dimension = options.dimension || "all";

  const sliced = sliceAsh(rawData, {
    windowMinutes,
    bucketSec,
    dimension,
    ascii: options.ascii,
    topN: options.full ? 1000 : 10
  });

  const out = formatAshVizToon(sliced, {
    dimension,
    fields: options.fields,
    full: options.full,
    ascii: options.ascii
  });

  process.stdout.write(out);
  process.exit(0);
}

export async function handleClassify(client, options) {
  let telemetry = null;
  const fromFile = Boolean(options.file);

  if (options.file) {
    const filePath = path.resolve(options.file);
    const raw = await readBoundedFile(filePath, options.file, options, "specify a valid telemetry JSON/AWR/ASH file path");
    try {
      telemetry = JSON.parse(raw);
    } catch {
      const looksLikeAwr = /WORKLOAD REPOSITORY|Load Profile|Top 10 Foreground|Instance Activity Stats/i.test(raw) || (isHtml(raw) && /Load Profile|Top 10 Foreground|Global Cache/i.test(raw));
      if (looksLikeAwr) {
        const parsedAwr = parseAwr(raw);
        if (parsedAwr.meta.db_name || parsedAwr.top_wait_events.length > 0 || parsedAwr.smartscan_offload.eligible_gb > 0) {
          telemetry = parsedAwr;
        } else {
          telemetry = raw;
        }
      } else {
        telemetry = raw;
      }
    }
  } else {
    telemetry = {};
  }

  const workload = options.workload || "all";
  const limit = options.limit ? parseInt(options.limit, 10) : undefined;

  if (telemetry && typeof telemetry === "object" && !Array.isArray(telemetry) && !telemetry.smartscan_offload) {
    const values = Object.values(telemetry);
    if (values.length > 0 && values.every(v => v && typeof v === "object")) {
      if (workload !== "all") {
        const match = values.find(v => v.workload === workload) || telemetry[workload];
        telemetry = match || telemetry;
      } else if (telemetry.smartscan_passthrough || telemetry.billing || telemetry.cdr) {
        const merged = {};
        for (const v of values) {
          if (v && typeof v === "object") {
            Object.assign(merged, v);
          }
        }
        telemetry = merged;
      }
    }
  }

  const report = classifyAnomalies(telemetry, { workload, limit, allowSimulation: !fromFile });
  if (fromFile && report.error) {
    process.stdout.write(`error: unable to extract telemetry metrics from \`${options.file}\`\n${formatHelp(["pass a valid telemetry JSON/TOON file or an Oracle AWR text/HTML report"])}`);
    process.exit(1);
  }
  const out = formatAnomalyToon(report, {
    fields: options.fields,
    full: options.full
  });

  process.stdout.write(out);
  process.exit(0);
}
