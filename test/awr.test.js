import assert from "node:assert/strict";
import test from "node:test";
import {
  formatToonArray,
  formatToonObject,
  truncateWithHint
} from "../lib/toon.js";
import {
  AwrReportData,
  isHtml,
  cleanHtmlText,
  parseAwrText,
  parseAwrHtml,
  parseAwr,
  generateAwrSql,
  formatAwrToon
} from "../lib/awr-parser.js";

// ============================================================================
// Sample Fixtures: Realistic Oracle Exadata 19c RAC AWR Reports (Text & HTML)
// ============================================================================

const SAMPLE_AWR_TEXT = `
WORKLOAD REPOSITORY report for

DB Name         DB Id    Instance     Inst Num Startup Time    Release     RAC
------------ ----------- ------------ -------- --------------- ----------- ---
TELCODB       1234567890 TELCODB1            1 20-Aug-26 00:00 19.0.0.0.0  YES

Host Name        Platform                         CPUs Cores Sockets Memory(GB)
---------------- -------------------------------- ---- ----- ------- ----------
exanode01        Linux x86 64-bit                   64    32       2     512.00

              Snap Id      Snap Time      Sessions Curs/Sess
            --------- ------------------- -------- ---------
Begin Snap:      1000 24-Aug-26 01:00:00       120       4.5
  End Snap:      1001 24-Aug-26 02:00:00       125       4.8
   Elapsed:               60.00 (mins)
   DB Time:              340.50 (mins)

Load Profile                    Per Second   Per Transaction  Per Exec  Per Call
~~~~~~~~~~~~~~~            ---------------   --------------- --------- ---------
             DB Time(s):               5.7               0.0      0.00      0.00
              DB CPU(s):               2.1               0.0      0.00      0.00
      Redo size (bytes):      47,395,840.0          14,811.2
  Logical read (blocks):         150,240.0              46.9
          Block changes:          24,500.0               7.6
 Physical read (blocks):          12,400.0               3.8
Physical write (blocks):           1,850.0               0.6
       User calls:                 8,500.0               2.6
           Parses (SQL):           1,200.0               0.4
      Hard parses (SQL):               4.2               0.0
     SQL Executions:               9,500.0               3.0
          Rollbacks:                   1.2               0.0
       Transactions:               3,200.0

Top 10 Foreground Events by Total Wait Time
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
                                           Total Wait       Avg   % DB
Event                                Waits Time (sec)      Wait   time Wait Class
------------------------------ ----------- ---------- --------- ------ ----------
cell smart table scan            1,425,000     4230.5    2.97ms   20.7 User I/O
DB CPU                                         2520.0             12.3
gc cr block 2-way                2,150,000      602.0    0.28ms    2.9 Cluster
log file sync                      340,000      510.0    1.50ms    2.5 Commit
direct path read                   120,000      480.0    4.00ms    2.3 User I/O
gc current block 2-way             890,000      284.8    0.32ms    1.4 Cluster
db file sequential read             95,000      237.5    2.50ms    1.2 User I/O
gc buffer busy acquire              12,400      186.0   15.00ms    0.9 Cluster
cell single block physical rea      45,000      112.5    2.50ms    0.5 User I/O
resmgr:cpu quantum                   5,200       52.0   10.00ms    0.3 Scheduler

Host CPU
~~~~~~~~
    Load Average
 Begin       End     %User   %System      %WIO     %Idle
------ --------- --------- --------- --------- ---------
 12.40     14.20     45.20      8.40      1.20     45.20

Instance CPU
~~~~~~~~~~~~
% of Total CPU for Instance: 32.5
% of Busy CPU for Instance:  60.5
%DB time in CPU:             37.0

Global Cache Load Profile
~~~~~~~~~~~~~~~~~~~~~~~~~
                                                 Per Second       Per Tx
                                            --------------- ------------
Global Cache (CR) blocks received:                 12,500.0          3.9
Global Cache (Current) blocks received:             4,300.0          1.3
Global Cache (CR) blocks served:                   11,200.0          3.5
Global Cache (Current) blocks served:               4,100.0          1.3
GCS/GES blocks lost:                                    0.0          0.0
Cluster Interconnect traffic (MB):                    145.6

Global Cache Efficiency Indicators
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Avg cr block receive time (ms):                        0.28
Avg current block receive time (ms):                   0.32

Exadata Storage Server Summary
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Cell Physical IO bytes:                                            512.0 GB
Cell Physical IO bytes eligible for smart IO:                      450.0 GB
Cell Physical IO interconnect bytes returned by smart scan:         52.2 GB
Cell Physical IO bytes saved by storage index:                     210.5 GB
Cell Flash Cache read hits %:                                       92.4 %
Cell Smart Flash Log sync wait (ms):                                0.35 ms

SQL ordered by Elapsed Time
~~~~~~~~~~~~~~~~~~~~~~~~~~~
        Elapsed                  Elapsed Time
       Time (s)    Executions        per Exec (s)  %Total  %CPU    %IO    SQL Id        SQL Module
--------------- ------------- ------------------- ------- ----- ------ ------------- ------------------------------
        1,840.5         4,200                0.44     9.0  35.2   60.1 8g0wz7m6q1y3k BILLING_BATCH
        1,220.0        12,500                0.10     6.0  20.0   75.4 3x9u1bfa2k8pq MEDIATION_RATING
`;

