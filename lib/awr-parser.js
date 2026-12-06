/**
 * Oracle Exadata 19c RAC AWR Report Decomposer & Parser
 * Supports:
 * - Oracle 19c/23ai raw Text AWR reports via Columnar Offset State Machine
 * - Oracle 19c/23ai raw HTML AWR reports via Streaming Zero-Dependency HTML Table Extractor
 * - DB Time Breakdown, Load Profile, Foreground Wait Events, RAC Cache Fusion, and Exadata Smart Scan metrics
 * - Historical AWR delta SQL generator for DBA_HIST_SNAPSHOT, DBA_HIST_SYSSTAT, DBA_HIST_SYSTEM_EVENT
 * - TOON (Token-Oriented Object Notation) structured serialization
 *
 * Zero external runtime dependencies (pure Node.js built-ins).
 */

import { formatToonArray, formatToonObject, truncateWithHint } from "./toon.js";
import { generateAwrSql } from "./awr-sql.js";
export { generateAwrSql };

/**
 * Data model representing parsed AWR metrics.
 */
export class AwrReportData {
  constructor() {
    this.meta = {
      db_name: "",
      dbid: "",
      instance_name: "",
      instances: 1,
      release: "",
      rac: "NO",
      host_name: "",
      platform: "",
      cpus: 0,
      cores: 0,
      sockets: 0,
      memory_gb: 0,
      begin_snap: 0,
      end_snap: 0,
      snap_begin: "",
      snap_end: "",
      elapsed_min: 0,
      db_time_min: 0,
      aas: 0,
      sessions: 0,
      cursors_per_session: 0
    };
    this.load_profile = {
      db_time_per_s: 0,
      db_cpu_per_s: 0,
      redo_mb_per_s: 0,
      logical_reads_per_s: 0,
      block_changes_per_s: 0,
      physical_reads_per_s: 0,
      physical_writes_per_s: 0,
      user_calls_per_s: 0,
      parses_per_s: 0,
      hard_parses_per_s: 0,
      execs_per_s: 0,
      rollbacks_per_s: 0,
      commits_per_s: 0,
      transactions_per_s: 0
    };
    this.db_time_breakdown = {
      elapsed_min: 0,
      db_time_min: 0,
      db_time_s: 0,
      db_cpu_s: 0,
      db_cpu_ratio_pct: 0,
      wait_time_s: 0,
      wait_time_ratio_pct: 0,
      aas: 0,
      host_cpu_user_pct: 0,
      host_cpu_sys_pct: 0,
      host_cpu_wio_pct: 0,
      host_cpu_idle_pct: 0,
      inst_cpu_pct: 0
    };
    this.top_wait_events = [];
    this.cache_fusion = {
      cr_blocks_recv_per_s: 0,
      curr_blocks_recv_per_s: 0,
      cr_blocks_served_per_s: 0,
      curr_blocks_served_per_s: 0,
      avg_cr_recv_ms: 0,
      avg_curr_recv_ms: 0,
      gc_blocks_lost: 0,
      gc_lost_pct: 0,
      interconnect_traffic_mb_per_s: 0,
      gc_buffer_busy_waits: 0,
      gc_buffer_busy_avg_ms: 0
    };
    this.smartscan_offload = {
      cell_physical_io_gb: 0,
      eligible_gb: 0,
      returned_gb: 0,
      offload_savings_pct: 0,
      reverse_offload_gb: 0,
      si_saved_gb: 0,
      si_savings_pct: 0,
      columnar_saved_gb: 0,
      flash_cache_hit_pct: 0,
      smart_flash_log_sync_ms: 0,
      passthrough_gb: 0
    };
    this.top_sql = [];
  }
}

/**
 * Checks if raw input is HTML formatted.
 * @param {string} content
 * @returns {boolean}
 */
export function isHtml(content) {
  if (!content || typeof content !== "string") return false;
  const sample = content.slice(0, 4000).toLowerCase();
  return (
    sample.includes("<html") ||
    sample.includes("<!doctype") ||
    sample.includes("<table") ||
    sample.includes("<head") ||
    sample.includes("<body") ||
    sample.includes("<tr") ||
    sample.includes("<td")
  );
}

/**
 * Clean HTML entity characters and strip tags.
 * @param {string} html
 * @returns {string}
 */
