import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzePlsqlSource, formatPlsqlAnalysisToon, stripCommentsPreserveHints } from "../lib/plsql-analyzer.js";

test("stripCommentsPreserveHints removes -- and /* */ comments while keeping /*+ hints */ and line count", () => {
  const src = [
    "-- INSERT INTO foo VALUES (1);",
    "/* SELECT * FROM bar; */",
    "INSERT /*+ APPEND PARALLEL(4) */ INTO cdr_tgt SELECT col1 FROM cdr_src;"
  ].join("\n");
  const stripped = stripCommentsPreserveHints(src);
  assert.equal(stripped.split("\n").length, 3);
  assert.doesNotMatch(stripped, /INSERT INTO foo/);
  assert.doesNotMatch(stripped, /SELECT \* FROM bar/);
  assert.match(stripped, /\/\*\+ APPEND PARALLEL\(4\) \*\//);
});

test("analyzePlsqlSource detects all 12 Exadata/RAC static anti-patterns", () => {
  const sample = `
CREATE OR REPLACE PACKAGE BODY telco_dwh_pkg AS
  FUNCTION calc_fee(p_id NUMBER) RETURN NUMBER IS
  BEGIN
    RETURN p_id * 2;
  END;

  PROCEDURE load_cdrs IS
    TYPE t_ids IS TABLE OF NUMBER;
    v_ids t_ids;
  BEGIN
    SELECT id BULK COLLECT INTO v_ids FROM src_cdrs;
    FOR r IN (SELECT * FROM stage_cdrs WHERE TRUNC(call_date) = DATE '2026-12-01' AND id NOT IN (SELECT id FROM bad_ids)) LOOP
      INSERT INTO target_cdrs VALUES (r.id);
      COMMIT;
    END LOOP;
    INSERT INTO summary_cdrs SELECT col1 FROM target_cdrs;
    EXECUTE IMMEDIATE 'DELETE FROM target_cdrs WHERE batch_id = ' || v_batch_id;
    EXECUTE IMMEDIATE 'ALTER TABLE target_cdrs DROP PARTITION p_old';
  EXCEPTION
    WHEN OTHERS THEN NULL;
  END;
END telco_dwh_pkg;
/
CREATE SEQUENCE seq_cdr_id NOCACHE ORDER;
`;

  const report = analyzePlsqlSource(sample, { file: "telco_dwh_pkg.pkb" });
  const ids = new Set(report.findings.map(f => f.rule_id));

  for (const expected of [
    "EXA-NO-PRAGMA-UDF",
    "EXA-UNBOUNDED-BULK",
    "EXA-SELECT-STAR",
    "EXA-FUNC-ON-COL",
    "SQL-NOT-IN-NULL",
    "EXA-PLSQL-RBAR",
    "EXA-COMMIT-IN-LOOP",
    "EXA-NO-DIRECT-PATH",
    "RAC-DYN-SQL-CONCAT",
    "PLSQL-SWALLOW-EXCEPTION",
    "RAC-SEQ-CONTENTION"
  ]) {
    assert.ok(ids.has(expected), `Expected rule ${expected} to trigger`);
  }
});

test("analyzePlsqlSource detects EXA-UNUSABLE-IDX-DDL and suppresses clean code", () => {
  const ddl = "ALTER TABLE telco_cdr DROP PARTITION p202601;\n";
  const ddlReport = analyzePlsqlSource(ddl, { file: "maint.sql" });
  assert.ok(ddlReport.findings.some(f => f.rule_id === "EXA-UNUSABLE-IDX-DDL"));

  const clean = `
CREATE OR REPLACE PACKAGE BODY clean_etl AS
  FUNCTION fast_fn(p_val NUMBER) RETURN NUMBER IS
    PRAGMA UDF;
  BEGIN
    RETURN p_val + 1;
  END;

  PROCEDURE load_clean IS
    TYPE t_rows IS TABLE OF NUMBER;
    v_rows t_rows;
  BEGIN
    SELECT id BULK COLLECT INTO v_rows FROM src_tbl LIMIT 5000;
    FORALL i IN 1 .. v_rows.COUNT
      INSERT INTO tgt_tbl (id) VALUES (v_rows(i));
    INSERT /*+ APPEND PARALLEL(8) */ INTO agg_tbl SELECT col1 FROM tgt_tbl;
    COMMIT;
  END;
END clean_etl;
`;
  const cleanReport = analyzePlsqlSource(clean, { file: "clean_etl.pkb" });
  assert.equal(cleanReport.findings_count, 0);
  const toon = formatPlsqlAnalysisToon(cleanReport);
  assert.match(toon, /findings: 0 Exadata\/RAC anti-patterns detected/);
  assert.match(toon, /scope_note:/);
});

test("false-positive regression suite: deploy DDL, dictionary views, local helpers, and defensive handlers", () => {
  const deployScript = `
DECLARE
  TYPE t_deps IS TABLE OF VARCHAR2(128);
  v_deps t_deps;
  v_mode VARCHAR2(16) := 'FULL';
  FUNCTION id_key(p_val VARCHAR2) RETURN VARCHAR2 IS
  BEGIN
    RETURN UPPER(TRIM(p_val));
  END;
  FUNCTION lit(p_txt VARCHAR2) RETURN VARCHAR2 IS
  BEGIN
    RETURN '''' || p_txt || '''';
  END;
BEGIN
  SELECT name BULK COLLECT INTO v_deps FROM dba_dependencies WHERE referenced_name = 'TELCO_DWH_PKG';
  SELECT object_name BULK COLLECT INTO v_deps FROM all_objects WHERE UPPER(status) = 'UNUSABLE';
  IF 1 = 1 AND UPPER(v_mode) = 'FULL' THEN
    BEGIN
      DBMS_APPLICATION_INFO.SET_ACTION('DEPLOY_TELCO_DWH');
    EXCEPTION
      WHEN OTHERS THEN NULL;
    END;
  END IF;
  BEGIN
    DBMS_OUTPUT.PUT_LINE('info');
  EXCEPTION
    -- deliberate: info output must never fail deploy
    WHEN OTHERS THEN NULL;
  END;
  EXECUTE IMMEDIATE 'GRANT EXECUTE ON ' || DBMS_ASSERT.ENQUOTE_NAME('TELCO_DWH_PKG') || ' TO telco_etl';
  EXECUTE IMMEDIATE 'CREATE OR REPLACE SYNONYM telco_lib FOR ' || DBMS_ASSERT.ENQUOTE_NAME('TELCO_LIB');
  SELECT * FROM dual;
  IF EXISTS (SELECT * FROM dba_indexes WHERE table_name = 'CDR_DATA' AND UPPER(status) = 'UNUSABLE') THEN
    NULL;
  END IF;
  SELECT col1 FROM target_tbl WHERE 1 = 1; -- axi-ignore
END;
/
`;

  const report = analyzePlsqlSource(deployScript, { file: "deploy_telco_dwh_master.sql" });
  assert.equal(report.findings_count, 0, `Unexpected findings: ${JSON.stringify(report.findings)}`);
});

test("Oracle 19c+ analyzer rules: batched BULK COLLECT + COMMIT, EXA-PDML-NOT-ENABLED, MERGE PARTITIONS, SCALE EXTEND", () => {
  const batchedLoop = `
CREATE OR REPLACE PROCEDURE batch_proc IS
  CURSOR c_cur IS SELECT id FROM cdr_stage;
  TYPE t_ids IS TABLE OF NUMBER;
  v_ids t_ids;
BEGIN
  OPEN c_cur;
  LOOP
    FETCH c_cur BULK COLLECT INTO v_ids LIMIT 1000;
    EXIT WHEN v_ids.COUNT = 0;
    FORALL i IN 1 .. v_ids.COUNT SAVE EXCEPTIONS
      INSERT INTO cdr_tgt (id) VALUES (v_ids(i));
    COMMIT;
  END LOOP;
  CLOSE c_cur;
END;
`;
  const batchedReport = analyzePlsqlSource(batchedLoop, { file: "batch_proc.sql" });
  assert.equal(batchedReport.findings_count, 0, `Unexpected findings: ${JSON.stringify(batchedReport.findings)}`);

  const pdmlAndMerge = `
UPDATE /*+ PARALLEL(8) */ cdr_fact SET status = 'CLOSED' WHERE call_date < DATE '2026-01-01';
ALTER TABLE cdr_fact MERGE PARTITIONS p_202501, p_202502 INTO PARTITION p_2025_q1;
CREATE SEQUENCE seq_rac NOCACHE;
`;
  const r2 = analyzePlsqlSource(pdmlAndMerge, { file: "pdml.sql" });
  const ids = new Set(r2.findings.map(f => f.rule_id));
  assert.ok(ids.has("EXA-PDML-NOT-ENABLED"));
  assert.ok(ids.has("EXA-UNUSABLE-IDX-DDL"));
  assert.ok(ids.has("RAC-SEQ-CONTENTION"));
  const seqRem = r2.remediations.find(r => r.rule_id === "RAC-SEQ-CONTENTION");
  assert.match(seqRem.recommendation, /SCALE EXTEND/);
});

test("Pass-2 PL/SQL analyzer regressions: nested vs package UDFs, PDML subquery hint, SYSDATE, CACHE 20, COALESCE, multi-line LIMIT", () => {
  const src = `
CREATE OR REPLACE PACKAGE BODY cdr_pkg AS
  PROCEDURE helper_proc IS
    FUNCTION local_helper(p_x NUMBER) RETURN NUMBER IS
    BEGIN
      RETURN p_x + 1;
    END local_helper;
  BEGIN
    INSERT INTO tgt_tbl SELECT /*+ PARALLEL(s, 8) */ col1 FROM src_tbl s WHERE TRUNC(SYSDATE) <= s.call_date;
  END helper_proc;

  FUNCTION top_udf(p_id NUMBER) RETURN NUMBER IS
  BEGIN
    RETURN p_id * 2;
  END top_udf;

  PROCEDURE bulk_proc IS
    CURSOR c_cur IS SELECT id FROM src_tbl;
    TYPE t_ids IS TABLE OF NUMBER;
    v_ids t_ids;
  BEGIN
    OPEN c_cur;
    LOOP
      FETCH c_cur BULK COLLECT INTO v_ids
      LIMIT 1000;
      EXIT WHEN v_ids.COUNT = 0;
    END LOOP;
    CLOSE c_cur;
  END bulk_proc;
END cdr_pkg;
/
CREATE SEQUENCE seq_small CACHE 20;
ALTER TABLE cdr_fact COALESCE PARTITION;
`;

  const report = analyzePlsqlSource(src, { file: "cdr_pkg.pkb" });
  const rules = report.findings.map(f => f.rule_id);
  assert.ok(rules.includes("EXA-NO-PRAGMA-UDF"), "Expected top_udf after helper_proc to trigger EXA-NO-PRAGMA-UDF");
  assert.equal(report.findings.filter(f => f.rule_id === "EXA-NO-PRAGMA-UDF").length, 1, "local_helper must not trigger EXA-NO-PRAGMA-UDF");
  assert.ok(!rules.includes("EXA-PDML-NOT-ENABLED"), "Subquery PARALLEL hint must not trigger EXA-PDML-NOT-ENABLED");
  assert.ok(!rules.includes("EXA-FUNC-ON-COL"), "TRUNC(SYSDATE) must not trigger EXA-FUNC-ON-COL");
  assert.ok(!rules.includes("EXA-UNBOUNDED-BULK"), "Multi-line LIMIT 1000 must not trigger EXA-UNBOUNDED-BULK");
  assert.ok(rules.includes("RAC-SEQ-CONTENTION"), "CACHE 20 must trigger RAC-SEQ-CONTENTION");
  assert.ok(rules.includes("EXA-UNUSABLE-IDX-DDL"), "COALESCE PARTITION must trigger EXA-UNUSABLE-IDX-DDL");
});

test("Pass-3 PL/SQL analyzer regressions: Oracle q'[don't]' alternative quote literals", () => {
  const src = `
CREATE OR REPLACE PACKAGE BODY quote_pkg AS
  PROCEDURE p_test IS
    v_msg VARCHAR2(100) := q'[It's an Exadata test with an unmatched apostrophe]';
  BEGIN
    FOR r IN (SELECT col1 FROM cdr_tbl) LOOP
      INSERT INTO target_tbl VALUES (r.col1);
    END LOOP;
  END p_test;
END quote_pkg;
`;
  const report = analyzePlsqlSource(src, { file: "quote_pkg.pkb" });
  assert.ok(report.findings.some(f => f.rule_id === "EXA-PLSQL-RBAR"), "q'[...]' apostrophe must not swallow subsequent code");
});

test("Pass-4 Exadata static rules: EXA-APPEND-IN-LOOP, EXA-OFFLOAD-DISABLED, REGEXP_LIKE, COALESCE, and DUAL skip", () => {
  const src = `
CREATE OR REPLACE PACKAGE BODY exa_pass4 AS
  PROCEDURE bad_loop IS
  BEGIN
    FOR r IN (SELECT id FROM src_cdrs) LOOP
      INSERT /*+ APPEND */ INTO tgt_cdrs VALUES (r.id);
    END LOOP;
    INSERT INTO dual_log SELECT 1 FROM dual;
    EXECUTE IMMEDIATE 'ALTER SYSTEM SET cell_offload_processing = FALSE';
  END bad_loop;

  PROCEDURE bad_predicates IS
    v_cnt NUMBER;
  BEGIN
    SELECT COUNT(*) INTO v_cnt
    FROM cdr_fact
    WHERE REGEXP_LIKE(msisdn, '^90532')
      AND COALESCE(region_code, 'UNK') = 'IST';
  END bad_predicates;
END exa_pass4;
`;
  const report = analyzePlsqlSource(src, { file: "exa_pass4.pkb" });
  const rules = report.findings.map(f => f.rule_id);
  assert.ok(rules.includes("EXA-APPEND-IN-LOOP"), "Expected EXA-APPEND-IN-LOOP for APPEND inside LOOP");
  assert.ok(!rules.includes("EXA-NO-DIRECT-PATH"), "Must not recommend APPEND inside LOOP or on FROM DUAL");
  assert.ok(rules.includes("EXA-OFFLOAD-DISABLED"), "Expected EXA-OFFLOAD-DISABLED for cell_offload_processing = FALSE");
  assert.equal(report.findings.find(f => f.rule_id === "EXA-OFFLOAD-DISABLED")?.severity, "CRITICAL");
  assert.equal(report.findings.filter(f => f.rule_id === "EXA-FUNC-ON-COL").length, 2, "Expected REGEXP_LIKE and COALESCE on columns to trigger EXA-FUNC-ON-COL");
});
