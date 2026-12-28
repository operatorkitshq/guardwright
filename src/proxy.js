// Stdio MCP proxy: sits between the client (Claude, Cursor…) and one MCP server.
import { spawn } from "node:child_process";
import { rulesFor, decide, toolVisible } from "./policy.js";

function lineReader(stream, onLine) {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (line.trim()) onLine(line);
    }
  });
  stream.on("end", () => { if (buf.trim()) onLine(buf); buf = ""; });
}

export function startProxy({ command, args, name, policy, log, pro = false, input = process.stdin, output = process.stdout, errput = process.stderr, env = process.env }) {
  const rules = rulesFor(policy, name);
  const state = { minute: [], total: 0 };
  const pending = new Map(); // id -> { tool, args, t0 }
  const listIds = new Set();
  const server = name || command.split("/").pop();

  const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"], env });
  child.stderr.on("data", (d) => errput.write(d));
  child.on("error", (e) => {
    log.write({ event: "error", server, detail: `could not start server: ${e.message}` });
    errput.write(`[guardwright] could not start "${command}": ${e.message}\n`);
    process.exitCode = 1;
  });

  const toClient = (obj) => output.write(JSON.stringify(obj) + "\n");
  const toServer = (line) => { if (child.stdin.writable) child.stdin.write(line + "\n"); };

  log.write({ event: "start", server, detail: { command, args, pro } });

  lineReader(input, (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return toServer(line); }
    if (msg && msg.method === "tools/call" && msg.id !== undefined) {
      const tool = msg.params?.name ?? "";
      const targs = msg.params?.arguments ?? {};
      const d = decide(rules, tool, targs, state, Date.now(), pro);
      if (!d.ok) {
        log.write({ event: "call", server, tool, args: targs, decision: "blocked", reason: d.reason });
        return toClient({
          jsonrpc: "2.0", id: msg.id,
          result: { isError: true, content: [{ type: "text", text: `Blocked by Guardwright: ${d.reason}. Do not retry this call; tell the user what you wanted to do and why.` }] }
        });
      }
      state.total++;
      state.minute.push(Date.now());
      pending.set(msg.id, { tool, args: targs, t0: Date.now() });
    } else if (msg && msg.method === "tools/list" && msg.id !== undefined) {
      listIds.add(msg.id);
    }
    toServer(line);
  });

  lineReader(child.stdout, (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return output.write(line + "\n"); }
    if (msg && msg.id !== undefined && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      const isError = !!(msg.error || msg.result?.isError);
      log.write({ event: "call", server, tool: p.tool, args: p.args, decision: "allowed", ms: Date.now() - p.t0, isError,
        ...(isError ? { detail: msg.error?.message || textOf(msg.result) } : {}) });
    } else if (msg && msg.id !== undefined && listIds.has(msg.id)) {
      listIds.delete(msg.id);
      if (Array.isArray(msg.result?.tools)) {
        const before = msg.result.tools.length;
        msg.result.tools = msg.result.tools.filter((t) => toolVisible(rules, t.name));
        if (msg.result.tools.length !== before) {
          log.write({ event: "hidden", server, detail: `${before - msg.result.tools.length} tool(s) hidden from the agent by policy` });
          return toClient(msg);
        }
      }
    }
    output.write(line + "\n");
  });

  input.on("end", () => { try { child.stdin.end(); } catch {} });
  child.on("exit", (code, signal) => {
    log.write({ event: "stop", server, detail: { code, signal, calls: state.total } });
    process.exitCode = code ?? 0;
    if (output === process.stdout) setTimeout(() => process.exit(code ?? 0), 50);
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => child.kill(sig));
  return child;
}

function textOf(result) {
  const c = result?.content;
  return Array.isArray(c) ? c.filter((x) => x.type === "text").map((x) => x.text).join(" ").slice(0, 500) : undefined;
}
