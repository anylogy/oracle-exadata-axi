/**
 * Token-Oriented Object Notation (TOON) Formatter Helpers
 * Adhering to the 10 AXI Principles:
 * - Principle 1: Compact, token-efficient representation
 * - Principle 2: Structured tables with header count and column metadata
 * - Principle 3: Truncate preview output with --full hint
 * - Principle 5: Deterministic field projection via --fields
 *
 * Zero external runtime dependencies (pure Node.js built-ins).
 */

/**
 * Formats an array of objects as a TOON table.
 *
 * Header format: `${name}[${countStr}]{${cols.join(",")}}:\n`
 * Row format: `  val1,val2,"escaped,val3"\n`
 * Empty state: `${name}: 0 results found\n`
 *
 * @param {string} name - Table name
 * @param {string[]} columns - Default column names
 * @param {Array<Record<string, any>>} rows - Array of row objects
 * @param {number|null} [totalCount=null] - Optional total count for pagination display
 * @param {string|string[]|null} [requestedFields=null] - Optional projected fields
 * @returns {string} Formatted TOON table string
 */
export function formatToonArray(name, columns, rows, totalCount = null, requestedFields = null) {
  if (!rows || rows.length === 0) {
    return `${name}: 0 results found\n`;
  }

  let cols = Array.isArray(columns) ? [...columns] : [];
  if (requestedFields) {
    const rf = Array.isArray(requestedFields)
      ? requestedFields.map(s => String(s).trim().toLowerCase()).filter(Boolean)
      : String(requestedFields).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (rf.length > 0) {
      const filtered = cols.filter(c => rf.includes(c.toLowerCase()));
      if (filtered.length > 0) {
        cols = filtered;
      }
    }
  }

  let out = "";
  if (totalCount !== null && totalCount !== undefined && totalCount > rows.length) {
    out += `count: ${rows.length} of ${totalCount} total\n`;
  }
  out += `${name}[${rows.length}]{${cols.join(",")}}:\n`;
  for (const row of rows) {
    const formattedVals = cols.map(c => {
      let v = row[c] ?? "";
      if (typeof v === "number") {
        return Number.isFinite(v) ? String(v) : "0";
      }
      if (typeof v === "boolean") {
        return String(v);
      }
      const str = String(v);
      if (/[,"\\\n\r\t]/.test(str)) {
        return `"${str.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t")}"`;
      }
      return str;
    });
    out += `  ${formattedVals.join(",")}\n`;
  }
  return out;
}

/**
 * Formats a key-value object as a TOON block.
 *
 * Format:
 * `${name}:\n`
 * `  key1: val1\n`
 * `  key2: val2\n`
 *
 * @param {string|null} name - Object name or null for bare key-values
 * @param {Record<string, any>} data - Key-value map
 * @param {string|string[]|null} [requestedFields=null] - Optional projected fields
 * @returns {string} Formatted TOON block
 */
export function formatToonObject(name, data, requestedFields = null) {
  if (!data || typeof data !== "object") {
    return name ? `${name}: 0 results found\n` : "";
  }

  let keys = Object.keys(data);
  if (requestedFields) {
    const rf = Array.isArray(requestedFields)
      ? requestedFields.map(s => String(s).trim().toLowerCase()).filter(Boolean)
      : String(requestedFields).split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (rf.length > 0) {
      const filtered = keys.filter(k => rf.includes(k.toLowerCase()));
      if (filtered.length > 0) {
        keys = filtered;
      }
    }
  }

  if (keys.length === 0) {
    return name ? `${name}: 0 results found\n` : "";
  }

  const indent = name ? "  " : "";
  let out = name ? `${name}:\n` : "";
  for (const key of keys) {
    let val = data[key] ?? "";
    if (typeof val === "object" && val !== null) {
      val = JSON.stringify(val);
    } else if (typeof val === "string" && (val.includes("\n") || val.includes("\r") || val.includes("\t") || val.includes(": ") || val.includes('"') || val.startsWith("["))) {
      val = `"${val.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t")}"`;
    }
    out += `${indent}${key}: ${val}\n`;
  }
  return out;
}

/**
 * Truncates output text if it exceeds limit, appending a hint to use --full.
 *
 * @param {string} text - Input text
 * @param {number} [limit=4000] - Character limit before truncation
 * @param {string|null} [cmdHint=null] - Command name to suggest --full
 * @returns {string} Truncated text with hint if truncated
 */
export function truncateWithHint(text, limit = 4000, cmdHint = null) {
  if (!text || text.length <= limit) return text || "";
  const truncated = text.slice(0, limit);
  let out = `${truncated}\n  ... (truncated, ${text.length} chars total)`;
  if (cmdHint) {
    out += `\nhelp[1]: Run \`${cmdHint} --full\` to view complete output`;
  }
  return out;
}

/**
 * Formats a scalar value according to TOON quoting rules.
 *
 * @param {any} value - Scalar value
 * @returns {string} TOON-safe scalar string
 */
export function toonScalar(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  const text = String(value);
  if (text === "") return "\"\"";
  const mustQuote = /[,\[\]{}:"#\n\r\t|]|^\s|\s$/.test(text);
  if (!mustQuote) return text;
  return `"${text.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("\n", "\\n").replaceAll("\r", "\\r").replaceAll("\t", "\\t")}"`;
}

/**
 * Formats a TOON help[N]: list block.
 *
 * @param {string[]} items - Help hints
 * @returns {string} Formatted help block
 */
export function formatHelp(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  return [`help[${list.length}]:`, ...list.map(item => `  ${item}`)].join("\n") + "\n";
}

/**
 * Validates requested --fields against allowed columns (case-insensitive).
 *
 * @param {string|string[]|null|undefined} requestedFields - Raw --fields value
 * @param {string[]} allowedColumns - Canonical column names
 * @returns {{ ok: boolean, fields?: string[], invalid?: string, allowed?: string[] }}
 */
export function validateFields(requestedFields, allowedColumns) {
  const allowed = Array.isArray(allowedColumns) ? [...allowedColumns] : [];
  if (!requestedFields) return { ok: true, fields: allowed };
  const parsed = Array.isArray(requestedFields)
    ? requestedFields.map(s => String(s).trim()).filter(Boolean)
    : String(requestedFields).split(",").map(s => s.trim()).filter(Boolean);
  if (parsed.length === 0) return { ok: true, fields: allowed };

  const canonicalMap = new Map(allowed.map(c => [c.toLowerCase(), c]));
  const mapped = [];
  for (const field of parsed) {
    const canon = canonicalMap.get(field.toLowerCase());
    if (!canon) {
      return { ok: false, invalid: field, allowed };
    }
    if (!mapped.includes(canon)) mapped.push(canon);
  }
  return { ok: true, fields: mapped };
}

export default {
  formatToonArray,
  formatToonObject,
  truncateWithHint,
  toonScalar,
  formatHelp,
  validateFields
};