const SAMPLE_AWR_HTML = `
<!DOCTYPE html>
<html>
<head><title>AWR Report for TELCODB</title></head>
<body>
<h1>WORKLOAD REPOSITORY report for TELCODB</h1>
<table border="1">
  <tr><th class="awrbg">DB Name</th><th class="awrbg">DB Id</th><th class="awrbg">Instance</th><th class="awrbg">Inst Num</th><th class="awrbg">Release</th><th class="awrbg">RAC</th></tr>
  <tr><td class="awrc">TELCODB</td><td class="awrc">1234567890</td><td class="awrc">TELCODB1</td><td class="awrc">1</td><td class="awrc">19.0.0.0.0</td><td class="awrc">YES</td></tr>
</table>

<table border="1">
  <tr><th class="awrbg">Host Name</th><th class="awrbg">Platform</th><th class="awrbg">CPUs</th><th class="awrbg">Cores</th><th class="awrbg">Sockets</th><th class="awrbg">Memory (GB)</th></tr>
  <tr><td class="awrc">exanode01</td><td class="awrc">Linux x86 64-bit</td><td class="awrc">64</td><td class="awrc">32</td><td class="awrc">2</td><td class="awrc">512.00</td></tr>
</table>

<table border="1">
  <tr><th class="awrbg">Snap Id</th><th class="awrbg">Snap Time</th><th class="awrbg">Sessions</th></tr>
  <tr><td class="awrc">Begin Snap: 1000</td><td class="awrc">24-Aug-26 01:00:00</td><td class="awrc">120</td></tr>
  <tr><td class="awrc">End Snap: 1001</td><td class="awrc">24-Aug-26 02:00:00</td><td class="awrc">125</td></tr>
  <tr><td class="awrc">Elapsed:</td><td class="awrc">60.00 (mins)</td><td class="awrc"></td></tr>
  <tr><td class="awrc">DB Time:</td><td class="awrc">340.50 (mins)</td><td class="awrc"></td></tr>
</table>

<h3>Load Profile</h3>
<table border="1">
  <tr><th class="awrbg">Load Profile</th><th class="awrbg">Per Second</th><th class="awrbg">Per Transaction</th></tr>
  <tr><td class="awrc">DB Time(s):</td><td class="awrc">5.7</td><td class="awrc">0.0</td></tr>
  <tr><td class="awrc">DB CPU(s):</td><td class="awrc">2.1</td><td class="awrc">0.0</td></tr>
  <tr><td class="awrc">Redo size (bytes):</td><td class="awrc">47,395,840.0</td><td class="awrc">14,811.2</td></tr>
  <tr><td class="awrc">Logical read (blocks):</td><td class="awrc">150,240.0</td><td class="awrc">46.9</td></tr>
  <tr><td class="awrc">Block changes:</td><td class="awrc">24,500.0</td><td class="awrc">7.6</td></tr>
  <tr><td class="awrc">Physical read (blocks):</td><td class="awrc">12,400.0</td><td class="awrc">3.8</td></tr>
  <tr><td class="awrc">Physical write (blocks):</td><td class="awrc">1,850.0</td><td class="awrc">0.6</td></tr>
  <tr><td class="awrc">User calls:</td><td class="awrc">8,500.0</td><td class="awrc">2.6</td></tr>
  <tr><td class="awrc">Parses (SQL):</td><td class="awrc">1,200.0</td><td class="awrc">0.4</td></tr>
  <tr><td class="awrc">Hard parses (SQL):</td><td class="awrc">4.2</td><td class="awrc">0.0</td></tr>
  <tr><td class="awrc">SQL Executions:</td><td class="awrc">9,500.0</td><td class="awrc">3.0</td></tr>
  <tr><td class="awrc">Rollbacks:</td><td class="awrc">1.2</td><td class="awrc">0.0</td></tr>
  <tr><td class="awrc">Transactions:</td><td class="awrc">3,200.0</td><td class="awrc">1.0</td></tr>
</table>

<h3>Top 10 Foreground Events by Total Wait Time</h3>
<table border="1">
  <tr><th class="awrbg">Event</th><th class="awrbg">Waits</th><th class="awrbg">Total Wait Time (sec)</th><th class="awrbg">Avg Wait</th><th class="awrbg">% DB time</th><th class="awrbg">Wait Class</th></tr>
  <tr><td class="awrc">cell smart table scan</td><td class="awrc">1,425,000</td><td class="awrc">4230.5</td><td class="awrc">2.97ms</td><td class="awrc">20.7</td><td class="awrc">User I/O</td></tr>
  <tr><td class="awrc">DB CPU</td><td class="awrc"></td><td class="awrc">2520.0</td><td class="awrc"></td><td class="awrc">12.3</td><td class="awrc">DB CPU</td></tr>
  <tr><td class="awrc">gc cr block 2-way</td><td class="awrc">2,150,000</td><td class="awrc">602.0</td><td class="awrc">0.28ms</td><td class="awrc">2.9</td><td class="awrc">Cluster</td></tr>
  <tr><td class="awrc">log file sync</td><td class="awrc">340,000</td><td class="awrc">510.0</td><td class="awrc">1.50ms</td><td class="awrc">2.5</td><td class="awrc">Commit</td></tr>
  <tr><td class="awrc">direct path read</td><td class="awrc">120,000</td><td class="awrc">480.0</td><td class="awrc">4.00ms</td><td class="awrc">2.3</td><td class="awrc">User I/O</td></tr>
  <tr><td class="awrc">gc current block 2-way</td><td class="awrc">890,000</td><td class="awrc">284.8</td><td class="awrc">0.32ms</td><td class="awrc">1.4</td><td class="awrc">Cluster</td></tr>
  <tr><td class="awrc">db file sequential read</td><td class="awrc">95,000</td><td class="awrc">237.5</td><td class="awrc">2.50ms</td><td class="awrc">1.2</td><td class="awrc">User I/O</td></tr>
  <tr><td class="awrc">gc buffer busy acquire</td><td class="awrc">12,400</td><td class="awrc">186.0</td><td class="awrc">15.00ms</td><td class="awrc">0.9</td><td class="awrc">Cluster</td></tr>
</table>

<h3>Host CPU</h3>
<table border="1">
  <tr><th class="awrbg">%User</th><th class="awrbg">%System</th><th class="awrbg">%WIO</th><th class="awrbg">%Idle</th></tr>
  <tr><td class="awrc">45.20</td><td class="awrc">8.40</td><td class="awrc">1.20</td><td class="awrc">45.20</td></tr>
</table>

<h3>Global Cache Load Profile</h3>
<table border="1">
  <tr><th class="awrbg">Metric</th><th class="awrbg">Per Second</th><th class="awrbg">Per Tx</th></tr>
  <tr><td class="awrc">Global Cache (CR) blocks received:</td><td class="awrc">12,500.0</td><td class="awrc">3.9</td></tr>
  <tr><td class="awrc">Global Cache (Current) blocks received:</td><td class="awrc">4,300.0</td><td class="awrc">1.3</td></tr>
  <tr><td class="awrc">Global Cache (CR) blocks served:</td><td class="awrc">11,200.0</td><td class="awrc">3.5</td></tr>
  <tr><td class="awrc">Global Cache (Current) blocks served:</td><td class="awrc">4,100.0</td><td class="awrc">1.3</td></tr>
  <tr><td class="awrc">GCS/GES blocks lost:</td><td class="awrc">0.0</td><td class="awrc">0.0</td></tr>
  <tr><td class="awrc">Cluster Interconnect traffic (MB):</td><td class="awrc">145.6</td><td class="awrc"></td></tr>
  <tr><td class="awrc">Avg cr block receive time (ms):</td><td class="awrc">0.28</td><td class="awrc"></td></tr>
  <tr><td class="awrc">Avg current block receive time (ms):</td><td class="awrc">0.32</td><td class="awrc"></td></tr>
</table>

<h3>Exadata Storage Server Summary</h3>
<table border="1">
  <tr><th class="awrbg">Statistic</th><th class="awrbg">Value</th></tr>
  <tr><td class="awrc">Cell Physical IO bytes:</td><td class="awrc">512.0 GB</td></tr>
  <tr><td class="awrc">Cell Physical IO bytes eligible for smart IO:</td><td class="awrc">450.0 GB</td></tr>
  <tr><td class="awrc">Cell Physical IO interconnect bytes returned by smart scan:</td><td class="awrc">52.2 GB</td></tr>
  <tr><td class="awrc">Cell Physical IO bytes saved by storage index:</td><td class="awrc">210.5 GB</td></tr>
  <tr><td class="awrc">Cell Flash Cache read hits %:</td><td class="awrc">92.4 %</td></tr>
  <tr><td class="awrc">Cell Smart Flash Log sync wait (ms):</td><td class="awrc">0.35 ms</td></tr>
</table>

<h3>SQL ordered by Elapsed Time</h3>
<table border="1">
  <tr><th class="awrbg">Elapsed Time (s)</th><th class="awrbg">Executions</th><th class="awrbg">Elapsed Time per Exec (s)</th><th class="awrbg">%Total</th><th class="awrbg">SQL Id</th><th class="awrbg">SQL Module</th></tr>
  <tr><td class="awrc">1840.5</td><td class="awrc">4200</td><td class="awrc">0.44</td><td class="awrc">9.0</td><td class="awrc">8g0wz7m6q1y3k</td><td class="awrc">BILLING_BATCH</td></tr>
  <tr><td class="awrc">1220.0</td><td class="awrc">12500</td><td class="awrc">0.10</td><td class="awrc">6.0</td><td class="awrc">3x9u1bfa2k8pq</td><td class="awrc">MEDIATION_RATING</td></tr>
</table>
</body>
</html>
`;

