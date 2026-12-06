/**
 * Oracle SQL client resolution, lazy binary probing, .env discovery,
 * read-only SQL/connection validation, audit logging, and secret redaction.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";

/**
 * Redacts credentials, passwords, and bearer tokens from text.
 *
 * @param {string} text - Input text
 * @returns {string} Redacted text
 */
export function redactSecrets(text) {
  if (!text) return text;
  let out = String(text);
  out = out.replace(/((?:oracle|jdbc:oracle:thin):(?:[^@\s]+)@)([^\s,}]+)/gi, "$1[REDACTED]");
  out = out.replace(/(password|pwd|secret)=[^&\s]+/gi, "$1=[REDACTED]");
  out = out.replace(/\/[^@\s]+@/g, "/[REDACTED]@");
  out = out.replace(/((?:ORACLE_PASSWORD|ORACLE_PWD|PASSWORD|PASSWD|PWD|TOKEN|SECRET|API_KEY|PRIVATE_KEY|AUTH|TNS_ADMIN|ORACLE_WALLET)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi, "$1[REDACTED]");
  out = out.replace(/("?[A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|PWD|API_KEY|PRIVATE_KEY|AUTH|WALLET)[A-Z0-9_]*"?\s*:\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi, "$1\"[REDACTED]\"");
  out = out.replace(/Bearer\s+[a-zA-Z0-9_\-\.]+/gi, "Bearer [REDACTED]");
  out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED-JWT]");
  out = out.replace(/wallet_[A-Za-z0-9_.-]+\.zip/gi, "wallet_[REDACTED].zip");
  return out;
}

/**
 * Redacts a single cell value if its column name is secret-like.
 *
 * @param {string} field - Column name
 * @param {string} value - Cell value
 * @returns {string} Sanitized cell value
 */
export function sanitizeSecretField(field, value) {
  if (/(password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key|wallet|connect|connection|conn|dsn|url|auth|credential)/i.test(String(field || ""))) {
    return "<redacted>";
  }
  return redactSecrets(String(value ?? "")).trim();
}

/**
 * Redacts secret-like columns in pipe-delimited SQL*Plus/SQLcl output.
 *
 * @param {string} value - Raw SQL output
 * @returns {string} Sanitized SQL output
 */
export function sanitizeSecretColumns(value) {
  const lines = String(value ?? "").split(/\r?\n/);
  if (lines.length === 0) return "";
  const header = lines.find(line => line.includes("|")) ?? "";
  if (!header) return redactSecrets(String(value ?? "")).trim();
  const fields = header.split("|").map(f => f.trim());
  let seenHeader = false;
  return lines.map(line => {
    if (!line.includes("|")) return redactSecrets(line);
    if (!seenHeader) {
      seenHeader = true;
      return redactSecrets(line);
    }
    return line.split("|").map((cell, idx) => sanitizeSecretField(fields[idx] ?? "", cell)).join("|");
  }).join("\n").trim();
}

const ORACLE_TOOL_NAMES = new Set(["sql", "sqlplus", "tnsping", "expdp", "impdp"]);

function oracleSearchDirs() {
  const homeDir = process.env.HOME || os.homedir();
  const dirs = [];
  if (process.env.ORACLE_HOME) dirs.push(path.join(process.env.ORACLE_HOME, "bin"));
  dirs.push(
    path.join(homeDir, "instantclient"),
    "/opt/sqlcl/bin",
    "/opt/oracle/instantclient",
    path.join(homeDir, ".local", "bin")
  );
  return dirs.filter(Boolean);
}

/**
 * Finds an executable on PATH (and standard on-premise Oracle directories)
 * without spawning a subprocess.
 *
 * @param {string} name - Binary name or path
 * @returns {string} Full path if found, else empty string
 */
export function findBinary(name) {
  if (!name) return "";
  if (name.includes(path.sep)) return fs.existsSync(name) ? name : "";
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const searchDirs = ORACLE_TOOL_NAMES.has(name) ? [...pathDirs, ...oracleSearchDirs()] : pathDirs;
  for (const dir of searchDirs) {
    const full = path.join(dir, name);
    try {
      if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
    } catch {}
  }
  return "";
}

/**
 * Builds child process env, prepending the Oracle client directory to
 * LD_LIBRARY_PATH / DYLD_LIBRARY_PATH when Instant Client shared libraries
 * sit alongside the binary.
 *
 * @param {string} clientBin - Resolved sql/sqlplus binary path or name
 * @returns {NodeJS.ProcessEnv} Child environment object
 */
