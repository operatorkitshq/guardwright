// Pro licence: a Polar licence key, checked online at most once a week, with a 30-day offline grace.
import fs from "node:fs";
import path from "node:path";
import { HOME } from "./policy.js";

const POLAR_ORG = "9bf11abe-456f-4450-8e1a-c1bfe5e77351";
export const BUY_URL = process.env.GUARDWRIGHT_BUY_URL || "https://buy.polar.sh/polar_cl_cxByzJq7voHr8MVjYKfcsEs5IjomKZPinnFcC1Hrm4Q";
const FILE = () => path.join(HOME, "license.json");
const WEEK = 7 * 86400000, GRACE = 30 * 86400000;

function readState() {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")); } catch { return {}; }
}
function writeState(s) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(FILE(), JSON.stringify(s, null, 1), { mode: 0o600 });
}

export async function validateOnline(key, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl("https://api.polar.sh/v1/customer-portal/license-keys/validate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key: key.trim(), organization_id: POLAR_ORG })
  });
  if (r.status === 404 || r.status === 422) return false;
  if (!r.ok) throw new Error("licence server " + r.status);
  const j = await r.json();
  return j.status === "granted";
}

export async function activate(key, fetchImpl) {
  const ok = await validateOnline(key, fetchImpl);
  if (!ok) return false;
  writeState({ key: key.trim(), checkedAt: Date.now(), valid: true });
  return true;
}

// Synchronous check used at start-up; schedules a background refresh when stale.
export function isPro() {
  const envKey = process.env.GUARDWRIGHT_LICENSE;
  if (envKey && readState().key !== envKey.trim()) {
    // Validate in the background; Pro applies from the next session once the key is confirmed.
    validateOnline(envKey).then((v) => v && writeState({ key: envKey.trim(), checkedAt: Date.now(), valid: true })).catch(() => {});
    return false;
  }
  const s = readState();
  if (!s.key || s.valid === false) return false;
  const age = Date.now() - (s.checkedAt || 0);
  if (age > WEEK) {
    validateOnline(s.key).then((v) => writeState({ ...s, valid: v, checkedAt: Date.now() })).catch(() => {});
  }
  return s.checkedAt > 0 && age < WEEK + GRACE;
}

export function licenceInfo() {
  const s = readState();
  return s.key ? { key: s.key.slice(0, 6) + "…", valid: s.valid, checkedAt: s.checkedAt ? new Date(s.checkedAt).toISOString() : null } : null;
}
