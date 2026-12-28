// "guardwright mcp": a small MCP server that lets the agent (and you, through it) read the activity log.
import readline from "node:readline";
import { readEntries, verifyChain } from "./log.js";
import { loadPolicy } from "./policy.js";
import { isPro, BUY_URL } from "./license.js";

const TOOLS = [
  { name: "guardwright_activity", description: "List the MCP tool calls your agents made, newest first, with the policy decision for each.",
    inputSchema: { type: "object", properties: { days: { type: "number", description: "How many days back (default 1)" }, server: { type: "string" }, blocked_only: { type: "boolean" }, limit: { type: "number", description: "Max rows (default 50)" } } },
    annotations: { readOnlyHint: true } },
  { name: "guardwright_summary", description: "Counts of tool calls, blocked calls and errors per server and per tool over a period.",
    inputSchema: { type: "object", properties: { days: { type: "number", description: "Default 7" } } }, annotations: { readOnlyHint: true } },
  { name: "guardwright_policy", description: "Show the Guardwright policy currently in force (which tools are allowed or denied, blocked argument patterns, limits).",
    inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "guardwright_verify_log", description: "Check that the audit log was not edited or truncated (Pro).",
    inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }
];

function call(name, a = {}) {
  if (name === "guardwright_activity") {
    let e = readEntries({ days: a.days || 1 }).filter((x) => x.event === "call");
    if (a.server) e = e.filter((x) => x.server === a.server);
    if (a.blocked_only) e = e.filter((x) => x.decision === "blocked");
    e = e.reverse().slice(0, a.limit || 50).map(({ _file, prev, hash, ...x }) => x);
    return e.length ? JSON.stringify(e, null, 1) : "No tool calls recorded for this period.";
  }
  if (name === "guardwright_summary") {
    const e = readEntries({ days: a.days || 7 }).filter((x) => x.event === "call");
    const agg = {};
    for (const x of e) {
      const k = `${x.server}/${x.tool}`;
      agg[k] ||= { calls: 0, blocked: 0, errors: 0 };
      agg[k].calls++; if (x.decision === "blocked") agg[k].blocked++; if (x.isError) agg[k].errors++;
    }
    return JSON.stringify({ days: a.days || 7, total: e.length, blocked: e.filter((x) => x.decision === "blocked").length, byTool: agg }, null, 1);
  }
  if (name === "guardwright_policy") {
    const { policy, source } = loadPolicy();
    return JSON.stringify({ source: source || "built-in default", ...policy }, null, 1);
  }
  if (name === "guardwright_verify_log") {
    if (!isPro()) return `Log verification needs Guardwright Pro: ${BUY_URL}`;
    const r = verifyChain();
    return r.ok ? `Log intact: ${r.checked} chained entries.` : `Tampering found: ${JSON.stringify(r.broken)}`;
  }
  throw new Error("unknown tool " + name);
}

export function serve(version) {
  const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  readline.createInterface({ input: process.stdin }).on("line", (l) => {
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.id === undefined) return;
    try {
      if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "guardwright", version } } });
      else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
      else if (m.method === "tools/call") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: call(m.params.name, m.params.arguments) }] } });
      else if (m.method === "ping") send({ jsonrpc: "2.0", id: m.id, result: {} });
      else send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found" } });
    } catch (e) { send({ jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: e.message }] } }); }
  });
}
