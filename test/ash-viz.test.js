import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  renderSparkline,
  renderDistributionBar,
  renderAsciiHeatmap,
  inferWaitClass,
  parseAshInput,
  sliceAsh,
  formatAshVizToon,
  formatToonArray,
  formatToonObject,
  truncateWithHint,
  UNICODE_SPARKLINE_GLYPHS,
  ASCII_SPARKLINE_GLYPHS
} from "../lib/ash-visualizer.js";

describe("ASH Visualizer - Visual Rendering Primitives", () => {
  describe("renderSparkline", () => {
    it("returns empty string for null, undefined, or empty array", () => {
      assert.equal(renderSparkline([]), "");
      assert.equal(renderSparkline(null), "");
      assert.equal(renderSparkline(undefined), "");
    });

    it("generates correct 8-level Unicode sparkline for ascending values", () => {
      const values = [0, 1, 2, 3, 4, 5, 6, 7];
      const spark = renderSparkline(values);
      assert.equal(spark.length, 8);
      assert.equal(spark[0], UNICODE_SPARKLINE_GLYPHS[0]);
      assert.equal(spark[7], UNICODE_SPARKLINE_GLYPHS[7]);
    });

    it("generates ASCII sparkline when ascii option is true", () => {
      const values = [0, 10, 20, 30, 40, 50, 60, 70];
      const spark = renderSparkline(values, { ascii: true });
      assert.equal(spark.length, 8);
      assert.equal(spark[0], ASCII_SPARKLINE_GLYPHS[0]); // '.'
      assert.equal(spark[7], ASCII_SPARKLINE_GLYPHS[7]); // '@'
    });

    it("handles all equal values gracefully without division by zero", () => {
      const allZeros = renderSparkline([0, 0, 0, 0]);
      assert.equal(allZeros, "    ");

      const allTens = renderSparkline([10, 10, 10]);
      assert.equal(allTens.length, 3);
    });

    it("handles single-value array", () => {
      const single = renderSparkline([42]);
      assert.equal(single.length, 1);
    });

    it("respects min and max overrides", () => {
      const values = [5, 10];
      const spark = renderSparkline(values, { min: 0, max: 20 });
      assert.equal(spark.length, 2);
    });

    it("appends statistics when withStats is true", () => {
      const values = [2.5, 10.0, 5.0];
      const spark = renderSparkline(values, { withStats: true });
      assert.match(spark, /\(min: 2\.5, max: 10\.0, cur: 5\.0\)$/);
    });
  });

  describe("renderDistributionBar", () => {
    it("renders 0% and 100% bars correctly in Unicode", () => {
      const zeroBar = renderDistributionBar(0, 10);
      assert.equal(zeroBar, "[░░░░░░░░░░]");

      const hundredBar = renderDistributionBar(100, 10);
      assert.equal(hundredBar, "[██████████]");
    });

    it("renders 50% bar with default width 20", () => {
      const halfBar = renderDistributionBar(50, 20);
      assert.equal(halfBar, "[██████████░░░░░░░░░░]");
    });

    it("renders ASCII distribution bar when ascii is true", () => {
      const asciiBar = renderDistributionBar(60, 10, true);
      assert.equal(asciiBar, "[======    ]");
    });

    it("handles string percentage inputs with % symbol", () => {
      const bar = renderDistributionBar("75.0%", 20);
      assert.equal(bar, "[███████████████░░░░░]");
    });

    it("clamps out-of-bounds percentage values", () => {
      const negativeBar = renderDistributionBar(-20, 10);
      assert.equal(negativeBar, "[░░░░░░░░░░]");

      const overflowBar = renderDistributionBar(150, 10);
      assert.equal(overflowBar, "[██████████]");
    });
  });

  describe("renderAsciiHeatmap", () => {
    it("renders empty string for null input", () => {
      assert.equal(renderAsciiHeatmap(null), "");
    });

    it("renders heatmap from object mapping of instance values", () => {
      const timelineData = {
        "1": [0.5, 2.0, 8.5, 16.0, 34.0],
        "2": [0.1, 0.2, 0.4, 0.8, 1.2]
      };
      const heatmap = renderAsciiHeatmap(timelineData, { cpuCount: 16, ascii: true });
      assert.ok(heatmap.includes("1"));
      assert.ok(heatmap.includes("2"));
      assert.ok(heatmap.includes("peak:"));
      assert.ok(heatmap.includes("Scale:"));
      assert.ok(heatmap.includes("#")); // 34.0 > 2 * 16
    });

    it("renders Unicode heatmap symbols when ascii is false", () => {
      const timelineData = {
        "Inst 1": [1.0, 5.0, 10.0, 20.0, 35.0]
      };
      const heatmap = renderAsciiHeatmap(timelineData, { cpuCount: 16, ascii: false });
      assert.ok(heatmap.includes("░") || heatmap.includes("▒") || heatmap.includes("▓") || heatmap.includes("█"));
    });

    it("renders heatmap from array of row objects with top wait events", () => {
      const rows = [
        { label: "Inst 1", values: [12.0, 24.0, 36.0], topWait: "cell smart table scan" },
        { label: "Inst 2", values: [2.0, 4.0, 6.0], topWait: "ON CPU" }
      ];
      const heatmap = renderAsciiHeatmap(rows, { cpuCount: 16, ascii: true });
      assert.ok(heatmap.includes("cell smart table scan"));
      assert.ok(heatmap.includes("ON CPU"));
    });
  });

  describe("inferWaitClass", () => {
    it("correctly identifies common Exadata and RAC wait classes", () => {
      assert.equal(inferWaitClass("cell smart table scan"), "User I/O");
      assert.equal(inferWaitClass("cell multiblock physical read"), "User I/O");
      assert.equal(inferWaitClass("gc cr block 2-way"), "Cluster");
      assert.equal(inferWaitClass("gc buffer busy acquire"), "Cluster");
      assert.equal(inferWaitClass("log file sync"), "Commit");
      assert.equal(inferWaitClass("cell single block physical read: pmem cache"), "User I/O");
      assert.equal(inferWaitClass("cell single block physical read: xrmem cache"), "User I/O");
      assert.equal(inferWaitClass("cell single block physical read: RDMA"), "User I/O");
      assert.equal(inferWaitClass("cell smart incremental backup"), "System I/O");
      assert.equal(inferWaitClass("enq: KO - fast object checkpoint"), "Application");
      assert.equal(inferWaitClass("resmgr: I/O rate limit"), "Scheduler");
      assert.equal(inferWaitClass("enq: TX - row lock contention"), "Application");
      assert.equal(inferWaitClass("PX Deq: Execution Msg"), "Idle");
      assert.equal(inferWaitClass("PX Deq Credit: send blkd"), "Other");
      assert.equal(inferWaitClass("log file parallel write"), "System I/O");
      assert.equal(inferWaitClass("ON CPU"), "CPU");
      assert.equal(inferWaitClass(null), "CPU");
    });
  });
});

