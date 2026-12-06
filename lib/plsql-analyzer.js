/**
 * Static Exadata 19c RAC SQL & PL/SQL Anti-Pattern Analyzer.
 * Zero-DB static analysis for .pkb, .pks, .sql, and stdin inputs.
 * Context-aware: distinguishes DDL vs DML, dictionary views vs user tables,
 * standalone/package-level UDFs vs local block helpers, and defensive handlers.
 */
import { formatHelp, formatToonArray, toonScalar, validateFields } from "./toon.js";

const SEVERITY_ORDER = { CRITICAL: 0, WARNING: 1, INFO: 2 };

const REMEDIATIONS = {
  "EXA-PLSQL-RBAR": "Replace row-by-row DML inside LOOP with explicit cursor FETCH BULK COLLECT LIMIT + FORALL or a single set-based SQL statement.",
  "EXA-COMMIT-IN-LOOP": "Move COMMIT outside the loop or batch commits to prevent Smart Flash Log log file sync surges and ORA-01555.",
  "EXA-UNBOUNDED-BULK": "Use an explicit cursor with FETCH cur BULK COLLECT INTO ... LIMIT 1000..5000 (or FETCH FIRST N ROWS ONLY) to prevent PGA exhaustion (ORA-04036/ORA-04030).",
  "EXA-NO-PRAGMA-UDF": "If invoked from SQL, add PRAGMA UDF to cut SQL-to-PL/SQL context switches (note: PL/SQL in SQL WHERE clauses still blocks Exadata Smart Scan offload).",
  "EXA-FUNC-ON-COL": "Rewrite predicate without wrapping the column in a function to preserve Exadata Storage Indexes (up to 24 columns / 8 guaranteed per 1 MB region), Partition Pruning, and B-Tree indexes; REGEXP_LIKE and UPPER/LOWER on large scans also raise CELLSRV CPU and Reverse Offload risk.",
  "EXA-NO-DIRECT-PATH": "Consider /*+ APPEND */ or /*+ ENABLE_PARALLEL_DML PARALLEL */ for bulk ETL loads; on Exadata HCC (QUERY HIGH/ARCHIVE HIGH) tables, conventional INSERT ... SELECT bypasses HCC compression and writes row-level/OLTP format instead of Compression Units (note: direct-path INSERT acquires an exclusive TM lock).",
  "EXA-APPEND-IN-LOOP": "Never use /*+ APPEND */ or /*+ APPEND_VALUES */ inside a LOOP: each iteration allocates new extents above HWM and acquires an exclusive TM lock; use FORALL or a single set-based INSERT /*+ APPEND */ ... SELECT outside the loop.",
  "EXA-OFFLOAD-DISABLED": "Do not disable Exadata Smart Scan or Storage Indexes via cell_offload_processing=FALSE, OPT_PARAM('cell_offload_processing', 'false'), _kcfis_storageidx_disabled=TRUE, or _serial_direct_read=NEVER in production code.",
  "EXA-PDML-NOT-ENABLED": "Parallel DML requires ALTER SESSION ENABLE PARALLEL DML (or the 12c+ /*+ ENABLE_PARALLEL_DML */ hint) to execute DML in parallel.",
  "EXA-UNUSABLE-IDX-DDL": "Append UPDATE INDEXES (or UPDATE GLOBAL INDEXES) to partition DDL to avoid leaving global indexes UNUSABLE.",
  "RAC-DYN-SQL-CONCAT": "Use bind variables with USING clause in dynamic SELECT/DML EXECUTE IMMEDIATE to avoid hard-parse storms and library cache mutex contention across RAC.",
  "RAC-SEQ-CONTENTION": "Use CACHE 10000 NOORDER (or SCALE EXTEND) on RAC sequences to eliminate enq: SQ - contention and Cache Fusion block pinging.",
  "EXA-SELECT-STAR": "Project only required columns instead of SELECT * so Exadata Smart Scan column projection avoids shipping unused data.",
  "PLSQL-SWALLOW-EXCEPTION": "Log full context with DBMS_UTILITY.FORMAT_ERROR_STACK and FORMAT_ERROR_BACKTRACE (or UTL_CALL_STACK) and re-raise via RAISE or RAISE_APPLICATION_ERROR instead of WHEN OTHERS THEN NULL.",
  "SQL-NOT-IN-NULL": "Replace NOT IN (SELECT ...) with NOT EXISTS (or enforce NOT NULL) so the optimizer can use a Hash Anti-Join and Smart Scan."
};