export function buildChildEnv(clientBin, tnsAdmin = null) {
  const env = { ...process.env };
  if (tnsAdmin && typeof tnsAdmin === "string" && !tnsAdmin.startsWith("~")) {
    env.TNS_ADMIN = tnsAdmin;
  }
  if (!clientBin || !clientBin.includes(path.sep)) return env;
  const binDir = path.dirname(clientBin);
  const hasSharedLib = ["libsqlplus.so", "libclntsh.so", "libsqlplus.dylib"].some((lib) => {
    try {
      return fs.existsSync(path.join(binDir, lib));
    } catch {
      return false;
    }
  });
  if (!hasSharedLib) return env;
  const libVar = process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : "LD_LIBRARY_PATH";
  const current = env[libVar] || "";
  const parts = current.split(path.delimiter).filter(Boolean);
  if (!parts.includes(binDir)) {
    env[libVar] = [binDir, ...parts].join(path.delimiter);
  }
  return env;
}

/**
 * Validates a SQLcl/SQL*Plus connect identifier against newline/semicolon injection.
 *
 * @param {string} connectStr - Connection identifier or saved connection name
 * @returns {{ ok: boolean, error?: string }}
 */
export function validateConnectString(connectStr) {
  if (!connectStr || typeof connectStr !== "string" || /[\r\n;\s]/.test(connectStr)) {
    return {
      ok: false,
      error: "invalid connect identifier (must not contain whitespace, newlines, or semicolons)"
    };
  }
  return { ok: true };
}

/**
 * Validates that a SQL string is strictly a single read-only SELECT or WITH query
 * without SQLcl/SQL*Plus host directives, PL/SQL-in-WITH, or locking clauses.
 *
 * @param {string} sql - Raw SQL text
 * @returns {{ ok: boolean, error?: string }}
 */
export function validateReadOnlySql(sql) {
  if (!sql || typeof sql !== "string") {
    return { ok: false, error: "empty SQL statement" };
  }

  // Reject SQLcl / SQL*Plus host and client directives at start of any line
  const lines = sql.split(/\r?\n/);
  for (const line of lines) {
    if (/^\s*(!|\$|HOST\b|SPOOL\b|START\b|@|EDIT\b|SAVE\b|GET\b|CONNECT\b|CONN\b|SET\s+RESTRICT\b|DEFINE\b|ACCEPT\b|EXEC\b|EXECUTE\b|SCRIPT\b|LIQUIBASE\b|LB\b|LOAD\b|BRIDGE\b|WHENEVER\b|CD\b)/i.test(line)) {
      return {
        ok: false,
        error: "SQLcl/SQL*Plus host or client directives are prohibited in read-only query mode"
      };
    }
  }

  // Strip SQL comments and string literals (including Oracle q'<delim>...<delim>' quotes)
  const closeQuoteMap = { "[": "]", "{": "}", "(": ")", "<": ">" };
  let stripped = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "/" && next === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) {
        return { ok: false, error: "unterminated block comment in SQL query" };
      }
      stripped += " ";
      i = end + 2;
      continue;
    }
    if (ch === "-" && next === "-") {
      const end = sql.indexOf("\n", i + 2);
      if (end === -1) break;
      stripped += "\n";
      i = end + 1;
      continue;
    }
    const isNq = (ch === "n" || ch === "N") && (next === "q" || next === "Q") && sql[i + 2] === "'";
    const isQ = (ch === "q" || ch === "Q") && next === "'";
    if (isNq || isQ) {
      const delimIdx = i + (isNq ? 3 : 2);
      if (delimIdx >= sql.length) {
        return { ok: false, error: "unterminated quoted literal in SQL query" };
      }
      const openDelim = sql[delimIdx];
      const closeDelim = closeQuoteMap[openDelim] || openDelim;
      const closeIdx = sql.indexOf(`${closeDelim}'`, delimIdx + 1);
      if (closeIdx === -1) {
        return { ok: false, error: "unterminated quoted literal in SQL query" };
      }
      stripped += " '' ";
      i = closeIdx + 2;
      continue;
    }
    if (ch === "'") {
      i += 1;
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        return { ok: false, error: "unterminated quoted literal in SQL query" };
      }
      stripped += " '' ";
      continue;
    }
    stripped += ch;
    i += 1;
  }

  const trimmed = stripped.trim();
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) {
    return {
      ok: false,
      error: "query command is restricted to read-only SELECT and WITH statements"
    };
  }

  // Allow at most one trailing semicolon
  const withoutTrailingSemi = trimmed.replace(/;\s*$/, "");
  if (withoutTrailingSemi.includes(";")) {
    return {
      ok: false,
      error: "multiple SQL statements are prohibited in read-only query mode"
    };
  }

  if (/\bWITH\s+(FUNCTION|PROCEDURE)\b/i.test(withoutTrailingSemi) || /\bPRAGMA\s+AUTONOMOUS_TRANSACTION\b/i.test(withoutTrailingSemi)) {
    return {
      ok: false,
      error: "PL/SQL declarations inside WITH clauses are prohibited in read-only query mode"
    };
  }

  if (/\bFOR\s+UPDATE\b/i.test(withoutTrailingSemi)) {
    return {
      ok: false,
      error: "locking FOR UPDATE clauses are prohibited in read-only query mode"
    };
  }

  if (/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|CALL|LOCK\s+TABLE)\b/i.test(withoutTrailingSemi)) {
    return {
      ok: false,
      error: "query command is restricted to read-only SELECT and WITH statements"
    };
  }

  return { ok: true };
}