// ============================================================================
// Unit Tests: lib/toon.js
// ============================================================================

test("lib/toon.js - formatToonArray formats tabular data adhering to TOON spec", () => {
  const rows = [
    { inst_id: 1, host: "exanode01", status: "OPEN" },
    { inst_id: 2, host: "exanode02", status: "OPEN" }
  ];
  const out = formatToonArray("instances", ["inst_id", "host", "status"], rows);
  assert.match(out, /^instances\[2\]{inst_id,host,status}:\n/);
  assert.match(out, /  1,exanode01,OPEN\n/);
  assert.match(out, /  2,exanode02,OPEN\n/);
});

test("lib/toon.js - formatToonArray supports totalCount pagination metadata", () => {
  const rows = [{ sql_id: "8g0wz7m6q1y3k", elapsed_sec: 1840.5 }];
  const out = formatToonArray("top_sql", ["sql_id", "elapsed_sec"], rows, 50);
  assert.match(out, /^count: 1 of 50 total\ntop_sql\[1\]\{sql_id,elapsed_sec\}:\n/);
});

test("lib/toon.js - formatToonArray handles empty results cleanly", () => {
  const out = formatToonArray("custom_metrics", ["col1", "col2"], []);
  assert.equal(out, "custom_metrics: 0 results found\n");
});

test("lib/toon.js - formatToonArray filters columns via requestedFields string and array", () => {
  const rows = [{ a: "val_a", b: "val_b", c: "val_c" }];
  const outStr = formatToonArray("tbl", ["a", "b", "c"], rows, null, "a,c");
  assert.match(outStr, /^tbl\[1\]{a,c}:\n/);
  assert.match(outStr, /  val_a,val_c\n/);

  const outArr = formatToonArray("tbl", ["a", "b", "c"], rows, null, ["b"]);
  assert.match(outArr, /^tbl\[1\]{b}:\n/);
  assert.match(outArr, /  val_b\n/);
});

test("lib/toon.js - formatToonArray escapes commas, quotes, and newlines in CSV cells", () => {
  const rows = [
    { event: 'cell "smart" scan, direct', time: 10.5 },
    { event: "line1\nline2", time: 5.0 }
  ];
  const out = formatToonArray("events", ["event", "time"], rows);
  assert.match(out, /"cell \\"smart\\" scan, direct",10.5/);
  assert.match(out, /"line1\\nline2",5/);
});

test("lib/toon.js - formatToonObject formats key-value pairs with indentation", () => {
  const obj = { db_name: "TELCODB", dbid: 1234567890, aas: 5.68 };
  const out = formatToonObject("snapshot_summary", obj);
  assert.match(out, /^snapshot_summary:\n/);
  assert.match(out, /  db_name: TELCODB\n/);
  assert.match(out, /  dbid: 1234567890\n/);
  assert.match(out, /  aas: 5.68\n/);
});

test("lib/toon.js - formatToonObject filters keys via requestedFields", () => {
  const obj = { k1: "v1", k2: "v2", k3: "v3" };
  const out = formatToonObject("summary", obj, "k1,k3");
  assert.match(out, /^summary:\n/);
  assert.match(out, /  k1: v1\n/);
  assert.doesNotMatch(out, /k2/);
  assert.match(out, /  k3: v3\n/);
});

test("lib/toon.js - truncateWithHint truncates long text and appends full hint", () => {
  const shortText = "Short text within preview limit";
  assert.equal(truncateWithHint(shortText, 100), shortText);

  const longText = "A".repeat(200);
  const truncated = truncateWithHint(longText, 50, "oracle-exadata-axi awr");
  assert.match(truncated, /^A{50}\n  \.\.\. \(truncated, 200 chars total\)/);
  assert.match(truncated, /help\[1\]: Run `oracle-exadata-axi awr --full` to view complete output/);
});

// ============================================================================
// Unit Tests: lib/awr-parser.js (Format Detection & Cleaning)
// ============================================================================

test("lib/awr-parser.js - isHtml accurately distinguishes HTML vs text", () => {
  assert.equal(isHtml(SAMPLE_AWR_HTML), true);
  assert.equal(isHtml("<!DOCTYPE html><html><body></body></html>"), true);
  assert.equal(isHtml(SAMPLE_AWR_TEXT), false);
  assert.equal(isHtml("WORKLOAD REPOSITORY report for TELCODB"), false);
  assert.equal(isHtml(""), false);
  assert.equal(isHtml(null), false);
});

test("lib/awr-parser.js - cleanHtmlText strips HTML tags and decodes entities", () => {
  const raw = '<th class="awrbg">DB&nbsp;Name &amp; &lt;ID&gt; "Quotes"</th>';
  assert.equal(cleanHtmlText(raw), 'DB Name & <ID> "Quotes"');
});

// ============================================================================
// Unit Tests: lib/awr-parser.js (Text AWR Parsing)
// ============================================================================

