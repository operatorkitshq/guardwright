// Audit log: one JSON line per event, secrets redacted, optional hash chain (Pro).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { HOME } from "./policy.js";

export const LOG_DIR = path.join(HOME, "logs");

const SECRET_PATTERNS = [
  [/sk-(ant-|proj-)?[A-Za-z0-9_-]{16,}/g, "sk-***"],
  [/gh[pousr]_[A-Za-z0-9]{20,}/g, "gh*_***"],
  [/github_pat_[A-Za-z0-9_]{20,}/g, "github_pat_***"],
  [/AKIA[0-9A-Z]{16}/g, "AKIA***"],
  [/xox[abposr]-[A-Za-z0-9-]{10,}/g, "xox*-***"],
  [/AIza[0-9A-Za-z_-]{30,}/g, "AIza***"],
  [/(sk|rk|pk)_(live|test)_[A-Za-z0-9]{16,}/g, "$1_$2_***"],
  [/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, "Bearer ***"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[private key]"],
  [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[jwt]"]
];
const SECRET_KEYS = /^(password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|authorization|client[_-]?secret|private[_-]?key)$/i;

export function redact(value, depth = 0) {
  if (depth > 20) return "[deep]";
  if (typeof value === "string") {
    let s = value;
    for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
    return s.length > 4000 ? s.slice(0, 4000) + `…[+${s.length - 4000} chars]` : s;
  }
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = SECRET_KEYS.test(k) && v ? "***" : redact(v, depth + 1);
    return o;
  }
  return value;
}

export function dayFile(d = new Date(), dir = LOG_DIR) {
  return path.join(dir, d.toISOString().slice(0, 10) + ".jsonl");
}

function lastHash(file) {
  if (!fs.existsSync(file)) return "0".repeat(64);
  const lines = fs.readFileSync(file, "utf8").trimEnd().split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    try { const e = JSON.parse(lines[i]); if (e.hash) return e.hash; } catch {}
  }
  return "0".repeat(64);
}

export function hashEntry(prev, entry) {
  return crypto.createHash("sha256").update(prev + JSON.stringify(entry)).digest("hex");
}

export class AuditLog {
  constructor({ dir = LOG_DIR, chain = false } = {}) {
    this.dir = dir;
    this.chain = chain;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = null;
    this.prev = null;
  }
  write(event) {
    const file = dayFile(new Date(), this.dir);
    if (file !== this.file) { this.file = file; this.prev = this.chain ? lastHash(file) : null; }
    let entry = { ts: new Date().toISOString(), ...event };
    if (entry.args !== undefined) entry.args = redact(entry.args);
    if (entry.detail !== undefined) entry.detail = redact(entry.detail);
    if (this.chain) {
      entry.prev = this.prev;
      entry.hash = hashEntry(this.prev, entry);
      this.prev = entry.hash;
    }
    fs.appendFileSync(file, JSON.stringify(entry) + "\n", { mode: 0o600 });
    return entry;
  }
}

export function readEntries({ dir = LOG_DIR, days = 30 } = {}) {
  if (!fs.existsSync(dir)) return [];
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl") && f.slice(0, 10) >= since).sort();
  const out = [];
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      try { out.push({ ...JSON.parse(line), _file: f }); } catch {}
    }
  }
  return out;
}

// Verify the hash chain file by file. Returns { ok, checked, broken: [{file, line}] }.
export function verifyChain({ dir = LOG_DIR } = {}) {
  const res = { ok: true, checked: 0, unchained: 0, broken: [] };
  if (!fs.existsSync(dir)) return res;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsonl")).sort()) {
    let prev = null;
    const lines = fs.readFileSync(path.join(dir, f), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (!line.trim()) return;
      let e;
      try { e = JSON.parse(line); } catch { res.ok = false; res.broken.push({ file: f, line: i + 1, why: "not JSON" }); return; }
      if (!e.hash) { res.unchained++; return; }
      const { hash, ...rest } = e;
      if (prev !== null && e.prev !== prev) { res.ok = false; res.broken.push({ file: f, line: i + 1, why: "chain gap (line removed or reordered)" }); }
      if (hashEntry(e.prev, rest) !== hash) { res.ok = false; res.broken.push({ file: f, line: i + 1, why: "content changed" }); }
      prev = hash;
      res.checked++;
    });
  }
  return res;
}