describe("ASH Visualizer - Input Parser", () => {
  it("parses JSON string input", () => {
    const jsonStr = JSON.stringify([
      { inst_id: 1, sql_id: "5v8n2m9k1x4c7", event: "cell smart table scan" },
      { inst_id: 2, sql_id: "8c7f9x2k1m4n9", event: "ON CPU" }
    ]);
    const parsed = parseAshInput(jsonStr);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].inst_id, 1);
    assert.equal(parsed[1].event, "ON CPU");
  });

  it("parses CSV string input with header", () => {
    const csvStr = `INST_ID,SQL_ID,EVENT,WAIT_CLASS,MODULE,ACTION
1,5v8n2m9k1x4c7,"cell smart table scan","User I/O",BILLING,RATING
2,8c7f9x2k1m4n9,"gc cr block 2-way",Cluster,MEDIATION,INGEST
`;
    const parsed = parseAshInput(csvStr);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].inst_id, "1");
    assert.equal(parsed[0].sql_id, "5v8n2m9k1x4c7");
    assert.equal(parsed[0].event, "cell smart table scan");
    assert.equal(parsed[1].wait_class, "Cluster");
  });

  it("returns empty array for invalid or empty inputs", () => {
    assert.deepEqual(parseAshInput(""), []);
    assert.deepEqual(parseAshInput(null), []);
    assert.deepEqual(parseAshInput(undefined), []);
  });
});