/**
 * Appends a redacted structured audit line to auditLogPath (no-op if unset).
 *
 * @param {string|null} auditLogPath - Target log file path
 * @param {Record<string, any>} record - Audit fields
 */
export function appendAuditLog(auditLogPath, record) {
  if (!auditLogPath) return;
  try {
    const resolved = path.resolve(auditLogPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    const parts = [`ts=${new Date().toISOString()}`, "cli=oracle-exadata-axi"];
    for (const [k, v] of Object.entries(record || {})) {
      if (v === undefined || v === null) continue;
      const safeVal = redactSecrets(String(v)).replace(/[\r\n]+/g, " ");
      parts.push(`${k}=${safeVal}`);
    }
    fs.appendFileSync(resolved, `${parts.join(" ")}\n`, "utf8");
  } catch {}
}

/**
 * Reads ORACLE_CONNECT_STRING from a .env file in cwd if present.
 *
 * @param {string} cwd - Working directory
 * @returns {string|null} Connect string or null
 */
export function parseEnvFile(cwd) {
  const envPath = path.join(cwd, ".env");
  if (!fs.existsSync(envPath)) return null;
  try {
    const text = fs.readFileSync(envPath, "utf8");
    const m = text.match(/ORACLE_CONNECT_STRING=(.+)/);
    if (m) return m[1].trim();
  } catch {
    return null;
  }
  return null;
}

function executeSqlScript(clientBin, connectStr, bodySql, cwd, opts = {}) {
  const connCheck = validateConnectString(connectStr);
  if (!connCheck.ok) {
    return { ok: false, error: connCheck.error };
  }

  const timeoutMs = opts.timeoutMs ?? 10000;
  const actionTag = opts.action && /^[a-z0-9_-]+$/i.test(opts.action) ? opts.action : null;
  const moduleBlock = actionTag
    ? `BEGIN DBMS_APPLICATION_INFO.SET_MODULE('oracle-exadata-axi', '${actionTag}'); EXCEPTION WHEN OTHERS THEN NULL; END;\n/\n`
    : "";
  const defineLine = opts.keepDefine ? "" : "SET DEFINE OFF\n";
  const readOnlyStmt = opts.readOnly ? "ROLLBACK;\nSET TRANSACTION READ ONLY;\n" : "";
  const headingLine = opts.headings === false ? "SET HEADING OFF\n" : "";
  const colsepLine = opts.colsep ? `SET COLSEP ${opts.colsep}\n` : "";
  const pagesize = opts.pagesize ?? 50000;
  const preamble = `${defineLine}SET PAGESIZE ${pagesize} FEEDBACK OFF VERIFY OFF ECHO OFF TRIMSPOOL ON TRIMOUT ON LONG 2000000 LONGCHUNKSIZE 2000000 LINESIZE 32767 TERMOUT ON\n${headingLine}${colsepLine}WHENEVER SQLERROR EXIT SQL.SQLCODE\nWHENEVER OSERROR EXIT FAILURE\n${moduleBlock}${readOnlyStmt}`;
  const trimmedSql = String(bodySql || "").trimEnd();
  const normalizedSql = (trimmedSql.endsWith(";") || /(?:^|\n)\s*\/\s*$/.test(trimmedSql))
    ? trimmedSql
    : `${trimmedSql};`;
  const cleanSql = `${preamble}${normalizedSql}\nEXIT;\n`;

  const startedAt = Date.now();
  try {
    const isSqlPlus = clientBin.includes("sqlplus");
    const isSavedName = !connectStr.includes("@") && !connectStr.includes("/");
    let args;
    let inputScript;

    if (isSqlPlus) {
      args = ["-S", "-L", "-R", "3", connectStr];
      inputScript = cleanSql;
    } else if (isSavedName) {
      args = ["-S", "-L", "-R", "4", "-name", connectStr];
      inputScript = cleanSql;
    } else {
      args = ["-S", "-L", "-R", "4", "/nolog"];
      inputScript = `conn ${connectStr}\n${cleanSql}`;
    }

    const res = spawnSync(clientBin, args, {
      input: inputScript,
      cwd,
      env: buildChildEnv(clientBin, opts.tnsAdmin || null),
      encoding: "utf8",
      timeout: timeoutMs
    });

    const durationMs = Date.now() - startedAt;

    if (res.error) {
      appendAuditLog(opts.auditLog, {
        cmd: actionTag || "sql",
        mode: "live",
        connection: connectStr,
        status: "error",
        duration_ms: durationMs,
        error: res.error.message
      });
      return { ok: false, error: res.error.message };
    }

    const stdoutText = String(res.stdout || "");
    const hasClientOrAuthError = /^(?:SP2|PLS|TNS)-\d+:/m.test(stdoutText) || /^ORA-(?:01017|12\d{3}|28\d{3}):/m.test(stdoutText);
    if (res.status === 0 && !hasClientOrAuthError) {
      appendAuditLog(opts.auditLog, {
        cmd: actionTag || "sql",
        mode: "live",
        connection: connectStr,
        status: "ok",
        duration_ms: durationMs
      });
      return { ok: true, stdout: stdoutText.trim() };
    }

    const errMsg = res.stdout || res.stderr || "execution failed";
    appendAuditLog(opts.auditLog, {
      cmd: actionTag || "sql",
      mode: "live",
      connection: connectStr,
      status: "error",
      duration_ms: durationMs,
      error: errMsg.split("\n")[0]
    });
    return { ok: false, error: errMsg };
  } catch (e) {
    appendAuditLog(opts.auditLog, {
      cmd: actionTag || "sql",
      mode: "live",
      connection: connectStr,
      status: "error",
      duration_ms: Date.now() - startedAt,
      error: e.message
    });
    return { ok: false, error: e.message };
  }
}

/**
 * Executes a SQL snippet non-interactively via SQLcl or SQL*Plus.
 *
 * @param {string} clientBin - sql or sqlplus binary
 * @param {string} connectStr - Connection identifier or saved connection name
 * @param {string} sqlText - SQL statement to execute
 * @param {string} cwd - Working directory
 * @param {object} [opts={}] - Execution options
 * @returns {{ ok: boolean, stdout?: string, error?: string }}
 */
export function runSqlWithClient(clientBin, connectStr, sqlText, cwd, opts = {}) {
  return executeSqlScript(clientBin, connectStr, sqlText, cwd, {
    timeoutMs: opts.timeoutMs ?? 10000,
    action: opts.action ?? "query",
    readOnly: opts.readOnly ?? true,
    tnsAdmin: opts.tnsAdmin ?? null,
    auditLog: opts.auditLog ?? null
  });
}

/**
 * Executes a SQL script file non-interactively via SQLcl or SQL*Plus.
 *
 * @param {string} clientBin - sql or sqlplus binary
 * @param {string} connectStr - Connection identifier or saved connection name
 * @param {string} filePath - Path to .sql file
 * @param {string} cwd - Working directory
 * @param {Record<string, string>} [defines={}] - Optional SQL*Plus/SQLcl DEFINE values
 * @param {object} [opts={}] - Execution options
 * @returns {{ ok: boolean, stdout?: string, error?: string }}
 */
export function runSqlFile(clientBin, connectStr, filePath, cwd, defines = {}, opts = {}) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: `SQL file not found: ${filePath}` };
  }

  const sqlText = fs.readFileSync(resolved, "utf8");
  const entries = Object.entries(defines).filter(([, v]) => v !== undefined && v !== null);
  let defineHeader = "SET DEFINE OFF\n";
  if (entries.length > 0) {
    const lines = [];
    for (const [k, v] of entries) {
      const val = String(v);
      if (!/^[A-Za-z0-9_.$#-]+$/.test(k) || !/^[A-Za-z0-9_.$#-]+$/.test(val)) {
        return { ok: false, error: `Invalid SQL define parameter: ${k}` };
      }
      lines.push(`DEFINE ${k} = '${val}'`);
    }
    defineHeader = `${lines.join("\n")}\n`;
  }

  return executeSqlScript(clientBin, connectStr, `${defineHeader}${sqlText}`, cwd, {
    timeoutMs: opts.timeoutMs ?? 15000,
    action: opts.action ?? "diag",
    readOnly: false,
    keepDefine: entries.length > 0,
    auditLog: opts.auditLog ?? null
  });
}

