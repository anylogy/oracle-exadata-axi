import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { COMMANDS } from "../lib/cli.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BIN = path.join(ROOT, "bin", "oracle-exadata-axi.js");

function parseFrontmatter(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(match, `Missing YAML frontmatter in ${filePath}`);
  const fm = match[1];
  const nameMatch = fm.match(/^name:\s*(.+)$/m);
  const descMatch = fm.match(/^description:\s*(?:>\s*\n([\s\S]*)|(.+))$/m);
  const name = nameMatch ? nameMatch[1].trim() : "";
  const description = descMatch ? (descMatch[1] || descMatch[2] || "").replace(/\s+/g, " ").trim() : "";
  assert.ok(name.length > 0, `Missing name in ${filePath}`);
  assert.ok(description.length > 0 && description.length <= 1024, `Invalid description length (${description.length}) in ${filePath}`);
  return { name, description, body: text.slice(match[0].length) };
}

const ROUTING_SCENARIOS = [
  { prompt: "Smart Scan offload passthrough on billing full table scan", cliCommand: "smartscan", requiredTerms: ["smart scan", "offload"] },
  { prompt: "Storage Index not filtering blocks on Exadata cell", cliCommand: "storage-index", requiredTerms: ["storage index"] },
  { prompt: "Smart Flash Cache hit ratio drop and Flash Log commit sync latency", cliCommand: "flash-cache", requiredTerms: ["exadata"] },
  { prompt: "IORM consumer group throttling during nightly DWH batch", cliCommand: "iorm", requiredTerms: ["exadata"] },
  { prompt: "Hybrid Columnar Compression HCC savings check on historical CDRs", cliCommand: "hcc", requiredTerms: ["exadata"] },
  { prompt: "RAC Cache Fusion gc buffer busy acquire and interconnect latency", cliCommand: "cache-fusion", requiredTerms: ["cache fusion", "rac"] },
  { prompt: "Node interconnect health and gc blocks lost", cliCommand: "interconnect", requiredTerms: ["rac"] },
  { prompt: "Parallel Query PX downgrade and slave skew on rating batch", cliCommand: "parallel", requiredTerms: ["parallel query", "px"] },
  { prompt: "Pull live DBMS_XPLAN execution plan and predicate storage filters", cliCommand: "xplan", requiredTerms: ["awr/ash"] },
  { prompt: "Read PL/SQL package body source code and compile errors", cliCommand: "source", requiredTerms: ["oracle exadata"] },
  { prompt: "AWR text report decomposition and ASH wait spike investigation", cliCommand: "awr", requiredTerms: ["awr/ash"] },
  { prompt: "CDR partition pruning failure and unusable index after drop partition", cliCommand: "partitioning", requiredTerms: ["cdr partition pruning"] },
  { prompt: "ORA-01652 temp space spills during large star join", cliCommand: "temp", requiredTerms: ["temp/undo"] },
  { prompt: "Active session and blocking lock check across RAC", cliCommand: "activity", requiredTerms: ["rac"] },
];

test("skill routing: every Telco Exadata RAC scenario maps to root SKILL.md triggers and valid TOON --help CLI command", () => {
  const rootFm = parseFrontmatter(path.join(ROOT, "SKILL.md"));
  assert.equal(rootFm.name, "oracle-exadata-axi");
  const haystack = `${rootFm.name} ${rootFm.description}`.toLowerCase();

  for (const scenario of ROUTING_SCENARIOS) {
    for (const term of scenario.requiredTerms) {
      assert.ok(
        haystack.includes(term),
        `Root SKILL.md frontmatter missing trigger term "${term}" for scenario "${scenario.prompt}"`
      );
    }

    assert.ok(
      Object.prototype.hasOwnProperty.call(COMMANDS, scenario.cliCommand),
      `CLI command "${scenario.cliCommand}" missing from COMMANDS`
    );

    const out = execFileSync(process.execPath, [BIN, scenario.cliCommand, "--help"], {
      encoding: "utf8",
    });
    assert.match(out, /^usage:/m, `${scenario.cliCommand} --help should emit TOON usage:`);
    assert.match(out, /global_flags\[/, `${scenario.cliCommand} --help should emit TOON global_flags table`);
  }
});

test("skill routing: zero cloud/hyperscaler traces in SKILL.md frontmatter", () => {
  const banned = /\b(aws|azure|gcp|exacs|exacc|autonomous database|oci-autonomous|cloud-managed|rds-oracle)\b/i;
  const fm = parseFrontmatter(path.join(ROOT, "SKILL.md"));
  assert.equal(banned.test(fm.description), false, "Found banned cloud term in SKILL.md");
});
