/**
 * ASH Multi-Dimensional Slicer & Heatmap Visualizer
 *
 * Provides multi-dimensional Active Session History (ASH) slicing, time-window
 * bucketing, Unicode/ASCII sparklines, timeline heatmaps, and TOON formatters
 * for Oracle Exadata 19c RAC diagnostic telemetry.
 *
 * Pure Node.js built-ins only (zero external runtime dependencies).
 */

// -------------------------------------------------------------
// Constants & Glyphs
// -------------------------------------------------------------

export const UNICODE_SPARKLINE_GLYPHS = [" ", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
export const ASCII_SPARKLINE_GLYPHS = [".", ":", "-", "=", "+", "*", "#", "@"];

export const UNICODE_HEATMAP_GLYPHS = {
  idle: "░",
  light: "▒",
  moderate: "▓",
  heavy: "█",
  storm: "!"
};

export const ASCII_HEATMAP_GLYPHS = {
  idle: ".",
  light: "-",
  moderate: "+",
  heavy: "*",
  storm: "#"
};

export const UNICODE_BAR_FILL = "█";
export const UNICODE_BAR_EMPTY = "░";
export const ASCII_BAR_FILL = "=";
export const ASCII_BAR_EMPTY = " ";

export const DEFAULT_WINDOW_MINUTES = 30;
export const DEFAULT_BUCKET_COUNT = 15;
export const DEFAULT_BAR_WIDTH = 20;
export const DEFAULT_CPU_COUNT = 16;
export const PREVIEW_LIMIT = 10;

// Common Oracle Wait Event to Wait Class Map for auto-classification
const EVENT_WAIT_CLASS_MAP = {
  "cell smart table scan": "User I/O",
  "cell smart index scan": "User I/O",
  "cell multiblock physical read": "User I/O",
  "cell single block physical read": "User I/O",
  "cell single block physical read: flash cache": "User I/O",
  "cell single block physical read: pmem cache": "User I/O",
  "cell single block physical read: xrmem cache": "User I/O",
  "cell single block physical read: RDMA": "User I/O",
  "cell single block read request": "User I/O",
  "cell multiblock read request": "User I/O",
  "cell smart file creation": "User I/O",
  "cell smart incremental backup": "System I/O",
  "cell smart restore from backup": "System I/O",
  "cell list of blocks physical read": "User I/O",
  "db file sequential read": "User I/O",
  "db file scattered read": "User I/O",
  "direct path read": "User I/O",
  "direct path write": "User I/O",
  "direct path read temp": "User I/O",
  "direct path write temp": "User I/O",
  "gc cr block 2-way": "Cluster",
  "gc cr block 3-way": "Cluster",
  "gc cr block busy": "Cluster",
  "gc cr grant 2-way": "Cluster",
  "gc current block 2-way": "Cluster",
  "gc current block 3-way": "Cluster",
  "gc current block busy": "Cluster",
  "gc current grant 2-way": "Cluster",
  "gc buffer busy acquire": "Cluster",
  "gc buffer busy release": "Cluster",
  "gc cr disk read": "Cluster",
  "log file sync": "Commit",
  "log file parallel write": "System I/O",
  "enq: KO - fast object checkpoint": "Application",
  "resmgr: cpu quantum": "Scheduler",
  "resmgr: I/O rate limit": "Scheduler",
  "resmgr:pq queued": "Scheduler",
  "reliable message": "Other",
  "enq: TX - row lock contention": "Application",
  "enq: TX - allocate ITL entry": "Configuration",
  "enq: TX - index contention": "Concurrency",
  "enq: TM - contention": "Application",
  "enq: SQ - contention": "Configuration",
  "cursor: pin S wait on X": "Concurrency",
  "library cache lock": "Concurrency",
  "library cache: mutex X": "Concurrency",
  "latch: cache buffers chains": "Concurrency",
  "PX Deq: Execution Msg": "Idle",
  "PX Deq: Table Q Normal": "Idle",
  "PX Deq: Join ACK": "Idle",
  "PX Deq: Signal ACK": "Idle",
  "PX Deq Credit: send blkd": "Other",
  "ON CPU": "CPU",
  "CPU": "CPU"
};

/**
 * Infer wait class from event name if missing.
 * @param {string} event
 * @returns {string}
 */
export function inferWaitClass(event) {
  if (!event || event === "ON CPU") return "CPU";
  if (EVENT_WAIT_CLASS_MAP[event]) return EVENT_WAIT_CLASS_MAP[event];
  if (event.startsWith("cell ") || event.startsWith("db file ") || event.startsWith("direct path ")) return "User I/O";
  if (event.startsWith("gc ")) return "Cluster";
  if (event.startsWith("enq: ")) return "Application";
  if (event.startsWith("latch:") || event.startsWith("mutex:") || event.startsWith("cursor:")) return "Concurrency";
  if (event.includes("log ") || event.includes("commit")) return "Commit";
  if (event.startsWith("PX ")) return "Other";
  if (event.startsWith("resmgr:")) return "Scheduler";
  return "Other";
}

// -------------------------------------------------------------
// Visual Rendering Helpers
// -------------------------------------------------------------

/**
 * Generates a compact Unicode or ASCII single-line activity sparkline.
 *
 * @param {number[]} values - Array of numeric values
 * @param {object} [options] - Rendering options
 * @param {boolean} [options.ascii=false] - Use ASCII characters instead of Unicode
 * @param {number} [options.min] - Minimum value override
 * @param {number} [options.max] - Maximum value override
 * @param {boolean} [options.withStats=false] - Append (min: X, max: Y, cur: Z)
 * @returns {string} Sparkline string
 */
export function renderSparkline(values, options = {}) {
  if (!values || !Array.isArray(values) || values.length === 0) {
    return "";
  }

  const ascii = Boolean(options.ascii);
  const glyphs = ascii ? ASCII_SPARKLINE_GLYPHS : UNICODE_SPARKLINE_GLYPHS;
  const numGlyphs = glyphs.length;

  const cleanValues = values.map(v => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  });

  let computedMin = Infinity;
  let computedMax = -Infinity;
  for (let i = 0; i < cleanValues.length; i++) {
    const v = cleanValues[i];
    if (v < computedMin) computedMin = v;
    if (v > computedMax) computedMax = v;
  }
  const min = typeof options.min === "number" ? options.min : computedMin;
  const max = typeof options.max === "number" ? options.max : computedMax;

  let spark = "";

  if (max === min) {
    const glyph = max === 0 ? glyphs[0] : glyphs[Math.floor((numGlyphs - 1) / 2)];
    spark = glyph.repeat(cleanValues.length);
  } else {
    const range = max - min;
    for (const v of cleanValues) {
      if (v <= min) {
        spark += glyphs[0];
      } else if (v >= max) {
        spark += glyphs[numGlyphs - 1];
      } else {
        const fraction = (v - min) / range;
        const index = Math.min(numGlyphs - 1, Math.max(0, Math.floor(fraction * numGlyphs)));
        spark += glyphs[index];
      }
    }
  }

  if (options.withStats) {
    const cur = cleanValues.length > 0 ? cleanValues[cleanValues.length - 1] : 0;
    return `${spark} (min: ${min.toFixed(1)}, max: ${max.toFixed(1)}, cur: ${cur.toFixed(1)})`;
  }

  return spark;
}