export function cleanHtmlText(html) {
  if (!html) return "";
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Helper to parse numbers with commas and optional units.
 * @param {any} val
 * @param {number} [def=0]
 * @returns {number}
 */
function parseNum(val, def = 0) {
  if (val === null || val === undefined || val === "") return def;
  if (typeof val === "number") return Number.isFinite(val) ? val : def;
  const str = String(val).trim().replace(/,/g, "");
  const num = parseFloat(str);
  return Number.isFinite(num) ? num : def;
}

/**
 * Helper to round to 1 decimal place with EPSILON guard.
 * @param {number} val
 * @returns {number}
 */
function round1(val) {
  return Math.round((val + Number.EPSILON) * 10) / 10;
}

/**
 * Helper to round to 2 decimal places with EPSILON guard.
 * @param {number} val
 * @returns {number}
 */
function round2(val) {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * Converts size strings (GB, MB, TB, KB, B) to Gigabytes (GB).
 * @param {string|number} val
 * @param {string} [unitStr=""]
 * @returns {number}
 */
function toGigabytes(val, unitStr = "") {
  let num = typeof val === "number" ? val : parseFloat(String(val).replace(/,/g, ""));
  if (!Number.isFinite(num)) return 0;
  const u = (unitStr || "").toUpperCase().trim();
  if (u.includes("TB") || u === "T") return num * 1024;
  if (u.includes("GB") || u === "G") return num;
  if (u.includes("MB") || u === "M") return num / 1024;
  if (u.includes("KB") || u === "K") return num / (1024 * 1024);
  if (u.includes("B") && !u.includes("GB") && !u.includes("MB") && !u.includes("TB")) return num / (1024 * 1024 * 1024);
  return num;
}

/**
 * Converts latency strings with units (ms, us, s) to milliseconds (ms).
 * @param {string|number} val
 * @returns {number}
 */
function toMilliseconds(val) {
  if (val === null || val === undefined || val === "") return 0;
  if (typeof val === "number") return val;
  const str = String(val).trim().toLowerCase();
  const num = parseFloat(str.replace(/,/g, ""));
  if (!Number.isFinite(num)) return 0;
  if (str.endsWith("us") || str.endsWith("µs")) return round2(num / 1000);
  if (str.endsWith("s") && !str.endsWith("ms") && !str.endsWith("us")) return round2(num * 1000);
  return round2(num);
}

/**
 * Parses raw text AWR report using a columnar offset state machine.
 * @param {string} content - Raw AWR text content
 * @param {object} [options={}]
 * @returns {AwrReportData}
 */
export function parseAwrText(content, options = {}) {
  const data = new AwrReportData();
  if (!content || typeof content !== "string") return data;

  const lines = content.split(/\r?\n/);
  const totalLines = lines.length;

  for (let i = 0; i < totalLines; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Snapshot Header (supports both non-CDB and 19c CDB/RAC headers)
    if (trimmed.startsWith("DB Name") && trimmed.includes("DB Id")) {
      let nextIdx = i + 1;
      while (nextIdx < totalLines && (lines[nextIdx].trim().startsWith("-") || lines[nextIdx].trim().startsWith("="))) {
        nextIdx++;
      }
      if (nextIdx < totalLines) {
        const headerTokens = lines[nextIdx].trim().split(/\s+/);
        if (headerTokens.length >= 4) {
          data.meta.db_name = headerTokens[0];
          data.meta.dbid = headerTokens[1];
          const relIdx = headerTokens.findIndex(t => /^\d+\.\d+\.\d+\.\d+(?:\.\d+)?$/.test(t));
          if (relIdx !== -1) {
            data.meta.release = headerTokens[relIdx];
            if (relIdx + 1 < headerTokens.length && /^(YES|NO)$/i.test(headerTokens[relIdx + 1])) {
              data.meta.rac = headerTokens[relIdx + 1].toUpperCase();
            }
          } else {
            data.meta.release = headerTokens[headerTokens.length - 2] || "";
            data.meta.rac = headerTokens[headerTokens.length - 1] || "NO";
          }
          if (trimmed.includes("Instance") && headerTokens.length >= 6) {
            data.meta.instance_name = headerTokens[2];
          }
        }
      }
    }

    // Separate Instance table in 19c CDB AWR reports
    if (!data.meta.instance_name && trimmed.startsWith("Instance") && trimmed.includes("Inst Num")) {
      let nextIdx = i + 1;
      while (nextIdx < totalLines && (lines[nextIdx].trim().startsWith("-") || lines[nextIdx].trim().startsWith("="))) {
        nextIdx++;
      }
      if (nextIdx < totalLines) {
        const instTokens = lines[nextIdx].trim().split(/\s+/);
        if (instTokens.length >= 2) {
          data.meta.instance_name = instTokens[0];
        }
      }
    }

    // Host Name & Platform
    if (trimmed.startsWith("Host Name") && trimmed.includes("Platform") && trimmed.includes("CPUs")) {
      let nextIdx = i + 1;
      while (nextIdx < totalLines && (lines[nextIdx].trim().startsWith("-") || lines[nextIdx].trim().startsWith("="))) {
        nextIdx++;
      }
      if (nextIdx < totalLines) {
        const hostLine = lines[nextIdx].trim();
        const m = hostLine.match(/^(\S+)\s+(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d,\.]+)/);
        if (m) {
          data.meta.host_name = m[1];
          data.meta.platform = m[2].trim();
          data.meta.cpus = parseNum(m[3]);
          data.meta.cores = parseNum(m[4]);
          data.meta.sockets = parseNum(m[5]);
          data.meta.memory_gb = parseNum(m[6]);
        }
      }
    }

    // Begin Snap & End Snap
    if (trimmed.startsWith("Begin Snap:")) {
      const m = trimmed.match(/Begin Snap:\s+(\d+)\s+([0-9a-zA-Z\-:\s]+?)(?:\s+(\d+)\s+([\d\.]+))?$/);
      if (m) {
        data.meta.begin_snap = parseNum(m[1]);
        data.meta.snap_begin = m[2].trim();
        if (m[3]) data.meta.sessions = parseNum(m[3]);
        if (m[4]) data.meta.cursors_per_session = parseNum(m[4]);
      }
    }
    if (trimmed.startsWith("End Snap:")) {
      const m = trimmed.match(/End Snap:\s+(\d+)\s+([0-9a-zA-Z\-:\s]+?)(?:\s+(\d+)\s+([\d\.]+))?$/);
      if (m) {
        data.meta.end_snap = parseNum(m[1]);
        data.meta.snap_end = m[2].trim();
        if (m[3] && !data.meta.sessions) data.meta.sessions = parseNum(m[3]);
      }
    }
    if (trimmed.startsWith("Elapsed:")) {
      const m = trimmed.match(/Elapsed:\s+([\d,\.]+)\s*\(mins\)/i);
      if (m) {
        data.meta.elapsed_min = parseNum(m[1]);
        data.db_time_breakdown.elapsed_min = data.meta.elapsed_min;
      }
    }
    if (trimmed.startsWith("DB Time:")) {
      const m = trimmed.match(/DB Time:\s+([\d,\.]+)\s*\(mins\)/i);
      if (m) {
        data.meta.db_time_min = parseNum(m[1]);
        data.db_time_breakdown.db_time_min = data.meta.db_time_min;
        data.db_time_breakdown.db_time_s = round1(data.meta.db_time_min * 60);
      }
    }

    // 2. Load Profile
    if ((trimmed === "Load Profile" || trimmed.startsWith("Load Profile")) && !trimmed.includes("Global Cache")) {
      let j = i + 1;
      while (j < totalLines && (lines[j].trim().startsWith("~") || lines[j].trim().startsWith("-") || lines[j].trim().startsWith("="))) {
        j++;
      }
      while (j < totalLines) {
        const lpLine = lines[j].trim();
        if (lpLine.startsWith("~~~") || lpLine.startsWith("===") || lpLine.startsWith("Top 10") || lpLine.startsWith("Top 5") || lpLine.startsWith("Instance Efficiency")) {
          break;
        }
        if (lpLine.includes("DB Time(s):")) {
          const m = lpLine.match(/DB Time\(s\):\s+([\d,\.]+)/);
          if (m) data.load_profile.db_time_per_s = parseNum(m[1]);
        } else if (lpLine.includes("DB CPU(s):")) {
          const m = lpLine.match(/DB CPU\(s\):\s+([\d,\.]+)/);
          if (m) data.load_profile.db_cpu_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Redo size (bytes):") || lpLine.includes("Redo size:")) {
          const m = lpLine.match(/Redo size[^\:]*:\s+([\d,\.]+)/);
          if (m) {
            const bytesPerS = parseNum(m[1]);
            data.load_profile.redo_mb_per_s = round1(bytesPerS / (1024 * 1024));
          }
        } else if (lpLine.includes("Logical read (blocks):") || lpLine.includes("Logical reads:")) {
          const m = lpLine.match(/Logical read[^\:]*:\s+([\d,\.]+)/);
          if (m) data.load_profile.logical_reads_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Block changes:")) {
          const m = lpLine.match(/Block changes:\s+([\d,\.]+)/);
          if (m) data.load_profile.block_changes_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Physical read (blocks):") || lpLine.includes("Physical reads:")) {
          const m = lpLine.match(/Physical read[^\:]*:\s+([\d,\.]+)/);
          if (m) data.load_profile.physical_reads_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Physical write (blocks):") || lpLine.includes("Physical writes:")) {
          const m = lpLine.match(/Physical write[^\:]*:\s+([\d,\.]+)/);
          if (m) data.load_profile.physical_writes_per_s = parseNum(m[1]);
        } else if (lpLine.includes("User calls:")) {
          const m = lpLine.match(/User calls:\s+([\d,\.]+)/);
          if (m) data.load_profile.user_calls_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Parses (SQL):") || lpLine.includes("Parses:")) {
          const m = lpLine.match(/Parses[^\:]*:\s+([\d,\.]+)/);
          if (m) data.load_profile.parses_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Hard parses (SQL):") || lpLine.includes("Hard parses:")) {
          const m = lpLine.match(/Hard parses[^\:]*:\s+([\d,\.]+)/);
          if (m) data.load_profile.hard_parses_per_s = parseNum(m[1]);
        } else if (lpLine.includes("SQL Executions:") || lpLine.includes("Executes (SQL):") || lpLine.includes("Executions:")) {
          const m = lpLine.match(/(?:SQL Executions|Executes \(SQL\)|Executions):\s+([\d,\.]+)/);
          if (m) data.load_profile.execs_per_s = parseNum(m[1]);
        } else if (lpLine.includes("Rollbacks:") || lpLine.includes("User rollbacks:")) {
          const m = lpLine.match(/(?:Rollbacks|User rollbacks):\s+([\d,\.]+)/);
          if (m) data.load_profile.rollbacks_per_s = parseNum(m[1]);
        } else if (lpLine.includes("User commits:")) {
          const m = lpLine.match(/User commits:\s+([\d,\.]+)/);
          if (m) {
            data.load_profile.commits_per_s = parseNum(m[1]);
            data._hasExplicitCommits = true;
          }
        } else if (lpLine.includes("Transactions:")) {
          const m = lpLine.match(/Transactions:\s+([\d,\.]+)/);
          if (m) data.load_profile.transactions_per_s = parseNum(m[1]);
        }
        j++;
      }
    }

    // 3. Top Foreground Wait Events
    if (
      trimmed.startsWith("Top 10 Foreground Events") ||
      trimmed.startsWith("Top 5 Foreground Events") ||
      trimmed.startsWith("Top Foreground Events") ||
      trimmed.includes("Foreground Events by Total Wait Time")
    ) {
      let j = i + 1;
      while (j < totalLines && !lines[j].trim().startsWith("---") && !lines[j].trim().startsWith("===")) {
        j++;
      }
      if (j < totalLines && lines[j].trim().startsWith("-")) {
        j++;
        while (j < totalLines && lines[j].trim() !== "" && !lines[j].trim().startsWith("~~~") && !lines[j].trim().startsWith("===") && !lines[j].trim().startsWith("Host CPU") && !lines[j].trim().startsWith("Wait Classes")) {
          const rowLine = lines[j];
          if (rowLine.trim().startsWith("-") || rowLine.trim().startsWith("~~~")) break;

          const rawTokens = rowLine.trim().split(/\s+/);
          if (rawTokens.length >= 2) {
            if (rowLine.trim().toUpperCase().startsWith("DB CPU")) {
              const nums = rowLine.match(/[\d,\.]+/g) || [];
              const timeS = nums[0] ? parseNum(nums[0]) : 0;
              const pctDb = nums[1] ? parseNum(nums[1]) : 0;
              data.top_wait_events.push({
                event: "DB CPU",
                wait_class: "DB CPU",
                waits: 0,
                total_time_s: timeS,
                avg_wait_ms: 0,
                pct_db_time: pctDb
              });
              data.db_time_breakdown.db_cpu_s = timeS;
            } else {
              let tokens = [...rawTokens];
              let waitClass = "Other";
              if (tokens.length >= 2) {
                const lastToken = tokens[tokens.length - 1];
                const secondLast = tokens[tokens.length - 2];
                if ((secondLast === "User" || secondLast === "System") && (lastToken === "I/O" || lastToken === "IO")) {
                  waitClass = `${secondLast} ${lastToken}`;
                  tokens.pop();
                  tokens.pop();
                } else if (
                  ["Cluster", "Commit", "Concurrency", "Scheduler", "Application", "Configuration", "Administrative", "Network", "Other", "Queueing", "Idle", "System I/O", "User I/O"].includes(lastToken)
                ) {
                  waitClass = tokens.pop();
                }
              }

              if (tokens.length >= 4) {
                const pctDbTime = parseNum(tokens.pop());
                const avgWaitStr = tokens.pop();
                const avgWaitMs = toMilliseconds(avgWaitStr);
                const totalTimeS = parseNum(tokens.pop());
                const waits = parseInt(String(tokens.pop()).replace(/,/g, ""), 10) || 0;
                const eventName = tokens.join(" ");

                data.top_wait_events.push({
                  event: eventName,
                  wait_class: waitClass,
                  waits,
                  total_time_s: totalTimeS,
                  avg_wait_ms: avgWaitMs,
                  pct_db_time: pctDbTime
                });
              }
            }
          }
          j++;
        }
      }
    }

    // 4. Host CPU
    if (trimmed === "Host CPU" || (trimmed.startsWith("Host CPU") && !trimmed.includes("~~~~ Host CPU"))) {
      let j = i + 1;
      while (j < totalLines && (lines[j].trim().startsWith("~") || lines[j].trim().startsWith("-") || lines[j].trim().startsWith("="))) {
        j++;
      }
      while (j < totalLines) {
        const cpuLine = lines[j].trim();
        if (cpuLine.startsWith("~~~") || cpuLine.startsWith("===") || cpuLine.startsWith("Instance CPU")) {
          break;
        }
        if (cpuLine.startsWith("-") || cpuLine.startsWith("=") || cpuLine.includes("%User") || cpuLine.includes("Load Average")) {
          j++;
          continue;
        }
        const tokens = cpuLine.split(/\s+/);
        if (tokens.length >= 4) {
          if (tokens.length >= 6) {
            data.db_time_breakdown.host_cpu_user_pct = parseNum(tokens[2]);
            data.db_time_breakdown.host_cpu_sys_pct = parseNum(tokens[3]);
            data.db_time_breakdown.host_cpu_wio_pct = parseNum(tokens[4]);
            data.db_time_breakdown.host_cpu_idle_pct = parseNum(tokens[5]);
          } else {
            data.db_time_breakdown.host_cpu_user_pct = parseNum(tokens[0]);
            data.db_time_breakdown.host_cpu_sys_pct = parseNum(tokens[1]);
            data.db_time_breakdown.host_cpu_wio_pct = parseNum(tokens[2]);
            data.db_time_breakdown.host_cpu_idle_pct = parseNum(tokens[3]);
          }
          break;
        }
        j++;
      }
    }

    // 5. Instance CPU
    if (trimmed === "Instance CPU" || trimmed.startsWith("Instance CPU")) {
      let j = i + 1;
      while (j < totalLines && (lines[j].trim().startsWith("~") || lines[j].trim().startsWith("-") || lines[j].trim().startsWith("="))) {
        j++;
      }
      while (j < totalLines) {
        const icLine = lines[j].trim();
        if (icLine.startsWith("~~~") || icLine.startsWith("===") || icLine.startsWith("Memory Statistics") || icLine.startsWith("Global Cache")) {
          break;
        }
        if (icLine.startsWith("-") || icLine.startsWith("=")) {
          j++;
          continue;
        }
        if (icLine.includes("% of Total CPU for Instance:")) {
          const m = icLine.match(/% of Total CPU for Instance:\s*([\d,\.]+)/i);
          if (m) data.db_time_breakdown.inst_cpu_pct = parseNum(m[1]);
        } else if (icLine.includes("%DB time in CPU:") || icLine.includes("% DB time in CPU:")) {
          const m = icLine.match(/% ?DB time in CPU:\s*([\d,\.]+)/i);
          if (m) data.db_time_breakdown.db_cpu_ratio_pct = parseNum(m[1]);
        }
        j++;
      }
    }

    // 6. Global Cache (Cache Fusion)
    if (trimmed.includes("Global Cache Load Profile")) {
      let j = i + 1;
      while (j < totalLines && (lines[j].trim().startsWith("~") || lines[j].trim().startsWith("-") || lines[j].trim().startsWith("="))) {
        j++;
      }
      while (j < totalLines) {
        const gcLine = lines[j].trim();
        if (gcLine.startsWith("~~~") || gcLine.startsWith("===") || gcLine.includes("Global Cache Efficiency")) {
          break;
        }
        if (gcLine.includes("Global Cache (CR) blocks received:")) {
          const m = gcLine.match(/received:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.cr_blocks_recv_per_s = parseNum(m[1]);
        } else if (gcLine.includes("Global Cache (Current) blocks received:")) {
          const m = gcLine.match(/received:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.curr_blocks_recv_per_s = parseNum(m[1]);
        } else if (gcLine.includes("Global Cache (CR) blocks served:")) {
          const m = gcLine.match(/served:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.cr_blocks_served_per_s = parseNum(m[1]);
        } else if (gcLine.includes("Global Cache (Current) blocks served:")) {
          const m = gcLine.match(/served:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.curr_blocks_served_per_s = parseNum(m[1]);
        } else if (gcLine.includes("GCS/GES blocks lost:")) {
          const m = gcLine.match(/lost:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.gc_blocks_lost = parseNum(m[1]);
        } else if (gcLine.includes("Cluster Interconnect traffic (MB):") || gcLine.includes("Cluster Interconnect traffic:")) {
          const m = gcLine.match(/traffic[^\:]*:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.interconnect_traffic_mb_per_s = parseNum(m[1]);
        }
        j++;
      }
    }

    if (trimmed.includes("Global Cache Efficiency Indicators") || trimmed.includes("Global Cache and Enqueue Services") || (trimmed.includes("Global Cache Efficiency") && !trimmed.includes("Profile"))) {
      let j = i + 1;
      while (j < totalLines && (lines[j].trim().startsWith("~") || lines[j].trim().startsWith("-") || lines[j].trim().startsWith("="))) {
        j++;
      }
      while (j < totalLines) {
        const geLine = lines[j].trim();
        if (geLine.startsWith("~~~") || geLine.startsWith("===") || geLine.startsWith("Exadata")) {
          break;
        }
        if (/Avg (?:global cache )?cr block receive time/i.test(geLine)) {
          const m = geLine.match(/time[^\:]*:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.avg_cr_recv_ms = parseNum(m[1]);
        } else if (/Avg (?:global cache )?current block receive time/i.test(geLine)) {
          const m = geLine.match(/time[^\:]*:\s*([\d,\.]+)/i);
          if (m) data.cache_fusion.avg_curr_recv_ms = parseNum(m[1]);
        }
        j++;
      }
    }

    // 7. Exadata Storage Server Summary
    if (
      trimmed.includes("Exadata Storage Server Summary") ||
      trimmed.includes("Exadata Smart Scan Efficiency") ||
      trimmed.includes("Exadata Statistics")
    ) {
      let j = i + 1;
      while (j < totalLines && (lines[j].trim().startsWith("~") || lines[j].trim().startsWith("-") || lines[j].trim().startsWith("="))) {
        j++;
      }
      while (j < totalLines) {
        const exLine = lines[j].trim();
        if (exLine.startsWith("~~~") || exLine.startsWith("===") || exLine.startsWith("SQL ordered by")) {
          break;
        }
        if (exLine.includes("Cell Physical IO bytes eligible for smart IO:") || exLine.includes("eligible for predicate offload:")) {
          const m = exLine.match(/:\s*([\d,\.]+)\s*([A-Za-z]+)?/);
          if (m) data.smartscan_offload.eligible_gb = toGigabytes(m[1], m[2]);
        } else if (exLine.includes("Cell Physical IO interconnect bytes returned by smart scan:") || exLine.includes("returned by smart scan:")) {
          const m = exLine.match(/:\s*([\d,\.]+)\s*([A-Za-z]+)?/);
          if (m) data.smartscan_offload.returned_gb = toGigabytes(m[1], m[2]);
        } else if (exLine.includes("sent directly to DB node to balance CPU") || exLine.toLowerCase().includes("reverse offload:")) {
          const m = exLine.match(/:\s*([\d,\.]+)\s*([A-Za-z]+)?/);
          if (m) data.smartscan_offload.reverse_offload_gb = toGigabytes(m[1], m[2]);
        } else if (exLine.includes("Cell Physical IO bytes saved by storage index:") || exLine.includes("saved by storage index:")) {
          const m = exLine.match(/:\s*([\d,\.]+)\s*([A-Za-z]+)?/);
          if (m) data.smartscan_offload.si_saved_gb = toGigabytes(m[1], m[2]);
        } else if (exLine.includes("saved by columnar cache:")) {
          const m = exLine.match(/:\s*([\d,\.]+)\s*([A-Za-z]+)?/);
          if (m) data.smartscan_offload.columnar_saved_gb = toGigabytes(m[1], m[2]);
        } else if (exLine.includes("Cell Physical IO bytes:") || exLine.includes("Cell physical IO bytes:")) {
          const m = exLine.match(/:\s*([\d,\.]+)\s*([A-Za-z]+)?/);
          if (m) data.smartscan_offload.cell_physical_io_gb = toGigabytes(m[1], m[2]);
        } else if (exLine.includes("Cell Flash Cache read hits %:") || exLine.includes("Flash Cache read hits:")) {
          const m = exLine.match(/:\s*([\d,\.]+)/);
          if (m) data.smartscan_offload.flash_cache_hit_pct = parseNum(m[1]);
        } else if (exLine.includes("Cell Smart Flash Log sync wait (ms):") || exLine.includes("Smart Flash Log sync wait:")) {
          const m = exLine.match(/:\s*([\d,\.]+)/);
          if (m) data.smartscan_offload.smart_flash_log_sync_ms = parseNum(m[1]);
        }
        j++;
      }
    }

    // 7b. Real Oracle 19c Instance Activity Stats (fallback when summary blocks are absent)
    if (trimmed === "Instance Activity Stats" || trimmed.startsWith("Instance Activity Stats ")) {
      let j = i + 1;
      while (j < totalLines && !lines[j].trim().startsWith("---") && !lines[j].trim().startsWith("===")) {
        j++;
      }
      if (j < totalLines && lines[j].trim().startsWith("-")) {
        j++;
        let flashHits = 0;
        let physReadReqs = 0;
        let physReadTotalGb = 0;
        let gcCrRecv = 0;
        let gcCrTimeCs = 0;
        let gcCurrRecv = 0;
        let gcCurrTimeCs = 0;
        while (j < totalLines && !lines[j].trim().startsWith("~~~") && !lines[j].trim().startsWith("===")) {
          const statLine = lines[j].trim();
          if (statLine && !statLine.startsWith("-")) {
            const m = statLine.match(/^(.+?)\s+([\d,]+)\s+([\d,\.]+)\s+([\d,\.]+)$/);
            if (m) {
              const statName = m[1].trim().toLowerCase();
              const totalVal = parseNum(m[2]);
              const perSecVal = parseNum(m[3]);
              if (statName === "cell physical io bytes eligible for predicate offload" && data.smartscan_offload.eligible_gb === 0) {
                data.smartscan_offload.eligible_gb = round2(totalVal / 1073741824);
              } else if (statName === "cell physical io interconnect bytes returned by smart scan" && data.smartscan_offload.returned_gb === 0) {
                data.smartscan_offload.returned_gb = round2(totalVal / 1073741824);
              } else if ((statName === "cell physical io bytes sent directly to db node to balance cpu" || statName === "cell physical io bytes sent directly to db node to balance cpu usage") && data.smartscan_offload.reverse_offload_gb === 0) {
                data.smartscan_offload.reverse_offload_gb = round2(totalVal / 1073741824);
              } else if (statName === "cell physical io bytes saved by storage index" && data.smartscan_offload.si_saved_gb === 0) {
                data.smartscan_offload.si_saved_gb = round2(totalVal / 1073741824);
              } else if (statName === "cell physical io bytes saved by columnar cache" && data.smartscan_offload.columnar_saved_gb === 0) {
                data.smartscan_offload.columnar_saved_gb = round2(totalVal / 1073741824);
              } else if (statName === "physical read total bytes") {
                physReadTotalGb = round2(totalVal / 1073741824);
              } else if (statName === "cell physical io interconnect bytes" && data.smartscan_offload.cell_physical_io_gb === 0) {
                data.smartscan_offload.cell_physical_io_gb = round2(totalVal / 1073741824);
              } else if (statName === "cell io uncompressed bytes") {
                data._uncompressed_gb = round2(totalVal / 1073741824);
              } else if (statName === "cell flash cache read hits") {
                flashHits = totalVal;
              } else if (statName === "physical read total io requests") {
                physReadReqs = totalVal;
              } else if (statName === "gc cr blocks received") {
                gcCrRecv = totalVal;
                if (data.cache_fusion.cr_blocks_recv_per_s === 0) data.cache_fusion.cr_blocks_recv_per_s = perSecVal;
              } else if (statName === "gc cr block receive time") {
                gcCrTimeCs = totalVal;
              } else if (statName === "gc current blocks received") {
                gcCurrRecv = totalVal;
                if (data.cache_fusion.curr_blocks_recv_per_s === 0) data.cache_fusion.curr_blocks_recv_per_s = perSecVal;
              } else if (statName === "gc current block receive time") {
                gcCurrTimeCs = totalVal;
              } else if (statName === "gc blocks lost" && data.cache_fusion.gc_blocks_lost === 0) {
                data.cache_fusion.gc_blocks_lost = totalVal;
                data._gc_lost_is_total = true;
              }
            }
          }
          j++;
        }
        if (physReadTotalGb > 0) {
          data.smartscan_offload.cell_physical_io_gb = physReadTotalGb;
        }
        if (data.smartscan_offload.flash_cache_hit_pct === 0 && physReadReqs > 0 && flashHits > 0) {
          data.smartscan_offload.flash_cache_hit_pct = round1((flashHits / physReadReqs) * 100);
        }
        if (data.cache_fusion.avg_cr_recv_ms === 0 && gcCrRecv > 0 && gcCrTimeCs > 0) {
          data.cache_fusion.avg_cr_recv_ms = round2((10 * gcCrTimeCs) / gcCrRecv);
        }
        if (data.cache_fusion.avg_curr_recv_ms === 0 && gcCurrRecv > 0 && gcCurrTimeCs > 0) {
          data.cache_fusion.avg_curr_recv_ms = round2((10 * gcCurrTimeCs) / gcCurrRecv);
        }
        if (gcCrRecv + gcCurrRecv > 0) {
          data._gc_recv_total = gcCrRecv + gcCurrRecv;
        }
      }
    }

    // 8. SQL Ordered by Elapsed Time
    if (trimmed.startsWith("SQL ordered by Elapsed Time") || trimmed.includes("~~~~ SQL ordered by Elapsed Time")) {
      let j = i + 1;
      while (j < totalLines && !lines[j].trim().startsWith("---")) {
        j++;
      }
      if (j < totalLines && lines[j].trim().startsWith("-")) {
        j++;
        while (j < totalLines && lines[j].trim() !== "" && !lines[j].trim().startsWith("~~~") && !lines[j].trim().startsWith("SQL ordered by CPU")) {
          const sqlRow = lines[j].trim();
          if (sqlRow.startsWith("-")) break;
          const tokens = sqlRow.split(/\s+/);
          const sqlIdIdx = tokens.findIndex(t => /^[a-z0-9]{12,13}$/.test(t) && /[a-z]/.test(t) && /\d/.test(t));
          if (sqlIdIdx >= 4) {
            const elapsedSec = parseNum(tokens[0]);
            const execs = parseNum(tokens[1]);
            const msPerExec = execs > 0 && sqlIdIdx >= 6 ? parseNum(tokens[2]) * 1000 : (execs > 0 ? round2((elapsedSec / execs) * 1000) : 0);
            const pctDbTime = sqlIdIdx >= 6 ? parseNum(tokens[3]) : parseNum(tokens[2]);
            const sqlId = tokens[sqlIdIdx];
            const sqlModule = tokens.slice(sqlIdIdx + 1).join(" ");
            data.top_sql.push({
              sql_id: sqlId,
              elapsed_sec: elapsedSec,
              cpu_sec: 0,
              execs,
              ms_per_exec: round2(msPerExec),
              pct_db_time: pctDbTime,
              sql_text: sqlModule
            });
          }
          j++;
        }
      }
    }
  }

  calculateDerivedMetrics(data);
  return data;
}

/**
 * Extracts and parses tables from raw HTML.
 * @param {string} html
 * @returns {Array<{ heading: string, headers: string[], rows: string[][] }>}
 */
function extractHtmlTables(html) {
  const tables = [];
  const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
  let tableMatch;

  while ((tableMatch = tableRegex.exec(html)) !== null) {
    const tableIndex = tableMatch.index;
    const tableBody = tableMatch[1];

    // Find preceding heading (up to 400 chars before table)
    const precedingSlice = html.slice(Math.max(0, tableIndex - 400), tableIndex);
    const headingMatch = precedingSlice.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi);
    const heading = headingMatch ? cleanHtmlText(headingMatch[headingMatch.length - 1]) : "";

    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch;
    const headers = [];
    const rows = [];

    while ((rowMatch = rowRegex.exec(tableBody)) !== null) {
      const rowContent = rowMatch[1];
      const cellRegex = /<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi;
      let cellMatch;
      const cellTexts = [];
      let isHeaderRow = false;

      while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
        if (cellMatch[1].toLowerCase() === "th") {
          isHeaderRow = true;
        }
        cellTexts.push(cleanHtmlText(cellMatch[2]));
      }

      if (cellTexts.length > 0) {
        if (isHeaderRow || headers.length === 0) {
          headers.push(...cellTexts);
        } else {
          rows.push(cellTexts);
        }
      }
    }

    if (rows.length > 0 || headers.length > 0) {
      tables.push({ heading, headers, rows });
    }
  }
  return tables;
}

/**
 * Parses raw HTML AWR report using streaming zero-dependency table extractor.
 * @param {string} content - Raw AWR HTML content
 * @param {object} [options={}]
 * @returns {AwrReportData}
 */
export function parseAwrHtml(content, options = {}) {
  const data = new AwrReportData();
  if (!content || typeof content !== "string") return data;

  const tables = extractHtmlTables(content);

  for (const tbl of tables) {
    const headerStr = `${tbl.heading} ${tbl.headers.join(" ")}`.toLowerCase();
    const rowsFirstCells = tbl.rows.map(r => (r[0] || "").toLowerCase()).join(" ");

    // 1. Snapshot Summary Table (supports both non-CDB and 19c CDB/RAC headers)
    if (headerStr.includes("db name") && headerStr.includes("db id")) {
      for (const row of tbl.rows) {
        if (row.length >= 4) {
          data.meta.db_name = row[0];
          data.meta.dbid = row[1];
          if (headerStr.includes("instance") && row.length >= 6) {
            data.meta.instance_name = row[2];
          }
          const relIdx = row.findIndex(cell => /^\d+\.\d+\.\d+\.\d+(?:\.\d+)?$/.test(String(cell).trim()));
          if (relIdx !== -1) {
            data.meta.release = row[relIdx].trim();
            if (relIdx + 1 < row.length && /^(YES|NO)$/i.test(String(row[relIdx + 1]).trim())) {
              data.meta.rac = String(row[relIdx + 1]).trim().toUpperCase();
            }
          } else {
            data.meta.release = row[row.length - 2] || "";
            data.meta.rac = row[row.length - 1] || "NO";
          }
        }
      }
    }

    if (!data.meta.instance_name && headerStr.includes("instance") && headerStr.includes("inst num")) {
      for (const row of tbl.rows) {
        if (row.length >= 2 && row[0]) {
          data.meta.instance_name = row[0];
          break;
        }
      }
    }

    // Host Table
    if (headerStr.includes("host name") && headerStr.includes("cpus")) {
      for (const row of tbl.rows) {
        if (row.length >= 5) {
          data.meta.host_name = row[0];
          data.meta.platform = row[1];
          data.meta.cpus = parseNum(row[2]);
          data.meta.cores = parseNum(row[3]);
          data.meta.sockets = parseNum(row[4]);
          if (row[5]) data.meta.memory_gb = parseNum(row[5]);
        }
      }
    }

    // Snap Intervals Table
    if (headerStr.includes("snap id") && headerStr.includes("snap time")) {
      for (const row of tbl.rows) {
        const rowStr = row.join(" ");
        if (rowStr.toLowerCase().includes("begin snap")) {
          const numMatch = rowStr.match(/begin snap:?\s*(\d+)/i);
          data.meta.begin_snap = numMatch ? parseNum(numMatch[1]) : parseNum(row[0]);
          data.meta.snap_begin = row[1] || "";
          if (row[2]) data.meta.sessions = parseNum(row[2]);
        } else if (rowStr.toLowerCase().includes("end snap")) {
          const numMatch = rowStr.match(/end snap:?\s*(\d+)/i);
          data.meta.end_snap = numMatch ? parseNum(numMatch[1]) : parseNum(row[0]);
          data.meta.snap_end = row[1] || "";
          if (row[2] && !data.meta.sessions) data.meta.sessions = parseNum(row[2]);
        } else if (rowStr.toLowerCase().includes("elapsed")) {
          data.meta.elapsed_min = parseNum(row[1] || row[0]);
          data.db_time_breakdown.elapsed_min = data.meta.elapsed_min;
        } else if (rowStr.toLowerCase().includes("db time")) {
          data.meta.db_time_min = parseNum(row[1] || row[0]);
          data.db_time_breakdown.db_time_min = data.meta.db_time_min;
          data.db_time_breakdown.db_time_s = round1(data.meta.db_time_min * 60);
        }
      }
    }

    // 2. Load Profile Table
    if (headerStr.includes("load profile") || (headerStr.includes("per second") && (rowsFirstCells.includes("db time") || rowsFirstCells.includes("logical read")))) {
      for (const row of tbl.rows) {
        if (row.length >= 2) {
          const name = row[0].toLowerCase();
          const perSec = parseNum(row[1]);
          if (name.includes("db time(s)")) data.load_profile.db_time_per_s = perSec;
          else if (name.includes("db cpu(s)")) data.load_profile.db_cpu_per_s = perSec;
          else if (name.includes("redo size")) data.load_profile.redo_mb_per_s = round1(perSec / (1024 * 1024));
          else if (name.includes("logical read")) data.load_profile.logical_reads_per_s = perSec;
          else if (name.includes("block changes")) data.load_profile.block_changes_per_s = perSec;
          else if (name.includes("physical read")) data.load_profile.physical_reads_per_s = perSec;
          else if (name.includes("physical write")) data.load_profile.physical_writes_per_s = perSec;
          else if (name.includes("user calls")) data.load_profile.user_calls_per_s = perSec;
          else if (name.includes("hard parses")) data.load_profile.hard_parses_per_s = perSec;
          else if (name.includes("parses")) data.load_profile.parses_per_s = perSec;
          else if (name.includes("executions") || name.includes("executes")) data.load_profile.execs_per_s = perSec;
          else if (name.includes("rollbacks")) data.load_profile.rollbacks_per_s = perSec;
          else if (name.includes("user commits")) {
            data.load_profile.commits_per_s = perSec;
            data._hasExplicitCommits = true;
          } else if (name.includes("transactions")) {
            data.load_profile.transactions_per_s = perSec;
          }
        }
      }
    }

    // 3. Top Foreground Wait Events Table (ignore Background/Histogram tables)
    if (
      data.top_wait_events.length === 0 &&
      !headerStr.includes("background") &&
      !headerStr.includes("histogram") &&
      (
        headerStr.includes("top 10 foreground") ||
        headerStr.includes("top foreground") ||
        (headerStr.includes("event") && (headerStr.includes("wait class") || headerStr.includes("total wait") || headerStr.includes("% db time") || headerStr.includes("avg wait")))
      )
    ) {
      for (const row of tbl.rows) {
        if (row.length >= 3) {
          const eventName = row[0];
          if (eventName.toLowerCase().startsWith("db cpu")) {
            const timeS = parseNum(row[1] || row[2]);
            const pctDb = parseNum(row[row.length - 2] || row[row.length - 1]);
            data.top_wait_events.push({
              event: "DB CPU",
              wait_class: "DB CPU",
              waits: 0,
              total_time_s: timeS,
              avg_wait_ms: 0,
              pct_db_time: pctDb
            });
            data.db_time_breakdown.db_cpu_s = timeS;
          } else if (row.length >= 5) {
            const waits = parseInt(String(row[1]).replace(/,/g, ""), 10) || 0;
            const totalTimeS = parseNum(row[2]);
            const avgWaitMs = toMilliseconds(row[3]);
            const pctDbTime = parseNum(row[4]);
            const waitClass = row[5] || "Other";

            data.top_wait_events.push({
              event: eventName,
              wait_class: waitClass,
              waits,
              total_time_s: totalTimeS,
              avg_wait_ms: avgWaitMs,
              pct_db_time: pctDbTime
            });
          }
        }
      }
    }

    // 4. Host CPU Table
    if (headerStr.includes("%user") && headerStr.includes("%system") && headerStr.includes("%idle")) {
      for (const row of tbl.rows) {
        if (row.length >= 4) {
          if (row.length >= 6) {
            data.db_time_breakdown.host_cpu_user_pct = parseNum(row[2]);
            data.db_time_breakdown.host_cpu_sys_pct = parseNum(row[3]);
            data.db_time_breakdown.host_cpu_wio_pct = parseNum(row[4]);
            data.db_time_breakdown.host_cpu_idle_pct = parseNum(row[5]);
          } else {
            data.db_time_breakdown.host_cpu_user_pct = parseNum(row[0]);
            data.db_time_breakdown.host_cpu_sys_pct = parseNum(row[1]);
            data.db_time_breakdown.host_cpu_wio_pct = parseNum(row[2]);
            data.db_time_breakdown.host_cpu_idle_pct = parseNum(row[3]);
          }
        }
      }
    }

    // 5. Global Cache Table
    if (headerStr.includes("global cache") || rowsFirstCells.includes("global cache") || rowsFirstCells.includes("gcs/ges blocks lost")) {
      for (const row of tbl.rows) {
        if (row.length >= 2) {
          const name = row[0].toLowerCase();
          const val = parseNum(row[1]);
          if (name.includes("(cr) blocks received")) data.cache_fusion.cr_blocks_recv_per_s = val;
          else if (name.includes("(current) blocks received")) data.cache_fusion.curr_blocks_recv_per_s = val;
          else if (name.includes("(cr) blocks served")) data.cache_fusion.cr_blocks_served_per_s = val;
          else if (name.includes("(current) blocks served")) data.cache_fusion.curr_blocks_served_per_s = val;
          else if (name.includes("lost")) data.cache_fusion.gc_blocks_lost = val;
          else if (name.includes("interconnect traffic")) data.cache_fusion.interconnect_traffic_mb_per_s = val;
          else if (name.includes("avg cr block receive time")) data.cache_fusion.avg_cr_recv_ms = val;
          else if (name.includes("avg current block receive time")) data.cache_fusion.avg_curr_recv_ms = val;
        }
      }
    }

    // 6. Exadata Summary Table (never match raw Instance Activity Stats tables here)
    const isInstanceActivityTable = headerStr.includes("instance activity stats") || (headerStr.includes("statistic") && headerStr.includes("total") && headerStr.includes("per second"));
    if (!isInstanceActivityTable && (headerStr.includes("exadata") || rowsFirstCells.includes("cell physical io") || rowsFirstCells.includes("smart scan") || rowsFirstCells.includes("flash cache"))) {
      for (const row of tbl.rows) {
        if (row.length >= 2) {
          const name = row[0].toLowerCase();
          const valStr = row[1];
          if (name.includes("eligible for smart io") || name.includes("eligible for predicate offload")) {
            data.smartscan_offload.eligible_gb = toGigabytes(valStr, row[2] || "");
          } else if (name.includes("returned by smart scan")) {
            data.smartscan_offload.returned_gb = toGigabytes(valStr, row[2] || "");
          } else if (name.includes("sent directly to db node to balance cpu") || name.includes("reverse offload")) {
            data.smartscan_offload.reverse_offload_gb = toGigabytes(valStr, row[2] || "");
          } else if (name.includes("saved by storage index")) {
            data.smartscan_offload.si_saved_gb = toGigabytes(valStr, row[2] || "");
          } else if (name.includes("saved by columnar cache")) {
            data.smartscan_offload.columnar_saved_gb = toGigabytes(valStr, row[2] || "");
          } else if (name.includes("cell physical io bytes")) {
            data.smartscan_offload.cell_physical_io_gb = toGigabytes(valStr, row[2] || "");
          } else if (name.includes("flash cache read hits")) {
            data.smartscan_offload.flash_cache_hit_pct = parseNum(valStr);
          } else if (name.includes("smart flash log sync wait")) {
            data.smartscan_offload.smart_flash_log_sync_ms = parseNum(valStr);
          }
        }
      }
    }

    // 6b. Real Oracle 19c Instance Activity Stats HTML Table
    if (isInstanceActivityTable) {
      let flashHits = 0;
      let physReadReqs = 0;
      let physReadTotalGb = 0;
      let gcCrRecv = 0;
      let gcCrTimeCs = 0;
      let gcCurrRecv = 0;
      let gcCurrTimeCs = 0;
      for (const row of tbl.rows) {
        if (row.length >= 3) {
          const statName = row[0].toLowerCase();
          const totalVal = parseNum(row[1]);
          const perSecVal = parseNum(row[2]);
          if (statName === "cell physical io bytes eligible for predicate offload" && data.smartscan_offload.eligible_gb === 0) {
            data.smartscan_offload.eligible_gb = round2(totalVal / 1073741824);
          } else if (statName === "cell physical io interconnect bytes returned by smart scan" && data.smartscan_offload.returned_gb === 0) {
            data.smartscan_offload.returned_gb = round2(totalVal / 1073741824);
          } else if ((statName === "cell physical io bytes sent directly to db node to balance cpu" || statName === "cell physical io bytes sent directly to db node to balance cpu usage") && data.smartscan_offload.reverse_offload_gb === 0) {
            data.smartscan_offload.reverse_offload_gb = round2(totalVal / 1073741824);
          } else if (statName === "cell physical io bytes saved by storage index" && data.smartscan_offload.si_saved_gb === 0) {
            data.smartscan_offload.si_saved_gb = round2(totalVal / 1073741824);
          } else if (statName === "cell physical io bytes saved by columnar cache" && data.smartscan_offload.columnar_saved_gb === 0) {
            data.smartscan_offload.columnar_saved_gb = round2(totalVal / 1073741824);
          } else if (statName === "physical read total bytes") {
            physReadTotalGb = round2(totalVal / 1073741824);
          } else if (statName === "cell physical io interconnect bytes" && data.smartscan_offload.cell_physical_io_gb === 0) {
            data.smartscan_offload.cell_physical_io_gb = round2(totalVal / 1073741824);
          } else if (statName === "cell io uncompressed bytes") {
            data._uncompressed_gb = round2(totalVal / 1073741824);
          } else if (statName === "cell flash cache read hits") {
            flashHits = totalVal;
          } else if (statName === "physical read total io requests") {
            physReadReqs = totalVal;
          } else if (statName === "gc cr blocks received") {
            gcCrRecv = totalVal;
            if (data.cache_fusion.cr_blocks_recv_per_s === 0) data.cache_fusion.cr_blocks_recv_per_s = perSecVal;
          } else if (statName === "gc cr block receive time") {
            gcCrTimeCs = totalVal;
          } else if (statName === "gc current blocks received") {
            gcCurrRecv = totalVal;
            if (data.cache_fusion.curr_blocks_recv_per_s === 0) data.cache_fusion.curr_blocks_recv_per_s = perSecVal;
          } else if (statName === "gc current block receive time") {
            gcCurrTimeCs = totalVal;
          } else if (statName === "gc blocks lost" && data.cache_fusion.gc_blocks_lost === 0) {
            data.cache_fusion.gc_blocks_lost = totalVal;
            data._gc_lost_is_total = true;
          }
        }
      }
      if (physReadTotalGb > 0) {
        data.smartscan_offload.cell_physical_io_gb = physReadTotalGb;
      }
      if (data.smartscan_offload.flash_cache_hit_pct === 0 && physReadReqs > 0 && flashHits > 0) {
        data.smartscan_offload.flash_cache_hit_pct = round1((flashHits / physReadReqs) * 100);
      }
      if (data.cache_fusion.avg_cr_recv_ms === 0 && gcCrRecv > 0 && gcCrTimeCs > 0) {
        data.cache_fusion.avg_cr_recv_ms = round2((10 * gcCrTimeCs) / gcCrRecv);
      }
      if (data.cache_fusion.avg_curr_recv_ms === 0 && gcCurrRecv > 0 && gcCurrTimeCs > 0) {
        data.cache_fusion.avg_curr_recv_ms = round2((10 * gcCurrTimeCs) / gcCurrRecv);
      }
      if (gcCrRecv + gcCurrRecv > 0) {
        data._gc_recv_total = gcCrRecv + gcCurrRecv;
      }
    }

    // 7. Top SQL ordered by Elapsed Time Table (do not overwrite with CPU/IO/Gets tables)
    if (
      data.top_sql.length === 0 &&
      !headerStr.includes("ordered by cpu") &&
      !headerStr.includes("ordered by user i/o") &&
      !headerStr.includes("ordered by gets") &&
      !headerStr.includes("ordered by reads") &&
      headerStr.includes("sql id") &&
      (headerStr.includes("ordered by elapsed") || (tbl.headers[0] || "").toLowerCase().includes("elapsed time"))
    ) {
      for (const row of tbl.rows) {
        if (row.length >= 5) {
          const sqlIdIdx = row.findIndex(cell => /^[a-z0-9]{12,13}$/i.test(cell.trim()) && /[a-z]/i.test(cell) && /\d/.test(cell));
          const elapsedSec = parseNum(row[0]);
          const execs = parseNum(row[1]);
          const msPerExec = execs > 0 ? parseNum(row[2]) * 1000 : 0;
          const pctDbTime = parseNum(row[3]);
          const sqlId = sqlIdIdx !== -1 ? row[sqlIdIdx].trim() : (row[row.length - 2] || row[row.length - 1]);
          const sqlText = sqlIdIdx !== -1 ? (row[sqlIdIdx + 1] || "") : (row.length > 6 ? row[row.length - 1] : "");
          data.top_sql.push({
            sql_id: sqlId,
            elapsed_sec: elapsedSec,
            cpu_sec: 0,
            execs,
            ms_per_exec: round2(msPerExec),
            pct_db_time: pctDbTime,
            sql_text: sqlText
          });
        }
      }
    }
  }

  if (data.meta.elapsed_min === 0) {
    const m = content.match(/Elapsed:\s*<\/td>\s*<td[^>]*>([\d,\.]+)/i) || content.match(/Elapsed:\s*([\d,\.]+)\s*\(mins\)/i);
    if (m) {
      data.meta.elapsed_min = parseNum(m[1]);
      data.db_time_breakdown.elapsed_min = data.meta.elapsed_min;
    }
  }
  if (data.meta.db_time_min === 0) {
    const m = content.match(/DB Time:\s*<\/td>\s*<td[^>]*>([\d,\.]+)/i) || content.match(/DB Time:\s*([\d,\.]+)\s*\(mins\)/i);
    if (m) {
      data.meta.db_time_min = parseNum(m[1]);
      data.db_time_breakdown.db_time_min = data.meta.db_time_min;
      data.db_time_breakdown.db_time_s = round1(data.meta.db_time_min * 60);
    }
  }

  calculateDerivedMetrics(data);
  return data;
}

/**
 * Calculates derived metrics for AAS, DB CPU ratio, and Exadata savings.
 * @param {AwrReportData} data
 */
function calculateDerivedMetrics(data) {
  // Commits per second: Transactions = User commits + User rollbacks
  if (!data._hasExplicitCommits && data.load_profile.transactions_per_s > 0) {
    data.load_profile.commits_per_s = Math.max(
      0,
      round2(data.load_profile.transactions_per_s - (data.load_profile.rollbacks_per_s || 0))
    );
  }

  // AAS (Average Active Sessions = db_time_min / elapsed_min)
  if (data.meta.elapsed_min > 0 && data.meta.db_time_min > 0) {
    data.meta.aas = round2(data.meta.db_time_min / data.meta.elapsed_min);
    data.db_time_breakdown.aas = data.meta.aas;
  }

  // DB CPU & Wait Breakdown
  if (data.db_time_breakdown.db_time_s > 0) {
    if (data.db_time_breakdown.db_cpu_s === 0 && data.load_profile.db_cpu_per_s > 0 && data.meta.elapsed_min > 0) {
      data.db_time_breakdown.db_cpu_s = round1(data.load_profile.db_cpu_per_s * data.meta.elapsed_min * 60);
    }
    if (data.db_time_breakdown.db_cpu_ratio_pct === 0 && data.db_time_breakdown.db_cpu_s > 0) {
      data.db_time_breakdown.db_cpu_ratio_pct = round1(
        (data.db_time_breakdown.db_cpu_s / data.db_time_breakdown.db_time_s) * 100
      );
    }
    data.db_time_breakdown.wait_time_s = round1(
      Math.max(0, data.db_time_breakdown.db_time_s - data.db_time_breakdown.db_cpu_s)
    );
    data.db_time_breakdown.wait_time_ratio_pct = round1(
      Math.max(0, 100 - data.db_time_breakdown.db_cpu_ratio_pct)
    );
  }

  // Cache Fusion Lost Percentage (match total-vs-total or per-second-vs-per-second units)
  const gcRecvRate = data.cache_fusion.cr_blocks_recv_per_s + data.cache_fusion.curr_blocks_recv_per_s;
  const gcRecvDenominator = data._gc_lost_is_total
    ? (data._gc_recv_total || (data.meta.elapsed_min > 0 ? gcRecvRate * data.meta.elapsed_min * 60 : 0))
    : gcRecvRate;
  if (gcRecvDenominator > 0 && data.cache_fusion.gc_blocks_lost > 0) {
    data.cache_fusion.gc_lost_pct = round2(
      (data.cache_fusion.gc_blocks_lost / gcRecvDenominator) * 100
    );
  }

  // Extract gc buffer busy from wait events if present
  const gcBusyEvent = data.top_wait_events.find(e => e.event.toLowerCase().includes("gc buffer busy"));
  if (gcBusyEvent) {
    data.cache_fusion.gc_buffer_busy_waits = gcBusyEvent.waits;
    data.cache_fusion.gc_buffer_busy_avg_ms = gcBusyEvent.avg_wait_ms;
  }

  // Exadata Offload Savings % (account for HCC decompression via cell IO uncompressed bytes)
  const eligible = data.smartscan_offload.eligible_gb;
  const returned = data.smartscan_offload.returned_gb;
  const denom = Math.max(eligible, data._uncompressed_gb || 0);
  if (denom > 0) {
    data.smartscan_offload.offload_savings_pct = round1(
      Math.max(0, (denom - returned) / denom) * 100
    );
    if (eligible > 0) {
      data.smartscan_offload.si_savings_pct = Math.min(100, round1(
        (data.smartscan_offload.si_saved_gb / eligible) * 100
      ));
    }
  }
  data.smartscan_offload.passthrough_gb = round1(Math.max(0, returned));
}

/**
 * Universal AWR report parser supporting auto-detection, text, and HTML formats.
 * @param {string} content - Raw report content
 * @param {object} [options={}] - Options { format?: "auto"|"text"|"html", section?: string }
 * @returns {AwrReportData}
 */
export function parseAwr(content, options = {}) {
  const format = options.format || "auto";
  if (format === "html" || (format === "auto" && isHtml(content))) {
    return parseAwrHtml(content, options);
  }
  return parseAwrText(content, options);
}

/**
 * Formats parsed AWR metrics into TOON output blocks.
 * @param {AwrReportData} data - Parsed AWR metrics
 * @param {object} [options={}] - Output formatting options { section, fields, full }
 * @returns {string} Formatted TOON string
 */
export function formatAwrToon(data, options = {}) {
  if (!data) return "awr: 0 results found\n";

  const section = (options.section || "all").toLowerCase();
  let out = "";

  // 1. Snapshot Summary
  if (section === "all" || section === "summary") {
    out += formatToonObject("snapshot_summary", data.meta, options.fields);
    out += "\n";
  }

  // 2. DB Time Breakdown
  if (section === "all" || section === "dbtime") {
    out += formatToonObject("db_time_breakdown", data.db_time_breakdown, options.fields);
    out += "\n";
  }

  // 3. Load Profile
  if (section === "all" || section === "load") {
    out += formatToonObject("load_profile", data.load_profile, options.fields);
    out += "\n";
  }

  // 4. Top Foreground Wait Events
  if (section === "all" || section === "waits") {
    out += formatToonArray(
      "top_foreground_waits",
      ["event", "wait_class", "waits", "total_time_s", "avg_wait_ms", "pct_db_time"],
      data.top_wait_events,
      null,
      options.fields
    );
    out += "\n";
  }

  // 5. RAC Cache Fusion
  if (section === "all" || section === "rac" || section === "interconnect" || section === "cache-fusion") {
    out += formatToonObject("cache_fusion_metrics", data.cache_fusion, options.fields);
    out += "\n";
  }

  // 6. Exadata Smart Scan
  if (section === "all" || section === "smartscan" || section === "offload" || section === "exadata") {
    out += formatToonObject("exadata_smartscan", data.smartscan_offload, options.fields);
    out += "\n";
  }

  // 7. Top SQL
  if ((section === "all" || section === "sql") && data.top_sql && data.top_sql.length > 0) {
    out += formatToonArray(
      "top_sql",
      ["sql_id", "elapsed_sec", "cpu_sec", "execs", "ms_per_exec", "pct_db_time"],
      data.top_sql,
      null,
      options.fields
    );
    out += "\n";
  }

  if (!options.full) {
    out = truncateWithHint(out.trimEnd() + "\n", 4000, "oracle-exadata-axi awr");
  }

  return out;
}

export default {
  AwrReportData,
  isHtml,
  cleanHtmlText,
  parseAwrText,
  parseAwrHtml,
  parseAwr,
  generateAwrSql,
  formatAwrToon
};
