/**
 * Historical AWR interval SQL generator (DBA_HIST_* views).
 */

/**
 * Generates read-only SQL to list recent AWR snapshots from DBA_HIST_SNAPSHOT.
 *
 * @param {number} [limit=15] - Max snapshot rows to return
 * @returns {string} Pipe-delimited SQL query
 */
export function generateAwrSnapshotsSql(limit = 15) {
  const safeLimit = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), 100) : 15;
  return `SELECT snap_id || '|' || instance_number || '|' ||
       TO_CHAR(begin_interval_time, 'YYYY-MM-DD HH24:MI') || '|' ||
       TO_CHAR(end_interval_time, 'YYYY-MM-DD HH24:MI')
FROM dba_hist_snapshot
WHERE dbid = (SELECT dbid FROM v$database)
ORDER BY snap_id DESC, instance_number ASC
FETCH FIRST ${safeLimit} ROWS ONLY`;
}

/**
 * Generates historical AWR delta SQL for DBA_HIST_* tables across snapshot bounds.
 *
 * @param {object} options - Query parameters
 * @param {number|string} options.beginSnap - Begin snapshot ID
 * @param {number|string} options.endSnap - End snapshot ID
 * @param {number|string|null} [options.dbid=null] - Optional DBID
 * @param {number|string|null} [options.instId=null] - Optional instance number
 * @returns {string} Formatted SQL query string
 */