test("lib/awr-parser.js - parseAwrText extracts snapshot metadata accurately", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.equal(data.meta.db_name, "TELCODB");
  assert.equal(data.meta.dbid, "1234567890");
  assert.equal(data.meta.instance_name, "TELCODB1");
  assert.equal(data.meta.release, "19.0.0.0.0");
  assert.equal(data.meta.rac, "YES");
  assert.equal(data.meta.host_name, "exanode01");
  assert.equal(data.meta.platform, "Linux x86 64-bit");
  assert.equal(data.meta.cpus, 64);
  assert.equal(data.meta.cores, 32);
  assert.equal(data.meta.sockets, 2);
  assert.equal(data.meta.memory_gb, 512);
  assert.equal(data.meta.begin_snap, 1000);
  assert.equal(data.meta.end_snap, 1001);
  assert.equal(data.meta.snap_begin, "24-Aug-26 01:00:00");
  assert.equal(data.meta.snap_end, "24-Aug-26 02:00:00");
  assert.equal(data.meta.elapsed_min, 60.00);
  assert.equal(data.meta.db_time_min, 340.50);
  assert.equal(data.meta.aas, 5.68); // 340.50 / 60.00 = 5.675 -> 5.68
  assert.equal(data.meta.sessions, 120);
});

test("lib/awr-parser.js - parseAwrText extracts load profile metrics", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.equal(data.load_profile.db_time_per_s, 5.7);
  assert.equal(data.load_profile.db_cpu_per_s, 2.1);
  assert.equal(data.load_profile.redo_mb_per_s, 45.2); // 47395840 / 1048576 = 45.2 MB
  assert.equal(data.load_profile.logical_reads_per_s, 150240.0);
  assert.equal(data.load_profile.block_changes_per_s, 24500.0);
  assert.equal(data.load_profile.physical_reads_per_s, 12400.0);
  assert.equal(data.load_profile.physical_writes_per_s, 1850.0);
  assert.equal(data.load_profile.user_calls_per_s, 8500.0);
  assert.equal(data.load_profile.parses_per_s, 1200.0);
  assert.equal(data.load_profile.hard_parses_per_s, 4.2);
  assert.equal(data.load_profile.execs_per_s, 9500.0);
  assert.equal(data.load_profile.rollbacks_per_s, 1.2);
  assert.equal(data.load_profile.transactions_per_s, 3200.0);
});

test("lib/awr-parser.js - parseAwrText extracts Top 10 Foreground Wait Events and DB CPU", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.ok(data.top_wait_events.length >= 8);

  const smartScan = data.top_wait_events.find(e => e.event === "cell smart table scan");
  assert.ok(smartScan, "cell smart table scan must be extracted");
  assert.equal(smartScan.waits, 1425000);
  assert.equal(smartScan.total_time_s, 4230.5);
  assert.equal(smartScan.avg_wait_ms, 2.97);
  assert.equal(smartScan.pct_db_time, 20.7);
  assert.equal(smartScan.wait_class, "User I/O");

  const dbCpu = data.top_wait_events.find(e => e.event === "DB CPU");
  assert.ok(dbCpu, "DB CPU row must be extracted");
  assert.equal(dbCpu.total_time_s, 2520.0);
  assert.equal(dbCpu.pct_db_time, 12.3);

  const gcCr = data.top_wait_events.find(e => e.event === "gc cr block 2-way");
  assert.ok(gcCr, "gc cr block 2-way must be extracted");
  assert.equal(gcCr.avg_wait_ms, 0.28);
  assert.equal(gcCr.wait_class, "Cluster");

  const logSync = data.top_wait_events.find(e => e.event === "log file sync");
  assert.ok(logSync, "log file sync must be extracted");
  assert.equal(logSync.wait_class, "Commit");
  assert.equal(logSync.avg_wait_ms, 1.50);

  const gcBusy = data.top_wait_events.find(e => e.event === "gc buffer busy acquire");
  assert.ok(gcBusy, "gc buffer busy acquire must be extracted");
  assert.equal(gcBusy.avg_wait_ms, 15.00);
});

test("lib/awr-parser.js - parseAwrText extracts Host CPU and Instance CPU breakdown", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.equal(data.db_time_breakdown.host_cpu_user_pct, 45.20);
  assert.equal(data.db_time_breakdown.host_cpu_sys_pct, 8.40);
  assert.equal(data.db_time_breakdown.host_cpu_wio_pct, 1.20);
  assert.equal(data.db_time_breakdown.host_cpu_idle_pct, 45.20);
  assert.equal(data.db_time_breakdown.inst_cpu_pct, 32.5);
  assert.equal(data.db_time_breakdown.db_cpu_ratio_pct, 37.0);
});

test("lib/awr-parser.js - parseAwrText extracts RAC Cache Fusion telemetry", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.equal(data.cache_fusion.cr_blocks_recv_per_s, 12500.0);
  assert.equal(data.cache_fusion.curr_blocks_recv_per_s, 4300.0);
  assert.equal(data.cache_fusion.cr_blocks_served_per_s, 11200.0);
  assert.equal(data.cache_fusion.curr_blocks_served_per_s, 4100.0);
  assert.equal(data.cache_fusion.gc_blocks_lost, 0.0);
  assert.equal(data.cache_fusion.interconnect_traffic_mb_per_s, 145.6);
  assert.equal(data.cache_fusion.avg_cr_recv_ms, 0.28);
  assert.equal(data.cache_fusion.avg_curr_recv_ms, 0.32);
  assert.equal(data.cache_fusion.gc_buffer_busy_waits, 12400);
  assert.equal(data.cache_fusion.gc_buffer_busy_avg_ms, 15.00);
});

test("lib/awr-parser.js - parseAwrText extracts Exadata Smart Scan offload & savings %", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.equal(data.smartscan_offload.cell_physical_io_gb, 512.0);
  assert.equal(data.smartscan_offload.eligible_gb, 450.0);
  assert.equal(data.smartscan_offload.returned_gb, 52.2);
  // Offload savings %: ((450.0 - 52.2) / 450.0) * 100 = 88.4%
  assert.equal(data.smartscan_offload.offload_savings_pct, 88.4);
  assert.equal(data.smartscan_offload.si_saved_gb, 210.5);
  // SI savings %: (210.5 / 450.0) * 100 = 46.8%
  assert.equal(data.smartscan_offload.si_savings_pct, 46.8);
  assert.equal(data.smartscan_offload.flash_cache_hit_pct, 92.4);
  assert.equal(data.smartscan_offload.smart_flash_log_sync_ms, 0.35);
  assert.equal(data.smartscan_offload.passthrough_gb, 52.2);
});