describe("ASH Visualizer - Multi-Dimensional Slicer Core", () => {
  // Synthesize realistic 4-node Exadata RAC ASH sample set
  const baseTime = Date.parse("2026-08-24T00:00:00.000Z");
  const sampleData = [];

  // Generate 300 samples across 30 minutes (1800s) on 4 RAC nodes
  for (let i = 0; i < 300; i++) {
    const minuteOffset = Math.floor(i / 10); // 0 to 29 minutes
    const sampleTime = new Date(baseTime + minuteOffset * 60 * 1000 + (i % 10) * 5000).toISOString();
    let instId = (i % 4) + 1;
    let sqlId = i < 150 ? "5v8n2m9k1x4c7" : (i < 240 ? "8c7f9x2k1m4n9" : "3k9a1b2c3d4e5");
    let sqlOpname = sqlId === "5v8n2m9k1x4c7" ? "SELECT" : (sqlId === "8c7f9x2k1m4n9" ? "INSERT" : "UPDATE");
    let event = i < 120 ? "cell smart table scan" : (i < 180 ? "ON CPU" : (i < 240 ? "gc cr block 2-way" : "log file sync"));
    let module = i < 180 ? "BILLING_BATCH" : "MEDIATION_INGEST";
    let action = i < 180 ? "CDR_RATING" : "SUBSCRIBER_TOPUP";
    let objId = i < 120 ? 74820 : 0;
    let objName = i < 120 ? "CDR_DATA_202608" : "(none)";

    sampleData.push({
      sample_time: sampleTime,
      inst_id: instId,
      sql_id: sqlId,
      sql_opname: sqlOpname,
      event: event,
      module: module,
      action: action,
      current_obj: objId,
      object_name: objName,
      time_waited: event === "cell smart table scan" ? 1500 : (event === "gc cr block 2-way" ? 250 : 0)
    });
  }

  it("slices ASH samples across 30 minutes window and calculates AAS correctly", () => {
    const result = sliceAsh(sampleData, {
      windowMinutes: 30,
      bucketCount: 15
    });

    assert.ok(result.summary);
    assert.equal(result.summary.total_samples, 300);
    assert.equal(result.summary.window_minutes, 30);
    assert.equal(result.summary.bucket_count, 15);
    assert.equal(result.summary.bucket_sec, 120);
    // AAS = 300 / 1800s = 0.17
    assert.equal(result.summary.aas, 0.17);
    assert.ok(result.summary.peak_aas >= 0.17);
    assert.equal(result.summary.dominant_event, "cell smart table scan");
    assert.equal(result.summary.dominant_wait_class, "User I/O");
    assert.ok(result.summary.cluster_sparkline.length > 2);
  });

  it("aggregates by INST_ID correctly across all 4 RAC instances", () => {
    const result = sliceAsh(sampleData, { windowMinutes: 30 });
    assert.equal(result.by_instance.length, 4);

    const totalSamples = result.by_instance.reduce((acc, i) => acc + i.sample_count, 0);
    assert.equal(totalSamples, 300);

    for (const inst of result.by_instance) {
      assert.ok(inst.inst_id >= 1 && inst.inst_id <= 4);
      assert.ok(inst.sample_count > 0);
      assert.ok(inst.distribution_bar.startsWith("["));
      assert.ok(inst.sparkline.startsWith("["));
      assert.ok(inst.pct_total.endsWith("%"));
    }
  });

  it("aggregates by SQL_ID and identifies dominant wait and top node", () => {
    const result = sliceAsh(sampleData, { windowMinutes: 30 });
    assert.equal(result.by_sql_id.length, 3);

    const topSql = result.by_sql_id[0];
    assert.equal(topSql.sql_id, "5v8n2m9k1x4c7");
    assert.equal(topSql.sample_count, 150);
    assert.equal(topSql.pct_total, "50.0%");
    assert.equal(topSql.sql_opname, "SELECT");
    assert.equal(topSql.dominant_wait, "cell smart table scan");
  });

  it("aggregates by EVENT and calculates average latency", () => {
    const result = sliceAsh(sampleData, { windowMinutes: 30 });
    assert.equal(result.by_event.length, 4);

    const smartScanEvent = result.by_event.find(e => e.event === "cell smart table scan");
    assert.ok(smartScanEvent);
    assert.equal(smartScanEvent.sample_count, 120);
    assert.equal(smartScanEvent.wait_class, "User I/O");
    assert.equal(smartScanEvent.avg_latency_us, 1500);
  });

  it("aggregates by WAIT_CLASS with sparklines", () => {
    const result = sliceAsh(sampleData, { windowMinutes: 30 });
    assert.ok(result.by_wait_class.length >= 3);

    const userIo = result.by_wait_class.find(w => w.wait_class === "User I/O");
    assert.ok(userIo);
    assert.equal(userIo.sample_count, 120);
    assert.equal(userIo.pct_total, "40.0%");
  });

  it("aggregates by MODULE and ACTION", () => {
    const result = sliceAsh(sampleData, { windowMinutes: 30 });
    assert.equal(result.by_module.length, 2);

    const billing = result.by_module.find(m => m.module === "BILLING_BATCH");
    assert.ok(billing);
    assert.equal(billing.sample_count, 180);
    assert.equal(billing.top_action, "CDR_RATING");

    const rating = result.by_action.find(a => a.action === "CDR_RATING");
    assert.ok(rating);
    assert.equal(rating.sample_count, 180);
    assert.equal(rating.module, "BILLING_BATCH");
  });

  it("aggregates by contended OBJECT when current_obj > 0", () => {
    const result = sliceAsh(sampleData, { windowMinutes: 30 });
    assert.equal(result.by_object.length, 1);
    assert.equal(result.by_object[0].object_name, "CDR_DATA_202608");
    assert.equal(result.by_object[0].sample_count, 120);
  });

  it("applies dimensional filters correctly", () => {
    const filteredByInst = sliceAsh(sampleData, { instId: 2 });
    assert.equal(filteredByInst.by_instance.length, 1);
    assert.equal(filteredByInst.by_instance[0].inst_id, 2);

    const filteredBySql = sliceAsh(sampleData, { sqlId: "8c7f9x2k1m4n9" });
    assert.equal(filteredBySql.by_sql_id.length, 1);
    assert.equal(filteredBySql.summary.total_samples, 90);

    const filteredByEvent = sliceAsh(sampleData, { event: "cell smart" });
    assert.equal(filteredByEvent.summary.total_samples, 120);

    const filteredByModule = sliceAsh(sampleData, { module: "MEDIATION_INGEST" });
    assert.equal(filteredByModule.summary.total_samples, 120);
  });

  it("handles empty input dataset gracefully", () => {
    const result = sliceAsh([], { windowMinutes: 30 });
    assert.equal(result.summary.total_samples, 0);
    assert.equal(result.summary.aas, 0);
    assert.equal(result.by_instance.length, 0);
    assert.equal(result.by_sql_id.length, 0);
  });

  it("handles single sample dataset", () => {
    const single = [{ inst_id: 1, sql_id: "test1", event: "ON CPU" }];
    const result = sliceAsh(single, { windowMinutes: 15 });
    assert.equal(result.summary.total_samples, 1);
    assert.equal(result.by_instance.length, 1);
    assert.equal(result.by_sql_id[0].sql_id, "test1");
  });
});

