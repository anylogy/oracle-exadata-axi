/**
 * Live SQLcl / SQL*Plus output parser and TOON formatter.
 * Converts SQLcl JSON, KEYVAL lines, and pipe-delimited SQL*Plus/SQLcl rows
 * into structured TOON objects and tables with --fields projection and secret redaction.
 */
import { sanitizeSecretField } from "./client.js";
import { formatToonArray, formatToonObject, truncateWithHint } from "./toon.js";

/**
 * Parses raw SQLcl/SQL*Plus stdout into structured metrics, tabular rows, and
 * remaining report text.
 *
 * @param {string} rawStdout - Raw stdout from sql/sqlplus
 * @param {string[]} [expectedColumns=[]] - Expected column names for pipe-delimited rows
 * @returns {{ metrics: Record<string, any>, rows: Array<Record<string, any>>, reportText: string }}
 */
export function parseLiveSqlOutput(rawStdout, expectedColumns = []) {
  const text = String(rawStdout || "").trim();
  if (!text) {
    return { metrics: {}, rows: [], reportText: "" };
  }

  // 1. SQLcl SET SQLFORMAT json envelope or plain JSON array
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      let rows = [];
      if (Array.isArray(parsed)) {
        rows = parsed.filter(r => r && typeof r === "object");
      } else if (parsed && Array.isArray(parsed.results)) {
        for (const block of parsed.results) {
          if (block && Array.isArray(block.items)) {
            rows.push(...block.items.filter(r => r && typeof r === "object"));
          }
        }
      }
      if (rows.length > 0) {
        return { metrics: {}, rows, reportText: "" };
      }
    } catch {}
  }

  // 2. KEYVAL key=value lines
  const metrics = {};
  const otherLines = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*KEYVAL\s+([A-Za-z0-9_.-]+)=(.*)$/);
    if (m) {
      const key = m[1].trim();
      const rawVal = m[2].trim();
      const val = /^-?\d+(?:\.\d+)?$/.test(rawVal) ? Number(rawVal) : rawVal;
      metrics[key] = val;
    } else if (line.trim() && !/^SQL>/.test(line.trim()) && !/^Connected\./i.test(line.trim()) && !/^Disconnected/i.test(line.trim())) {
      otherLines.push(line);
    }
  }

  // 3. Pipe-delimited rows when expectedColumns are provided
  if (Array.isArray(expectedColumns) && expectedColumns.length > 1 && otherLines.length > 0 && otherLines.every(l => l.includes("|"))) {
    const rows = otherLines.map((line) => {
      const vals = line.split("|");
      return Object.fromEntries(expectedColumns.map((col, idx) => {
        const rawCell = idx === expectedColumns.length - 1 ? vals.slice(idx).join("|") : (vals[idx] ?? "");
        return [col, sanitizeSecretField(col, rawCell)];
      }));
    });
    return { metrics, rows, reportText: "" };
  }

  return {
    metrics,
    rows: [],
    reportText: otherLines.join("\n").trim()
  };
}

/**
 * Formats live SQL execution output into TOON blocks.
 *
 * @param {string} cmdName - CLI subcommand name
 * @param {Record<string, any>} meta - Header metadata (sql_query, connection, sql_client)
 * @param {string} rawStdout - Raw stdout from sql/sqlplus
 * @param {object} [options={}] - Formatting options ({ fields, full, limit, columns })
 * @returns {string} TOON-formatted live output
 */
export function formatLiveToon(cmdName, meta, rawStdout, options = {}) {
  const safeName = cmdName.replace(/-/g, "_");
  const limit = options.limit ?? 2400;
  const { metrics, rows, reportText } = parseLiveSqlOutput(rawStdout, options.columns || []);

  const header = {
    data_source: "live",
    ...(meta.sql_file ? { sql_file: meta.sql_file } : {}),
    ...(meta.sql_query ? { sql_query: meta.sql_query } : {}),
    connection: meta.connection,
    sql_client: meta.sql_client
  };

  let out = formatToonObject(`${safeName}_live`, header);

  if (Object.keys(metrics).length > 0) {
    out += formatToonObject(`${safeName}_metrics`, metrics, options.fields);
  }

  if (rows.length > 0) {
    const cols = Object.keys(rows[0]);
    out += formatToonArray(`${safeName}_rows`, cols, rows, null, options.fields);
  }

  if (reportText) {
    const body = options.full
      ? reportText
      : truncateWithHint(reportText, limit, `oracle-exadata-axi ${cmdName} --live`);
    out += `${body}\n`;
  }

  return out;
}
