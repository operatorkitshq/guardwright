// Policy: which tools an agent may call, with which arguments, how often.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const HOME = process.env.GUARDWRIGHT_HOME || path.join(os.homedir(), ".guardwright");

export const DEFAULT_BLOCK_ARGS = [
  "rm\\s+-[a-z]*r[a-z]*f?\\s+(/|~|\\$HOME)(\\s|$|\")",
  "\\bmkfs(\\.|\\s)",
  "\\bdd\\s+if=.*\\bof=/dev/",
  ":\\(\\)\\s*\\{\\s*:\\|:&\\s*\\};:",
  "\\bDROP\\s+(TABLE|DATABASE|SCHEMA)\\b",
  "\\bTRUNCATE\\s+TABLE\\b",
  "\\bgit\\s+push\\b[^\\n]*(--force|\\s-f\\b)",
  "\\bchmod\\s+-R\\s+777\\s+/",
  "curl[^|\\n]*\\|\\s*(sudo\\s+)?(ba|z)?sh\\b"
];

export const DEFAULT_POLICY = {
  default: {
    allow: ["*"],
    deny: [],
    blockArgs: DEFAULT_BLOCK_ARGS,
    maxCallsPerMinute: 0,
    maxCallsPerSession: 0
  },
  servers: {}
};

export function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp("^" + esc + "$", "i");
}

export function matchesAny(name, globs) {
  return (globs || []).some((g) => globToRegExp(g).test(name));
}

export function loadPolicy(file) {
  const candidates = file ? [file] : [path.join(process.cwd(), "guardwright.json"), path.join(HOME, "policy.json")];
  for (const f of candidates) {
    if (f && fs.existsSync(f)) {
      const raw = JSON.parse(fs.readFileSync(f, "utf8"));
      return { policy: normalize(raw), source: f };
    }
  }
  return { policy: normalize(DEFAULT_POLICY), source: null };
}

export function normalize(raw) {
  const base = { ...DEFAULT_POLICY.default, ...(raw.default || {}) };
  if (raw.allow || raw.deny || raw.blockArgs) Object.assign(base, pick(raw));
  const servers = {};
  for (const [k, v] of Object.entries(raw.servers || {})) servers[k] = v;
  return { default: base, servers };
}

function pick(o) {
  const r = {};
  for (const k of ["allow", "deny", "blockArgs", "maxCallsPerMinute", "maxCallsPerSession"]) if (k in o) r[k] = o[k];
  return r;
}

// Rules for one wrapped server: server-specific values override the default.
export function rulesFor(policy, serverName) {
  const s = (serverName && policy.servers[serverName]) || {};
  const r = { ...policy.default, ...s };
  if (s.blockArgs && s.inheritBlockArgs !== false) r.blockArgs = [...(policy.default.blockArgs || []), ...s.blockArgs];
  r._blockRe = (r.blockArgs || []).map((p) => new RegExp(p, "i"));
  return r;
}

export function toolVisible(rules, tool) {
  if (matchesAny(tool, rules.deny)) return false;
  return matchesAny(tool, rules.allow && rules.allow.length ? rules.allow : ["*"]);
}

// Decide one tools/call. state = { minute: [timestamps], total }.
export function decide(rules, tool, args, state, now = Date.now(), pro = false) {
  if (matchesAny(tool, rules.deny)) return { ok: false, reason: `tool "${tool}" is denied by policy` };
  if (!toolVisible(rules, tool)) return { ok: false, reason: `tool "${tool}" is not in the allow list` };
  const flat = JSON.stringify(args ?? {});
  for (const re of rules._blockRe) {
    if (re.test(flat) || re.test(unescapeJson(flat))) return { ok: false, reason: `arguments match a blocked pattern (${re.source})` };
  }
  if (pro) {
    if (rules.maxCallsPerSession > 0 && state.total >= rules.maxCallsPerSession)
      return { ok: false, reason: `session limit of ${rules.maxCallsPerSession} tool calls reached` };
    if (rules.maxCallsPerMinute > 0) {
      state.minute = state.minute.filter((t) => now - t < 60000);
      if (state.minute.length >= rules.maxCallsPerMinute)
        return { ok: false, reason: `rate limit of ${rules.maxCallsPerMinute} calls per minute reached` };
    }
  }
  return { ok: true };
}

function unescapeJson(s) {
  return s.replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\\\/g, "\\");
}
