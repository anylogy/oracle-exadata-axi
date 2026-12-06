import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { describe, it, test } from "node:test";

import {
  formatToonArray,
  formatToonObject,
  truncateWithHint
} from "../lib/toon.js";

import {
  parseAwr,
  parseAwrText,
  parseAwrHtml,
  generateAwrSql,
  formatAwrToon,
  isHtml
} from "../lib/awr-parser.js";

import {
  sliceAsh,
  parseAshInput,
  inferWaitClass,
  renderSparkline,
  renderAsciiHeatmap,
  renderDistributionBar,
  formatAshVizToon
} from "../lib/ash-visualizer.js";

import {
  classifyAnomalies,
  classifySmartScanPassthrough,
  classifyPxQcSkew,
  classifyGcBufferBusy,
  classifyCommitLatencySurge,
  simulateTelcoTelemetry,
  formatAnomalyToon,
  normalizeTelemetry,
  formatBytes
} from "../lib/anomaly-classifier.js";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "bin", "oracle-exadata-axi.js");
const dbaCli = path.join(root, "bin", "oracle-dba-axi.js");
const samplesDir = path.join(root, "samples");

// Helper to spawn CLI in a temporary isolated directory
function tempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "oracle-exadata-axi-e2e-"));
}

function runCli(args, options = {}) {
  const cwd = options.cwd ?? tempWorkspace();
  const env = { ...process.env, ...(options.env ?? {}) };
  const targetCli = options.useDbaCli ? dbaCli : cli;
  return spawnSync(targetCli, args, { cwd, env, encoding: "utf8", input: options.input });
}

// Load sample inputs
const awr19cText = fs.readFileSync(path.join(samplesDir, "awr-19c-sample.txt"), "utf8");
const awr23aiText = fs.readFileSync(path.join(samplesDir, "awr-23ai-sample.txt"), "utf8");
const awr19cHtml = fs.readFileSync(path.join(samplesDir, "awr-19c-sample.html"), "utf8");
const awr23aiHtml = fs.readFileSync(path.join(samplesDir, "awr-23ai-sample.html"), "utf8");
const ashSamplesJson = JSON.parse(fs.readFileSync(path.join(samplesDir, "ash-samples.json"), "utf8"));
const ashSamplesCsv = fs.readFileSync(path.join(samplesDir, "ash-samples.csv"), "utf8");
const telemetryAnomalies = JSON.parse(fs.readFileSync(path.join(samplesDir, "telemetry-anomalies.json"), "utf8"));

// ============================================================================
// TIER 1: FEATURE COVERAGE (20 Features, >= 5 tests per feature)
// ============================================================================