/**
 * Resolves SQLcl/SQL*Plus configuration with lazy binary probing so offline
 * commands do not pay subprocess startup overhead.
 *
 * @param {Record<string, any>} options - Parsed CLI options
 * @returns {object} Resolved client descriptor
 */
export function resolveClient(options) {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const initialClient = options["sql-client"] || process.env.ODB_SQLCL_BIN || "sql";

  let probed = null;
  function probeClient() {
    if (probed) return probed;
    let sqlClient = findBinary(initialClient) || initialClient;
    let found = false;
    try {
      const res = spawnSync(sqlClient, ["-V"], { env: buildChildEnv(sqlClient), encoding: "utf8", timeout: 2000 });
      if (res.status === 0 || (res.stdout && (res.stdout.includes("SQLcl") || res.stdout.includes("Release")))) {
        found = true;
      }
    } catch {}

    if (!found && !options["sql-client"]) {
      const sqlplusBin = findBinary("sqlplus") || "sqlplus";
      try {
        const res = spawnSync(sqlplusBin, ["-V"], { env: buildChildEnv(sqlplusBin), encoding: "utf8", timeout: 2000 });
        if (res.status === 0 || (res.stdout && (res.stdout.includes("SQL*Plus") || res.stdout.includes("Release")))) {
          sqlClient = sqlplusBin;
          found = true;
        }
      } catch {}
    }

    probed = { sqlClient, isAvailable: found };
    return probed;
  }

  const envConnect = parseEnvFile(cwd);
  const connectStr = options.connect || envConnect || process.env.ORACLE_CONNECT_STRING || "dba_ai_conn";
  const user = options.user || process.env.ORACLE_USER || "DBA_AI";
  const homeDir = process.env.HOME || os.homedir();
  let walletDirOpt = null;
  if (options.wallet) {
    const resolvedWallet = path.resolve(cwd, options.wallet);
    try {
      if (fs.existsSync(resolvedWallet) && fs.statSync(resolvedWallet).isDirectory()) {
        walletDirOpt = resolvedWallet;
      }
    } catch {}
  }
  const tnsAdmin = options["tns-admin"] ? path.resolve(cwd, options["tns-admin"]) : (walletDirOpt || process.env.TNS_ADMIN || null);
  const wallet = options.wallet || tnsAdmin || (fs.existsSync(path.join(homeDir, ".dbtools")) ? "~/.dbtools" : null);
  const isLiveMode = Boolean(options.live || process.env.ORACLE_EXADATA_AXI_LIVE === "1");
  const rawTimeout = options.timeout ?? process.env.ORACLE_EXADATA_AXI_TIMEOUT_SEC;
  const timeoutSec = rawTimeout && /^\d+$/.test(String(rawTimeout)) && Number(rawTimeout) > 0 ? Number(rawTimeout) : null;
  const noDiagPack = Boolean(options["no-diag-pack"] || process.env.ORACLE_EXADATA_AXI_NO_DIAG_PACK === "1");
  const auditLog = options["audit-log"] || process.env.ORACLE_EXADATA_AXI_AUDIT_LOG || null;
  const hasInlinePassword = Boolean(/\/[^@\s]+@/.test(connectStr));

  return {
    cwd,
    get sqlClient() {
      return probeClient().sqlClient;
    },
    get isAvailable() {
      return probeClient().isAvailable;
    },
    isLiveMode,
    timeoutSec,
    noDiagPack,
    auditLog,
    hasInlinePassword,
    connectStr: redactSecrets(connectStr),
    rawConnectStr: connectStr,
    user,
    wallet,
    tnsAdmin,
    runSql: (sqlText, action = "query", extraOpts = {}) =>
      executeSqlScript(probeClient().sqlClient, connectStr, sqlText, cwd, {
        timeoutMs: timeoutSec ? timeoutSec * 1000 : 10000,
        action,
        readOnly: true,
        tnsAdmin,
        auditLog,
        ...extraOpts
      }),
    runPipeQuery: (sqlText, action = "query") =>
      executeSqlScript(probeClient().sqlClient, connectStr, sqlText, cwd, {
        timeoutMs: timeoutSec ? timeoutSec * 1000 : 10000,
        action,
        readOnly: true,
        headings: false,
        colsep: "|",
        pagesize: 0,
        tnsAdmin,
        auditLog
      }),
    runSqlFile: (filePath, defines = {}, action = "diag") =>
      runSqlFile(probeClient().sqlClient, connectStr, filePath, cwd, defines, {
        timeoutMs: timeoutSec ? timeoutSec * 1000 : 15000,
        action,
        tnsAdmin,
        auditLog
      })
  };
}