test("lib/awr-parser.js - parseAwrText extracts Top SQL ordered by Elapsed Time", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  assert.equal(data.top_sql.length, 2);
  assert.equal(data.top_sql[0].sql_id, "8g0wz7m6q1y3k");
  assert.equal(data.top_sql[0].elapsed_sec, 1840.5);
  assert.equal(data.top_sql[0].execs, 4200);
  assert.equal(data.top_sql[0].ms_per_exec, 440);
  assert.equal(data.top_sql[0].pct_db_time, 9.0);
  assert.equal(data.top_sql[0].sql_text, "BILLING_BATCH");
});

// ============================================================================
// Unit Tests: lib/awr-parser.js (HTML AWR Parsing)
// ============================================================================

test("lib/awr-parser.js - parseAwrHtml extracts metadata, wait events, and offload metrics", () => {
  const data = parseAwrHtml(SAMPLE_AWR_HTML);
  assert.equal(data.meta.db_name, "TELCODB");
  assert.equal(data.meta.dbid, "1234567890");
  assert.equal(data.meta.instance_name, "TELCODB1");
  assert.equal(data.meta.release, "19.0.0.0.0");
  assert.equal(data.meta.rac, "YES");
  assert.equal(data.meta.host_name, "exanode01");
  assert.equal(data.meta.begin_snap, 1000);
  assert.equal(data.meta.end_snap, 1001);
  assert.equal(data.meta.elapsed_min, 60.00);
  assert.equal(data.meta.db_time_min, 340.50);
  assert.equal(data.meta.aas, 5.68);

  // Load profile
  assert.equal(data.load_profile.db_time_per_s, 5.7);
  assert.equal(data.load_profile.db_cpu_per_s, 2.1);
  assert.equal(data.load_profile.redo_mb_per_s, 45.2);

  // Wait events
  const smartScan = data.top_wait_events.find(e => e.event === "cell smart table scan");
  assert.ok(smartScan, "HTML parser should extract cell smart table scan");
  assert.equal(smartScan.waits, 1425000);
  assert.equal(smartScan.total_time_s, 4230.5);
  assert.equal(smartScan.avg_wait_ms, 2.97);

  // Cache Fusion
  assert.equal(data.cache_fusion.cr_blocks_recv_per_s, 12500.0);
  assert.equal(data.cache_fusion.avg_cr_recv_ms, 0.28);

  // Exadata Smart Scan
  assert.equal(data.smartscan_offload.eligible_gb, 450.0);
  assert.equal(data.smartscan_offload.returned_gb, 52.2);
  assert.equal(data.smartscan_offload.offload_savings_pct, 88.4);
  assert.equal(data.smartscan_offload.flash_cache_hit_pct, 92.4);
  assert.equal(data.smartscan_offload.smart_flash_log_sync_ms, 0.35);

  // Top SQL
  assert.equal(data.top_sql.length, 2);
  assert.equal(data.top_sql[0].sql_id, "8g0wz7m6q1y3k");
});

// ============================================================================
// Unit Tests: lib/awr-parser.js (Universal parseAwr Auto-Detection)
// ============================================================================

test("lib/awr-parser.js - parseAwr auto-detects HTML and text formats", () => {
  const textParsed = parseAwr(SAMPLE_AWR_TEXT, { format: "auto" });
  assert.equal(textParsed.meta.db_name, "TELCODB");
  assert.equal(textParsed.smartscan_offload.offload_savings_pct, 88.4);

  const htmlParsed = parseAwr(SAMPLE_AWR_HTML, { format: "auto" });
  assert.equal(htmlParsed.meta.db_name, "TELCODB");
  assert.equal(htmlParsed.smartscan_offload.offload_savings_pct, 88.4);
});

// ============================================================================
// Unit Tests: Calculations, Edge Cases, and Boundary Handling
// ============================================================================

test("lib/awr-parser.js - calculations handle zero offload and zero duration without NaN", () => {
  const emptyReport = new AwrReportData();
  assert.equal(emptyReport.smartscan_offload.offload_savings_pct, 0.0);
  assert.equal(emptyReport.smartscan_offload.si_savings_pct, 0.0);
  assert.equal(emptyReport.meta.aas, 0.0);

  const zeroEligibleText = `
WORKLOAD REPOSITORY report for
DB Name DB Id Instance Inst Num Startup Time Release RAC
TESTDB 99999999 TESTDB1 1 20-Aug-26 00:00 19.0.0.0.0 NO
Begin Snap: 10 24-Aug-26 01:00:00
End Snap: 11 24-Aug-26 02:00:00
Elapsed: 60.00 (mins)
DB Time: 60.00 (mins)
Exadata Storage Server Summary
Cell Physical IO bytes eligible for smart IO: 0.0 GB
Cell Physical IO interconnect bytes returned by smart scan: 0.0 GB
`;
  const parsed = parseAwrText(zeroEligibleText);
  assert.equal(parsed.meta.aas, 1.0);
  assert.equal(parsed.smartscan_offload.offload_savings_pct, 0.0);
  assert.equal(Number.isNaN(parsed.smartscan_offload.offload_savings_pct), false);
});

test("lib/awr-parser.js - empty and malformed content does not throw unhandled error", () => {
  assert.doesNotThrow(() => {
    const res1 = parseAwrText("");
    assert.equal(res1.meta.db_name, "");
    const res2 = parseAwrHtml("");
    assert.equal(res2.meta.db_name, "");
    const res3 = parseAwr("Random garbage text that is not an AWR report");
    assert.equal(res3.meta.db_name, "");
    const res4 = parseAwr(null);
    assert.equal(res4.meta.db_name, "");
  });
});

// ============================================================================
// Unit Tests: Historical SQL Generator (generateAwrSql)
// ============================================================================

test("lib/awr-parser.js - generateAwrSql generates valid delta SQL with snapshot parameters", () => {
  const sql = generateAwrSql({ beginSnap: 1000, endSnap: 1001 });
  assert.match(sql, /s1\.snap_id = 1000/);
  assert.match(sql, /s2\.snap_id = 1001/);
  assert.match(sql, /dba_hist_snapshot/);
  assert.match(sql, /dba_hist_sysstat/);
  assert.match(sql, /dba_hist_system_event/);
  assert.match(sql, /cell physical IO bytes eligible for predicate offload/);
  assert.match(sql, /gc cr blocks received/);
  assert.match(sql, /TIER: T1 \| OBSERVE/);
});

test("lib/awr-parser.js - generateAwrSql supports optional dbid and instId filters", () => {
  const sql = generateAwrSql({ beginSnap: 100, endSnap: 102, dbid: 123456, instId: 2 });
  assert.match(sql, /s\.dbid = 123456/);
  assert.match(sql, /s\.instance_number = 2/);
});