describe("ASH Visualizer - TOON Formatting & Output Emission", () => {
  const mockSamples = [
    { inst_id: 1, sql_id: "5v8n2m9k1x4c7", event: "cell smart table scan", wait_class: "User I/O", module: "BILLING", time_waited: 2000 },
    { inst_id: 1, sql_id: "5v8n2m9k1x4c7", event: "cell smart table scan", wait_class: "User I/O", module: "BILLING", time_waited: 2000 },
    { inst_id: 2, sql_id: "8c7f9x2k1m4n9", event: "gc cr block 2-way", wait_class: "Cluster", module: "MEDIATION", time_waited: 300 },
    { inst_id: 3, sql_id: "3k9a1b2c3d4e5", event: "ON CPU", wait_class: "CPU", module: "REPORTS", time_waited: 0 }
  ];

  it("formats sliced result into valid TOON structure with summary and tables", () => {
    const sliced = sliceAsh(mockSamples, { windowMinutes: 30 });
    const toon = formatAshVizToon(sliced);

    assert.ok(toon.startsWith("ash_viz_summary:"));
    assert.ok(toon.includes("total_ash_samples: 4"));
    assert.ok(toon.includes("dominant_wait_class: User I/O"));
    assert.ok(toon.includes("dominant_event: cell smart table scan"));
    assert.ok(toon.includes("cluster_sparkline:"));
    assert.ok(toon.includes("ash_instance_activity[3]{inst_id,aas,pct_total,distribution_bar,sparkline,top_event}:"));
    assert.ok(toon.includes("ash_instance_heatmap[3]{inst_id,timeline,peak_aas,dominant_wait}:"));
    assert.ok(toon.includes("ash_top_sql[3]{sql_id,sql_opname,aas,pct_total,distribution_bar,sparkline,dominant_wait,top_node}:"));
    assert.ok(toon.includes("ash_wait_events[3]{event,wait_class,aas,pct_total,distribution_bar,avg_latency_us}:"));
    assert.ok(toon.includes("ash_wait_classes[3]{wait_class,aas,pct_total,distribution_bar,sparkline}:"));
    assert.ok(toon.includes("ash_modules[3]{module,aas,pct_total,distribution_bar,top_action}:"));
    assert.ok(toon.includes("help[1]:"));
    assert.ok(toon.includes("oracle-exadata-axi smartscan"));
  });

  it("respects --fields column projection in TOON tables", () => {
    const sliced = sliceAsh(mockSamples, { windowMinutes: 30 });
    const toon = formatAshVizToon(sliced, { fields: "inst_id,aas,pct_total" });

    assert.ok(toon.includes("ash_instance_activity[3]{inst_id,aas,pct_total}:"));
    // Other projected columns should not be in the table header
    assert.ok(!toon.includes("ash_instance_activity[3]{inst_id,aas,pct_total,distribution_bar"));
  });

  it("respects dimension filter option in TOON output", () => {
    const sliced = sliceAsh(mockSamples, { windowMinutes: 30 });
    const toonSqlOnly = formatAshVizToon(sliced, { dimension: "sql_id" });

    assert.ok(toonSqlOnly.includes("ash_top_sql"));
    assert.ok(!toonSqlOnly.includes("ash_instance_activity"));
    assert.ok(!toonSqlOnly.includes("ash_wait_events"));
  });

  it("handles empty result in formatAshVizToon", () => {
    const emptyToon = formatAshVizToon(null);
    assert.ok(emptyToon.includes("total_samples: 0"));
  });
});