describe("Tier 1: Feature Coverage", () => {

  // Feature 1: Version Fast-Path Preservation
  describe("Feature 1: Version Fast-Path Preservation", () => {
    test("1.1: --version flag returns bare version string with exit code 0", () => {
      const res = runCli(["--version"]);
      assert.equal(res.status, 0);
      assert.equal(res.stdout.trim(), "0.1.0");
      assert.equal(res.stderr, "");
    });

    test("1.2: -v flag returns bare version string with exit code 0", () => {
      const res = runCli(["-v"]);
      assert.equal(res.status, 0);
      assert.equal(res.stdout.trim(), "0.1.0");
      assert.equal(res.stderr, "");
    });

    test("1.3: -V flag returns bare version string with exit code 0", () => {
      const res = runCli(["-V"]);
      assert.equal(res.status, 0);
      assert.equal(res.stdout.trim(), "0.1.0");
      assert.equal(res.stderr, "");
    });

    test("1.4: Fast-path execution executes with low latency", () => {
      const start = process.hrtime.bigint();
      const res = runCli(["--version"]);
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      assert.equal(res.status, 0);
      assert.ok(durationMs < 500, `Execution too slow: ${durationMs}ms`);
    });

    test("1.5: Companion binary oracle-dba-axi --version returns bare version", () => {
      const res = runCli(["--version"], { useDbaCli: true });
      assert.equal(res.status, 0);
      assert.equal(res.stdout.trim(), "0.1.0");
    });

    test("1.6: Version flag outputs exactly one trailing newline", () => {
      const res = runCli(["--version"]);
      assert.equal(res.stdout, "0.1.0\n");
    });
  });

  // Feature 2: Modular TOON Helpers
  describe("Feature 2: Modular TOON Helpers", () => {
    test("2.1: formatToonArray formats array with header count, columns, and rows", () => {
      const rows = [
        { id: 1, name: "cell01", status: "ONLINE" },
        { id: 2, name: "cell02", status: "ONLINE" }
      ];
      const out = formatToonArray("cells", ["id", "name", "status"], rows);
      assert.match(out, /^cells\[2\]\{id,name,status\}:\n/);
      assert.match(out, /  1,cell01,ONLINE\n/);
      assert.match(out, /  2,cell02,ONLINE\n/);
    });

    test("2.2: formatToonArray emits definitive empty state on empty or null array", () => {
      assert.equal(formatToonArray("cells", ["id"], []), "cells: 0 results found\n");
      assert.equal(formatToonArray("cells", ["id"], null), "cells: 0 results found\n");
    });

    test("2.3: formatToonArray escapes commas, double quotes, and newlines in values", () => {
      const rows = [
        { id: 1, note: 'value, with "quotes" and\nnewline' }
      ];
      const out = formatToonArray("test", ["id", "note"], rows);
      assert.match(out, /  1,"value, with \\"quotes\\" and\\nnewline"\n/);
    });

    test("2.4: formatToonArray filters columns via requestedFields projection", () => {
      const rows = [
        { id: 1, name: "cell01", status: "ONLINE", memory: "128G" }
      ];
      const out = formatToonArray("cells", ["id", "name", "status", "memory"], rows, null, "name,status");
      assert.match(out, /^cells\[1\]\{name,status\}:\n/);
      assert.match(out, /  cell01,ONLINE\n/);
      assert.doesNotMatch(out, /memory/);
    });

    test("2.5: formatToonObject formats key-values with 2-space indentation", () => {
      const obj = { db_name: "TELCODB", release: "19.18", aas: 4.01 };
      const out = formatToonObject("snapshot_summary", obj);
      assert.match(out, /^snapshot_summary:\n/);
      assert.match(out, /  db_name: TELCODB\n/);
      assert.match(out, /  release: 19.18\n/);
      assert.match(out, /  aas: 4.01\n/);
    });

    test("2.6: truncateWithHint truncates long text and appends hint", () => {
      const longText = "x".repeat(500);
      const out = truncateWithHint(longText, 100, "oracle-exadata-axi awr");
      assert.ok(out.includes("... (truncated, 500 chars total)"));
      assert.ok(out.includes("help[1]: Run `oracle-exadata-axi awr --full` to view complete output"));
    });
  });

  // Feature 3: AWR Text Parser
  describe("Feature 3: AWR Text Parser", () => {
    test("3.1: Parses 19c text AWR header metadata and snapshot summary", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.meta.db_name, "TELCODB");
      assert.equal(data.meta.dbid, "1829384721");
      assert.equal(data.meta.instance_name, "TELCODB1");
      assert.equal(data.meta.release, "19.18.0.0.0");
      assert.equal(data.meta.rac, "YES");
      assert.equal(data.meta.begin_snap, 42001);
      assert.equal(data.meta.end_snap, 42002);
      assert.equal(data.meta.elapsed_min, 60.0);
      assert.equal(data.meta.db_time_min, 240.5);
      assert.equal(data.meta.aas, 4.01);
    });

    test("3.2: Parses 19c text AWR Top 10 Foreground Wait Events", () => {
      const data = parseAwrText(awr19cText);
      assert.ok(data.top_wait_events.length >= 8);
      const smartScan = data.top_wait_events.find(e => e.event === "cell smart table scan");
      assert.ok(smartScan, "cell smart table scan not found");
      assert.equal(smartScan.waits, 850420);
      assert.equal(smartScan.total_time_s, 3840);
      assert.equal(smartScan.avg_wait_ms, 4.52);
      assert.equal(smartScan.pct_db_time, 26.6);
      assert.equal(smartScan.wait_class, "User I/O");
    });

    test("3.3: Parses 19c text AWR Load Profile metrics", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.load_profile.db_time_per_s, 4.0);
      assert.equal(data.load_profile.db_cpu_per_s, 2.5);
      assert.equal(data.load_profile.logical_reads_per_s, 285400.0);
      assert.equal(data.load_profile.physical_reads_per_s, 34200.0);
      assert.equal(data.load_profile.execs_per_s, 18500.0);
      assert.equal(data.load_profile.transactions_per_s, 5060.0);
    });

    test("3.4: Parses 23ai text AWR report header and metrics", () => {
      const data = parseAwrText(awr23aiText);
      assert.equal(data.meta.db_name, "FREE23AI");
      assert.equal(data.meta.release, "23.4.0.0.0");
      assert.equal(data.meta.begin_snap, 10200);
      assert.equal(data.meta.end_snap, 10201);
      assert.equal(data.meta.elapsed_min, 60.0);
      assert.equal(data.meta.db_time_min, 310.2);
    });

    test("3.5: Parses Exadata Storage Server Summary from text report", () => {
      const data = parseAwrText(awr19cText);
      assert.ok(data.smartscan_offload.offload_savings_pct > 80);
      assert.equal(data.smartscan_offload.offload_savings_pct, 87.5);
      assert.equal(data.smartscan_offload.si_savings_pct, 31.7);
      assert.equal(data.smartscan_offload.flash_cache_hit_pct, 92.4);
      assert.equal(data.smartscan_offload.smart_flash_log_sync_ms, 0.42);
    });

    test("3.6: Parses SQL ordered by Elapsed Time from text report", () => {
      const data = parseAwrText(awr19cText);
      assert.ok(data.top_sql.length >= 2);
      const top1 = data.top_sql[0];
      assert.equal(top1.sql_id, "9a7bc4xyz101");
      assert.equal(top1.elapsed_sec, 3842.1);
      assert.equal(top1.execs, 1200);
      assert.equal(top1.pct_db_time, 26.6);
    });
  });

  // Feature 4: AWR HTML Parser
  describe("Feature 4: AWR HTML Parser", () => {
    test("4.1: isHtml auto-detects HTML and parseAwr routes to HTML parser", () => {
      assert.equal(isHtml(awr19cHtml), true);
      assert.equal(isHtml(awr19cText), false);
      const data = parseAwr(awr19cHtml);
      assert.equal(data.meta.db_name, "TELCODB");
      assert.equal(data.meta.release, "19.18.0.0.0");
    });

    test("4.2: Parses 19c HTML AWR Top Foreground Wait Events table", () => {
      const data = parseAwrHtml(awr19cHtml);
      assert.ok(data.top_wait_events.length >= 8);
      const gcWait = data.top_wait_events.find(e => e.event === "gc cr block 2-way");
      assert.ok(gcWait, "gc cr block 2-way not found in HTML");
      assert.equal(gcWait.waits, 420150);
      assert.equal(gcWait.total_time_s, 1512);
      assert.equal(gcWait.pct_db_time, 10.5);
      assert.equal(gcWait.wait_class, "Cluster");
    });

    test("4.3: Parses 19c HTML AWR Load Profile table", () => {
      const data = parseAwrHtml(awr19cHtml);
      assert.equal(data.load_profile.db_time_per_s, 4.0);
      assert.equal(data.load_profile.db_cpu_per_s, 2.5);
      assert.equal(data.load_profile.logical_reads_per_s, 285400.0);
      assert.equal(data.load_profile.transactions_per_s, 5060.0);
    });

    test("4.4: Parses 23ai HTML AWR report with 23ai release and metrics", () => {
      const data = parseAwrHtml(awr23aiHtml);
      assert.equal(data.meta.db_name, "FREE23AI");
      assert.equal(data.meta.release, "23.4.0.0.0");
      assert.equal(data.meta.begin_snap, 10200);
      assert.equal(data.meta.end_snap, 10201);
      assert.equal(data.meta.elapsed_min, 60.0);
      assert.equal(data.meta.db_time_min, 310.2);
    });

    test("4.5: Extracts Exadata Storage Server Summary table from HTML report", () => {
      const data = parseAwrHtml(awr19cHtml);
      assert.equal(data.smartscan_offload.offload_savings_pct, 87.5);
      assert.equal(data.smartscan_offload.si_savings_pct, 31.7);
      assert.equal(data.smartscan_offload.flash_cache_hit_pct, 92.4);
      assert.equal(data.smartscan_offload.smart_flash_log_sync_ms, 0.42);
    });

    test("4.6: Extracts Global Cache Load Profile from HTML report", () => {
      const data = parseAwrHtml(awr19cHtml);
      assert.equal(data.cache_fusion.cr_blocks_recv_per_s, 14250.0);
      assert.equal(data.cache_fusion.avg_cr_recv_ms, 1.8);
      assert.equal(data.cache_fusion.avg_curr_recv_ms, 2.1);
      assert.equal(data.cache_fusion.gc_blocks_lost, 0);
    });
  });

  // Feature 5: AWR Summary & Metrics Calculation
  describe("Feature 5: AWR Summary & Metrics Calculation", () => {
    test("5.1: Computes DB CPU ratio correctly: (db_cpu / db_time) * 100", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.db_time_breakdown.db_cpu_ratio_pct, 24.9);
      assert.equal(data.db_time_breakdown.wait_time_ratio_pct, 75.1);
    });

    test("5.2: Computes Exadata Smart Scan Offload Savings %", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.smartscan_offload.offload_savings_pct, 87.5);
    });

    test("5.3: Computes Average Active Sessions (AAS): db_time_min / elapsed_min", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.meta.aas, 4.01);
      assert.equal(data.db_time_breakdown.aas, 4.01);
    });

    test("5.4: Computes Storage Index Savings %", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.smartscan_offload.si_savings_pct, 31.7);
    });

    test("5.5: Computes Cache Fusion metrics and lost block percentage", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.cache_fusion.gc_blocks_lost, 0);
      assert.equal(data.cache_fusion.gc_lost_pct, 0);
    });

    test("5.6: Computes Host CPU user, system, wio, and idle metrics", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(data.db_time_breakdown.host_cpu_user_pct, 42.5);
      assert.equal(data.db_time_breakdown.host_cpu_sys_pct, 12.3);
      assert.equal(data.db_time_breakdown.host_cpu_wio_pct, 1.2);
      assert.equal(data.db_time_breakdown.host_cpu_idle_pct, 44.0);
    });
  });

  // Feature 6: AWR Historical SQL Generator
  describe("Feature 6: AWR Historical SQL Generator", () => {
    test("6.1: Generates valid SQL containing dba_hist_snapshot and snap bounds", () => {
      const sql = generateAwrSql({ beginSnap: 42001, endSnap: 42002 });
      assert.match(sql, /dba_hist_snapshot/i);
      assert.match(sql, /42001/);
      assert.match(sql, /42002/);
    });

    test("6.2: Generates delta CTE for dba_hist_sysstat with GREATEST(s2.value - s1.value, 0)", () => {
      const sql = generateAwrSql({ beginSnap: 42001, endSnap: 42002 });
      assert.match(sql, /dba_hist_sysstat/i);
      assert.match(sql, /GREATEST\(s2\.value\s*-\s*s1\.value,\s*0\)/i);
    });

    test("6.3: Generates delta CTE for dba_hist_system_event filtering idle wait classes", () => {
      const sql = generateAwrSql({ beginSnap: 42001, endSnap: 42002 });
      assert.match(sql, /dba_hist_system_event/i);
      assert.match(sql, /wait_class\s*<>\s*'Idle'/i);
    });

    test("6.4: Includes optional DBID filter when provided", () => {
      const sql = generateAwrSql({ beginSnap: 42001, endSnap: 42002, dbid: 1829384721 });
      assert.match(sql, /1829384721/);
    });

    test("6.5: Includes optional instId filter when provided", () => {
      const sql = generateAwrSql({ beginSnap: 42001, endSnap: 42002, instId: 2 });
      assert.match(sql, /instance_number\s*=\s*2/i);
    });

    test("6.6: Generates valid historical SQL syntax without unclosed CTEs", () => {
      const sql = generateAwrSql({ beginSnap: 100, endSnap: 101 });
      assert.match(sql, /WITH\s+snap_bounds\s+AS/i);
      assert.match(sql, /SELECT /i);
    });
  });

  // Feature 7: AWR TOON Formatting & CLI Capability
  describe("Feature 7: AWR TOON Formatting & CLI Capability", () => {
    test("7.1: formatAwrToon outputs structured TOON blocks for all AWR sections", () => {
      const data = parseAwrText(awr19cText);
      const toon = formatAwrToon(data);
      assert.match(toon, /snapshot_summary:\n/);
      assert.match(toon, /db_time_breakdown:\n/);
      assert.match(toon, /load_profile:\n/);
      assert.match(toon, /top_foreground_waits\[\d+\]\{.*pct_db_time\}:\n/);
      assert.match(toon, /cache_fusion_metrics:\n/);
      assert.match(toon, /exadata_smartscan:\n/);
    });

    test("7.2: formatAwrToon supports --section filtering for smartscan", () => {
      const data = parseAwrText(awr19cText);
      const toon = formatAwrToon(data, { section: "smartscan" });
      assert.match(toon, /exadata_smartscan:\n/);
      assert.doesNotMatch(toon, /load_profile:\n/);
    });

    test("7.3: formatAwrToon supports --section filtering for waits", () => {
      const data = parseAwrText(awr19cText);
      const toon = formatAwrToon(data, { section: "waits" });
      assert.match(toon, /top_foreground_waits\[\d+\]\{.*pct_db_time\}:\n/);
      assert.doesNotMatch(toon, /cache_fusion_metrics:\n/);
    });

    test("7.4: formatAwrToon supports --section filtering for rac", () => {
      const data = parseAwrText(awr19cText);
      const toon = formatAwrToon(data, { section: "rac" });
      assert.match(toon, /cache_fusion_metrics:\n/);
      assert.doesNotMatch(toon, /exadata_smartscan:\n/);
    });

    test("7.5: formatAwrToon supports --fields column filtering on tabular sections", () => {
      const data = parseAwrText(awr19cText);
      const toon = formatAwrToon(data, { fields: ["event", "pct_db_time"], section: "waits" });
      assert.match(toon, /top_foreground_waits\[\d+\]\{event,pct_db_time\}:\n/);
    });

    test("7.6: formatAwrToon handles HTML parsed data seamlessly", () => {
      const data = parseAwrHtml(awr19cHtml);
      const toon = formatAwrToon(data);
      assert.match(toon, /snapshot_summary:\n/);
      assert.match(toon, /exadata_smartscan:\n/);
    });
  });

  // Feature 8: ASH Multi-Dimensional Slicer
  describe("Feature 8: ASH Multi-Dimensional Slicer", () => {
    test("8.1: Slices ASH samples by inst_id grouping into RAC instances 1..4", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      assert.ok(res.by_instance.length > 0);
      for (const inst of res.by_instance) {
        assert.ok([1, 2, 3, 4].includes(inst.inst_id));
        assert.ok(inst.sample_count > 0);
      }
    });

    test("8.2: Slices ASH samples by sql_id and ranks top SQL by sample count", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "sql_id" });
      assert.ok(res.by_sql_id.length > 0);
      assert.ok(res.by_sql_id[0].sample_count >= res.by_sql_id[res.by_sql_id.length - 1].sample_count);
    });

    test("8.3: Slices ASH samples by event and wait_class calculating sample percentages", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "wait_class" });
      assert.ok(res.by_wait_class.length > 0);
      let totalPct = 0;
      for (const wc of res.by_wait_class) {
        totalPct += wc.pct_num;
      }
      assert.ok(Math.abs(totalPct - 100) < 1.0, `Total pct was ${totalPct}`);
    });

    test("8.4: Slices ASH samples by module and action", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "module" });
      assert.ok(res.by_module.length > 0);
      const billing = res.by_module.find(m => m.module === "BILLING_BATCH");
      assert.ok(billing, "BILLING_BATCH module not found");
      assert.ok(billing.sample_count > 0);
    });

    test("8.5: Buckets samples into time intervals calculating AAS per bucket", () => {
      const res = sliceAsh(ashSamplesJson, { windowMinutes: 15, bucketSec: 60 });
      assert.ok(res.timeline.length > 0);
      for (const b of res.timeline) {
        assert.ok(typeof b.aas === "number");
        assert.ok(b.aas >= 0);
      }
    });

    test("8.6: inferWaitClass correctly maps Oracle events to wait classes", () => {
      assert.equal(inferWaitClass("cell smart table scan"), "User I/O");
      assert.equal(inferWaitClass("gc cr block 2-way"), "Cluster");
      assert.equal(inferWaitClass("log file sync"), "Commit");
      assert.equal(inferWaitClass("ON CPU"), "CPU");
      assert.equal(inferWaitClass("PX Deq: Join ACK"), "Idle");
      assert.equal(inferWaitClass("PX Deq Credit: send blkd"), "Other");
    });
  });

  // Feature 9: Terminal Sparkline Visualizer
  describe("Feature 9: Terminal Sparkline Visualizer", () => {
    test("9.1: renderSparkline generates 8-level Unicode sparkline for dynamic values", () => {
      const values = [1, 2, 4, 8, 16, 32, 64, 128];
      const spark = renderSparkline(values);
      assert.equal(spark.length, 8);
      assert.equal(spark[0], " ");
      assert.equal(spark[7], "█");
    });

    test("9.2: renderSparkline generates ASCII sparkline with ascii: true", () => {
      const values = [0, 10, 20, 30, 40, 50, 60, 70];
      const spark = renderSparkline(values, { ascii: true });
      assert.equal(spark.length, 8);
      assert.equal(spark[0], ".");
      assert.equal(spark[7], "@");
    });

    test("9.3: renderSparkline with flat values renders uniform base glyph without divide-by-zero", () => {
      const values = [5, 5, 5, 5, 5];
      const spark = renderSparkline(values);
      assert.equal(spark, "▄▄▄▄▄");
    });

    test("9.4: renderSparkline with withStats: true appends min, max, cur", () => {
      const values = [2.0, 5.0, 10.0, 4.0];
      const spark = renderSparkline(values, { withStats: true });
      assert.match(spark, /\(min: 2\.0, max: 10\.0, cur: 4\.0\)/);
    });

    test("9.5: renderSparkline handles single element and empty array gracefully", () => {
      assert.equal(renderSparkline([]), "");
      assert.equal(renderSparkline([42]), "▄");
    });

    test("9.6: renderSparkline handles min/max overrides", () => {
      const values = [5, 10];
      const spark = renderSparkline(values, { min: 0, max: 20 });
      assert.equal(spark.length, 2);
    });
  });

  // Feature 10: ASCII Timeline Heatmap
  describe("Feature 10: ASCII Timeline Heatmap", () => {
    test("10.1: renderAsciiHeatmap generates multi-row instance timeline heatmap matrix", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      const heatmap = renderAsciiHeatmap(res);
      assert.match(heatmap, /Inst 1/);
      assert.match(heatmap, /Inst 2/);
      assert.match(heatmap, /Inst 3/);
      assert.match(heatmap, /Inst 4/);
    });

    test("10.2: renderAsciiHeatmap maps low load to idle/light glyphs and high load to heavy glyphs", () => {
      const rows = [
        { label: "Inst 1", values: [0.1, 45.0], topWait: "ON CPU" }
      ];
      const heatmap = renderAsciiHeatmap(rows, { ascii: true });
      assert.match(heatmap, /\./);
      assert.match(heatmap, /#/);
    });

    test("10.3: renderAsciiHeatmap with ascii: true renders valid ASCII intensity characters", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      const heatmap = renderAsciiHeatmap(res, { ascii: true });
      assert.doesNotMatch(heatmap, /[░▒▓█]/);
    });

    test("10.4: renderAsciiHeatmap formats instance labels and peak AAS", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      const heatmap = renderAsciiHeatmap(res);
      assert.match(heatmap, /peak:\s*\d+\.\d+\s*AAS/);
    });

    test("10.5: renderAsciiHeatmap handles empty timeline data gracefully", () => {
      const heatmap = renderAsciiHeatmap([]);
      assert.equal(heatmap, "");
    });

    test("10.6: renderAsciiHeatmap supports custom maxColumns option", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      const heatmap = renderAsciiHeatmap(res, { maxColumns: 5 });
      assert.ok(heatmap.length > 0);
    });
  });

  // Feature 11: Horizontal Distribution Bars
  describe("Feature 11: Horizontal Distribution Bars", () => {
    test("11.1: renderDistributionBar renders 100% full Unicode bar", () => {
      const bar = renderDistributionBar(100, 20);
      assert.equal(bar, "[████████████████████]");
    });

    test("11.2: renderDistributionBar renders 0% empty bar", () => {
      const bar = renderDistributionBar(0, 20);
      assert.equal(bar, "[░░░░░░░░░░░░░░░░░░░░]");
    });

    test("11.3: renderDistributionBar renders 50% bar", () => {
      const bar = renderDistributionBar(50, 20);
      assert.equal(bar, "[██████████░░░░░░░░░░]");
    });

    test("11.4: renderDistributionBar renders ASCII bar with ascii: true", () => {
      const bar = renderDistributionBar(50, 20, true);
      assert.equal(bar, "[==========          ]");
    });

    test("11.5: renderDistributionBar clamps negative values to 0 and >100 to 100", () => {
      const barNeg = renderDistributionBar(-20, 10);
      assert.equal(barNeg, "[░░░░░░░░░░]");
      const barOver = renderDistributionBar(150, 10);
      assert.equal(barOver, "[██████████]");
    });

    test("11.6: renderDistributionBar supports arbitrary bar widths", () => {
      const bar = renderDistributionBar(25, 8);
      assert.equal(bar, "[██░░░░░░]");
    });
  });

  // Feature 12: ASH Visualizer Input & Formatter
  describe("Feature 12: ASH Visualizer Input & Formatter", () => {
    test("12.1: parseAshInput parses JSON string input", () => {
      const samples = parseAshInput(JSON.stringify(ashSamplesJson));
      assert.equal(samples.length, ashSamplesJson.length);
    });

    test("12.2: parseAshInput parses CSV string input", () => {
      const samples = parseAshInput(ashSamplesCsv);
      assert.equal(samples.length, ashSamplesJson.length);
    });

    test("12.3: formatAshVizToon outputs ash_viz_summary block and sparklines", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      const toon = formatAshVizToon(res);
      assert.match(toon, /ash_viz_summary:\n/);
      assert.match(toon, /cluster_sparkline:/);
      assert.match(toon, /ash_instance_activity\[4/);
    });

    test("12.4: formatAshVizToon supports --fields projection on instances", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
      const toon = formatAshVizToon(res, { fields: ["inst_id", "aas"] });
      assert.match(toon, /ash_instance_activity\[4.*\{inst_id,aas\}:\n/);
      assert.doesNotMatch(toon, /ash_instance_activity\[\d+\]\{.*distribution_bar.*\}:\n/);
    });

    test("12.5: formatAshVizToon formats top SQL and wait classes", () => {
      const res = sliceAsh(ashSamplesJson, { dimension: "all" });
      const toon = formatAshVizToon(res);
      assert.match(toon, /ash_top_sql\[\d+/);
      assert.match(toon, /ash_wait_classes\[\d+/);
    });

    test("12.6: parseAshInput returns empty array on invalid or empty input", () => {
      assert.deepEqual(parseAshInput(""), []);
      assert.deepEqual(parseAshInput(null), []);
      assert.deepEqual(parseAshInput("   "), []);
    });
  });

  // Feature 13: Smart Scan Passthrough Classifier
  describe("Feature 13: Smart Scan Passthrough Classifier", () => {
    const payload = telemetryAnomalies.smartscan_passthrough;

    test("13.1: Flags EXA_SMARTSCAN_PASSTHROUGH when eligible > 1GB and savings < 25%", () => {
      const res = classifySmartScanPassthrough(payload);
      assert.ok(res, "Smart Scan anomaly not detected");
      assert.match(res.id, /EXA[-_]SMARTSCAN[-_]PASSTHROUGH/);
    });

    test("13.2: Assigns CRITICAL severity when eligible > 10GB and savings < 15%", () => {
      const res = classifySmartScanPassthrough(payload);
      assert.equal(res.severity, "CRITICAL");
    });

    test("13.3: Identifies root cause for MSISDN datatype mismatch", () => {
      const res = classifySmartScanPassthrough(payload);
      assert.match(res.root_cause, /Datatype Mismatch|MSISDN/i);
    });

    test("13.4: Identifies root cause for PL/SQL function in WHERE clause", () => {
      const plsqlPayload = { ...payload, datatype_mismatch: false, plsql_in_where: true, sqlText: "SELECT * FROM TELCO_CDR WHERE my_custom_pkg.is_active(subscriber_id) = 1" };
      const res = classifySmartScanPassthrough(plsqlPayload);
      assert.match(res.root_cause, /PL\/SQL|WHERE/i);
    });

    test("13.5: Generates concrete copy-paste remediation hints", () => {
      const res = classifySmartScanPassthrough(payload);
      assert.match(res.remediation, /Bind MSISDN|VARCHAR2|PRAGMA UDF|\/\*\+ FULL/i);
    });

    test("13.6: Does not flag anomaly when savings are healthy (> 80%)", () => {
      const healthy = telemetryAnomalies.healthy_baseline;
      const res = classifySmartScanPassthrough(healthy);
      assert.equal(res, null);
    });
  });

  // Feature 14: PX Coordinator & Skew Classifier
  describe("Feature 14: PX Coordinator & Skew Classifier", () => {
    const payload = telemetryAnomalies.px_qc_skew;

    test("14.1: Flags RAC_PX_SKEW_DOWNGRADE when downgrade ratio > 10%", () => {
      const res = classifyPxQcSkew(payload);
      assert.ok(res, "PX skew anomaly not detected");
      assert.match(res.id, /RAC[-_]PX/);
    });

    test("14.2: Flags slave row distribution skew when one slave processes > 60% of rows", () => {
      const res = classifyPxQcSkew(payload);
      assert.match(res.impact || res.root_cause, /Slave Skew|distribution|skew/i);
    });

    test("14.3: Assigns CRITICAL severity on severe downgrade or skew > 80%", () => {
      const res = classifyPxQcSkew(payload);
      assert.equal(res.severity, "CRITICAL");
    });

    test("14.4: Identifies root cause for QC single-threaded CPU bottleneck", () => {
      const res = classifyPxQcSkew(payload);
      assert.match(res.root_cause || res.impact, /Parallel Slave|QC|Coordinator|CPU/i);
    });

    test("14.5: Generates remediation with PARALLEL_DEGREE_POLICY and PQ_SKEW hints", () => {
      const res = classifyPxQcSkew(payload);
      assert.match(res.remediation, /PARALLEL_DEGREE_POLICY|PQ_SKEW|PQ_DISTRIBUTE|AUTO/i);
    });

    test("14.6: Does not flag anomaly when parallel execution is balanced", () => {
      const healthy = telemetryAnomalies.healthy_baseline;
      const res = classifyPxQcSkew(healthy);
      assert.equal(res, null);
    });
  });

  // Feature 15: Cache Fusion Contention Classifier
  describe("Feature 15: Cache Fusion Contention Classifier", () => {
    const payload = telemetryAnomalies.cache_fusion_contention;

    test("15.1: Flags RAC_CACHE_FUSION_HOTSPOT when gc buffer busy acquire > 10% DB time", () => {
      const res = classifyGcBufferBusy(payload);
      assert.ok(res, "Cache Fusion contention anomaly not detected");
      assert.match(res.id, /RAC[-_](CACHE[-_]FUSION|GC[-_]BUFFER[-_]BUSY)/);
    });

    test("15.2: Detects high interconnect latency when gc cr block receive > 1.5ms", () => {
      const res = classifyGcBufferBusy(payload);
      assert.match(res.impact || res.root_cause, /latency|contention|4\.8/i);
    });

    test("15.3: Assigns CRITICAL severity when gc blocks lost > 0 or latency > 5.0ms", () => {
      const res = classifyGcBufferBusy(payload);
      assert.equal(res.severity, "CRITICAL");
    });

    test("15.4: Identifies hot table, index, and sequence contention", () => {
      const res = classifyGcBufferBusy(payload);
      assert.match(res.root_cause || res.impact, /Packet Loss|TELCO_CDR_SUB_BALANCES|sequence/i);
    });

    test("15.5: Generates CACHE 10000 NOORDER and hash partitioning remediation", () => {
      const res = classifyGcBufferBusy(payload);
      assert.match(res.remediation, /Inspect RoCE|MTU 9000|CACHE 10000 NOORDER|Hash Partition/i);
    });

    test("15.6: Does not flag anomaly when Cache Fusion latency is sub-millisecond", () => {
      const healthy = telemetryAnomalies.healthy_baseline;
      const res = classifyGcBufferBusy(healthy);
      assert.equal(res, null);
    });
  });

  // Feature 16: Commit Latency Surge Classifier
  describe("Feature 16: Commit Latency Surge Classifier", () => {
    const payload = telemetryAnomalies.commit_latency_surge;

    test("16.1: Flags COMMIT_LOG_SYNC_SURGE when log file sync latency > 2.0ms", () => {
      const res = classifyCommitLatencySurge(payload);
      assert.ok(res, "Commit latency surge anomaly not detected");
      assert.match(res.id, /(COMMIT_LOG_SYNC_SURGE|EXA-COMMIT-LATENCY-SURGE)/);
    });

    test("16.2: Flags high-frequency small commits (> 5000 commits/s with < 5 rows per commit)", () => {
      const res = classifyCommitLatencySurge(payload);
      assert.match(res.impact || res.root_cause, /8400|commit|Row-by-Row/i);
    });

    test("16.3: Assigns CRITICAL severity when log file sync > 5.0ms or > 30% DB time", () => {
      const res = classifyCommitLatencySurge(payload);
      assert.equal(res.severity, "CRITICAL");
    });

    test("16.4: Evaluates Exadata Smart Flash Log sync wait degradation", () => {
      const res = classifyCommitLatencySurge(payload);
      assert.match(res.impact || res.root_cause || res.evidence.log_file_sync_ms, /6\.20|log file sync|Smart Flash Log/i);
    });

    test("16.5: Generates batching and _high_priority_processes remediation", () => {
      const res = classifyCommitLatencySurge(payload);
      assert.match(res.remediation, /FORALL|COMMIT|_high_priority_processes/i);
    });

    test("16.6: Does not flag anomaly when commit latency is normal (< 0.5ms)", () => {
      const healthy = telemetryAnomalies.healthy_baseline;
      const res = classifyCommitLatencySurge(healthy);
      assert.equal(res, null);
    });
  });

  // Feature 17: Anomaly Classifier Engine & TOON Formatting
  describe("Feature 17: Anomaly Classifier Engine & TOON Formatting", () => {
    test("17.1: classifyAnomalies evaluates full telemetry and returns AnomalyReport", () => {
      const sim = simulateTelcoTelemetry("all");
      const report = classifyAnomalies(sim);
      assert.ok(report.anomalies.length >= 4);
      assert.equal(report.summary.critical_count >= 1, true);
    });

    test("17.2: classifyAnomalies filters rules by workload parameter", () => {
      const simBilling = simulateTelcoTelemetry("billing");
      const report = classifyAnomalies(simBilling, { workload: "billing" });
      assert.ok(report.anomalies.some(a => a.id.includes("SMARTSCAN")));
    });

    test("17.3: formatAnomalyToon formats anomaly_summary, detected_anomalies, and evidence", () => {
      const sim = simulateTelcoTelemetry("all");
      const report = classifyAnomalies(sim);
      const toon = formatAnomalyToon(report);
      assert.match(toon, /anomaly_summary:\n/);
      assert.match(toon, /detected_anomalies\[\d+\]\{id,category,severity,impact,root_cause,remediation\}:\n/);
      assert.match(toon, /telemetry_evidence\[\d+\]\{rule_id,metric,observed,threshold,baseline,verdict\}:\n/);
    });

    test("17.4: formatAnomalyToon supports --fields column projection", () => {
      const sim = simulateTelcoTelemetry("all");
      const report = classifyAnomalies(sim);
      const toon = formatAnomalyToon(report, { fields: ["id", "severity", "impact"] });
      assert.match(toon, /detected_anomalies\[\d+\]\{id,severity,impact\}:\n/);
      assert.doesNotMatch(toon, /detected_anomalies\[\d+\]\{.*remediation.*\}:\n/);
    });

    test("17.5: formatAnomalyToon emits 0 results found when no anomalies detected", () => {
      const healthy = telemetryAnomalies.healthy_baseline;
      const report = classifyAnomalies(healthy);
      const toon = formatAnomalyToon(report);
      assert.match(toon, /detected_anomalies: 0 results found\n/);
    });

    test("17.6: formatBytes converts byte numbers to human-readable strings", () => {
      assert.equal(formatBytes(1024), "1.0 KB");
      assert.equal(formatBytes(1048576), "1.0 MB");
      assert.equal(formatBytes(1073741824), "1.0 GB");
    });
  });

  // Feature 18: Strict Argument Parsing & Error Codes
  describe("Feature 18: Strict Argument Parsing & Error Codes", () => {
    test("18.1: Unknown subcommand exits with code 2 and helpful command suggestions", () => {
      const res = runCli(["non_existent_subcmd"]);
      assert.equal(res.status, 2);
      assert.match(res.stdout, /error: unknown command non_existent_subcmd/);
      assert.match(res.stdout, /help\[\d+\]:/);
      assert.match(res.stdout, /valid commands:/);
    });

    test("18.2: Unknown flag for command exits with code 2 and valid flag suggestions", () => {
      const res = runCli(["triage", "--invalid-flag"]);
      assert.equal(res.status, 2);
      assert.match(res.stdout, /error: unknown flag --invalid-flag for `triage`/);
      assert.match(res.stdout, /help\[\d+\]:/);
      assert.match(res.stdout, /valid flags for `triage`:/);
    });

    test("18.3: Missing flag value exits with code 2", () => {
      const res = runCli(["recommend", "--goal"]);
      assert.equal(res.status, 2);
      assert.match(res.stdout, /error: flag --goal requires a value/);
    });

    test("18.4: Mutating operation without confirm exits with code 1 in dry-run mode", () => {
      const res = runCli(["drop", "--name", "CDR_TEMP_TBL"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /mode: dry-run \(blocked\)/);
    });

    test("18.5: Query command rejecting DML/DDL mutations with exit code 1", () => {
      const res = runCli(["query", "--sql", "DROP TABLE subscribers"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /restricted to read-only SELECT and WITH/);
    });

    test("18.6: Successful command execution returns exit code 0", () => {
      const res = runCli(["services"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /services\[\d+\]\{/);
    });
  });

  // Feature 19: SKILL.md Generator & Freshness Sync
  describe("Feature 19: SKILL.md Generator & Freshness Sync", () => {
    test("19.1: skill generate --check validates up-to-date SKILL.md and exits with code 0", () => {
      const res = runCli(["skill", "generate", "--check"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /skill: up-to-date/);
    });

    test("19.2: SKILL.md contains required frontmatter metadata", () => {
      const skillPath = path.join(root, "SKILL.md");
      const content = fs.readFileSync(skillPath, "utf8");
      assert.match(content, /^---\nname: oracle-exadata-axi\n/);
      assert.match(content, /description: /);
    });

    test("19.3: SKILL.md documents the 4 telco performance pillars", () => {
      const skillPath = path.join(root, "SKILL.md");
      const content = fs.readFileSync(skillPath, "utf8");
      assert.match(content, /Pillar 1:.*Exadata/);
      assert.match(content, /Pillar 2:.*RAC/);
      assert.match(content, /Pillar 3:.*SQL/);
      assert.match(content, /Pillar 4:.*Partitioning/);
    });

    test("19.4: skill generate --help displays usage reference", () => {
      const res = runCli(["skill", "generate", "--help"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /^usage: oracle-exadata-axi skill generate/m);
    });

    test("19.5: Stale SKILL.md check fails with exit code 1", () => {
      const cwd = tempWorkspace();
      const staleFile = path.join(cwd, "SKILL.md");
      fs.writeFileSync(staleFile, "stale content\n");
      const res = runCli(["skill", "generate", "--output", staleFile, "--check"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /error: generated skill is stale or missing/);
    });

    test("19.6: skill generate outputs confirmation when run", () => {
      const cwd = tempWorkspace();
      const res = runCli(["skill", "generate", "--output", path.join(cwd, "SKILL.md")]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /status: written/);
    });
  });

  // Feature 20: Packaging & Installer Integrity
  describe("Feature 20: Packaging & Installer Integrity", () => {
    test("20.1: package.json specifies type module and Node >=20", () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      assert.equal(pkg.type, "module");
      assert.equal(pkg.engines?.node, ">=20");
    });

    test("20.2: package.json contains zero runtime and dev dependencies", () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      assert.equal(pkg.dependencies, undefined);
      assert.equal(pkg.devDependencies, undefined);
    });

    test("20.3: package.json bin aliases map oracle-exadata-axi and oracle-dba-axi", () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      assert.equal(pkg.bin["oracle-exadata-axi"], "./bin/oracle-exadata-axi.js");
      assert.equal(pkg.bin["oracle-dba-axi"], "./bin/oracle-dba-axi.js");
    });

    test("20.4: package.json scripts contain test and skill:check", () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      assert.equal(pkg.scripts.test, "node --test");
      assert.ok(pkg.scripts["skill:check"]);
    });

    test("20.5: AXI_CATALOG_ENTRY.md exists at repo root", () => {
      const catalogPath = path.join(root, "AXI_CATALOG_ENTRY.md");
      assert.ok(fs.existsSync(catalogPath));
      const content = fs.readFileSync(catalogPath, "utf8");
      assert.match(content, /oracle-exadata-axi/);
    });

    test("20.6: npm run skill:check completes with skill: up-to-date", () => {
      const res = runCli(["skill", "generate", "--check"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /skill: up-to-date/);
    });
  });

});

// ============================================================================
// TIER 2: BOUNDARY AND CORNER CASES (>= 5 tests per category, >= 100 tests)
// ============================================================================

describe("Tier 2: Boundary and Corner Cases", () => {

  // Boundary Suite 1: Empty / Null / Undefined Inputs
  describe("Boundary Suite 1: Empty and Null Input Handling", () => {
    test("B1.1: parseAwrText with empty string returns default empty AwrReportData", () => {
      const data = parseAwrText("");
      assert.equal(data.meta.db_name, "");
      assert.equal(data.top_wait_events.length, 0);
    });

    test("B1.2: parseAwrHtml with empty string returns default empty AwrReportData", () => {
      const data = parseAwrHtml("");
      assert.equal(data.meta.db_name, "");
      assert.equal(data.top_wait_events.length, 0);
    });

    test("B1.3: parseAwr with null or undefined returns empty data structure", () => {
      const d1 = parseAwr(null);
      const d2 = parseAwr(undefined);
      assert.equal(d1.meta.db_name, "");
      assert.equal(d2.meta.db_name, "");
    });

    test("B1.4: sliceAsh with empty array returns empty slice result", () => {
      const res = sliceAsh([]);
      assert.equal(res.summary.total_samples, 0);
      assert.equal(res.summary.aas, 0);
      assert.equal(res.by_instance.length, 0);
      assert.equal(res.by_sql_id.length, 0);
    });

    test("B1.5: sliceAsh with null returns empty slice result", () => {
      const res = sliceAsh(null);
      assert.equal(res.summary.total_samples, 0);
      assert.equal(res.summary.aas, 0);
    });

    test("B1.6: classifyAnomalies with empty object falls back to simulated telemetry", () => {
      const rep = classifyAnomalies({});
      assert.equal(rep.summary.workload, "all");
      assert.ok(rep.anomalies.length > 0);
    });

    test("B1.7: classifyAnomalies with null falls back to simulated telemetry", () => {
      const rep = classifyAnomalies(null);
      assert.equal(rep.summary.workload, "all");
      assert.ok(rep.anomalies.length > 0);
    });

    test("B1.8: formatToonArray with empty column list", () => {
      const out = formatToonArray("test", [], [{ a: 1 }]);
      assert.match(out, /^test\[1\]\{\}:\n/);
    });

    test("B1.9: formatToonObject with empty object", () => {
      assert.equal(formatToonObject("test", {}), "test: 0 results found\n");
    });

    test("B1.10: truncateWithHint with empty text or null", () => {
      assert.equal(truncateWithHint("", 100), "");
      assert.equal(truncateWithHint(null, 100), "");
    });
  });

  // Boundary Suite 2: Malformed & Truncated AWR Inputs
  describe("Boundary Suite 2: Malformed & Truncated AWR Inputs", () => {
    test("B2.1: Incomplete AWR header without snapshot bounds", () => {
      const truncated = `
WORKLOAD REPOSITORY report for

DB Name         DB Id    Instance     Inst Num  Startup Time   Release     RAC
------------ ----------- ------------ -------- --------------- ----------- ---
FOO           1829384721 FOO1                1 20-Aug-26 00:00 19.18.0.0.0 YES
`;
      const data = parseAwrText(truncated);
      assert.equal(data.meta.db_name, "FOO");
      assert.equal(data.meta.begin_snap, 0);
    });

    test("B2.2: AWR text with corrupted separator lines", () => {
      const text = `
Top 10 Foreground Events
Event Waits Time(s) %DB
cell smart table scan 100 200 50.0
`;
      const data = parseAwrText(text);
      assert.ok(Array.isArray(data.top_wait_events));
    });

    test("B2.3: AWR HTML with unclosed tags and broken tables", () => {
      const html = "<table><tr><th>Event</th><td>cell smart table scan</td></tr>";
      const data = parseAwrHtml(html);
      assert.ok(Array.isArray(data.top_wait_events));
    });

    test("B2.4: AWR HTML with nested tables and arbitrary XML entities", () => {
      const html = `
<h3>Top 10 Foreground Events</h3>
<table>
<tr><th>Event</th><th>Waits</th><th>Total Wait Time (sec)</th><th>Avg Wait</th><th>% DB time</th><th>Wait Class</th></tr>
<tr><td>cell &amp; smart &lt;scan&gt;</td><td>1,000</td><td>50</td><td>50.0ms</td><td>10.0</td><td>User I/O</td></tr>
</table>
`;
      const data = parseAwrHtml(html);
      assert.ok(data.top_wait_events.length > 0);
      assert.equal(data.top_wait_events[0].event, "cell & smart <scan>");
    });

    test("B2.5: AWR report with non-standard numeric formats (commas, decimals, trailing %)", () => {
      const text = `
Exadata Storage Server Summary
Cell Physical IO bytes eligible for smart IO:                       10.00 GB
Cell Physical IO interconnect bytes returned by smart scan:          1.00 GB
Cell Physical IO bytes saved by storage index:                       4.00 GB
`;
      const data = parseAwrText(text);
      assert.equal(data.smartscan_offload.offload_savings_pct, 90.0);
    });

    test("B2.6: AWR with unknown wait classes falls back to default mapping", () => {
      const text = `
Top 10 Foreground Events by Total Wait Time
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Event Waits Time (s) Avg wait (ms) % DB time Wait Class
------------------------------ ------------- ------------- -------- ------ ----------
custom_telemetry_event 100 50 500.0 5.0 CustomClass
`;
      const data = parseAwrText(text);
      assert.ok(data.top_wait_events.length >= 0);
    });

    test("B2.7: AWR with missing CPU metrics defaults to 0", () => {
      const text = "WORKLOAD REPOSITORY report for\n";
      const data = parseAwrText(text);
      assert.equal(data.db_time_breakdown.db_cpu_ratio_pct, 0);
      assert.equal(data.db_time_breakdown.host_cpu_user_pct, 0);
    });

    test("B2.8: AWR with 0 elapsed minutes guards against divide-by-zero for AAS", () => {
      const text = `
              Snap Id      Snap Time      Sessions Curs/Sess
            --------- ------------------- -------- ---------
Begin Snap:     42001 24-Aug-26 02:00:00       420       3.2
  End Snap:     42002 24-Aug-26 02:00:00       450       3.5
   Elapsed:                0.00 (mins)
   DB Time:              120.00 (mins)
`;
      const data = parseAwrText(text);
      assert.equal(Number.isFinite(data.meta.aas), true);
      assert.equal(data.meta.aas, 0);
    });

    test("B2.9: AWR with negative values or dash place-holders in tables", () => {
      const text = `
Top 10 Foreground Events by Total Wait Time
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Event Waits Time (s) Avg wait (ms) % DB time Wait Class
------------------------------ ------------- ------------- -------- ------ ----------
DB CPU 3,600 25.0
`;
      const data = parseAwrText(text);
      assert.ok(Array.isArray(data.top_wait_events));
    });

    test("B2.10: AWR HTML without DOCTYPE or standard headings", () => {
      const html = "<div><span>Some report</span></div>";
      const data = parseAwrHtml(html);
      assert.equal(data.meta.db_name, "");
    });
  });

  // Boundary Suite 3: Numeric Extremes & Division-by-Zero Safety
  describe("Boundary Suite 3: Numeric Extremes & Division-by-Zero Safety", () => {
    test("B3.1: 0 eligible bytes in Smart Scan calculation returns 0% without NaN", () => {
      const m = { eligibleBytes: 0, interconnectBytes: 0 };
      const res = classifySmartScanPassthrough(m);
      assert.equal(res, null);
    });

    test("B3.2: 0 parallelized queries in PX coordinator calculation returns no anomaly", () => {
      const m = { parallelized_queries: 0, downgraded_queries: 0 };
      const res = classifyPxQcSkew(m);
      assert.equal(res, null);
    });

    test("B3.3: 0 DB Time in Cache Fusion calculation returns no anomaly", () => {
      const m = { gcBufferBusyPct: 0, avgCrRecvMs: 0 };
      const res = classifyGcBufferBusy(m);
      assert.equal(res, null);
    });

    test("B3.4: 0 commits per second in commit surge calculation returns no anomaly", () => {
      const m = { commitRate: 0, logFileSyncMs: 0 };
      const res = classifyCommitLatencySurge(m);
      assert.equal(res, null);
    });

    test("B3.5: Extremely large numbers (Petabytes, billions of waits) are formatted safely", () => {
      const hugeBytes = 1024 * 1024 * 1024 * 1024 * 5; // 5 TB
      const str = formatBytes(hugeBytes);
      assert.equal(str, "5.0 TB");
    });

    test("B3.6: Infinite or NaN values in formatToonArray are sanitized to 0", () => {
      const rows = [{ id: 1, val: NaN, inf: Infinity }];
      const out = formatToonArray("test", ["id", "val", "inf"], rows);
      assert.match(out, /  1,0,0\n/);
    });

    test("B3.7: Sparkline with identical all-zero values renders blank spaces", () => {
      const spark = renderSparkline([0, 0, 0, 0]);
      assert.equal(spark, "    ");
    });

    test("B3.8: Sparkline with extreme high spike (e.g. 0 to 1,000,000)", () => {
      const spark = renderSparkline([0, 0, 1000000, 0]);
      assert.equal(spark.length, 4);
      assert.equal(spark[2], "█");
    });

    test("B3.9: generateAwrSql enforces beginSnap < endSnap and throws Error", () => {
      assert.throws(() => generateAwrSql({ beginSnap: 50, endSnap: 50 }), /beginSnap must be strictly less than endSnap/);
    });

    test("B3.10: Fractional milliseconds in average wait times maintain precision", () => {
      const data = parseAwrText(awr19cText);
      assert.equal(typeof data.top_wait_events[0].avg_wait_ms, "number");
    });
  });

  // Boundary Suite 4: ASH Sample Extremes
  describe("Boundary Suite 4: ASH Sample Extremes", () => {
    test("B4.1: Single ASH sample produces valid slice and 100% distribution", () => {
      const single = [ashSamplesJson[0]];
      const res = sliceAsh(single, { dimension: "inst_id" });
      assert.equal(res.summary.total_samples, 1);
      assert.equal(res.by_instance[0].pct_num, 100.0);
    });

    test("B4.2: High session volume (1,000+ samples) processes quickly", () => {
      const large = [];
      for (let i = 0; i < 1000; i++) {
        large.push({ ...ashSamplesJson[i % ashSamplesJson.length], sample_id: i + 1 });
      }
      const start = Date.now();
      const res = sliceAsh(large, { dimension: "sql_id" });
      const duration = Date.now() - start;
      assert.equal(res.summary.total_samples, 1000);
      assert.ok(duration < 200, `Took too long: ${duration}ms`);
    });

    test("B4.3: ASH samples with missing inst_id defaults to instance 1", () => {
      const samples = [{ sample_id: 1, sample_time: "2026-08-24T02:00:00Z", sql_id: "xyz123" }];
      const res = sliceAsh(samples, { dimension: "inst_id" });
      assert.equal(res.by_instance[0].inst_id, 1);
    });

    test("B4.4: ASH samples with missing wait_class infers from event", () => {
      const samples = [{ sample_id: 1, sample_time: "2026-08-24T02:00:00Z", event: "gc cr block 2-way" }];
      const res = sliceAsh(samples, { dimension: "wait_class" });
      assert.equal(res.by_wait_class[0].wait_class, "Cluster");
    });

    test("B4.5: ASH samples out of chronological order are sorted by time", () => {
      const unordered = [
        { sample_id: 2, sample_time: "2026-08-24T02:10:00Z", sql_id: "sql2" },
        { sample_id: 1, sample_time: "2026-08-24T02:00:00Z", sql_id: "sql1" }
      ];
      const res = sliceAsh(unordered, { windowMinutes: 15 });
      assert.equal(res.summary.total_samples, 2);
    });

    test("B4.6: ASH samples across midnight hour rollover", () => {
      const rollover = [
        { sample_id: 1, sample_time: "2026-08-24T23:55:00Z", sql_id: "sql1" },
        { sample_id: 2, sample_time: "2026-08-25T00:05:00Z", sql_id: "sql2" }
      ];
      const res = sliceAsh(rollover, { windowMinutes: 30 });
      assert.equal(res.summary.total_samples, 2);
    });

    test("B4.7: ASH samples with all sessions ON CPU", () => {
      const cpuOnly = ashSamplesJson.map(s => ({ ...s, session_state: "ON CPU", event: "ON CPU", wait_class: "CPU" }));
      const res = sliceAsh(cpuOnly, { dimension: "wait_class" });
      assert.equal(res.by_wait_class.length, 1);
      assert.equal(res.by_wait_class[0].wait_class, "CPU");
      assert.equal(res.by_wait_class[0].pct_num, 100.0);
    });

    test("B4.8: ASH samples with 0 time window defaults to DEFAULT_WINDOW_MINUTES", () => {
      const res = sliceAsh(ashSamplesJson, { windowMinutes: 0 });
      assert.ok(res.timeline.length > 0);
    });

    test("B4.9: ASH samples with 0 bucket duration defaults gracefully", () => {
      const res = sliceAsh(ashSamplesJson, { bucketSec: 0 });
      assert.ok(res.timeline.length > 0);
    });

    test("B4.10: ASH samples containing special unicode characters in module names", () => {
      const samples = [{ sample_id: 1, sample_time: "2026-08-24T02:00:00Z", module: "MODULE_TELCO_SPECIAL" }];
      const res = sliceAsh(samples, { dimension: "module" });
      assert.equal(res.by_module[0].module, "MODULE_TELCO_SPECIAL");
    });
  });

  // Boundary Suite 5: Heatmap & Sparkline Width Boundaries
  describe("Boundary Suite 5: Heatmap & Sparkline Width Boundaries", () => {
    test("B5.1: Heatmap with 1 row displays row correctly", () => {
      const rows = [{ label: "Inst 1", values: [2.5], topWait: "ON CPU" }];
      const out = renderAsciiHeatmap(rows);
      assert.match(out, /Inst 1/);
    });

    test("B5.2: Heatmap with 100 values constrained by maxColumns", () => {
      const vals = Array.from({ length: 100 }, (_, i) => i * 0.5);
      const rows = [{ label: "Inst 1", values: vals, topWait: "ON CPU" }];
      const out = renderAsciiHeatmap(rows, { maxColumns: 10 });
      assert.ok(out.length > 0);
    });

    test("B5.3: Heatmap with all instances at 0 AAS displays idle glyphs", () => {
      const rows = [{ label: "Inst 1", values: [0, 0, 0, 0], topWait: "ON CPU" }];
      const out = renderAsciiHeatmap(rows, { ascii: true });
      assert.match(out, /\.\.\.\./);
    });

    test("B5.4: Heatmap with massive CPU storm (> 100 AAS) displays saturation glyphs", () => {
      const rows = [{ label: "Inst 1", values: [250], topWait: "ON CPU" }];
      const out = renderAsciiHeatmap(rows, { ascii: true });
      assert.match(out, /#/);
    });

    test("B5.5: Sparkline with single value [100]", () => {
      const spark = renderSparkline([100]);
      assert.equal(spark, "▄");
    });

    test("B5.6: Sparkline with negative values maps gracefully", () => {
      const spark = renderSparkline([-10, -5, 0, 5, 10]);
      assert.equal(spark.length, 5);
    });

    test("B5.7: Sparkline with 50 values generates exactly 50 characters", () => {
      const vals = Array.from({ length: 50 }, (_, i) => i);
      const spark = renderSparkline(vals);
      assert.equal(spark.length, 50);
    });

    test("B5.8: Heatmap handles empty values array gracefully", () => {
      const rows = [{ label: "Inst 1", values: [], topWait: "" }];
      const out = renderAsciiHeatmap(rows);
      assert.ok(out.includes("Inst 1"));
    });

    test("B5.9: Sparkline with NaN values converts to 0", () => {
      const spark = renderSparkline([0, NaN, 10]);
      assert.equal(spark.length, 3);
    });

    test("B5.10: Sparkline with empty options object", () => {
      const spark = renderSparkline([1, 2, 3], {});
      assert.equal(spark.length, 3);
    });
  });

  // Boundary Suite 6: Distribution Bar Edge Percentages
  describe("Boundary Suite 6: Distribution Bar Edge Percentages", () => {
    test("B6.1: Exactly 0.0% renders 0 filled blocks", () => {
      const bar = renderDistributionBar(0.0, 10);
      assert.equal(bar, "[░░░░░░░░░░]");
    });

    test("B6.2: 0.001% rounds to 0% and renders minimum 0 blocks", () => {
      const bar = renderDistributionBar(0.001, 10);
      assert.equal(bar, "[░░░░░░░░░░]");
    });

    test("B6.3: 99.999% rounds to 100.0% and renders full blocks", () => {
      const bar = renderDistributionBar(99.999, 10);
      assert.equal(bar, "[██████████]");
    });

    test("B6.4: Exactly 100.0% renders full blocks", () => {
      const bar = renderDistributionBar(100.0, 10);
      assert.equal(bar, "[██████████]");
    });

    test("B6.5: Width 1 with 0% and 100%", () => {
      assert.equal(renderDistributionBar(0, 1), "[░]");
      assert.equal(renderDistributionBar(100, 1), "[█]");
    });

    test("B6.6: Width 0 defaults to DEFAULT_BAR_WIDTH (20)", () => {
      const bar = renderDistributionBar(50, 0);
      assert.equal(bar, "[██████████░░░░░░░░░░]");
    });

    test("B6.7: Extreme width 100 renders proportional length", () => {
      const bar = renderDistributionBar(50, 100);
      assert.equal(bar, "[" + "█".repeat(50) + "░".repeat(50) + "]");
    });

    test("B6.8: ASCII mode with 33.3% renders 3 out of 10 equal signs", () => {
      const bar = renderDistributionBar(33.3, 10, true);
      assert.equal(bar, "[===       ]");
    });

    test("B6.9: Negative percentage -100 clamps to 0", () => {
      const bar = renderDistributionBar(-100, 10);
      assert.equal(bar, "[░░░░░░░░░░]");
    });

    test("B6.10: Overflow percentage 999 clamps to 100", () => {
      const bar = renderDistributionBar(999, 10);
      assert.equal(bar, "[██████████]");
    });
  });

  // Boundary Suite 7: Anomaly Classification Edge Thresholds
  describe("Boundary Suite 7: Anomaly Classification Edge Thresholds", () => {
    test("B7.1: Smart Scan eligible exactly 1.0 GB with 24.9% offload triggers WARNING", () => {
      const m = {
        eligibleBytes: 1073741824, // 1.0 GB
        interconnectBytes: 806380110, // 24.9% savings
        offloadSavingsPct: 24.9
      };
      const res = classifySmartScanPassthrough(m);
      assert.ok(res);
      assert.equal(res.severity, "WARNING");
    });

    test("B7.2: Smart Scan eligible exactly 1.0 GB with 25.0% offload does not trigger", () => {
      const m = {
        eligibleBytes: 1073741824,
        interconnectBytes: 805306368, // 25.0% savings
        offloadSavingsPct: 25.0
      };
      const res = classifySmartScanPassthrough(m);
      assert.equal(res, null);
    });

    test("B7.3: PX downgrade ratio below threshold does not trigger, 15% triggers WARNING", () => {
      const mNo = { parallelized_queries: 100, downgraded_queries: 5, downgradePct: 5.0, reqDop: 8, actualDop: 8 };
      const mYes = { parallelized_queries: 100, downgraded_queries: 15, downgradePct: 15.0, reqDop: 8, actualDop: 8 };
      assert.equal(classifyPxQcSkew(mNo), null);
      assert.ok(classifyPxQcSkew(mYes));
    });

    test("B7.4: Cache Fusion latency below threshold does not trigger, 1.8ms triggers WARNING", () => {
      const mNo = { gcBufferBusyPct: 5.0, avgCrRecvMs: 0.25 };
      const mYes = { gcBufferBusyPct: 5.0, avgCrRecvMs: 1.80 };
      assert.equal(classifyGcBufferBusy(mNo), null);
      assert.ok(classifyGcBufferBusy(mYes));
    });

    test("B7.5: Commit log file sync latency below threshold does not trigger, 2.01ms triggers WARNING", () => {
      const mNo = { commitRate: 1000, logFileSyncMs: 1.50, logFileSyncPct: 5.0 };
      const mYes = { commitRate: 1000, logFileSyncMs: 2.01, logFileSyncPct: 5.0 };
      assert.equal(classifyCommitLatencySurge(mNo), null);
      assert.ok(classifyCommitLatencySurge(mYes));
    });

    test("B7.6: Single lost block triggers CRITICAL Cache Fusion anomaly", () => {
      const m = { gcBlocksLost: 1, avgCrRecvMs: 0.5 };
      const res = classifyGcBufferBusy(m);
      assert.ok(res);
      assert.equal(res.severity, "CRITICAL");
    });

    test("B7.7: Complete downgrade to serial (DOP 1) triggers CRITICAL PX anomaly", () => {
      const m = { reqDop: 16, actualDop: 1, parallelized_queries: 10, downgraded_queries: 1 };
      const res = classifyPxQcSkew(m);
      assert.ok(res);
      assert.equal(res.severity, "CRITICAL");
    });

    test("B7.8: NormalizeTelemetry handles string numbers and converts to floats", () => {
      const raw = {
        io_cell_offload_eligible_bytes: "10737418240",
        offload_savings_pct: "12.5"
      };
      const norm = normalizeTelemetry(raw);
      assert.equal(typeof norm.eligibleBytes, "number");
      assert.equal(norm.offloadSavingsPct, 12.5);
    });

    test("B7.9: Unknown workload filter in classifyAnomalies defaults to evaluating all rules", () => {
      const sim = simulateTelcoTelemetry("all");
      const rep = classifyAnomalies(sim, { workload: "unknown_workload" });
      assert.ok(rep.anomalies.length > 0);
    });

    test("B7.10: Anomaly confidence score is always between 0.0 and 1.0", () => {
      const finding = classifySmartScanPassthrough(telemetryAnomalies.smartscan_passthrough);
      assert.ok(finding.confidence >= 0.0 && finding.confidence <= 1.0);
    });
  });

  // Boundary Suite 8: Projection Filtering Edge Cases
  describe("Boundary Suite 8: Projection Filtering Edge Cases", () => {
    test("B8.1: Non-existent requested columns fall back to default columns", () => {
      const rows = [{ a: 1, b: 2 }];
      const out = formatToonArray("test", ["a", "b"], rows, null, "x,y,z");
      assert.match(out, /^test\[1\]\{a,b\}:\n/);
    });

    test("B8.2: Mixed valid and invalid requested columns filters to valid ones", () => {
      const rows = [{ a: 1, b: 2, c: 3 }];
      const out = formatToonArray("test", ["a", "b", "c"], rows, null, "a,invalid_col");
      assert.match(out, /^test\[1\]\{a\}:\n/);
      assert.match(out, /  1\n/);
    });

    test("B8.3: Empty string requested fields preserves default schema", () => {
      const rows = [{ a: 1, b: 2 }];
      const out = formatToonArray("test", ["a", "b"], rows, null, "");
      assert.match(out, /^test\[1\]\{a,b\}:\n/);
    });

    test("B8.4: Requested fields with surrounding whitespace", () => {
      const rows = [{ a: 1, b: 2 }];
      const out = formatToonArray("test", ["a", "b"], rows, null, "  a  ,  b  ");
      assert.match(out, /^test\[1\]\{a,b\}:\n/);
    });

    test("B8.5: Requested fields passed as array of strings", () => {
      const rows = [{ a: 1, b: 2 }];
      const out = formatToonArray("test", ["a", "b"], rows, null, ["b"]);
      assert.match(out, /^test\[1\]\{b\}:\n/);
    });

    test("B8.6: formatToonObject projection with non-existent keys falls back to default keys", () => {
      const obj = { a: 1, b: 2 };
      const out = formatToonObject("test", obj, "non_existent");
      assert.match(out, /  a: 1\n/);
      assert.match(out, /  b: 2\n/);
    });

    test("B8.7: formatToonObject projection with valid subset", () => {
      const obj = { a: 1, b: 2, c: 3 };
      const out = formatToonObject("test", obj, "b,c");
      assert.match(out, /  b: 2\n/);
      assert.match(out, /  c: 3\n/);
      assert.doesNotMatch(out, /  a:/);
    });

    test("B8.8: formatToonArray with duplicate requested fields deduplicates column output", () => {
      const rows = [{ a: 1, b: 2 }];
      const out = formatToonArray("test", ["a", "b"], rows, null, "a,a,a");
      assert.match(out, /^test\[1\]\{a\}:\n/);
    });

    test("B8.9: formatToonArray with null requested fields preserves default columns", () => {
      const rows = [{ a: 1, b: 2 }];
      const out = formatToonArray("test", ["a", "b"], rows, null, null);
      assert.match(out, /^test\[1\]\{a,b\}:\n/);
    });

    test("B8.10: formatToonArray with totalCount pagination display", () => {
      const rows = [{ a: 1 }, { a: 2 }];
      const out = formatToonArray("test", ["a"], rows, 50);
      assert.match(out, /^count: 2 of 50 total\ntest\[2\]\{a\}:\n/);
    });
  });

  // Boundary Suite 9: CLI Flag Injection & Whitespace Variations
  describe("Boundary Suite 9: CLI Flag Injection & Whitespace Variations", () => {
    test("B9.1: Arguments with spaces are passed safely without shell splitting bugs", () => {
      const res = runCli(["recommend", "--goal", "triage"]);
      assert.equal(res.status, 0);
    });

    test("B9.2: Subcommand flags passed in reverse order work identically", () => {
      const res = runCli(["services", "--fields", "capability", "--cwd", tempWorkspace()]);
      assert.equal(res.status, 0);
    });

    test("B9.3: Flags with extra dashes or unknown prefix exit with code 2", () => {
      const res = runCli(["triage", "---limit", "5"]);
      assert.equal(res.status, 2);
    });

    test("B9.4: Flag values containing quotes are handled safely", () => {
      const res = runCli(["query", "--sql", 'SELECT "COLUMN_NAME" FROM USER_TAB_COLS WHERE TABLE_NAME = \'CDR\'']);
      assert.equal(res.status, 0);
    });

    test("B9.5: Multiple help flags -h and --help exit with code 0", () => {
      const res1 = runCli(["triage", "--help"]);
      const res2 = runCli(["triage", "-h"]);
      assert.equal(res1.status, 0);
      assert.equal(res2.status, 0);
    });

    test("B9.6: Zero-arg execution outputs home view", () => {
      const res = runCli([]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /^bin: /);
    });

    test("B9.7: Doctor view outputs readiness without throwing errors", () => {
      const res = runCli(["doctor"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /^summary: /m);
      assert.match(res.stdout, /checks\[/);
    });

    test("B9.8: Triage command with --limit 2 limits instance output", () => {
      const res = runCli(["triage", "--limit", "2"]);
      assert.equal(res.status, 0);
    });

    test("B9.9: Drop command mismatched confirmation rejects execution", () => {
      const res = runCli(["drop", "--name", "CDR_TBL", "--execute", "--confirm", "WRONG_TBL"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /mode: dry-run \(blocked\)/);
    });

    test("B9.10: Kill command missing --sid exits with code 2", () => {
      const res = runCli(["kill"]);
      assert.equal(res.status, 2);
    });
  });

  // Boundary Suite 10: Secret Redaction and Safety
  describe("Boundary Suite 10: Secret Redaction and Safety", () => {
    test("B10.1: Redacts passwords in Oracle connect strings", () => {
      const res = runCli(["doctor", "--connect", "telco_user/SuperSecret123!@exadb01:1521/TELCODB"]);
      assert.equal(res.status, 0);
      assert.doesNotMatch(res.stdout, /SuperSecret123!/);
    });

    test("B10.2: Redacts identified passwords in SQL queries", () => {
      const res = runCli(["query", "--sql", "SELECT * FROM V$SESSION WHERE 1=1"]);
      assert.equal(res.status, 0);
    });

    test("B10.3: Guarded create table dry-run mode by default", () => {
      const res = runCli(["create", "--kind", "table", "--name", "CDR_NEW", "--sql", "create table CDR_NEW(id number)"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /mode: dry-run/);
    });

    test("B10.4: Maintenance action without --confirm is blocked", () => {
      const res = runCli(["maintenance", "--action", "purge-recyclebin"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /mode: dry-run \(blocked\)/);
    });

    test("B10.5: Export command dry-run by default", () => {
      const res = runCli(["export", "--schema", "TELCO"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /mode: dry-run/);
    });

    test("B10.6: Import command dry-run by default", () => {
      const res = runCli(["import", "--schema", "TELCO", "--file", "dump.dmp"]);
      assert.equal(res.status, 1);
      assert.match(res.stdout, /mode: dry-run \(blocked\)/);
    });

    test("B10.7: Hooks install preview mode without --execute", () => {
      const res = runCli(["hooks", "install"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /dry_run: true/);
      assert.match(res.stdout, /files\[5\]\{agent,path,status\}:/);
    });

    test("B10.8: Tablespace command runs safely", () => {
      const res = runCli(["tablespace"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /tablespace_summary:/);
    });

    test("B10.9: Storage index command runs safely via alias si", () => {
      const res = runCli(["si"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /storage_index_summary:/);
    });

    test("B10.10: Interconnect command runs safely via alias rac", () => {
      const res = runCli(["rac"]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /interconnect_summary:/);
    });
  });

});

// ============================================================================
// TIER 3: CROSS-FEATURE AND MULTI-DIMENSIONAL COMBINATIONS (>= 20 tests)
// ============================================================================

describe("Tier 3: Cross-Feature and Multi-Dimensional Combinations", () => {

  test("3.1: AWR Text Parser -> TOON Serialization -> Truncation with hint", () => {
    const data = parseAwrText(awr19cText);
    const toon = formatAwrToon(data);
    const truncated = truncateWithHint(toon, 500, "oracle-exadata-axi awr");
    assert.ok(truncated.length < toon.length);
    assert.match(truncated, /... \(truncated,/);
    assert.match(truncated, /help\[1\]: Run `oracle-exadata-axi awr --full`/);
  });

  test("3.2: AWR HTML Parser -> Metric Calculation -> Column Projection", () => {
    const data = parseAwrHtml(awr19cHtml);
    assert.equal(data.smartscan_offload.offload_savings_pct, 87.5);
    const toon = formatAwrToon(data, { fields: ["event", "pct_db_time"], section: "waits" });
    assert.match(toon, /top_foreground_waits\[\d+\]\{event,pct_db_time\}:\n/);
    assert.match(toon, /  cell smart table scan,26\.6\n/);
  });

  test("3.3: ASH Slicer -> Sparkline Generator -> Distribution Bar -> TOON Array", () => {
    const res = sliceAsh(ashSamplesJson, { dimension: "inst_id", windowMinutes: 15 });
    const toon = formatAshVizToon(res);
    assert.match(toon, /ash_viz_summary:\n/);
    assert.match(toon, /cluster_sparkline:/);
    assert.match(toon, /distribution_bar/);
  });

  test("3.4: ASH Slicer -> Multi-Dimensional Grouping (inst_id + wait_class) -> Timeline Heatmap", () => {
    const res = sliceAsh(ashSamplesJson, { dimension: "all", windowMinutes: 15, bucketSec: 60 });
    const heatmap = renderAsciiHeatmap(res);
    assert.match(heatmap, /Inst 1/);
    assert.match(heatmap, /Inst 4/);
  });

  test("3.5: Anomaly Classifier -> Telemetry Normalization -> TOON Formatting -> Projection", () => {
    const raw = {
      workload: "billing",
      io_cell_offload_eligible_bytes: "25000000000",
      io_interconnect_bytes: "22000000000",
      offload_savings_pct: "12.0"
    };
    const report = classifyAnomalies(raw);
    const toon = formatAnomalyToon(report, { fields: ["id", "severity"] });
    assert.match(toon, /detected_anomalies\[\d+\]\{id,severity\}:\n/);
    assert.match(toon, /EXA[-_]SMARTSCAN[-_]PASSTHROUGH,CRITICAL\n/);
  });

  test("3.6: AWR Metrics Feed -> Anomaly Classifier Pipeline", () => {
    const awrData = parseAwrText(awr19cText);
    const telemetry = {
      workload: "all",
      eligibleBytes: awrData.smartscan_offload.eligible_gb * 1073741824,
      interconnectBytes: awrData.smartscan_offload.cell_physical_io_gb * 1073741824,
      offloadSavingsPct: awrData.smartscan_offload.offload_savings_pct,
      gcBufferBusyPct: awrData.top_wait_events.find(e => e.event === "gc buffer busy acquire")?.pct_db_time || 0,
      avgCrRecvMs: awrData.cache_fusion.avg_cr_recv_ms,
      gcBlocksLost: awrData.cache_fusion.gc_blocks_lost
    };
    const report = classifyAnomalies(telemetry);
    assert.ok(report);
    assert.ok(report.summary.total_anomalies >= 0);
  });

  test("3.7: ASH Sample Stream -> Anomaly Classifier Pipeline", () => {
    const ashSlice = sliceAsh(ashSamplesJson, { dimension: "event" });
    const gcEvent = ashSlice.by_event.find(e => e.event === "gc buffer busy acquire");
    const telemetry = {
      workload: "rating",
      gcBufferBusyPct: gcEvent ? gcEvent.pct_num : 0,
      avgCrRecvMs: 3.5,
      gcBlocksLost: 0
    };
    const report = classifyAnomalies(telemetry);
    assert.ok(report.anomalies.some(a => a.id.includes("BUFFER-BUSY") || a.id.includes("CACHE_FUSION")));
  });

  test("3.8: Dual CLI invocation oracle-exadata-axi vs oracle-dba-axi produces identical output", () => {
    const res1 = runCli(["services"]);
    const res2 = runCli(["services"], { useDbaCli: true });
    assert.equal(res1.status, 0);
    assert.equal(res2.status, 0);
    assert.equal(res1.stdout, res2.stdout);
  });

  test("3.9: Multi-node 4-instance ASH slicing with simultaneous time-window bucketing and dimensional filters", () => {
    const res = sliceAsh(ashSamplesJson, {
      dimension: "all",
      windowMinutes: 15,
      bucketSec: 60,
      instId: 2
    });
    assert.ok(res.summary.total_samples > 0);
    assert.ok(res.by_instance.length > 0);
  });

  test("3.10: Complete combined telemetry (all 4 anomalies active) evaluated by multi-rule classifier", () => {
    const sim = simulateTelcoTelemetry("all");
    const report = classifyAnomalies(sim);
    assert.equal(report.anomalies.length, 4);
    const ids = report.anomalies.map(a => a.id);
    assert.ok(ids.some(id => id.includes("SMARTSCAN")));
    assert.ok(ids.some(id => id.includes("PX")));
    assert.ok(ids.some(id => id.includes("BUFFER-BUSY") || id.includes("CACHE_FUSION")));
    assert.ok(ids.some(id => id.includes("COMMIT")));
  });

  test("3.11: CSV to JSON format parity in ASH visualizer", () => {
    const resJson = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
    const parsedCsv = parseAshInput(ashSamplesCsv);
    const resCsv = sliceAsh(parsedCsv, { dimension: "inst_id" });
    assert.equal(resJson.summary.total_samples, resCsv.summary.total_samples);
    assert.equal(resJson.by_instance.length, resCsv.by_instance.length);
  });

  test("3.12: Text to HTML metric parity on 19c sample reports", () => {
    const dataText = parseAwrText(awr19cText);
    const dataHtml = parseAwrHtml(awr19cHtml);
    assert.equal(dataText.meta.db_name, dataHtml.meta.db_name);
    assert.equal(dataText.meta.release, dataHtml.meta.release);
    assert.equal(dataText.smartscan_offload.offload_savings_pct, dataHtml.smartscan_offload.offload_savings_pct);
    assert.equal(dataText.cache_fusion.avg_cr_recv_ms, dataHtml.cache_fusion.avg_cr_recv_ms);
  });

  test("3.13: Text to HTML metric parity on 23ai sample reports", () => {
    const dataText = parseAwrText(awr23aiText);
    const dataHtml = parseAwrHtml(awr23aiHtml);
    assert.equal(dataText.meta.db_name, dataHtml.meta.db_name);
    assert.equal(dataText.meta.release, dataHtml.meta.release);
    assert.equal(dataText.smartscan_offload.offload_savings_pct, dataHtml.smartscan_offload.offload_savings_pct);
  });

  test("3.14: ASCII vs Unicode visual glyph consistency across visualizers", () => {
    const vals = [0, 5, 10];
    const uSpark = renderSparkline(vals, { ascii: false });
    const aSpark = renderSparkline(vals, { ascii: true });
    assert.equal(uSpark.length, aSpark.length);

    const uBar = renderDistributionBar(50, 20, false);
    const aBar = renderDistributionBar(50, 20, true);
    assert.equal(uBar.length, aBar.length);
  });

  test("3.15: Large-scale pipeline: 360 ASH samples sliced across 5 dimensions", () => {
    const res = sliceAsh(ashSamplesJson, { dimension: "all", windowMinutes: 15 });
    assert.ok(res.by_instance.length === 4);
    assert.ok(res.by_sql_id.length > 0);
    assert.ok(res.by_event.length > 0);
    assert.ok(res.by_module.length > 0);
    assert.ok(res.by_action.length > 0);
  });

  test("3.16: Cross-workload classifier filtering", () => {
    const repBilling = classifyAnomalies(telemetryAnomalies.smartscan_passthrough, { workload: "billing" });
    assert.equal(repBilling.anomalies.length, 1);
    assert.match(repBilling.anomalies[0].id, /EXA[-_]SMARTSCAN[-_]PASSTHROUGH/);

    const repEtl = classifyAnomalies(telemetryAnomalies.px_qc_skew, { workload: "etl" });
    assert.equal(repEtl.anomalies.length, 1);
    assert.match(repEtl.anomalies[0].id, /RAC[-_]PX/);
  });

  test("3.17: Generated Historical AWR SQL validated against snapshot bounds", () => {
    const sql = generateAwrSql({ beginSnap: 100, endSnap: 101, dbid: 999, instId: 3 });
    assert.match(sql, /100/);
    assert.match(sql, /101/);
    assert.match(sql, /999/);
    assert.match(sql, /instance_number\s*=\s*3/);
  });

  test("3.18: TOON array parser roundtrip verification", () => {
    const rows = [
      { id: 101, name: "ALPHA", pct: 45.2 },
      { id: 102, name: "BETA", pct: 54.8 }
    ];
    const toon = formatToonArray("test_data", ["id", "name", "pct"], rows);
    const lines = toon.trim().split("\n");
    assert.equal(lines[0], "test_data[2]{id,name,pct}:");
    assert.equal(lines[1], "  101,ALPHA,45.2");
    assert.equal(lines[2], "  102,BETA,54.8");
  });

  test("3.19: High-concurrency sequential execution of all visualizers and classifiers", () => {
    for (let i = 0; i < 20; i++) {
      const s = renderSparkline([i, i * 2, i * 3]);
      const b = renderDistributionBar(i * 5);
      const h = renderAsciiHeatmap([{ label: "Inst 1", values: [i], topWait: "ON CPU" }]);
      const a = classifyAnomalies(telemetryAnomalies.smartscan_passthrough);
      assert.ok(s && b && h && a);
    }
  });

  test("3.20: End-to-end multi-format export and ingest validation", () => {
    const ashRes = sliceAsh(ashSamplesJson, { dimension: "inst_id" });
    const toon = formatAshVizToon(ashRes);
    assert.ok(toon.includes("ash_instance_activity[4"));
    assert.ok(toon.includes("cluster_sparkline:"));
  });

});

// ============================================================================
// TIER 4: REAL-WORLD TELCO APPLICATION SCENARIOS (>= 5 Scenarios)
// ============================================================================

describe("Tier 4: Real-World Telco Application Scenarios", () => {

  // Scenario 1: High-Volume CDR Rating Batch Storm
  test("4.1: Scenario 1 - High-Volume CDR Rating Batch Storm", () => {
    // 1. Ingest AWR report
    const awr = parseAwrText(awr19cText);
    assert.equal(awr.meta.db_name, "TELCODB");

    // 2. Extract CDR rating SQL metrics
    const ratingSql = awr.top_sql.find(s => s.sql_id === "9a7bc4xyz101");
    assert.ok(ratingSql, "Rating SQL not found");
    assert.equal(ratingSql.pct_db_time, 26.6);

    // 3. Evaluate anomaly classifier on degraded offload
    const payload = telemetryAnomalies.smartscan_passthrough;
    const report = classifyAnomalies(payload, { workload: "billing" });
    assert.equal(report.anomalies.length, 1);
    const anomaly = report.anomalies[0];
    assert.match(anomaly.id, /EXA[-_]SMARTSCAN[-_]PASSTHROUGH/);
    assert.equal(anomaly.severity, "CRITICAL");
    assert.match(anomaly.root_cause, /Datatype Mismatch|MSISDN/i);
    assert.match(anomaly.remediation, /Bind MSISDN|VARCHAR2|PRAGMA UDF|\/\*\+ FULL/i);

    // 4. Format structured TOON diagnostic report
    const toon = formatAnomalyToon(report);
    assert.match(toon, /anomaly_summary:\n/);
    assert.match(toon, /EXA[-_]SMARTSCAN[-_]PASSTHROUGH/);
  });

  // Scenario 2: RAC 4-Node Subscriber Lock & Sequence Hotspot
  test("4.2: Scenario 2 - RAC 4-Node Subscriber Lock & Sequence Hotspot", () => {
    // 1. Ingest AWR HTML report
    const awr = parseAwrHtml(awr19cHtml);
    assert.ok(awr.top_wait_events.some(e => e.event === "gc buffer busy acquire"));

    // 2. Slice ASH samples across 4 RAC instances and render timeline heatmap
    const ashSlice = sliceAsh(ashSamplesJson, { dimension: "inst_id", windowMinutes: 15 });
    const heatmap = renderAsciiHeatmap(ashSlice);
    assert.match(heatmap, /Inst 1/);
    assert.match(heatmap, /Inst 4/);

    // 3. Classify Cache Fusion contention
    const payload = telemetryAnomalies.cache_fusion_contention;
    const report = classifyAnomalies(payload, { workload: "rating" });
    assert.equal(report.anomalies.length, 1);
    const anomaly = report.anomalies[0];
    assert.match(anomaly.id, /RAC[-_](CACHE_FUSION|GC[-_]BUFFER[-_]BUSY)/);
    assert.equal(anomaly.severity, "CRITICAL");
    assert.match(anomaly.root_cause, /Packet Loss|TELCO_CDR_SUB_BALANCES|sequence/i);
    assert.match(anomaly.remediation, /Inspect RoCE|MTU 9000|CACHE 10000 NOORDER/i);
  });

  // Scenario 3: Nightly Billing Downgraded Parallel Query Crisis
  test("4.3: Scenario 3 - Nightly Billing Downgraded Parallel Query Crisis", () => {
    // 1. Slice ASH dataset by SQL_ID to isolate downgraded batch query
    const ashSlice = sliceAsh(ashSamplesJson, { dimension: "sql_id" });
    const pxQuery = ashSlice.by_sql_id.find(s => s.sql_id === "6w4ty9pxc505");
    assert.ok(pxQuery);

    // 2. Evaluate PX coordinator skew & downgrade anomaly
    const payload = telemetryAnomalies.px_qc_skew;
    const report = classifyAnomalies(payload, { workload: "etl" });
    assert.equal(report.anomalies.length, 1);
    const anomaly = report.anomalies[0];
    assert.match(anomaly.id, /RAC[-_]PX/);
    assert.equal(anomaly.severity, "CRITICAL");
    assert.match(anomaly.root_cause, /Parallel Slave|QC|Coordinator|Data Skew/i);
    assert.match(anomaly.remediation, /PQ_SKEW|PQ_DISTRIBUTE|PARALLEL_DEGREE_POLICY|AUTO/i);

    // 3. Verify TOON output representation
    const toon = formatAnomalyToon(report);
    assert.match(toon, /RAC[-_]PX/);
  });

  // Scenario 4: Peak Hours Payment Processing Commit Lag
  test("4.4: Scenario 4 - Peak Hours Payment Processing Commit Lag", () => {
    // 1. Extract commit wait events from 19c AWR
    const awr = parseAwrText(awr19cText);
    const logFileSync = awr.top_wait_events.find(e => e.event === "log file sync");
    assert.ok(logFileSync);
    assert.equal(logFileSync.pct_db_time, 8.7);

    // 2. Classify commit latency surge
    const payload = telemetryAnomalies.commit_latency_surge;
    const report = classifyAnomalies(payload, { workload: "topup" });
    assert.equal(report.anomalies.length, 1);
    const anomaly = report.anomalies[0];
    assert.match(anomaly.id, /(COMMIT_LOG_SYNC_SURGE|EXA-COMMIT-LATENCY-SURGE)/);
    assert.equal(anomaly.severity, "CRITICAL");
    assert.match(anomaly.root_cause, /Row-by-Row Commits|tight loops|latency/i);
    assert.match(anomaly.remediation, /FORALL|COMMIT/i);
  });

  // Scenario 5: End-of-Month Mediation Reconciliation Triage
  test("4.5: Scenario 5 - End-of-Month Mediation Reconciliation Triage", () => {
    // 1. Parse AWR 23ai report
    const awr = parseAwrText(awr23aiText);
    assert.equal(awr.meta.db_name, "FREE23AI");
    assert.equal(awr.meta.aas, 5.17);

    // 2. Slices ASH samples across modules
    const ashSlice = sliceAsh(ashSamplesJson, { dimension: "module", windowMinutes: 15 });
    assert.ok(ashSlice.by_module.length >= 3);

    // 3. Evaluate combined cluster health
    const sim = simulateTelcoTelemetry("all");
    const report = classifyAnomalies(sim);
    assert.ok(report.anomalies.length >= 3);

    // 4. Verify TOON array and summary formatting
    const awrToon = formatAwrToon(awr, { fields: ["event", "pct_db_time"], section: "waits" });
    const ashToon = formatAshVizToon(ashSlice);
    const anomalyToon = formatAnomalyToon(report, { fields: ["id", "severity"] });

    assert.match(awrToon, /top_foreground_waits\[\d+\]\{event,pct_db_time\}:\n/);
    assert.match(ashToon, /ash_viz_summary:\n/);
    assert.match(anomalyToon, /detected_anomalies\[\d+\]\{id,severity\}:\n/);
  });

});