/**
 * Generates horizontal proportional character bars ([██████░░░░] or [======    ]).
 *
 * @param {number|string} pct - Percentage value (0-100 or fraction 0.0-1.0)
 * @param {number} [width=20] - Total character width of the bar
 * @param {boolean} [ascii=false] - Use ASCII characters instead of Unicode
 * @returns {string} Formatted bar string e.g. "[██████░░░░]"
 */
export function renderDistributionBar(pct, width = DEFAULT_BAR_WIDTH, ascii = false) {
  let pctNum = typeof pct === "string" ? parseFloat(pct.replace("%", "").trim()) : Number(pct);
  if (!Number.isFinite(pctNum)) pctNum = 0;
  if (pctNum < 0) pctNum = 0;
  if (pctNum > 100) pctNum = 100;

  const barWidth = Math.max(1, parseInt(width, 10) || DEFAULT_BAR_WIDTH);
  const fillChar = ascii ? ASCII_BAR_FILL : UNICODE_BAR_FILL;
  const emptyChar = ascii ? ASCII_BAR_EMPTY : UNICODE_BAR_EMPTY;

  const fillLen = Math.min(barWidth, Math.max(0, Math.round((pctNum / 100) * barWidth)));
  const emptyLen = barWidth - fillLen;

  return `[${fillChar.repeat(fillLen)}${emptyChar.repeat(emptyLen)}]`;
}

/**
 * Determines heatmap intensity character based on value and CPU threshold.
 *
 * @param {number} value - Load / AAS value
 * @param {number} cpuCount - CPU capacity threshold
 * @param {boolean} ascii - Use ASCII glyphs
 * @returns {string} Intensity character
 */
function getHeatmapChar(value, cpuCount, ascii) {
  const glyphs = ascii ? ASCII_HEATMAP_GLYPHS : UNICODE_HEATMAP_GLYPHS;
  const val = Number.isFinite(value) ? value : 0;
  const cpu = Math.max(1, cpuCount || DEFAULT_CPU_COUNT);

  if (val < 0.2 * cpu) return glyphs.idle;
  if (val < 0.5 * cpu) return glyphs.light;
  if (val < 1.0 * cpu) return glyphs.moderate;
  if (val < 2.0 * cpu) return glyphs.heavy;
  return glyphs.storm;
}

/**
 * Generates terminal-friendly ASCII/Unicode timeline heatmaps depicting load intensity
 * per RAC node or wait class across time buckets.
 *
 * @param {object|Array} timelineData - Timeline matrix or AshSliceResult
 * @param {object} [options] - Heatmap options
 * @param {boolean} [options.ascii=false] - Force ASCII characters
 * @param {number} [options.maxColumns=30] - Max time bucket columns
 * @param {number} [options.cpuCount=16] - CPU capacity per instance
 * @param {string} [options.dimension="instance"] - Dimension ("instance"|"wait_class"|"sql_id")
 * @param {boolean} [options.showScale=true] - Show legend scale
 * @returns {string} Formatted heatmap block
 */