describe("ASH Visualizer - TOON Helpers", () => {
  it("formatToonArray formats rows and escapes special characters", () => {
    const rows = [
      { id: 1, name: 'Normal, text with comma', status: 'OK' },
      { id: 2, name: 'Line with "quotes"', status: 'WARN' }
    ];
    const out = formatToonArray("test_table", ["id", "name", "status"], rows);
    assert.ok(out.includes('test_table[2]{id,name,status}:'));
    assert.ok(out.includes('"Normal, text with comma"'));
    assert.ok(out.includes('"Line with \\"quotes\\""'));
  });

  it("formatToonObject formats key-values and respects fields projection", () => {
    const data = { alpha: 10, beta: "value with: colon", gamma: 30 };
    const out = formatToonObject("test_obj", data, "alpha,beta");
    assert.ok(out.includes("test_obj:"));
    assert.ok(out.includes("alpha: 10"));
    assert.ok(out.includes('beta: "value with: colon"'));
    assert.ok(!out.includes("gamma: 30"));
  });

  it("truncateWithHint truncates and adds command hint", () => {
    const longText = "a".repeat(100);
    const truncated = truncateWithHint(longText, 20, "oracle-exadata-axi test");
    assert.ok(truncated.includes("... (truncated, 100 chars total)"));
    assert.ok(truncated.includes("Run `oracle-exadata-axi test --full`"));
  });

  it("formatToonArray handles array requestedFields and fallback when none match", () => {
    const rows = [{ colA: "1", colB: "2" }];
    const outArrayFields = formatToonArray("arr_table", ["colA", "colB"], rows, null, ["colA"]);
    assert.ok(outArrayFields.includes("arr_table[1]{colA}:"));

    const outNoMatch = formatToonArray("fallback_table", ["colA", "colB"], rows, null, ["nonexistent"]);
    assert.ok(outNoMatch.includes("fallback_table[1]{colA,colB}:"));
  });
});

