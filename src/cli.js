#!/usr/bin/env node
// Guardwright CLI.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { loadPolicy, DEFAULT_POLICY, HOME } from "./policy.js";
import { AuditLog, readEntries, verifyChain, LOG_DIR } from "./log.js";
import { startProxy } from "./proxy.js";
import { isPro, activate, licenceInfo, BUY_URL } from "./license.js";
import { buildReport } from "./report.js";

const VERSION = "1.0.0";
const PKG = "github:operatorkitshq/guardwright";
const argv = process.argv.slice(2);
const cmd = argv[0];

function flag(name, def) {
  const i = argv.indexOf(name);
  if (i < 0) return def;
  const v = argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
}
const err = (s) => process.stderr.write(s + "\n");
const out = (s) => process.stdout.write(s + "\n");
const needPro = (what) => { err(`${what} is a Guardwright Pro feature. Get a licence: ${BUY_URL}\nThen run: guardwright activate <KEY>`); process.exit(2); };

const HELP = `guardwright ${VERSION} - log and limit what your AI agent does through MCP

Usage:
  guardwright run [--name NAME] [--policy FILE] -- <command> [args...]
      Start an MCP server behind Guardwright. Use this as the "command" in your MCP config.
  guardwright wrap [--config FILE] [--dry-run]
      Put every server of an MCP config file (Claude Desktop, Claude Code .mcp.json, Cursor) behind Guardwright.
  guardwright unwrap [--config FILE]
      Undo wrap.
  guardwright mcp                     Run as an MCP server so your agent can read its own activity log
  guardwright init [--force]          Write a starter policy to ~/.guardwright/policy.json
  guardwright log [--days N] [--blocked] [--server NAME] [--json]
                                      Show what your agents did.
  guardwright report [--days N] [--out FILE]   (Pro) HTML activity report for audits (EU AI Act art. 12 style)
  guardwright verify                  (Pro) Check the tamper-evident log chain
  guardwright activate <KEY>          Activate Guardwright Pro
  guardwright status                  Policy, log folder and licence

Docs: https://github.com/operatorkitshq/guardwright`;

async function main() {
  switch (cmd) {
    case "run": return run();
    case "wrap": return wrap(false);
    case "unwrap": return wrap(true);
    case "init": return init();
    case "log": case "logs": return showLog();
    case "report": return report();
    case "verify": return verify();
    case "activate": return doActivate();
    case "status": return status();
    case "mcp": return (await import("./mcp-server.js")).serve(VERSION);
    case "-v": case "--version": return out(VERSION);
    default: return out(HELP);
  }
}

function run() {
  const dd = argv.indexOf("--");
  if (dd < 0 || !argv[dd + 1]) { err("guardwright run: missing server command after --\n\n" + HELP); process.exit(1); }
  const [command, ...args] = argv.slice(dd + 1);
  const pre = argv.slice(1, dd);
  const get = (n) => { const i = pre.indexOf(n); return i >= 0 ? pre[i + 1] : undefined; };
  const { policy } = loadPolicy(get("--policy"));
  const pro = isPro();
  const log = new AuditLog({ chain: pro });
  startProxy({ command, args, name: get("--name"), policy, log, pro });
}

function init() {
  const f = path.join(HOME, "policy.json");
  if (fs.existsSync(f) && !flag("--force")) { out(`Policy already exists: ${f} (use --force to overwrite)`); return; }
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const starter = {
    default: { ...DEFAULT_POLICY.default, maxCallsPerMinute: 30, maxCallsPerSession: 500 },
    servers: {
      filesystem: { deny: ["delete_*", "move_file"] },
      github: { deny: ["delete_*", "merge_pull_request"], allow: ["*"] }
    }
  };
  fs.writeFileSync(f, JSON.stringify(starter, null, 2) + "\n");
  out(`Wrote ${f}\nEdit it, then restart your MCP client. Rate limits apply with Pro only.`);
}

function defaultConfigs() {
  const h = os.homedir();
  return [
    path.join(process.cwd(), ".mcp.json"),
    path.join(h, "Library/Application Support/Claude/claude_desktop_config.json"),
    path.join(h, "AppData/Roaming/Claude/claude_desktop_config.json"),
    path.join(h, ".config/Claude/claude_desktop_config.json"),
    path.join(h, ".cursor/mcp.json"),
    path.join(process.cwd(), ".cursor/mcp.json")
  ];
}