export function renderAsciiHeatmap(timelineData, options = {}) {
  if (!timelineData) return "";

  const ascii = Boolean(options.ascii);
  const maxColumns = options.maxColumns || 30;
  const cpuCount = options.cpuCount || DEFAULT_CPU_COUNT;
  const showScale = options.showScale !== false;

  let rows = [];

  // Handle various input shapes
  if (timelineData.heatmaps && typeof timelineData.heatmaps === "object") {
    const dim = options.dimension || "instance";
    const source = dim === "wait_class"
      ? timelineData.heatmaps.wait_class_heatmap
      : timelineData.heatmaps.instance_heatmap;

    if (source && typeof source === "object") {
      for (const [key, values] of Object.entries(source)) {
        const topWait = timelineData.by_instance?.find(i => String(i.inst_id) === String(key))?.top_event || "";
        rows.push({
          label: dim === "instance" ? `Inst ${key}` : key,
          values: Array.isArray(values) ? values : [],
          topWait
        });
      }
    }
  } else if (Array.isArray(timelineData)) {
    rows = timelineData.map(item => {
      if (item && typeof item === "object") {
        return {
          label: item.label || item.name || `Row ${item.id || ""}`,
          values: Array.isArray(item.values) ? item.values : (Array.isArray(item.timeline) ? item.timeline : []),
          topWait: item.dominant_wait || item.top_event || item.topWait || ""
        };
      }
      return { label: "Unknown", values: [], topWait: "" };
    });
  } else if (typeof timelineData === "object") {
    for (const [key, values] of Object.entries(timelineData)) {
      if (Array.isArray(values)) {
        rows.push({ label: key, values, topWait: "" });
      }
    }
  }

  if (rows.length === 0) return "";

  let maxLabelWidth = 6;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].label.length > maxLabelWidth) {
      maxLabelWidth = rows[i].label.length;
    }
  }
  const lines = [];

  for (const row of rows) {
    const vals = row.values.slice(0, maxColumns);
    let peak = 0;
    for (let i = 0; i < vals.length; i++) {
      const v = Number(vals[i]) || 0;
      if (v > peak) peak = v;
    }
    const chars = vals.map(v => getHeatmapChar(v, cpuCount, ascii)).join("");
    const paddedLabel = row.label.padEnd(maxLabelWidth);
    const waitInfo = row.topWait ? `  top: ${row.topWait}` : "";
    lines.push(`  ${paddedLabel}  [${chars}]  peak: ${peak.toFixed(1).padStart(5)} AAS${waitInfo}`);
  }

  if (showScale) {
    const scaleLine = ascii
      ? "  Scale: . (<20%) - (20-50%) + (50-100%) * (100-200%) # (>200% CPU capacity)"
      : "  Scale: ░ (<20%) ▒ (20-50%) ▓ (50-100%) █ (100-200%) ! (>200% CPU capacity)";
    lines.push(scaleLine);
  }

  return lines.join("\n");
}

// -------------------------------------------------------------
// TOON Formatting Helpers
// -------------------------------------------------------------

import { formatToonArray, formatToonObject, truncateWithHint } from "./toon.js";
export { formatToonArray, formatToonObject, truncateWithHint };

// -------------------------------------------------------------
// ASH Input Parsing & Normalization
// -------------------------------------------------------------

/**
 * Parses raw ASH input from JSON, CSV string, or JS array.
 *
 * @param {string|object[]} input
 * @returns {object[]} Array of normalized sample objects
 */
export function parseAshInput(input) {
  if (!input) return [];
  if (Array.isArray(input)) return input;

  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return [];

    // Try parsing as JSON array
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed;
      } catch {
        // Fall back to CSV parsing
      }
    }

    // Parse CSV / Delimited text
    const lines = trimmed.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0 && !l.startsWith("#"));
    if (lines.length === 0) return [];

    // Detect delimiter (, or \t or |)
    const firstLine = lines[0];
    let delimiter = ",";
    if (firstLine.includes("\t")) delimiter = "\t";
    else if (firstLine.includes("|")) delimiter = "|";

    const parseCsvLine = (line) => {
      const tokens = [];
      let current = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"' || char === "'") {
          if (inQuotes && line[i + 1] === char) {
            current += char;
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (char === delimiter && !inQuotes) {
          tokens.push(current.trim());
          current = "";
        } else {
          current += char;
        }
      }
      tokens.push(current.trim());
      return tokens;
    };

    const headers = parseCsvLine(firstLine).map(h => h.toLowerCase().replace(/[^a-z0-9_#]/g, ""));
    const samples = [];

    for (let i = 1; i < lines.length; i++) {
      const values = parseCsvLine(lines[i]);
      if (values.length === 0 || (values.length === 1 && !values[0])) continue;
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = values[idx] ?? "";
      });
      samples.push(obj);
    }

    return samples;
  }

  if (typeof input === "object") return [input];
  return [];
}

/**
 * Normalizes a timestamp into milliseconds since epoch.
 *
 * @param {any} val - Timestamp value
 * @returns {number|null}
 */