describe("ASH Visualizer - Extended Edge Cases & Branch Coverage", () => {
  it("parses tab-delimited and pipe-delimited ASH data", () => {
    const tabData = "INST_ID\tSQL_ID\tEVENT\n1\tsql1\tON CPU\n2\tsql2\tcell smart table scan\n";
    const parsedTab = parseAshInput(tabData);
    assert.equal(parsedTab.length, 2);
    assert.equal(parsedTab[0].inst_id, "1");

    const pipeData = "INST_ID|SQL_ID|EVENT\n3|sql3|gc cr block 2-way\n";
    const parsedPipe = parseAshInput(pipeData);
    assert.equal(parsedPipe.length, 1);
    assert.equal(parsedPipe[0].sql_id, "sql3");
  });

  it("handles bucketSec explicit override in sliceAsh", () => {
    const samples = [
      { inst_id: 1, sql_id: "s1", event: "ON CPU", sample_time: "2026-08-24T00:00:00Z" },
      { inst_id: 1, sql_id: "s1", event: "ON CPU", sample_time: "2026-08-24T00:01:00Z" },
      { inst_id: 1, sql_id: "s1", event: "ON CPU", sample_time: "2026-08-24T00:02:00Z" }
    ];
    const result = sliceAsh(samples, {
      startTime: "2026-08-24T00:00:00Z",
      endTime: "2026-08-24T00:10:00Z",
      bucketSec: 60
    });
    assert.equal(result.summary.bucket_sec, 60);
    assert.equal(result.summary.bucket_count, 10);
    assert.equal(result.timeline.length, 10);
  });

  it("renders heatmap directly from AshSliceResult object", () => {
    const samples = [
      { inst_id: 1, event: "cell smart table scan", sample_time: "2026-08-24T00:00:00Z" },
      { inst_id: 2, event: "ON CPU", sample_time: "2026-08-24T00:00:00Z" }
    ];
    const sliced = sliceAsh(samples, { windowMinutes: 10, bucketCount: 5 });
    const heatmapInst = renderAsciiHeatmap(sliced, { dimension: "instance", maxColumns: 5, showScale: false });
    assert.ok(heatmapInst.includes("Inst 1"));
    assert.ok(heatmapInst.includes("Inst 2"));

    const heatmapWc = renderAsciiHeatmap(sliced, { dimension: "wait_class", maxColumns: 5 });
    assert.ok(heatmapWc.includes("User I/O") || heatmapWc.includes("CPU"));
  });

  it("formats guidance hints for Cluster, Commit, and CPU dominant wait classes", () => {
    const clusterSamples = [
      { inst_id: 1, event: "gc cr block 2-way", wait_class: "Cluster" }
    ];
    const toonCluster = formatAshVizToon(sliceAsh(clusterSamples));
    assert.ok(toonCluster.includes("oracle-exadata-axi cache-fusion"));

    const commitSamples = [
      { inst_id: 1, event: "log file sync", wait_class: "Commit" }
    ];
    const toonCommit = formatAshVizToon(sliceAsh(commitSamples));
    assert.ok(toonCommit.includes("oracle-exadata-axi classify --workload billing"));

    const cpuSamples = [
      { inst_id: 1, event: "ON CPU", wait_class: "CPU" }
    ];
    const toonCpu = formatAshVizToon(sliceAsh(cpuSamples));
    assert.ok(toonCpu.includes("oracle-exadata-axi top-sql"));
  });

  it("handles --full flag and dimension filtering for actions, modules, and objects", () => {
    // Generate 15 distinct SQL IDs to test truncation and --full
    const manySqlSamples = [];
    for (let i = 1; i <= 15; i++) {
      manySqlSamples.push({
        inst_id: (i % 4) + 1,
        sql_id: `sql_id_${i.toString().padStart(2, "0")}`,
        event: "ON CPU",
        module: `MOD_${i}`,
        action: `ACT_${i}`,
        current_obj: 1000 + i,
        object_name: `TAB_${i}`
      });
    }

    const sliced = sliceAsh(manySqlSamples);

    // Default view (truncated to PREVIEW_LIMIT = 10)
    const toonTruncated = formatAshVizToon(sliced, { dimension: "sql" });
    assert.ok(toonTruncated.includes("count: 10 of 15 total\nash_top_sql[10]"));

    // Full view (untruncated)
    const toonFull = formatAshVizToon(sliced, { dimension: "sql", full: true });
    assert.ok(toonFull.includes("ash_top_sql[15]"));

    // Test module dimension
    const toonModule = formatAshVizToon(sliced, { dimension: "module" });
    assert.ok(toonModule.includes("ash_modules"));
    assert.ok(!toonModule.includes("ash_top_sql"));

    // Test action dimension
    const toonAction = formatAshVizToon(sliced, { dimension: "action" });
    assert.ok(toonAction.includes("ash_actions"));

    // Test object dimension
    const toonObject = formatAshVizToon(sliced, { dimension: "object" });
    assert.ok(toonObject.includes("ash_contended_objects"));
  });

  it("slices 150,000 ASH samples cleanly without throwing RangeError (call stack limit)", () => {
    const stream = [];
    const now = Date.now();
    for (let i = 0; i < 150000; i++) {
      stream.push({
        inst_id: (i % 4) + 1,
        sample_time: new Date(now - i * 1000).toISOString(),
        event: i % 2 === 0 ? "ON CPU" : "cell smart table scan",
        wait_class: i % 2 === 0 ? "CPU" : "User I/O"
      });
    }

    assert.doesNotThrow(() => {
      const result = sliceAsh(stream, { windowMinutes: 60, bucketCount: 10 });
      assert.equal(result.summary.total_samples, 150000);
      assert.equal(result.timeline.length, 10);
      assert.ok(result.summary.peak_aas >= 0);
    });
  });

  it("Pass-2 ASH accuracy: time_waited_us, completed-wait latency, ON CPU consistency, storm glyph, and 10s DBA_HIST_ASH", () => {
    // 1. time_waited_us + completed-wait-only average (in-progress time_waited=0 excluded)
    const samples = [
      { inst_id: 1, session_state: "WAITING", event: "cell smart table scan", time_waited_us: 2000 },
      { inst_id: 1, session_state: "WAITING", event: "cell smart table scan", time_waited_us: 0 },
      { inst_id: 1, session_state: "ON CPU", event: "stale event", wait_class: "User I/O", time_waited_us: 0 }
    ];
    const sliced = sliceAsh(samples, { windowMinutes: 10, bucketCount: 5 });
    const scanEv = sliced.by_event.find(e => e.event === "cell smart table scan");
    assert.equal(scanEv.avg_latency_us, 2000);
    const cpuEv = sliced.by_event.find(e => e.event === "ON CPU");
    assert.ok(cpuEv);
    assert.equal(cpuEv.wait_class, "CPU");
    assert.equal(sliced.by_event.find(e => e.event === "stale event"), undefined);

    // 2. Distinct heavy vs storm Unicode heatmap glyphs
    const hm = renderAsciiHeatmap({ "Inst 1": [20.0, 40.0] }, { cpuCount: 16, ascii: false });
    assert.ok(hm.includes("█") && hm.includes("!"));

    // 3. DBA_HIST_ACTIVE_SESS_HISTORY (snap_id present -> 10s/sample) scales AAS by 10x
    const histSamples = Array.from({ length: 6 }, (_, i) => ({
      snap_id: 100,
      inst_id: 1,
      session_state: "ON CPU",
      sample_time: new Date(Date.parse("2026-12-06T00:00:00Z") + i * 10000).toISOString()
    }));
    const histSliced = sliceAsh(histSamples, { windowMinutes: 1, bucketSec: 60 });
    assert.equal(histSliced.summary.aas, 1.0);
  });
});