test("lib/awr-parser.js - generateAwrSql rejects invalid snapshot bounds", () => {
  assert.throws(() => generateAwrSql({ beginSnap: 100, endSnap: 50 }), /beginSnap must be strictly less than endSnap/);
  assert.throws(() => generateAwrSql({ beginSnap: 0, endSnap: 10 }), /required positive integers/);
  assert.throws(() => generateAwrSql({ beginSnap: -5, endSnap: 10 }), /required positive integers/);
  assert.throws(() => generateAwrSql({}), /required positive integers/);
});

test("lib/awr-parser.js - generateAwrSql joins begin/end snaps, uses MAX(duration_sec), and selects TOP_WAIT_EVENT", () => {
  const sql = generateAwrSql({ beginSnap: 100, endSnap: 101 });
  assert.match(sql, /JOIN dba_hist_snapshot sb/);
  assert.match(sql, /MAX\(duration_sec\)\/60/);
  assert.match(sql, /TOP_WAIT_EVENT/);
});

test("lib/awr-parser.js - parseAwrText extracts Exadata & Cache Fusion from real 19c Instance Activity Stats", () => {
  const real19c = `WORKLOAD REPOSITORY report for

DB Name         DB Id    Instance     Inst Num  Startup Time   Release     RAC
------------ ----------- ------------ -------- --------------- ----------- ---
PRODDB        9988776655 PRODDB1             1 01-Dec-26 00:00 19.23.0.0.0 YES

              Snap Id      Snap Time      Sessions Curs/Sess
            --------- ------------------- -------- ---------
Begin Snap:     10001 06-Dec-26 01:00:00       120       2.5
  End Snap:     10002 06-Dec-26 02:00:00       130       2.6
   Elapsed:               60.00 (mins)
   DB Time:               30.00 (mins)

Instance Activity Stats
~~~~~~~~~~~~~~~~~~~~~~~
Statistic                                     Total     per Second     per Trans
-------------------------------- ------------------ -------------- -------------
cell physical IO bytes eligible for predicate offload   107,374,182,400   29,826,161.8   100,000.0
cell physical IO interconnect bytes returned by smart scan   5,368,709,120    1,491,308.1     5,000.0
cell physical IO bytes saved by storage index            21,474,836,480    5,965,232.4    20,000.0
cell flash cache read hits                                      900,000          250.0        10.0
physical read total IO requests                               1,000,000          277.8        11.1
gc cr blocks received                                           100,000           27.8         1.0
gc cr block receive time                                          3,000            0.8         0.0
`;
  const parsed = parseAwr(real19c);
  assert.equal(parsed.smartscan_offload.eligible_gb, 100);
  assert.equal(parsed.smartscan_offload.returned_gb, 5);
  assert.equal(parsed.smartscan_offload.si_saved_gb, 20);
  assert.equal(parsed.smartscan_offload.offload_savings_pct, 95);
  assert.equal(parsed.smartscan_offload.flash_cache_hit_pct, 90);
  assert.equal(parsed.cache_fusion.avg_cr_recv_ms, 0.3);
});

// ============================================================================
// Unit Tests: formatAwrToon Output Serialization
// ============================================================================

test("lib/awr-parser.js - formatAwrToon serializes all sections in structured TOON format", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  const toon = formatAwrToon(data, { full: true });

  assert.match(toon, /snapshot_summary:\n/);
  assert.match(toon, /  db_name: TELCODB\n/);
  assert.match(toon, /  aas: 5.68\n/);
  assert.match(toon, /db_time_breakdown:\n/);
  assert.match(toon, /load_profile:\n/);
  assert.match(toon, /top_foreground_waits\[\d+\]{event,wait_class,waits,total_time_s,avg_wait_ms,pct_db_time}:\n/);
  assert.match(toon, /  cell smart table scan,User I\/O,1425000,4230.5,2.97,20.7\n/);
  assert.match(toon, /cache_fusion_metrics:\n/);
  assert.match(toon, /exadata_smartscan:\n/);
  assert.match(toon, /  offload_savings_pct: 88.4\n/);
  assert.match(toon, /top_sql\[2\]{sql_id,elapsed_sec,cpu_sec,execs,ms_per_exec,pct_db_time}:\n/);
});

test("lib/awr-parser.js - formatAwrToon supports --section filtering", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);

  const waitsToon = formatAwrToon(data, { section: "waits", full: true });
  assert.match(waitsToon, /top_foreground_waits\[\d+\]/);
  assert.doesNotMatch(waitsToon, /snapshot_summary:/);
  assert.doesNotMatch(waitsToon, /exadata_smartscan:/);

  const smartscanToon = formatAwrToon(data, { section: "smartscan", full: true });
  assert.match(smartscanToon, /exadata_smartscan:\n/);
  assert.match(smartscanToon, /  offload_savings_pct: 88.4\n/);
  assert.doesNotMatch(smartscanToon, /top_foreground_waits/);

  const summaryToon = formatAwrToon(data, { section: "summary", full: true });
  assert.match(summaryToon, /snapshot_summary:\n/);
  assert.doesNotMatch(summaryToon, /load_profile:/);
});

test("lib/awr-parser.js - formatAwrToon supports --fields column projection", () => {
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  const toon = formatAwrToon(data, { section: "waits", fields: "event,pct_db_time", full: true });
  assert.match(toon, /top_foreground_waits\[\d+\]{event,pct_db_time}:\n/);
  assert.match(toon, /  cell smart table scan,20.7\n/);
});

test("lib/toon.js - formatToonObject handles null, non-object, and empty object values", () => {
  assert.equal(formatToonObject("null_test", null), "null_test: 0 results found\n");
  assert.equal(formatToonObject("num_test", 12345), "num_test: 0 results found\n");
  assert.equal(formatToonObject(null, { a: "1", b: "2" }), "a: 1\nb: 2\n");
  assert.equal(formatToonObject("", { a: "1" }), "a: 1\n");
  assert.equal(formatToonObject(null, {}), "");
});

test("lib/toon.js - truncateWithHint handles exact boundary lengths and null cmdHint", () => {
  const exactText = "Exact length text 20";
  assert.equal(truncateWithHint(exactText, 20), exactText);
  assert.equal(truncateWithHint(null, 20), "");
  const overText = "A".repeat(25);
  const truncNoHint = truncateWithHint(overText, 10);
  assert.match(truncNoHint, /^A{10}\n  \.\.\. \(truncated, 25 chars total\)$/);
  assert.doesNotMatch(truncNoHint, /help\[1\]/);
});