const DDL_VERBS_RE = /\b(CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE|COMMENT|PURGE|AUDIT|NOAUDIT|ANALYZE)\b/;
const DML_SELECT_RE = /\b(SELECT|INSERT|UPDATE|DELETE|MERGE)\b/;
const DICT_VIEW_RE = /\b((?:DBA|ALL|USER|CDB)_[A-Z0-9_$#]+|G?V\$[A-Z0-9_$#]+)\b/;
const SAFE_SWALLOW_HELPER_RE = /\b(DBMS_APPLICATION_INFO|DBMS_OUTPUT|DBMS_SESSION|DBMS_STATS|ALTER\s+SESSION)\b/;
const DELIBERATE_COMMENT_RE = /\b(deliberate|intentional|ignore|best[- ]effort|optional|non[- ]fatal|harmless|label|cleanup|must not fail|never fail|safe to ignore|axi-ignore)\b/i;

function isDictionarySql(text) {
  const upper = String(text || "").toUpperCase();
  return DICT_VIEW_RE.test(upper) || /\bFROM\s+DUAL\b/.test(upper);
}

function isSuppressed(rawLines, lineIdx, ruleId) {
  const check = (line) => {
    const m = String(line || "").match(/--\s*axi-ignore(?:\s+([A-Z0-9_-]+))?/i);
    if (!m) return false;
    return !m[1] || m[1].toUpperCase() === ruleId;
  };
  return check(rawLines[lineIdx]) || (lineIdx > 0 && check(rawLines[lineIdx - 1]));
}

/**
 * Strips -- and non-hint /* ... * / comments while preserving 1-based line numbers
 * and /*+ ... * / optimizer hints.
 *
 * @param {string} text - Raw SQL/PLSQL source
 * @returns {string} Preprocessed source with comments blanked
 */
export function stripCommentsPreserveHints(text) {
  const src = String(text || "");
  const closeQuoteMap = { "[": "]", "{": "}", "(": ")", "<": ">" };
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];

    const isNq = (ch === "n" || ch === "N") && (next === "q" || next === "Q") && src[i + 2] === "'";
    const isQ = (ch === "q" || ch === "Q") && next === "'";
    if (isNq || isQ) {
      const prefixLen = isNq ? 3 : 2;
      const openDelim = src[i + prefixLen];
      if (openDelim !== undefined) {
        const closeDelim = closeQuoteMap[openDelim] || openDelim;
        const closeIdx = src.indexOf(`${closeDelim}'`, i + prefixLen + 1);
        if (closeIdx !== -1) {
          out += src.slice(i, i + prefixLen);
          out += src.slice(i + prefixLen, closeIdx).replace(/[^\n]/g, " ");
          out += `${closeDelim}'`;
          i = closeIdx + 2;
          continue;
        }
      }
    }

    if (ch === "'") {
      out += "'";
      i++;
      while (i < src.length) {
        if (src[i] === "'" && src[i + 1] === "'") {
          out += "''";
          i += 2;
          continue;
        }
        out += src[i] === "\n" ? "\n" : " ";
        if (src[i] === "'") {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      while (i < src.length && src[i] !== "\n") {
        i++;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      const isHint = src[i + 2] === "+";
      const end = src.indexOf("*/", i + 2);
      if (end === -1) break;
      const chunk = src.slice(i, end + 2);
      if (isHint) {
        out += chunk;
      } else {
        out += chunk.replace(/[^\n]/g, " ");
      }
      i = end + 2;
      continue;
    }

    out += ch;
    i++;
  }
  return out;
}

function makeSnippet(rawLine) {
  const clean = String(rawLine || "").trim().replace(/\s+/g, " ");
  return clean.length > 90 ? `${clean.slice(0, 87)}...` : clean;
}

/**
 * Statically analyzes SQL / PL/SQL source for Exadata 19c RAC anti-patterns.
 *
 * @param {string} sourceText - Raw SQL or PL/SQL source
 * @param {object} [options={}] - { file?: string, limit?: number }
 * @returns {object} Structured analysis report
 */
export function analyzePlsqlSource(sourceText, options = {}) {
  const rawLines = String(sourceText || "").split(/\r?\n/);
  const cleaned = stripCommentsPreserveHints(sourceText);
  const cleanLines = cleaned.split(/\r?\n/);
  const findings = [];
  const seen = new Set();

  function addFinding(ruleId, severity, lineIdx, category, snippet) {
    if (isSuppressed(rawLines, lineIdx, ruleId)) return;
    const lineNo = lineIdx + 1;
    const key = `${ruleId}:${lineNo}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      rule_id: ruleId,
      severity,
      line: String(lineNo),
      category,
      snippet: makeSnippet(snippet)
    });
  }

  let loopDepth = 0;
  let loopStartIndices = [];
  let inPackageBody = false;
  let scopeStack = [];
  let inAnonymousBlock = false;
  let inSqlQuery = false;
  let parallelDmlSessionEnabled = false;

  for (let i = 0; i < cleanLines.length; i++) {
    const line = cleanLines[i];
    const upper = line.toUpperCase();
    const rawLine = rawLines[i] || line;
    const nextLineUpper = (cleanLines[i + 1] || "").toUpperCase();
    const prevLineUpper = (cleanLines[i - 1] || "").toUpperCase();

    // Track enclosing unit context for EXA-NO-PRAGMA-UDF
    if (/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:EDITIONABLE\s+|NONEDITIONABLE\s+)?PACKAGE\s+BODY\b/.test(upper)) {
      inPackageBody = true;
      inAnonymousBlock = false;
      scopeStack = [];
    } else if (/^\s*(?:DECLARE|BEGIN)\b/.test(upper) && !inPackageBody && scopeStack.length === 0) {
      inAnonymousBlock = true;
    } else if (/^\s*\/\s*$/.test(upper)) {
      inPackageBody = false;
      inAnonymousBlock = false;
      scopeStack = [];
    }

    const subprogMatch = upper.match(/^\s*(?:CREATE\s+(?:OR\s+REPLACE\s+)?)?(?:MEMBER\s+|STATIC\s+)?(PROCEDURE|FUNCTION)\s+([A-Z0-9_$#]+)/);
    const isStandaloneCreate = /^\s*CREATE\s+/.test(upper);
    const isTopLevelFunction = subprogMatch && subprogMatch[1] === "FUNCTION" && (isStandaloneCreate || (inPackageBody && scopeStack.length === 0 && !inAnonymousBlock));

    // Track active SQL statement context for EXA-FUNC-ON-COL
    if (/\b(SELECT|UPDATE|DELETE|MERGE)\b/.test(upper) && !/^\s*(IF|ELSIF|WHILE|CASE|WHEN|RETURN)\b/.test(upper) && !/:=/.test(upper)) {
      inSqlQuery = true;
    }
    if (inSqlQuery && /^\s*(IF|ELSIF|WHILE|CASE|RETURN)\b/.test(upper)) {
      inSqlQuery = false;
    }

    // Track session-level ENABLE PARALLEL DML
    if (/\bENABLE\s+PARALLEL\s+DML\b/.test(upper)) {
      parallelDmlSessionEnabled = true;
    }

    // Track LOOP depth
    if (/\bEND\s+LOOP\b/.test(upper)) {
      loopDepth = Math.max(0, loopDepth - 1);
      if (loopStartIndices.length > 0) loopStartIndices.pop();
    } else if (/\bLOOP\b/.test(upper) && !/\bFORALL\b/.test(prevLineUpper)) {
      loopDepth++;
      loopStartIndices.push(i);
    }

    // 1. EXA-PLSQL-RBAR
    const forallLookback = cleanLines.slice(Math.max(0, i - 3), i + 1).join(" ").toUpperCase();
    const bulkExcWindow = loopStartIndices.length > 0
      ? cleanLines.slice(loopStartIndices[loopStartIndices.length - 1], i + 1).join(" ").toUpperCase()
      : "";
    if (
      loopDepth > 0 &&
      /\b(INSERT\s+INTO|UPDATE\s+[A-Z0-9_$#."]+|DELETE\s+(?:FROM\s+)?[A-Z0-9_$#."]+|MERGE\s+INTO)\b/.test(upper) &&
      !/\bFORALL\b/.test(forallLookback) &&
      !/SQL%BULK_EXCEPTIONS/.test(bulkExcWindow)
    ) {
      addFinding("EXA-PLSQL-RBAR", "CRITICAL", i, "PL/SQL Performance", rawLine);
    }

    // 2. EXA-COMMIT-IN-LOOP (skip batched FETCH ... BULK COLLECT ... LIMIT loops)
    if (loopDepth > 0 && /^\s*COMMIT\b/.test(upper)) {
      const loopStart = loopStartIndices.length > 0 ? loopStartIndices[loopStartIndices.length - 1] : Math.max(0, i - 25);
      const currentLoopText = cleanLines.slice(loopStart, i + 1).join(" ").toUpperCase();
      const isBatchedBulkLoop = /\bBULK\s+COLLECT\s+INTO\b[\s\S]*\bLIMIT\b/.test(currentLoopText);
      if (!isBatchedBulkLoop) {
        addFinding("EXA-COMMIT-IN-LOOP", "CRITICAL", i, "Exadata Offload", rawLine);
      }
    }

    // 3. EXA-UNBOUNDED-BULK (skip dictionary views and bounded queries, including multi-line LIMIT)
    if (/\bBULK\s+COLLECT\s+INTO\b/.test(upper)) {
      const aheadLines = [];
      for (let k = i; k < Math.min(cleanLines.length, i + 5); k++) {
        aheadLines.push(cleanLines[k]);
        if (cleanLines[k].includes(";")) break;
      }
      const aheadWindow = aheadLines.join(" ").toUpperCase();
      const bulkWindow = cleanLines.slice(Math.max(0, i - 3), Math.min(cleanLines.length, i + 8)).join(" ").toUpperCase();
      if (!/\bLIMIT\b/.test(aheadWindow) && !isDictionarySql(bulkWindow) && !/\b(FETCH\s+FIRST|ROWNUM\s*<=)\b/.test(bulkWindow)) {
        addFinding("EXA-UNBOUNDED-BULK", "WARNING", i, "PL/SQL Performance", rawLine);
      }
    }

    // 4. EXA-NO-PRAGMA-UDF (only standalone CREATE FUNCTION or top-level PACKAGE BODY FUNCTION)
    if (subprogMatch) {
      const windowText = cleanLines.slice(i, Math.min(cleanLines.length, i + 15)).join("\n").toUpperCase();
      const hasBodyDecl = /\b(IS|AS)\b/.test(windowText);
      if (isTopLevelFunction && /\bRETURN\b/.test(`${upper} ${nextLineUpper}`)) {
        if (hasBodyDecl && !/\bPRAGMA\s+UDF\b/.test(windowText)) {
          addFinding("EXA-NO-PRAGMA-UDF", "INFO", i, "Exadata Offload", rawLine);
        }
      }
      if (hasBodyDecl) {
        scopeStack.push({ beginCount: 0 });
      }
    } else if (/^\s*BEGIN\b/.test(upper) && scopeStack.length > 0) {
      scopeStack[scopeStack.length - 1].beginCount++;
    } else if (/^\s*END(?:\s+[A-Z0-9_$#]+)?\s*;/.test(upper) && !/^\s*END\s+(?:IF|LOOP|CASE)\b/.test(upper) && scopeStack.length > 0) {
      const top = scopeStack[scopeStack.length - 1];
      if (top.beginCount > 0) top.beginCount--;
      if (top.beginCount === 0) scopeStack.pop();
    }

    // 5. EXA-FUNC-ON-COL (skip PL/SQL control flow, dictionary views, pseudo-columns, literals, and PL/SQL local vars/binds)
    if (inSqlQuery && !/^\s*(IF|ELSIF|WHILE|CASE|WHEN|RETURN)\b/.test(upper) && !/:=/.test(upper)) {
      const funcMatch = upper.match(/\b(?:WHERE|AND|OR|ON)\b[^;]*\b(?:TRUNC|TO_CHAR|TO_NUMBER|NVL|COALESCE|UPPER|LOWER|SUBSTR)\s*\(\s*([^),]+?)\s*(?:,[^)]*)?\)\s*(?:=|<>|!=|<|>|<=|>=|\bIN\b|\bBETWEEN\b|\bLIKE\b)/);
      const regexpMatch = upper.match(/\b(?:WHERE|AND|OR|ON)\b[^;]*\bREGEXP_LIKE\s*\(\s*([^),]+?)\s*,/);
      const matched = funcMatch || regexpMatch;
      if (matched) {
        const argExpr = matched[1].trim();
        const isPlsqlVarOrBind = /^(?:P_|V_|L_|G_|C_|:)/.test(argExpr);
        const isPseudoOrLiteral = /^(?:SYSDATE|SYSTIMESTAMP|CURRENT_DATE|CURRENT_TIMESTAMP|LOCALTIMESTAMP|USER|UID|NULL)$/.test(argExpr)
          || /^\d+(?:\.\d+)?$/.test(argExpr)
          || /^'/.test(argExpr);
        const sqlWindow = cleanLines.slice(Math.max(0, i - 6), Math.min(cleanLines.length, i + 3)).join(" ");
        if (!isPlsqlVarOrBind && !isPseudoOrLiteral && !isDictionarySql(sqlWindow)) {
          addFinding("EXA-FUNC-ON-COL", "WARNING", i, "Exadata Offload", rawLine);
        }
      }
    }

    // 6. EXA-APPEND-IN-LOOP, EXA-NO-DIRECT-PATH & EXA-PDML-NOT-ENABLED
    if (/\bINSERT\s+(?:\/\*[^*]*\*\/\s*)?INTO\b/.test(upper)) {
      const stmtWindow = cleanLines.slice(i, Math.min(cleanLines.length, i + 6)).join(" ").toUpperCase();
      const hasAppendHint = /\/\*\+\s*[^*]*\b(APPEND|APPEND_VALUES)\b/.test(stmtWindow);
      if (loopDepth > 0 && hasAppendHint && !/\bFORALL\b/.test(forallLookback)) {
        addFinding("EXA-APPEND-IN-LOOP", "CRITICAL", i, "Exadata Offload", rawLine);
      } else if (loopDepth === 0 && /\bSELECT\b/.test(stmtWindow) && !/\bFROM\s+DUAL\b/.test(stmtWindow) && !/\/\*\+\s*[^*]*\b(APPEND|APPEND_VALUES|ENABLE_PARALLEL_DML)\b/.test(stmtWindow)) {
        addFinding("EXA-NO-DIRECT-PATH", "INFO", i, "Exadata Offload", rawLine);
      }
    }
    if (/^\s*(?:INSERT|UPDATE|DELETE|MERGE)\b/.test(upper)) {
      const pdmlWindow = cleanLines.slice(i, Math.min(cleanLines.length, i + 4)).join(" ").toUpperCase();
      const hasDmlParallelHint = /\b(?:INSERT|UPDATE|DELETE|MERGE)\s+\/\*\+\s*[^*]*\bPARALLEL\b/.test(pdmlWindow);
      const hasEnablePdml = /\/\*\+\s*[^*]*\bENABLE_PARALLEL_DML\b/.test(pdmlWindow) || parallelDmlSessionEnabled;
      const isSerialAppendInsert = /\bINSERT\b/.test(upper) && /\/\*\+\s*[^*]*\bAPPEND\b/.test(pdmlWindow);
      if (hasDmlParallelHint && !hasEnablePdml && !isSerialAppendInsert) {
        addFinding("EXA-PDML-NOT-ENABLED", "WARNING", i, "Exadata Offload", rawLine);
      }
    }

    // 6b. EXA-OFFLOAD-DISABLED (system/session/hint offload or Storage Index disabling)
    const offloadCheckText = `${upper} ${rawLine.toUpperCase()}`;
    if (
      /\bCELL_OFFLOAD_PROCESSING\s*=\s*['"]?FALSE['"]?/.test(offloadCheckText) ||
      /\bOPT_PARAM\s*\(\s*['"]CELL_OFFLOAD_PROCESSING['"]\s*,?\s*['"]FALSE['"]\s*\)/.test(offloadCheckText) ||
      /\b_KCFIS_STORAGEIDX_DISABLED\s*=\s*['"]?TRUE['"]?/.test(offloadCheckText) ||
      /\b_SERIAL_DIRECT_READ\s*=\s*['"]?NEVER['"]?/.test(offloadCheckText)
    ) {
      const isAlterSystem = /\bALTER\s+SYSTEM\b/.test(offloadCheckText);
      addFinding("EXA-OFFLOAD-DISABLED", isAlterSystem ? "CRITICAL" : "WARNING", i, "Exadata Offload", rawLine);
    }

    // 7. EXA-UNUSABLE-IDX-DDL (direct SQL or raw EXECUTE IMMEDIATE string)
    const rawDdlWindow = rawLines.slice(i, Math.min(rawLines.length, i + 3)).join(" ").toUpperCase();
    if (/\bALTER\s+TABLE\b/.test(`${prevLineUpper} ${upper}`) && /\b(DROP|TRUNCATE|EXCHANGE|SPLIT|MERGE|MOVE|COALESCE)\s+(?:SUB)?PARTITIONS?\b/.test(upper)) {
      const ddlWindow = cleanLines.slice(i, Math.min(cleanLines.length, i + 3)).join(" ").toUpperCase();
      if (!/\bUPDATE\s+(?:GLOBAL\s+)?INDEXES\b/.test(ddlWindow)) {
        addFinding("EXA-UNUSABLE-IDX-DDL", "CRITICAL", i, "Partitioning", rawLine);
      }
    } else if (/\bEXECUTE\s+IMMEDIATE\b/.test(upper) && /\bALTER\s+TABLE\b[^;]*\b(DROP|TRUNCATE|EXCHANGE|SPLIT|MERGE|MOVE|COALESCE)\s+(?:SUB)?PARTITIONS?\b/.test(rawDdlWindow)) {
      if (!/\bUPDATE\s+(?:GLOBAL\s+)?INDEXES\b/.test(rawDdlWindow)) {
        addFinding("EXA-UNUSABLE-IDX-DDL", "CRITICAL", i, "Partitioning", rawLine);
      }
    }

    // 8. RAC-DYN-SQL-CONCAT (skip Oracle DDL and DBMS_ASSERT-only structural identifiers)
    if (/\bEXECUTE\s+IMMEDIATE\b/.test(upper)) {
      const dynClean = cleanLines.slice(i, Math.min(cleanLines.length, i + 4)).join(" ").toUpperCase();
      const dynRaw = rawLines.slice(i, Math.min(rawLines.length, i + 4)).join(" ").toUpperCase();
      if (dynClean.includes("||") && !/\bUSING\b/.test(dynClean)) {
        const isDdl = DDL_VERBS_RE.test(dynRaw) && !DML_SELECT_RE.test(dynRaw.replace(/\b(CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE)\b[\s\S]*/, ""))
          ? true
          : /^\s*EXECUTE\s+IMMEDIATE\s+['"]\s*(?:CREATE|ALTER|DROP|GRANT|REVOKE|TRUNCATE|COMMENT|PURGE|AUDIT|NOAUDIT|ANALYZE)\b/.test(dynRaw);
        const hasAssert = /\bDBMS_ASSERT\./.test(dynClean);
        const hasLiteralConcatInPredicate = /\b(?:WHERE|VALUES|SET)\b[^;]*\|\|/.test(dynRaw);
        if (!isDdl && DML_SELECT_RE.test(dynRaw) && !(hasAssert && !hasLiteralConcatInPredicate)) {
          const sev = loopDepth > 0 ? "CRITICAL" : "WARNING";
          addFinding("RAC-DYN-SQL-CONCAT", sev, i, "RAC Concurrency", rawLine);
        }
      }
    }

    // 9. RAC-SEQ-CONTENTION
    if (/\b(?:CREATE|ALTER)\s+SEQUENCE\b/.test(upper)) {
      const seqWindow = cleanLines.slice(i, Math.min(cleanLines.length, i + 4)).join(" ").toUpperCase();
      const cacheMatch = seqWindow.match(/\bCACHE\s+(\d+)\b/);
      const hasSmallCache = cacheMatch && Number(cacheMatch[1]) < 1000;
      if (/\bNOCACHE\b/.test(seqWindow) || /\bORDER\b/.test(seqWindow) || hasSmallCache) {
        addFinding("RAC-SEQ-CONTENTION", "WARNING", i, "RAC Concurrency", rawLine);
      }
    }

    // 10. EXA-SELECT-STAR (skip dual, EXISTS, pagination wrappers, and dictionary views)
    if (/\bSELECT\s+\*\s+FROM\b/.test(upper)) {
      const starWindow = cleanLines.slice(i, Math.min(cleanLines.length, i + 4)).join(" ").toUpperCase();
      const isPagination = /\bSELECT\s+\*\s+FROM\s*\(/.test(upper);
      const isExists = /\bEXISTS\s*\(\s*SELECT\s+\*/.test(`${prevLineUpper} ${upper}`);
      if (!isPagination && !isExists && !isDictionarySql(starWindow)) {
        addFinding("EXA-SELECT-STAR", "WARNING", i, "Exadata Offload", rawLine);
      }
    }

    // 11. PLSQL-SWALLOW-EXCEPTION (skip observability/stats helpers and deliberate comments)
    if (/\bWHEN\s+OTHERS\s+THEN\s+NULL\s*;/.test(`${upper} ${nextLineUpper}`)) {
      const blockClean = cleanLines.slice(Math.max(0, i - 15), i + 1).join(" ").toUpperCase();
      const blockRaw = rawLines.slice(Math.max(0, i - 3), Math.min(rawLines.length, i + 2)).join(" ");
      const hasDeliberateComment = DELIBERATE_COMMENT_RE.test(blockRaw);
      const hasDml = /\b(INSERT\s+INTO|UPDATE\s+[A-Z0-9_$#."]+|DELETE\s+(?:FROM\s+)?[A-Z0-9_$#."]+|MERGE\s+INTO)\b/.test(blockClean);
      const onlySafeHelper = SAFE_SWALLOW_HELPER_RE.test(blockClean) && !hasDml;
      if (!hasDeliberateComment && !onlySafeHelper) {
        addFinding("PLSQL-SWALLOW-EXCEPTION", hasDml ? "CRITICAL" : "WARNING", i, "Reliability", rawLine);
      }
    }

    // 12. SQL-NOT-IN-NULL
    if (/\bNOT\s+IN\s*\(\s*SELECT\b/.test(`${upper} ${nextLineUpper}`)) {
      const notInWindow = cleanLines.slice(i, Math.min(cleanLines.length, i + 5)).join(" ");
      if (!isDictionarySql(notInWindow)) {
        addFinding("SQL-NOT-IN-NULL", "WARNING", i, "Exadata Offload", rawLine);
      }
    }

    if (inSqlQuery && /;/.test(upper)) {
      inSqlQuery = false;
    }
  }

  findings.sort((a, b) => (SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]) || (Number(a.line) - Number(b.line)));

  const limit = options.limit && Number(options.limit) > 0 ? Number(options.limit) : findings.length;
  const limitedFindings = findings.slice(0, limit);

  const uniqueRules = [...new Set(limitedFindings.map(f => f.rule_id))];
  const remediations = uniqueRules.map(rule_id => ({
    rule_id,
    recommendation: REMEDIATIONS[rule_id] || "Review execution plan and Exadata offload eligibility."
  }));

  return {
    file: options.file || "<stdin>",
    total_lines: rawLines.length,
    findings_count: findings.length,
    critical_count: findings.filter(f => f.severity === "CRITICAL").length,
    warning_count: findings.filter(f => f.severity === "WARNING").length,
    info_count: findings.filter(f => f.severity === "INFO").length,
    findings: limitedFindings,
    remediations
  };
}

/**
 * Formats a static PL/SQL analysis report in TOON format.
 *
 * @param {object} report - Output of analyzePlsqlSource()
 * @param {object} [options={}] - { fields?: string }
 * @returns {string} TOON output
 */
export function formatPlsqlAnalysisToon(report, options = {}) {
  const allowed = ["rule_id", "severity", "line", "category", "snippet"];
  if (options.fields) {
    const check = validateFields(options.fields, allowed);
    if (!check.ok) {
      return {
        error: `error: unknown field ${toonScalar(check.invalid)}\n${formatHelp([`valid fields: ${check.allowed.join(", ")}`])}`
      };
    }
  }

  const lines = [
    "plsql_analysis_summary:",
    "  data_source: file",
    `  file: ${toonScalar(report.file)}`,
    `  total_lines: ${report.total_lines}`,
    `  findings_count: ${report.findings_count}`,
    `  critical_count: ${report.critical_count}`,
    `  warning_count: ${report.warning_count}`,
    `  info_count: ${report.info_count}`,
    `  scope_note: "static pattern scan only; verify runtime plans with xplan --live or awr --file"`,
    ""
  ];

  if (report.findings.length === 0) {
    lines.push("findings: 0 Exadata/RAC anti-patterns detected");
  } else {
    lines.push(formatToonArray("findings", allowed, report.findings, report.findings_count, options.fields).trimEnd());
    lines.push("");
    lines.push(formatToonArray("remediations", ["rule_id", "recommendation"], report.remediations).trimEnd());
  }

  lines.push("");
  lines.push(formatHelp([
    `Run \`oracle-exadata-axi source --file ${report.file} --lines 1:200\` to inspect flagged lines`,
    "Run `oracle-exadata-axi xplan --sql-id <id> --live` to verify Exadata Storage Index / Smart Scan plans"
  ]).trimEnd());

  return `${lines.join("\n")}\n`;
}
