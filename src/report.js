// Pro: one self-contained HTML report of agent activity, for audits and record-keeping.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function buildReport(entries, { days = 30, chain = null } = {}) {
  const calls = entries.filter((e) => e.event === "call");
  const blocked = calls.filter((e) => e.decision === "blocked");
  const errors = calls.filter((e) => e.isError);
  const sessions = entries.filter((e) => e.event === "start").length;
  const by = (arr, k) => Object.entries(arr.reduce((m, e) => ((m[k(e)] = (m[k(e)] || 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const perServer = by(calls, (e) => e.server);
  const perTool = by(calls, (e) => `${e.server}/${e.tool}`).slice(0, 25);
  const perReason = by(blocked, (e) => e.reason);
  const perDay = by(calls, (e) => e.ts.slice(0, 10)).sort((a, b) => a[0].localeCompare(b[0]));
  const first = entries[0]?.ts?.slice(0, 10) || "-", last = entries.at(-1)?.ts?.slice(0, 10) || "-";
  const max = Math.max(1, ...perDay.map((d) => d[1]));
  const chainTxt = !chain ? "not checked" : chain.ok ? `intact (${chain.checked} chained entries)` : `BROKEN in ${chain.broken.length} place(s)`;
  const table = (rows, h) => `<table><tr>${h.map((x) => `<th>${x}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${h.length}">None</td></tr>`}</table>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Guardwright agent activity report</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:40px auto;padding:0 20px;color:#1d2330}h1{font-size:26px;margin:0}h2{font-size:18px;margin-top:36px;border-bottom:1px solid #e3e6ec;padding-bottom:6px}
.k{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:24px 0}.k div{background:#f5f7fa;border-radius:10px;padding:14px}.k b{display:block;font-size:24px}
table{border-collapse:collapse;width:100%;font-size:13px}td,th{border-bottom:1px solid #eceef2;padding:6px 8px;text-align:left;vertical-align:top}th{background:#fafbfc}
.bar{display:flex;align-items:end;gap:3px;height:90px}.bar span{flex:1;background:#4a6fa5;border-radius:3px 3px 0 0;min-height:2px}.muted{color:#6b7385}code{font-size:12px}</style></head><body>
<h1>Agent activity report</h1>
<p class="muted">Generated ${esc(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC by Guardwright. Period: last ${days} day(s), data from ${esc(first)} to ${esc(last)}.</p>
<div class="k"><div><b>${calls.length}</b>tool calls</div><div><b>${blocked.length}</b>blocked by policy</div><div><b>${errors.length}</b>failed</div><div><b>${sessions}</b>agent sessions</div><div><b>${perServer.length}</b>MCP servers</div></div>
<p>Log integrity: <b>${esc(chainTxt)}</b>. Secrets (API keys, tokens, passwords) are redacted before anything is written.</p>
<h2>Calls per day</h2><div class="bar">${perDay.map((d) => `<span title="${d[0]}: ${d[1]}" style="height:${(d[1] / max) * 100}%"></span>`).join("")}</div>
<h2>By server</h2>${table(perServer, ["Server", "Calls"])}
<h2>Most used tools</h2>${table(perTool, ["Tool", "Calls"])}
<h2>Why calls were blocked</h2>${table(perReason, ["Reason", "Count"])}
<h2>Blocked calls (latest 100)</h2>${table(blocked.slice(-100).reverse().map((e) => [e.ts.slice(0, 19).replace("T", " "), `${e.server}/${e.tool}`, JSON.stringify(e.args).slice(0, 160), e.reason]), ["Time (UTC)", "Tool", "Arguments", "Reason"])}
<h2>Failed calls (latest 50)</h2>${table(errors.slice(-50).reverse().map((e) => [e.ts.slice(0, 19).replace("T", " "), `${e.server}/${e.tool}`, e.detail || ""]), ["Time (UTC)", "Tool", "Detail"])}
<h2>About this record</h2><p class="muted">Guardwright sits between the AI client and each MCP server and records every tool call with its time, arguments (redacted), decision and outcome. With Pro, each entry carries the SHA-256 hash of the previous one, so removing or editing a line is detectable with <code>guardwright verify</code>. This kind of automatic event log supports the record-keeping and human-oversight duties that the EU AI Act sets for high-risk systems (articles 12, 14 and 26). It is a technical record, not legal advice.</p>
</body></html>`;
}