test("lib/awr-parser.js - parseAwrText handles latency unit conversions (us, s, ms)", () => {
  const customWaitText = `
WORKLOAD REPOSITORY report for
DB Name DB Id Instance Inst Num Startup Time Release RAC
TESTDB 99999999 TESTDB1 1 20-Aug-26 00:00 19.0.0.0.0 NO
Begin Snap: 10 24-Aug-26 01:00:00
End Snap: 11 24-Aug-26 02:00:00
Elapsed: 60.00 (mins)
DB Time: 60.00 (mins)
Top 10 Foreground Events by Total Wait Time
~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
Event Waits Time (sec) Avg Wait % DB time Wait Class
------------------------------ ----------- ---------- --------- ------ ----------
fast event 100,000 50.0 500us 1.4 User I/O
slow event 1,000 1200.0 1.2s 33.3 Cluster
normal event 5,000 25.0 5.0ms 0.7 Commit
`;
  const data = parseAwrText(customWaitText);
  assert.equal(data.top_wait_events.length, 3);
  assert.equal(data.top_wait_events[0].avg_wait_ms, 0.5); // 500us -> 0.5ms
  assert.equal(data.top_wait_events[1].avg_wait_ms, 1200.0); // 1.2s -> 1200ms
  assert.equal(data.top_wait_events[2].avg_wait_ms, 5.0); // 5.0ms -> 5.0ms
});

test("lib/awr-parser.js - cache fusion calculation correctly computes lost block percentages", () => {
  const gcLostText = `
WORKLOAD REPOSITORY report for
DB Name DB Id Instance Inst Num Startup Time Release RAC
TESTDB 99999999 TESTDB1 1 20-Aug-26 00:00 19.0.0.0.0 YES
Begin Snap: 10 24-Aug-26 01:00:00
End Snap: 11 24-Aug-26 02:00:00
Elapsed: 60.00 (mins)
DB Time: 60.00 (mins)
Global Cache Load Profile
~~~~~~~~~~~~~~~~~~~~~~~~~
Global Cache (CR) blocks received: 8,000.0
Global Cache (Current) blocks received: 2,000.0
GCS/GES blocks lost: 50.0
`;
  const data = parseAwrText(gcLostText);
  assert.equal(data.cache_fusion.cr_blocks_recv_per_s, 8000.0);
  assert.equal(data.cache_fusion.curr_blocks_recv_per_s, 2000.0);
  assert.equal(data.cache_fusion.gc_blocks_lost, 50.0);
  // Total blocks = 10000.0; Lost = 50.0 -> gc_lost_pct = 0.5%
  assert.equal(data.cache_fusion.gc_lost_pct, 0.5);
});

test("lib/awr-parser.js - parseAwr respects explicit format override", () => {
  const data = parseAwr(SAMPLE_AWR_TEXT, { format: "text" });
  assert.equal(data.meta.db_name, "TELCODB");
  assert.equal(data.meta.release, "19.0.0.0.0");

  const htmlData = parseAwr(SAMPLE_AWR_HTML, { format: "html" });
  assert.equal(htmlData.meta.db_name, "TELCODB");
  assert.equal(htmlData.meta.release, "19.0.0.0.0");
});

test("lib/awr-parser.js - formatAwrToon handles null data and truncation by default", () => {
  assert.equal(formatAwrToon(null), "awr: 0 results found\n");
  const data = parseAwrText(SAMPLE_AWR_TEXT);
  const truncatedToon = formatAwrToon(data, { full: false });
  assert.ok(typeof truncatedToon === "string");
  assert.match(truncatedToon, /snapshot_summary:/);
});

test("lib/awr-parser.js - Pass-2 accuracy: Instance Activity Stats gc_lost_pct, commits vs rollbacks, Execs=0 SQL, HCC uncompressed", () => {
  const real19cAwr = `
WORKLOAD REPOSITORY report for

DB Name         DB Id    Instance     Inst Num  Startup Time   Release     RAC
------------ ----------- ------------ -------- --------------- ----------- ---
PRODDB        3910293847 PRODDB1             1 01-Dec-26 00:00 19.23.0.0.0 YES

Begin Snap:     100 06-Dec-26 01:00:00
  End Snap:     101 06-Dec-26 02:00:00
   Elapsed:               60.00 (mins)
   DB Time:              120.00 (mins)

Load Profile                    Per Second   Per Transaction
~~~~~~~~~~~~~~~            ---------------   ---------------
            Rollbacks:               100.0               0.1
         Transactions:             1,100.0

Instance Activity Stats
Statistic                                     Total     per Second     per Trans
-------------------------------- ------------------ -------------- -------------
cell io uncompressed bytes          107,374,182,400     29,826,161           0.0
cell physical IO bytes eligible      10,737,418,240      2,982,616           0.0
cell physical IO interconnect bytes returned by smart scan 21,474,836,480 5,965,232 0.0
gc blocks lost                                  100           0.03           0.0
gc cr blocks received                       100,000          27.78           0.0
gc current blocks received                  100,000          27.78           0.0

SQL ordered by Elapsed Time
        Elapsed                  Elapsed Time
       Time (s)    Executions        per Exec (s)  %Total  %CPU    %IO    SQL Id        SQL Module
--------------- ------------- ------------------- ------- ----- ------ ------------- ------------------------------
        1,200.5             0                       16.7  10.0   85.0 9a7bc4xyz101  JDBC Thin Client
`;
  const parsed = parseAwrText(real19cAwr);
  // commits = transactions - rollbacks = 1100 - 100 = 1000
  assert.equal(parsed.load_profile.commits_per_s, 1000);
  // gc_lost_pct = 100 / (100000 + 100000) * 100 = 0.05% (NOT 100 / 55.56 = 180%)
  assert.equal(parsed.cache_fusion.gc_lost_pct, 0.05);
  // SQL with Executions = 0 and multi-word module
  assert.equal(parsed.top_sql.length, 1);
  assert.equal(parsed.top_sql[0].sql_id, "9a7bc4xyz101");
  assert.equal(parsed.top_sql[0].sql_text, "JDBC Thin Client");
});