function wrap(undo) {
  const given = flag("--config");
  const file = typeof given === "string" ? given : defaultConfigs().find((f) => fs.existsSync(f));
  if (!file || !fs.existsSync(file)) { err("No MCP config file found. Pass --config <file>."); process.exit(1); }
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  const servers = cfg.mcpServers || cfg.servers || {};
  const changed = [];
  for (const [name, s] of Object.entries(servers)) {
    if (!s || !s.command) continue; // remote (url) servers are not proxied
    const wrapped = (s.command === "npx" && /guardwright/.test(s.args?.[1] || "")) || s.command === "guardwright";
    if (undo && wrapped) {
      const i = s.args.indexOf("--");
      s.command = s.args[i + 1];
      s.args = s.args.slice(i + 2);
      changed.push(name);
    } else if (!undo && !wrapped) {
      s.args = ["-y", PKG, "run", "--name", name, "--", s.command, ...(s.args || [])];
      s.command = "npx";
      changed.push(name);
    }
  }
  if (!changed.length) { out(undo ? "Nothing to unwrap." : "Every local server is already behind Guardwright."); return; }
  if (flag("--dry-run")) { out(JSON.stringify(cfg, null, 2)); return; }
  fs.copyFileSync(file, file + ".bak-guardwright");
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
  out(`${undo ? "Unwrapped" : "Wrapped"} ${changed.length} server(s) in ${file}: ${changed.join(", ")}\nBackup: ${file}.bak-guardwright\nRestart your MCP client.`);
}

function showLog() {
  const days = Number(flag("--days", 1)) || 1;
  let e = readEntries({ days }).filter((x) => x.event === "call" || x.event === "error");
  if (flag("--blocked")) e = e.filter((x) => x.decision === "blocked");
  const srv = flag("--server");
  if (typeof srv === "string") e = e.filter((x) => x.server === srv);
  if (flag("--json")) { for (const x of e) out(JSON.stringify(x)); return; }
  if (!e.length) { out(`No tool calls in the last ${days} day(s). Logs: ${LOG_DIR}`); return; }
  for (const x of e) {
    const mark = x.decision === "blocked" ? "BLOCKED" : x.isError ? "error  " : "ok     ";
    const args = JSON.stringify(x.args ?? {});
    out(`${x.ts.slice(0, 19).replace("T", " ")}  ${mark}  ${x.server}/${x.tool ?? "-"}  ${args.length > 90 ? args.slice(0, 90) + "…" : args}${x.reason ? "  <- " + x.reason : ""}`);
  }
  const b = e.filter((x) => x.decision === "blocked").length;
  out(`\n${e.length} call(s), ${b} blocked.`);
}

function report() {
  if (!isPro()) needPro("The audit report");
  const days = Number(flag("--days", 30)) || 30;
  const file = typeof flag("--out") === "string" ? flag("--out") : `guardwright-report-${new Date().toISOString().slice(0, 10)}.html`;
  const html = buildReport(readEntries({ days }), { days, chain: verifyChain() });
  fs.writeFileSync(file, html);
  out(`Report written: ${path.resolve(file)}`);
}

function verify() {
  if (!isPro()) needPro("Log verification");
  const r = verifyChain();
  if (r.ok) out(`OK: ${r.checked} chained entries, no tampering found.${r.unchained ? ` (${r.unchained} entries written before Pro are not chained.)` : ""}`);
  else { out(`TAMPERING FOUND in ${r.broken.length} place(s):`); for (const b of r.broken) out(`  ${b.file} line ${b.line}: ${b.why}`); process.exit(3); }
}

async function doActivate() {
  const key = argv[1];
  if (!key) { err("Usage: guardwright activate <KEY>"); process.exit(1); }
  try {
    if (await activate(key)) out("Guardwright Pro is active. Restart your MCP client so new sessions use it.");
    else { err("This key is not valid. Check it or write to operatorkits.app@proton.me."); process.exit(1); }
  } catch (e) { err("Could not reach the licence server: " + e.message); process.exit(1); }
}

function status() {
  const { source } = loadPolicy(typeof flag("--policy") === "string" ? flag("--policy") : undefined);
  out(`Guardwright ${VERSION}`);
  out(`Policy:  ${source || "built-in default (allow all, block dangerous arguments)"}`);
  out(`Logs:    ${LOG_DIR}`);
  const l = licenceInfo();
  out(`Licence: ${isPro() ? "Pro" : "Free"}${l ? ` (${l.key})` : ""}`);
}

main().catch((e) => { err("guardwright: " + e.message); process.exit(1); });
