/**
 * Meta command handlers: hooks emit, hooks install, skill generate.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { findBinary } from "../client.js";
import { buildSkillMarkdown } from "../skill-template.js";
import { formatHelp, formatToonArray, toonScalar } from "../toon.js";

const ROOT_DIR = path.resolve(import.meta.dirname, "..", "..");

const VALID_HOOK_AGENTS = new Set(["all", "antigravity", "pi", "claude", "codex", "opencode"]);
const VALID_HOOK_SCOPES = new Set(["user", "project"]);
const VALID_EMIT_AGENTS = new Set(["antigravity", "pi", "raw"]);

function detectWorkspaceOracleHints(cwd) {
  let hints = 0;
  try {
    for (const envName of [".env", ".env.local", ".env.development"]) {
      const p = path.join(cwd, envName);
      if (fs.existsSync(p)) {
        const text = fs.readFileSync(p, "utf8");
        if (/ORACLE_|TNS_ADMIN|TWO_TASK|CONNECT_STRING|EZCONNECT/i.test(text)) hints++;
      }
    }
    for (const f of ["oracle-exadata-axi.config.json", "oracle-axi.config.json", "tnsnames.ora", "sqlnet.ora", "cwallet.sso"]) {
      if (fs.existsSync(path.join(cwd, f))) hints++;
    }
    for (const dir of ["migrations", "wallet", "sql", "ddl"]) {
      if (fs.existsSync(path.join(cwd, dir))) hints++;
    }
    for (const comp of ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"]) {
      const p = path.join(cwd, comp);
      if (fs.existsSync(p) && /oracle|gvenzl\/oracle/i.test(fs.readFileSync(p, "utf8"))) hints++;
    }
    const entries = fs.readdirSync(cwd, { withFileTypes: true });
    if (entries.some(e => e.isFile() && e.name.endsWith(".sql"))) hints++;
  } catch {}
  if (process.env.ORACLE_CONNECT_STRING || process.env.TNS_ADMIN) hints++;
  return hints;
}

function buildAmbientContextToon(client, cwd) {
  const sqlclBin = findBinary(process.env.ODB_SQLCL_BIN || "sql");
  const sqlplusBin = findBinary("sqlplus");
  const activeClient = sqlclBin ? path.basename(sqlclBin) : (sqlplusBin ? "sqlplus" : "sql");
  const available = Boolean(sqlclBin || sqlplusBin);
  const hintsCount = detectWorkspaceOracleHints(cwd);

  let out = `oracle_exadata_context:\n`;
  out += `  sql_client: ${activeClient}\n`;
  out += `  ready: ${available ? "ok" : "client_missing"}\n`;
  out += `  connection: ${client.connectStr}\n`;
  out += `  wallet: ${client.wallet ? "configured" : "not configured"}\n`;
  out += `  workspace_oracle_detected: ${hintsCount > 0}\n`;
  out += `  workspace_hints_count: ${hintsCount}\n`;
  out += formatHelp([
    "Run `oracle-exadata-axi triage` for cluster overview",
    "Run `oracle-exadata-axi query --sql \"SELECT 1 FROM dual\" --live` for live SQLcl queries"
  ]);
  return { toonText: out, hintsCount };
}

function displayPath(filePath, cwd) {
  const rel = path.relative(cwd, filePath);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return rel;
  const home = process.env.HOME || os.homedir();
  return filePath.startsWith(home) ? `~${filePath.slice(home.length)}` : filePath;
}

function resolveHookTargets(agent, scope, homeDir, cwd) {
  const agents = agent === "all" ? ["antigravity", "pi", "claude", "codex", "opencode"] : [agent];
  return agents.map((a) => {
    let file;
    if (a === "antigravity") {
      file = scope === "project"
        ? path.join(cwd, ".agents", "hooks.json")
        : path.join(homeDir, ".gemini", "config", "hooks.json");
    } else if (a === "pi") {
      file = scope === "project"
        ? path.join(cwd, ".pi", "settings.json")
        : path.join(homeDir, ".pi", "settings.json");
    } else if (a === "claude") {
      file = scope === "project"
        ? path.join(cwd, ".claude", "settings.json")
        : path.join(homeDir, ".claude", "settings.json");
    } else if (a === "codex") {
      file = scope === "project"
        ? path.join(cwd, ".codex", "hooks.json")
        : path.join(homeDir, ".codex", "hooks.json");
    } else {
      file = scope === "project"
        ? path.join(cwd, ".opencode", "hooks.json")
        : path.join(homeDir, ".config", "opencode", "hooks.json");
    }
    return {
      agent: a,
      path: displayPath(file, cwd),
      absolutePath: file,
      status: fs.existsSync(file) ? "repair" : "create"
    };
  });
}

export function handleHooksEmit(client, options) {
  const agent = (options.agent || "antigravity").toLowerCase();
  if (!VALID_EMIT_AGENTS.has(agent)) {
    process.stdout.write(`error: invalid --agent ${toonScalar(options.agent)} for \`hooks emit\`\n${formatHelp(["valid values: antigravity, pi, raw"])}`);
    process.exit(2);
  }

  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const { toonText, hintsCount } = buildAmbientContextToon(client, cwd);

  if (options["if-oracle"] && hintsCount === 0) {
    if (agent === "antigravity") {
      process.stdout.write(`${JSON.stringify({ injectSteps: [] })}\n`);
    }
    process.exit(0);
  }

  if (agent === "antigravity") {
    const payload = {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: toonText.trimEnd()
          }
        }
      ]
    };
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  } else {
    process.stdout.write(toonText);
  }
  process.exit(0);
}

export function handleHooksInstall(options) {
  const agent = (options.agent || "all").toLowerCase();
  const scope = (options.scope || "user").toLowerCase();

  if (!VALID_HOOK_AGENTS.has(agent)) {
    process.stdout.write(`error: invalid --agent ${toonScalar(options.agent)} for \`hooks install\`\n${formatHelp(["valid values: all, antigravity, pi, claude, codex, opencode"])}`);
    process.exit(2);
  }
  if (!VALID_HOOK_SCOPES.has(scope)) {
    process.stdout.write(`error: invalid --scope ${toonScalar(options.scope)} for \`hooks install\`\n${formatHelp(["valid values: user, project"])}`);
    process.exit(2);
  }

  const homeDir = process.env.HOME || os.homedir();
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const targets = resolveHookTargets(agent, scope, homeDir, cwd);

  if (!options.execute) {
    const out = [
      "hooks:",
      "  dry_run: true",
      `  scope: ${scope}`,
      formatToonArray("files", ["agent", "path", "status"], targets).trimEnd(),
      formatHelp([`Run \`oracle-exadata-axi hooks install --agent ${agent} --scope ${scope} --execute\` to write hook files`]).trimEnd()
    ].join("\n") + "\n";
    process.stdout.write(out);
    process.exit(0);
  }

  const writtenRows = [];
  for (const t of targets) {
    try {
      fs.mkdirSync(path.dirname(t.absolutePath), { recursive: true });
      let data = {};
      if (fs.existsSync(t.absolutePath)) {
        try { data = JSON.parse(fs.readFileSync(t.absolutePath, "utf8")); } catch {}
      }

      if (t.agent === "antigravity") {
        const existing = Array.isArray(data["oracle-exadata-axi"]?.SessionStart)
          ? data["oracle-exadata-axi"].SessionStart.filter(h => !(h && typeof h.command === "string" && h.command.includes("oracle-exadata-axi hooks emit")))
          : [];
        const cmd = "oracle-exadata-axi hooks emit --agent antigravity --if-oracle";
        data["oracle-exadata-axi"] = {
          ...(data["oracle-exadata-axi"] || {}),
          SessionStart: [...existing, { type: "command", command: cmd, timeout: 10 }]
        };
      } else if (t.agent === "claude") {
        data.hooks = data.hooks || {};
        data.hooks.SessionStart = Array.isArray(data.hooks.SessionStart) ? data.hooks.SessionStart : [];
        const hookCmd = "oracle-exadata-axi hooks emit --agent raw --if-oracle";
        const filtered = data.hooks.SessionStart.filter(e =>
          !(Array.isArray(e?.hooks) && e.hooks.some(h => typeof h?.command === "string" && h.command.includes("oracle-exadata-axi hooks emit")))
        );
        filtered.push({ hooks: [{ type: "command", command: hookCmd }] });
        data.hooks.SessionStart = filtered;
      } else {
        data.hooks = data.hooks || {};
        data.hooks.SessionStart = Array.isArray(data.hooks.SessionStart) ? data.hooks.SessionStart : [];
        const hookCmd = "oracle-exadata-axi hooks emit --agent raw --if-oracle";
        data.hooks.SessionStart = data.hooks.SessionStart.filter(c => !(typeof c === "string" && c.includes("oracle-exadata-axi hooks emit")));
        data.hooks.SessionStart.push(hookCmd);
      }

      fs.writeFileSync(t.absolutePath, `${JSON.stringify(data, null, 2)}\n`);
      writtenRows.push({ agent: t.agent, path: t.path, status: "written" });
    } catch {
      writtenRows.push({ agent: t.agent, path: t.path, status: "error" });
    }
  }

  const out = [
    "hooks:",
    "  dry_run: false",
    `  scope: ${scope}`,
    formatToonArray("files", ["agent", "path", "status"], writtenRows).trimEnd()
  ].join("\n") + "\n";
  process.stdout.write(out);
  process.exit(0);
}

export function handleSkillGenerate(options) {
  const cwd = options.cwd ? path.resolve(options.cwd) : process.cwd();
  const targetFile = options.output ? path.resolve(cwd, options.output) : path.join(ROOT_DIR, "SKILL.md");
  const skillContent = buildSkillMarkdown();

  if (options.check) {
    if (fs.existsSync(targetFile)) {
      const existing = fs.readFileSync(targetFile, "utf8");
      if (existing === skillContent) {
        process.stdout.write("skill: up-to-date\n");
        process.exit(0);
      }
    }
    process.stdout.write(`error: generated skill is stale or missing\n${formatHelp(["Run `oracle-exadata-axi skill generate` to regenerate SKILL.md"])}`);
    process.exit(1);
  }

  fs.writeFileSync(targetFile, skillContent, "utf8");
  process.stdout.write(`skill:\n  path: ${toonScalar(displayPath(targetFile, cwd))}\n  status: written\n`);
  process.exit(0);
}