test("lib/awr-parser.js - Pass-3 accuracy: CDB CON_ID joins, 19c CDB text header, HTML Instance Activity Stats vs Exadata Summary, Background Wait & CPU SQL isolation", () => {
  const awrSql = generateAwrSql({ beginSnap: 100, endSnap: 101 });
  assert.match(awrSql, /sb\.con_id = s\.con_id/);
  assert.match(awrSql, /s1\.con_id = s2\.con_id/);
  assert.match(awrSql, /e1\.con_id = e2\.con_id/);

  const cdbTextAwr = `
WORKLOAD REPOSITORY report for

DB Name         DB Id    Unique Name    DB Role          Edition Release      RAC CDB
------------ ----------- -------------- ---------------- ------- ------------ --- ---
PROD19C       4038575812 PROD19C_STBY   PHYSICAL STANDBY EE      19.23.0.0.0  YES YES

Instance     Inst Num    Startup Time       User
------------ ----------- ------------------ ----
PROD19C1               1 01-Dec-26 00:00    SYS

Begin Snap:     200 06-Dec-26 01:00:00
  End Snap:     201 06-Dec-26 02:00:00
   Elapsed:               60.00 (mins)
   DB Time:              120.00 (mins)
`;
  const cdbText = parseAwrText(cdbTextAwr);
  assert.equal(cdbText.meta.db_name, "PROD19C");
  assert.equal(cdbText.meta.instance_name, "PROD19C1");
  assert.equal(cdbText.meta.release, "19.23.0.0.0");
  assert.equal(cdbText.meta.rac, "YES");

  const real19cHtml = `<html><body>
<table>
  <tr><th>DB Name</th><th>DB Id</th><th>Unique Name</th><th>DB Role</th><th>Edition</th><th>Release</th><th>RAC</th><th>CDB</th></tr>
  <tr><td>PROD19C</td><td>4038575812</td><td>PROD19C</td><td>PRIMARY</td><td>EE</td><td>19.23.0.0.0</td><td>YES</td><td>YES</td></tr>
</table>
<table>
  <tr><th>Instance</th><th>Inst Num</th><th>Startup Time</th></tr>
  <tr><td>PROD19C2</td><td>2</td><td>01-Dec-26 00:00</td></tr>
</table>
<h3>Top 10 Foreground Events by Total Wait Time</h3>
<table>
  <tr><th>Event</th><th>Waits</th><th>Total Wait Time (sec)</th><th>Avg Wait</th><th>% DB time</th><th>Wait Class</th></tr>
  <tr><td>DB CPU</td><td></td><td>3600</td><td></td><td>50.0</td><td>DB CPU</td></tr>
  <tr><td>cell smart table scan</td><td>100000</td><td>1800</td><td>18ms</td><td>25.0</td><td>User I/O</td></tr>
</table>
<h3>Background Wait Events</h3>
<table>
  <tr><th>Event</th><th>Waits</th><th>Total Wait Time (sec)</th><th>Avg Wait</th><th>% DB time</th><th>Wait Class</th></tr>
  <tr><td>rdbms ipc message</td><td>50000</td><td>7200</td><td>144ms</td><td>0.0</td><td>Idle</td></tr>
</table>
<h3>Instance Activity Stats</h3>
<table>
  <tr><th>Statistic</th><th>Total</th><th>per Second</th><th>per Trans</th></tr>
  <tr><td>cell physical IO bytes eligible for predicate offload</td><td>107374182400</td><td>29826161</td><td>0.0</td></tr>
  <tr><td>cell physical IO interconnect bytes returned by smart scan</td><td>10737418240</td><td>2982616</td><td>0.0</td></tr>
</table>
<h3>SQL ordered by Elapsed Time</h3>
<table>
  <tr><th>Elapsed Time (s)</th><th>Executions</th><th>Elapsed Time per Exec (s)</th><th>%Total</th><th>%CPU</th><th>%IO</th><th>SQL Id</th><th>SQL Module</th></tr>
  <tr><td>1200.0</td><td>100</td><td>12.0</td><td>16.7</td><td>10.0</td><td>85.0</td><td>8c7f9x2k1m4n9</td><td>BILLING</td></tr>
</table>
<h3>SQL ordered by CPU Time</h3>
<table>
  <tr><th>CPU Time (s)</th><th>Executions</th><th>CPU Time per Exec (s)</th><th>%Total</th><th>Elapsed Time (s)</th><th>%CPU</th><th>%IO</th><th>SQL Id</th><th>SQL Module</th></tr>
  <tr><td>900.0</td><td>50</td><td>18.0</td><td>12.5</td><td>950.0</td><td>94.7</td><td>1.0</td><td>1a2b3c4d5e6f7</td><td>OTHER_MOD</td></tr>
</table>
</body></html>`;
  const cdbHtml = parseAwrHtml(real19cHtml);
  assert.equal(cdbHtml.meta.instance_name, "PROD19C2");
  assert.equal(cdbHtml.meta.release, "19.23.0.0.0");
  assert.equal(cdbHtml.meta.rac, "YES");
  assert.equal(cdbHtml.top_wait_events.length, 2, "Background Wait Events must not pollute top_wait_events");
  assert.equal(cdbHtml.smartscan_offload.eligible_gb, 100, "Instance Activity Stats bytes must not be treated as GB");
  assert.equal(cdbHtml.smartscan_offload.returned_gb, 10);
  assert.equal(cdbHtml.smartscan_offload.offload_savings_pct, 90);
  assert.equal(cdbHtml.top_sql.length, 1, "SQL ordered by CPU Time must not overwrite SQL ordered by Elapsed Time");
  assert.equal(cdbHtml.top_sql[0].sql_id, "8c7f9x2k1m4n9");
});

test("Pass-4 Exadata AWR regressions: Reverse Offload, columnar cache, physical read total bytes, and generateAwrSql EXADATA_CACHE", () => {
  const revSql = generateAwrSql({ beginSnap: 200, endSnap: 201 });
  assert.match(revSql, /cell physical IO bytes sent directly to DB node to balance CPU/);
  assert.match(revSql, /cell physical IO bytes eligible for smart IOs/);
  assert.match(revSql, /EXADATA_CACHE/);
  assert.match(revSql, /cell xrmem cache read hits/);

  const revAwr = `WORKLOAD REPOSITORY report for

DB Name         DB Id    Instance     Inst Num  Startup Time   Release     RAC
------------ ----------- ------------ -------- --------------- ----------- ---
EXADB         1122334455 EXADB1              1 01-Dec-26 00:00 19.23.0.0.0 YES

Instance Activity Stats
~~~~~~~~~~~~~~~~~~~~~~~
Statistic                                     Total     per Second     per Trans
-------------------------------- ------------------ -------------- -------------
physical read total bytes                         214,748,364,800   59,652,323.5   200,000.0
cell physical IO bytes eligible for predicate offload   107,374,182,400   29,826,161.8   100,000.0
cell physical IO interconnect bytes returned by smart scan  10,737,418,240    2,982,616.2    10,000.0
cell physical IO bytes sent directly to DB node to balance CPU  16,106,127,360    4,473,924.3    15,000.0
cell physical IO bytes saved by columnar cache          10,737,418,240    2,982,616.2    10,000.0
`;
  const parsed = parseAwr(revAwr);
  assert.equal(parsed.smartscan_offload.cell_physical_io_gb, 200);
  assert.equal(parsed.smartscan_offload.reverse_offload_gb, 15);
  assert.equal(parsed.smartscan_offload.columnar_saved_gb, 10);
});