export function generateAwrSql(options = {}) {
  const beginSnap = parseInt(String(options.beginSnap), 10);
  const endSnap = parseInt(String(options.endSnap), 10);

  if (!Number.isFinite(beginSnap) || !Number.isFinite(endSnap) || beginSnap <= 0 || endSnap <= 0) {
    throw new Error("beginSnap and endSnap are required positive integers");
  }
  if (beginSnap >= endSnap) {
    throw new Error("beginSnap must be strictly less than endSnap");
  }

  const dbidFilter = options.dbid ? `AND s.dbid = ${parseInt(String(options.dbid), 10)}` : "AND s.dbid = (SELECT dbid FROM v$database)";
  const instFilter = options.instId ? `AND s.instance_number = ${parseInt(String(options.instId), 10)}` : "";

  return `-- ============================================================================
-- AWR Interval Metrics & Decomposition SQL (DBA_HIST_* Views)
-- Scope: Oracle Exadata 19c / 23ai RAC
-- Snapshots: ${beginSnap} to ${endSnap}
-- TIER: T1 | OBSERVE | Safe read-only historical decomposition
-- ============================================================================

WITH snap_bounds AS (
  SELECT
    s.dbid,
    s.con_id,
    s.instance_number,
    sb.snap_id AS begin_snap_id,
    s.snap_id AS end_snap_id,
    sb.end_interval_time AS begin_interval_time,
    s.end_interval_time AS end_interval_time,
    CASE WHEN sb.startup_time = s.startup_time THEN 1 ELSE 0 END AS same_startup,
    EXTRACT(DAY FROM (s.end_interval_time - sb.end_interval_time))*86400 +
    EXTRACT(HOUR FROM (s.end_interval_time - sb.end_interval_time))*3600 +
    EXTRACT(MINUTE FROM (s.end_interval_time - sb.end_interval_time))*60 +
    EXTRACT(SECOND FROM (s.end_interval_time - sb.end_interval_time)) AS duration_sec
  FROM dba_hist_snapshot s
  JOIN dba_hist_snapshot sb
    ON sb.dbid = s.dbid
   AND sb.con_id = s.con_id
   AND sb.instance_number = s.instance_number
   AND sb.snap_id = ${beginSnap}
  WHERE s.snap_id = ${endSnap}
    ${dbidFilter}
    ${instFilter}
),
sysstat_delta AS (
  SELECT
    s2.instance_number,
    s2.stat_name,
    CASE WHEN b.same_startup = 1 THEN GREATEST(s2.value - s1.value, 0) ELSE s2.value END AS delta_value
  FROM dba_hist_sysstat s1
  JOIN dba_hist_sysstat s2
    ON s1.dbid = s2.dbid
   AND s1.con_id = s2.con_id
   AND s1.instance_number = s2.instance_number
   AND s1.stat_id = s2.stat_id
  JOIN snap_bounds b
    ON b.dbid = s2.dbid
   AND b.con_id = s2.con_id
   AND b.instance_number = s2.instance_number
  WHERE s1.snap_id = ${beginSnap}
    AND s2.snap_id = ${endSnap}
    ${dbidFilter.replace(/s\./g, "s1.")}
    ${instFilter.replace(/s\./g, "s1.")}
),
system_event_delta AS (
  SELECT
    e2.instance_number,
    e2.event_name,
    e2.wait_class,
    CASE WHEN b.same_startup = 1 THEN GREATEST(e2.total_waits - e1.total_waits, 0) ELSE e2.total_waits END AS delta_waits,
    CASE WHEN b.same_startup = 1 THEN GREATEST(e2.time_waited_micro - e1.time_waited_micro, 0) ELSE e2.time_waited_micro END AS delta_time_us
  FROM dba_hist_system_event e1
  JOIN dba_hist_system_event e2
    ON e1.dbid = e2.dbid
   AND e1.con_id = e2.con_id
   AND e1.instance_number = e2.instance_number
   AND e1.event_id = e2.event_id
  JOIN snap_bounds b
    ON b.dbid = e2.dbid
   AND b.con_id = e2.con_id
   AND b.instance_number = e2.instance_number
  WHERE e1.snap_id = ${beginSnap}
    AND e2.snap_id = ${endSnap}
    AND e2.wait_class <> 'Idle'
    ${dbidFilter.replace(/s\./g, "e1.")}
    ${instFilter.replace(/s\./g, "e1.")}
)
SELECT
  'SNAPSHOT_SUMMARY' AS metric_type,
  TO_CHAR(MIN(begin_interval_time), 'YYYY-MM-DD HH24:MI:SS') AS begin_time,
  TO_CHAR(MAX(end_interval_time), 'YYYY-MM-DD HH24:MI:SS') AS end_time,
  ROUND(MAX(duration_sec)/60, 2) AS duration_min,
  COUNT(DISTINCT instance_number) AS instances
FROM snap_bounds
UNION ALL
SELECT
  'EXADATA_OFFLOAD',
  stat_name,
  NULL,
  ROUND(SUM(delta_value) / (1024*1024*1024), 2),
  NULL
FROM sysstat_delta
WHERE stat_name IN (
  'cell physical IO bytes eligible for predicate offload',
  'cell physical IO bytes eligible for smart IOs',
  'cell physical IO interconnect bytes returned by smart scan',
  'cell physical IO bytes sent directly to DB node to balance CPU',
  'cell physical IO bytes saved by storage index',
  'cell physical IO bytes saved by columnar cache',
  'cell IO uncompressed bytes'
)
GROUP BY stat_name
UNION ALL
SELECT
  'EXADATA_CACHE',
  stat_name,
  NULL,
  SUM(delta_value),
  NULL
FROM sysstat_delta
WHERE stat_name IN (
  'cell flash cache read hits',
  'cell RDMA reads',
  'cell pmem cache read hits',
  'cell xrmem cache read hits',
  'physical read total IO requests'
)
GROUP BY stat_name
UNION ALL
SELECT
  'CACHE_FUSION',
  stat_name,
  NULL,
  SUM(delta_value),
  NULL
FROM sysstat_delta
WHERE stat_name IN (
  'gc cr blocks received',
  'gc current blocks received',
  'gc cr block receive time',
  'gc current block receive time',
  'gc blocks lost'
)
GROUP BY stat_name
UNION ALL
SELECT * FROM (
  SELECT
    'TOP_WAIT_EVENT' AS metric_type,
    event_name AS begin_time,
    wait_class AS end_time,
    ROUND(SUM(delta_time_us) / 1e6, 2) AS duration_min,
    SUM(delta_waits) AS instances
  FROM system_event_delta
  GROUP BY event_name, wait_class
  ORDER BY SUM(delta_time_us) DESC
  FETCH FIRST 10 ROWS ONLY
);
`;
}