function normalizeTimestamp(val) {
  if (val === null || val === undefined || val === "") return null;
  if (val instanceof Date) return val.getTime();
  if (typeof val === "number") {
    // If seconds timestamp
    return val < 1e11 ? val * 1000 : val;
  }
  if (typeof val === "string") {
    const numeric = Number(val);
    if (!Number.isNaN(numeric) && numeric > 0) {
      return numeric < 1e11 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

// -------------------------------------------------------------
// Multi-Dimensional Slicer Core
// -------------------------------------------------------------

/**
 * Multi-dimensional ASH slicer supporting time windows, bucket aggregation,
 * instance/SQL/event/module/action breakdown, and AAS calculation.
 *
 * @param {Array|string} rawSamples - ASH samples
 * @param {object} [options] - Slicing options
 * @param {number} [options.windowMinutes=30] - Lookback window in minutes
 * @param {number} [options.bucketSec] - Bucket size in seconds
 * @param {number} [options.bucketCount=15] - Number of time buckets
 * @param {string} [options.dimension] - Focus dimension
 * @param {number} [options.topN=10] - Limit rows per breakdown
 * @param {number|string} [options.instId] - Filter by INST_ID
 * @param {string} [options.sqlId] - Filter by SQL_ID
 * @param {string} [options.waitClass] - Filter by WAIT_CLASS
 * @param {string} [options.event] - Filter by EVENT
 * @param {string} [options.module] - Filter by MODULE
 * @param {string} [options.action] - Filter by ACTION
 * @param {number} [options.cpuCount=16] - CPU capacity per node
 * @param {boolean} [options.ascii=false] - Force ASCII output
 * @returns {object} Sliced ASH result model
 */
export function sliceAsh(rawSamples, options = {}) {
  const parsed = parseAshInput(rawSamples);
  const ascii = Boolean(options.ascii);
  const cpuCount = options.cpuCount || DEFAULT_CPU_COUNT;
  const topN = options.topN || options.limit || PREVIEW_LIMIT;
  const hasHistSnapId = parsed.some(r => r && (r.snap_id !== undefined || r.SNAP_ID !== undefined));
  const sampleIntervalSec = Number(options.sampleIntervalSec || (hasHistSnapId ? 10 : 1)) || 1;

  // Normalize each sample
  const normalized = parsed.map((s, idx) => {
    const rawInst = s.inst_id ?? s.INST_ID ?? s.instance_number ?? s.node ?? 1;
    const inst_id = parseInt(rawInst, 10) || 1;
    const sql_id = s.sql_id ?? s.SQL_ID ?? null;
    const sql_opname = s.sql_opname ?? s.SQL_OPNAME ?? "(none)";
    const rawSessionState = s.session_state ?? s.SESSION_STATE ?? (s.event ? "WAITING" : "ON CPU");
    const session_state = String(rawSessionState).trim();
    const isOnCpu = session_state.toUpperCase() === "ON CPU";
    const rawEvent = isOnCpu ? "ON CPU" : (s.event ?? s.EVENT ?? "unknown");
    const event = rawEvent || "ON CPU";
    const rawWaitClass = isOnCpu ? "CPU" : (s.wait_class ?? s.WAIT_CLASS);
    const wait_class = rawWaitClass || inferWaitClass(event);
    const module = s.module ?? s.MODULE ?? "(none)";
    const action = s.action ?? s.ACTION ?? "(none)";
    const rawObj = s["current_obj#"] ?? s["CURRENT_OBJ#"] ?? s.current_obj ?? s.object_id ?? 0;
    const current_obj = parseInt(rawObj, 10) || 0;
    const object_name = s.object_name ?? s.OBJECT_NAME ?? (current_obj > 0 ? `OBJ_${current_obj}` : "(none)");
    const object_type = s.object_type ?? s.OBJECT_TYPE ?? "TABLE";
    const time_waited = Number(s.time_waited ?? s.TIME_WAITED ?? s.time_waited_us ?? s.TIME_WAITED_US ?? s.time_waited_micro ?? 0) || 0;
    const rawTs = s.sample_time ?? s.SAMPLE_TIME ?? s.timestamp ?? s.time ?? null;
    const timestamp = normalizeTimestamp(rawTs);

    return {
      id: idx,
      inst_id,
      sql_id: sql_id ? String(sql_id).trim() : null,
      sql_opname: String(sql_opname).trim(),
      session_state,
      event: String(event).trim(),
      wait_class: String(wait_class).trim(),
      module: String(module).trim(),
      action: String(action).trim(),
      current_obj,
      object_name: String(object_name).trim(),
      object_type: String(object_type).trim(),
      time_waited,
      timestamp
    };
  });

  // Apply explicit dimensional filters
  const filtered = normalized.filter(s => {
    if (options.instId !== undefined && options.instId !== null && options.instId !== "") {
      if (String(s.inst_id) !== String(options.instId)) return false;
    }
    if (options.sqlId) {
      if (s.sql_id !== options.sqlId) return false;
    }
    if (options.waitClass) {
      if (s.wait_class.toLowerCase() !== options.waitClass.toLowerCase()) return false;
    }
    if (options.event) {
      if (!s.event.toLowerCase().includes(options.event.toLowerCase())) return false;
    }
    if (options.module) {
      if (s.module.toLowerCase() !== options.module.toLowerCase()) return false;
    }
    if (options.action) {
      if (s.action.toLowerCase() !== options.action.toLowerCase()) return false;
    }
    return true;
  });

  // Determine time window boundaries
  const validTimestamps = filtered.map(s => s.timestamp).filter(t => t !== null);
  const now = Date.now();
  const windowMinutes = Number(options.windowMinutes || options.minutes || DEFAULT_WINDOW_MINUTES);
  const windowMs = windowMinutes * 60 * 1000;

  let startTime;
  let endTime;

  if (validTimestamps.length > 0) {
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (let i = 0; i < validTimestamps.length; i++) {
      const ts = validTimestamps[i];
      if (ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    if (options.startTime) {
      startTime = normalizeTimestamp(options.startTime) || (maxTs - windowMs);
    } else {
      startTime = maxTs > minTs && (maxTs - minTs) >= 60000 ? minTs : (maxTs - windowMs);
    }
    endTime = options.endTime ? (normalizeTimestamp(options.endTime) || maxTs) : Math.max(maxTs, startTime + windowMs);
  } else {
    endTime = now;
    startTime = endTime - windowMs;
  }

  // Calculate bucket size and count
  let bucketSec;
  let bucketCount;

  if (options.bucketSec || options.bucket_sec || options.bucket) {
    bucketSec = Math.max(1, parseInt(options.bucketSec || options.bucket_sec || options.bucket, 10));
    bucketCount = Math.max(1, Math.ceil((endTime - startTime) / (bucketSec * 1000)));
  } else if (options.bucketCount || options.buckets) {
    bucketCount = Math.max(1, parseInt(options.bucketCount || options.buckets, 10));
    bucketSec = Math.max(1, Math.round(((endTime - startTime) / 1000) / bucketCount));
  } else {
    bucketCount = DEFAULT_BUCKET_COUNT;
    bucketSec = Math.max(1, Math.round((windowMinutes * 60) / bucketCount));
  }

  // Initialize time buckets
  const buckets = Array.from({ length: bucketCount }, (_, idx) => {
    const bStart = startTime + idx * bucketSec * 1000;
    const d = new Date(bStart);
    const timeLabel = isNaN(d.getTime()) ? `B${idx + 1}` : d.toISOString().slice(11, 19);
    return {
      bucket_index: idx,
      timestamp: isNaN(d.getTime()) ? "" : d.toISOString(),
      time_label: timeLabel,
      sample_count: 0,
      aas: 0,
      instances: {},
      wait_classes: {},
      events: {},
      sql_ids: {}
    };
  });

  // Assign samples to buckets
  filtered.forEach(s => {
    let bIdx;
    if (s.timestamp !== null && endTime > startTime) {
      const offset = s.timestamp - startTime;
      bIdx = Math.min(bucketCount - 1, Math.max(0, Math.floor(offset / (bucketSec * 1000))));
    } else {
      // Distribute synthetically across buckets if timestamp not provided
      bIdx = s.id % bucketCount;
    }

    const bucket = buckets[bIdx];
    bucket.sample_count++;
    bucket.instances[s.inst_id] = (bucket.instances[s.inst_id] || 0) + 1;
    bucket.wait_classes[s.wait_class] = (bucket.wait_classes[s.wait_class] || 0) + 1;
    bucket.events[s.event] = (bucket.events[s.event] || 0) + 1;
    if (s.sql_id) {
      bucket.sql_ids[s.sql_id] = (bucket.sql_ids[s.sql_id] || 0) + 1;
    }
  });

  // Compute bucket AAS (scaled by sampleIntervalSec: 1s V$ASH vs 10s DBA_HIST_ASH)
  buckets.forEach(b => {
    b.aas = parseFloat(((b.sample_count * sampleIntervalSec) / bucketSec).toFixed(2));
  });

  const totalSamples = filtered.length;
  const totalWindowSec = bucketCount * bucketSec;
  const totalAas = totalWindowSec > 0 ? parseFloat(((totalSamples * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
  let peakAas = 0;
  for (let i = 0; i < buckets.length; i++) {
    if (buckets[i].aas > peakAas) {
      peakAas = buckets[i].aas;
    }
  }

  // -------------------------------------------------------------
  // Dimensional Aggregations
  // -------------------------------------------------------------

  // 1. Group by INST_ID
  const instMap = new Map();
  filtered.forEach(s => {
    if (!instMap.has(s.inst_id)) {
      instMap.set(s.inst_id, { count: 0, events: {}, sqls: {} });
    }
    const item = instMap.get(s.inst_id);
    item.count++;
    item.events[s.event] = (item.events[s.event] || 0) + 1;
    if (s.sql_id) item.sqls[s.sql_id] = (item.sqls[s.sql_id] || 0) + 1;
  });

  const byInstance = Array.from(instMap.entries()).map(([instId, data]) => {
    const instCount = data.count;
    const instAas = totalWindowSec > 0 ? parseFloat(((instCount * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
    const pct = totalSamples > 0 ? (instCount / totalSamples) * 100 : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    const distBar = renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii);

    // Timeline series for this instance
    const timelineSeries = buckets.map(b => parseFloat((((b.instances[instId] || 0) * sampleIntervalSec) / bucketSec).toFixed(2)));
    const sparkline = renderSparkline(timelineSeries, { ascii });

    // Top event on this instance
    const topEvent = Object.entries(data.events).sort((a, b) => b[1] - a[1])[0]?.[0] || "ON CPU";
    const topSql = Object.entries(data.sqls).sort((a, b) => b[1] - a[1])[0]?.[0] || "(none)";

    return {
      inst_id: instId,
      sample_count: instCount,
      aas: instAas,
      pct_total: pctStr,
      pct_num: pct,
      distribution_bar: distBar,
      sparkline: `[${sparkline}]`,
      timeline_series: timelineSeries,
      top_event: topEvent,
      top_sql_id: topSql
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // 2. Group by SQL_ID
  const sqlMap = new Map();
  filtered.forEach(s => {
    const sid = s.sql_id || "(none)";
    if (!sqlMap.has(sid)) {
      sqlMap.set(sid, { count: 0, opname: s.sql_opname, events: {}, instances: {} });
    }
    const item = sqlMap.get(sid);
    item.count++;
    item.events[s.event] = (item.events[s.event] || 0) + 1;
    item.instances[s.inst_id] = (item.instances[s.inst_id] || 0) + 1;
  });

  const bySqlId = Array.from(sqlMap.entries()).map(([sid, data]) => {
    const sqlCount = data.count;
    const sqlAas = totalWindowSec > 0 ? parseFloat(((sqlCount * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
    const pct = totalSamples > 0 ? (sqlCount / totalSamples) * 100 : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    const distBar = renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii);

    const timelineSeries = buckets.map(b => parseFloat((((b.sql_ids[sid] || 0) * sampleIntervalSec) / bucketSec).toFixed(2)));
    const sparkline = renderSparkline(timelineSeries, { ascii });
    const domWait = Object.entries(data.events).sort((a, b) => b[1] - a[1])[0]?.[0] || "ON CPU";
    const topNode = parseInt(Object.entries(data.instances).sort((a, b) => b[1] - a[1])[0]?.[0] || 1, 10);

    return {
      sql_id: sid,
      sql_opname: data.opname,
      sample_count: sqlCount,
      aas: sqlAas,
      pct_total: pctStr,
      pct_num: pct,
      distribution_bar: distBar,
      sparkline: `[${sparkline}]`,
      dominant_wait: domWait,
      top_node: topNode
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // 3. Group by EVENT
  const eventMap = new Map();
  filtered.forEach(s => {
    if (!eventMap.has(s.event)) {
      eventMap.set(s.event, { count: 0, completed_count: 0, wait_class: s.wait_class, total_time: 0 });
    }
    const item = eventMap.get(s.event);
    item.count++;
    if (s.time_waited > 0) {
      item.completed_count++;
      item.total_time += s.time_waited;
    }
  });

  const byEvent = Array.from(eventMap.entries()).map(([ev, data]) => {
    const evCount = data.count;
    const evAas = totalWindowSec > 0 ? parseFloat(((evCount * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
    const pct = totalSamples > 0 ? (evCount / totalSamples) * 100 : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    const distBar = renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii);
    const timelineSeries = buckets.map(b => parseFloat((((b.events[ev] || 0) * sampleIntervalSec) / bucketSec).toFixed(2)));
    const sparkline = renderSparkline(timelineSeries, { ascii });
    const avgLatency = data.completed_count > 0 && data.total_time > 0 ? parseFloat((data.total_time / data.completed_count).toFixed(1)) : 0.0;

    return {
      event: ev,
      wait_class: data.wait_class,
      sample_count: evCount,
      aas: evAas,
      pct_total: pctStr,
      pct_num: pct,
      distribution_bar: distBar,
      sparkline: `[${sparkline}]`,
      avg_latency_us: avgLatency
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // 4. Group by WAIT_CLASS
  const wcMap = new Map();
  filtered.forEach(s => {
    if (!wcMap.has(s.wait_class)) {
      wcMap.set(s.wait_class, { count: 0, events: {} });
    }
    const item = wcMap.get(s.wait_class);
    item.count++;
    item.events[s.event] = (item.events[s.event] || 0) + 1;
  });

  const byWaitClass = Array.from(wcMap.entries()).map(([wc, data]) => {
    const wcCount = data.count;
    const wcAas = totalWindowSec > 0 ? parseFloat(((wcCount * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
    const pct = totalSamples > 0 ? (wcCount / totalSamples) * 100 : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    const distBar = renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii);
    const timelineSeries = buckets.map(b => parseFloat((((b.wait_classes[wc] || 0) * sampleIntervalSec) / bucketSec).toFixed(2)));
    const sparkline = renderSparkline(timelineSeries, { ascii });

    return {
      wait_class: wc,
      sample_count: wcCount,
      aas: wcAas,
      pct_total: pctStr,
      pct_num: pct,
      distribution_bar: distBar,
      sparkline: `[${sparkline}]`,
      timeline_series: timelineSeries
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // 5. Group by MODULE
  const moduleMap = new Map();
  filtered.forEach(s => {
    if (!moduleMap.has(s.module)) {
      moduleMap.set(s.module, { count: 0, actions: {} });
    }
    const item = moduleMap.get(s.module);
    item.count++;
    item.actions[s.action] = (item.actions[s.action] || 0) + 1;
  });

  const byModule = Array.from(moduleMap.entries()).map(([mod, data]) => {
    const modCount = data.count;
    const modAas = totalWindowSec > 0 ? parseFloat(((modCount * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
    const pct = totalSamples > 0 ? (modCount / totalSamples) * 100 : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    const distBar = renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii);
    const topAction = Object.entries(data.actions).sort((a, b) => b[1] - a[1])[0]?.[0] || "(none)";

    return {
      module: mod,
      sample_count: modCount,
      aas: modAas,
      pct_total: pctStr,
      pct_num: pct,
      distribution_bar: distBar,
      top_action: topAction
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // 6. Group by ACTION
  const actionMap = new Map();
  filtered.forEach(s => {
    if (!actionMap.has(s.action)) {
      actionMap.set(s.action, { count: 0, module: s.module });
    }
    const item = actionMap.get(s.action);
    item.count++;
  });

  const byAction = Array.from(actionMap.entries()).map(([act, data]) => {
    const actCount = data.count;
    const actAas = totalWindowSec > 0 ? parseFloat(((actCount * sampleIntervalSec) / totalWindowSec).toFixed(2)) : 0;
    const pct = totalSamples > 0 ? (actCount / totalSamples) * 100 : 0;
    const pctStr = `${pct.toFixed(1)}%`;
    const distBar = renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii);

    return {
      action: act,
      module: data.module,
      sample_count: actCount,
      aas: actAas,
      pct_total: pctStr,
      pct_num: pct,
      distribution_bar: distBar
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // 7. Group by OBJECT
  const objMap = new Map();
  filtered.forEach(s => {
    if (s.current_obj > 0) {
      if (!objMap.has(s.current_obj)) {
        objMap.set(s.current_obj, {
          object_name: s.object_name,
          object_type: s.object_type,
          count: 0,
          events: {}
        });
      }
      const item = objMap.get(s.current_obj);
      item.count++;
      item.events[s.event] = (item.events[s.event] || 0) + 1;
    }
  });

  const byObject = Array.from(objMap.entries()).map(([objId, data]) => {
    const objCount = data.count;
    const pct = totalSamples > 0 ? (objCount / totalSamples) * 100 : 0;
    const topEvent = Object.entries(data.events).sort((a, b) => b[1] - a[1])[0]?.[0] || "ON CPU";

    return {
      object_id: objId,
      object_name: data.object_name,
      object_type: data.object_type,
      sample_count: objCount,
      pct_total: `${pct.toFixed(1)}%`,
      pct_num: pct,
      distribution_bar: renderDistributionBar(pct, DEFAULT_BAR_WIDTH, ascii),
      top_event: topEvent
    };
  }).sort((a, b) => b.sample_count - a.sample_count);

  // Build Heatmap Matrices
  const instanceHeatmap = {};
  byInstance.forEach(inst => {
    instanceHeatmap[inst.inst_id] = inst.timeline_series;
  });

  const waitClassHeatmap = {};
  byWaitClass.forEach(wc => {
    waitClassHeatmap[wc.wait_class] = wc.timeline_series;
  });

  // Cluster-wide activity sparkline
  const clusterAasSeries = buckets.map(b => b.aas);
  const clusterSparkline = renderSparkline(clusterAasSeries, { ascii });

  const dominantWaitClass = byWaitClass[0]?.wait_class || "CPU";
  const dominantEvent = byEvent[0]?.event || "ON CPU";

  return {
    summary: {
      total_samples: totalSamples,
      window_minutes: windowMinutes,
      bucket_sec: bucketSec,
      bucket_count: bucketCount,
      aas: totalAas,
      peak_aas: peakAas,
      start_time: new Date(startTime).toISOString(),
      end_time: new Date(endTime).toISOString(),
      dominant_wait_class: dominantWaitClass,
      dominant_event: dominantEvent,
      cluster_sparkline: `[${clusterSparkline}]`
    },
    timeline: buckets,
    by_instance: byInstance,
    by_sql_id: bySqlId,
    by_event: byEvent,
    by_wait_class: byWaitClass,
    by_module: byModule,
    by_action: byAction,
    by_object: byObject,
    heatmaps: {
      instance_heatmap: instanceHeatmap,
      wait_class_heatmap: waitClassHeatmap
    }
  };
}

// -------------------------------------------------------------
// TOON Emission Formatter
// -------------------------------------------------------------

/**
 * Emits structured TOON summary blocks, dimensional tables with embedded
 * activity sparklines, and ASCII timeline heatmaps respecting --fields projection.
 *
 * @param {object} result - Sliced ASH result model from sliceAsh()
 * @param {object} [options] - Output formatting options
 * @param {string|string[]} [options.fields] - Column projection list
 * @param {boolean} [options.full=false] - Display complete rows without truncation
 * @param {string} [options.dimension] - Focus dimension ("all"|"instance"|"sql_id"|"event"|"wait_class"|"module"|"action")
 * @param {boolean} [options.ascii=false] - Force ASCII output
 * @returns {string} TOON formatted output
 */
export function formatAshVizToon(result, options = {}) {
  if (!result || !result.summary) {
    return "ash_viz_summary:\n  total_samples: 0\n  status: no_data\n";
  }

  const reqFields = options.fields;
  const full = Boolean(options.full);
  const ascii = Boolean(options.ascii);
  const targetDim = options.dimension ? options.dimension.toLowerCase() : "all";
  const limit = full ? 1000 : PREVIEW_LIMIT;

  let out = "";

  // 1. Summary Block
  const sum = result.summary;
  const summaryObj = {
    time_window_minutes: sum.window_minutes,
    bucket_seconds: sum.bucket_sec,
    total_ash_samples: sum.total_samples,
    avg_active_sessions_aas: sum.aas,
    peak_active_sessions_aas: sum.peak_aas,
    dominant_wait_class: sum.dominant_wait_class,
    dominant_event: sum.dominant_event,
    cluster_sparkline: sum.cluster_sparkline
  };

  out += formatToonObject("ash_viz_summary", summaryObj, reqFields);
  out += "\n";

  // 2. Instance Activity Table & Heatmap
  if (targetDim === "all" || targetDim === "instance" || targetDim === "inst_id") {
    const instRows = result.by_instance.slice(0, limit);
    out += formatToonArray(
      "ash_instance_activity",
      ["inst_id", "aas", "pct_total", "distribution_bar", "sparkline", "top_event"],
      instRows,
      result.by_instance.length,
      reqFields
    );
    out += "\n";

    // Instance Timeline Heatmap Matrix
    if (result.by_instance.length > 0) {
      const heatmapRows = result.by_instance.map(i => ({
        inst_id: i.inst_id,
        timeline: `[${i.timeline_series.map(v => getHeatmapChar(v, DEFAULT_CPU_COUNT, ascii)).join("")}]`,
        peak_aas: (i.timeline_series || []).reduce((max, v) => (v > max ? v : max), 0),
        dominant_wait: i.top_event
      }));

      out += formatToonArray(
        "ash_instance_heatmap",
        ["inst_id", "timeline", "peak_aas", "dominant_wait"],
        heatmapRows.slice(0, limit),
        heatmapRows.length,
        reqFields
      );
      out += "\n";
    }
  }

  // 3. Top SQL Table
  if (targetDim === "all" || targetDim === "sql" || targetDim === "sql_id") {
    const sqlRows = result.by_sql_id.slice(0, limit);
    out += formatToonArray(
      "ash_top_sql",
      ["sql_id", "sql_opname", "aas", "pct_total", "distribution_bar", "sparkline", "dominant_wait", "top_node"],
      sqlRows,
      result.by_sql_id.length,
      reqFields
    );
    out += "\n";
  }

  // 4. Wait Events Table
  if (targetDim === "all" || targetDim === "event" || targetDim === "events") {
    const evRows = result.by_event.slice(0, limit);
    out += formatToonArray(
      "ash_wait_events",
      ["event", "wait_class", "aas", "pct_total", "distribution_bar", "avg_latency_us"],
      evRows,
      result.by_event.length,
      reqFields
    );
    out += "\n";
  }

  // 5. Wait Classes Table
  if (targetDim === "all" || targetDim === "wait_class" || targetDim === "waits") {
    const wcRows = result.by_wait_class.slice(0, limit);
    out += formatToonArray(
      "ash_wait_classes",
      ["wait_class", "aas", "pct_total", "distribution_bar", "sparkline"],
      wcRows,
      result.by_wait_class.length,
      reqFields
    );
    out += "\n";
  }

  // 6. Application Modules & Actions Table
  if (targetDim === "all" || targetDim === "module" || targetDim === "modules") {
    const modRows = result.by_module.slice(0, limit);
    out += formatToonArray(
      "ash_modules",
      ["module", "aas", "pct_total", "distribution_bar", "top_action"],
      modRows,
      result.by_module.length,
      reqFields
    );
    out += "\n";
  }

  if (targetDim === "all" || targetDim === "action" || targetDim === "actions") {
    const actRows = result.by_action.slice(0, limit);
    out += formatToonArray(
      "ash_actions",
      ["action", "module", "aas", "pct_total", "distribution_bar"],
      actRows,
      result.by_action.length,
      reqFields
    );
    out += "\n";
  }

  // 7. Object Contention Table (if any)
  if ((targetDim === "all" || targetDim === "object" || targetDim === "objects") && result.by_object?.length > 0) {
    const objRows = result.by_object.slice(0, limit);
    out += formatToonArray(
      "ash_contended_objects",
      ["object_id", "object_name", "object_type", "pct_total", "distribution_bar", "top_event"],
      objRows,
      result.by_object.length,
      reqFields
    );
    out += "\n";
  }

  // Help & Diagnostic Guidance Hints
  out += "help[1]:\n";
  if (sum.dominant_wait_class === "User I/O") {
    out += "  Run `oracle-exadata-axi smartscan` to inspect Exadata Cell offload efficiency\n";
  } else if (sum.dominant_wait_class === "Cluster") {
    out += "  Run `oracle-exadata-axi cache-fusion` to diagnose RAC interconnect block contention\n";
  } else if (sum.dominant_wait_class === "Commit") {
    out += "  Run `oracle-exadata-axi classify --workload billing` to inspect redo log write and commit latency\n";
  } else {
    out += "  Run `oracle-exadata-axi top-sql` to inspect execution plans and CPU consumption\n";
  }

  return out;
}
