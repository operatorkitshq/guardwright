# Guardwright

[![Guardwright MCP server](https://glama.ai/mcp/servers/operatorkitshq/guardwright/badges/score.svg)](https://glama.ai/mcp/servers/operatorkitshq/guardwright)


**Log and limit what your AI agent does through MCP.**

Guardwright is a small local proxy that sits between your AI client (Claude Desktop, Claude Code, Cursor, any MCP client) and each MCP server. Every tool call goes through it:

- **Logged**: time, server, tool, arguments, decision, duration, outcome. One JSON line per call in `~/.guardwright/logs/`.
- **Secrets redacted** before anything is written (API keys, GitHub tokens, Stripe keys, JWTs, private keys, `password`/`token` fields).
- **Allowed or denied** by tool name, with globs (`delete_*`). Denied tools are also hidden from the agent's tool list.
- **Dangerous arguments blocked** out of the box: `rm -rf /`, `DROP TABLE`, `git push --force`, `curl … | sh`, `mkfs`, and more. Add your own patterns.
- **Nothing leaves your machine.** No account, no cloud, no telemetry. Node 18+, zero dependencies.

The agent gets a clear message when a call is blocked, so it stops and tells you instead of looping.

## Quick start (one command)

Put every local server of your MCP config behind Guardwright:

```bash
npx -y github:operatorkitshq/guardwright wrap
```

It finds your Claude Code `.mcp.json`, Claude Desktop or Cursor config, keeps a backup, and rewrites each server like this:

```json
"filesystem": {
  "command": "npx",
  "args": ["-y", "github:operatorkitshq/guardwright", "run", "--name", "filesystem", "--",
           "npx", "-y", "@modelcontextprotocol/server-filesystem", "/Users/me/projects"]
}
```

Restart your client. Undo any time with `npx -y github:operatorkitshq/guardwright unwrap`.

## See what your agents did

```bash
npx -y github:operatorkitshq/guardwright log --days 7
```

```
2026-12-28 10:34:59  BLOCKED  filesystem/write_file  {"path":"/Users/me/projects/.env","content":"…  <- tool "write_file" is denied by policy
2026-12-28 10:35:03  ok       filesystem/read_text_file  {"path":"/Users/me/projects/README.md"}
2 call(s), 1 blocked.
```

Or ask your agent: add Guardwright itself as an MCP server and it can answer "what did you do today?" or "what got blocked?".

```json
"guardwright": { "command": "npx", "args": ["-y", "github:operatorkitshq/guardwright", "mcp"] }
```

Tools: `guardwright_activity`, `guardwright_summary`, `guardwright_policy`, `guardwright_verify_log`. All read-only.

## Policy

`guardwright init` writes a starter policy to `~/.guardwright/policy.json`. A `guardwright.json` in the current folder wins over it, and `--policy FILE` wins over both.

```json
{
  "default": { "allow": ["*"], "deny": [], "maxCallsPerMinute": 30, "maxCallsPerSession": 500 },
  "servers": {
    "filesystem": { "deny": ["write_file", "edit_file", "move_file", "delete_*"] },
    "github":     { "deny": ["delete_*", "merge_pull_request"] },
    "postgres":   { "allow": ["query"], "blockArgs": ["\\b(INSERT|UPDATE|DELETE|ALTER)\\b"] }
  }
}
```

- `allow` / `deny`: tool name globs. Deny wins.
- `blockArgs`: regular expressions checked against the call's arguments. Server patterns add to the built-in ones (set `"inheritBlockArgs": false` to replace them).
- `maxCallsPerMinute` / `maxCallsPerSession`: stop runaway loops (Pro).

The server name is the `--name` you pass to `run` (`wrap` uses the key in your config).

## Pro

Free covers logging, redaction, allow/deny and argument blocking, for as many servers as you like. **Guardwright Pro** (29 $, one payment, lifetime) adds what you need when someone asks "prove what the agent did":

- **Tamper-evident log**: each entry carries the SHA-256 hash of the previous one. `guardwright verify` tells you if a line was edited, removed or reordered.
- **Audit report**: `guardwright report --days 30` writes one self-contained HTML page: calls per day, per server and tool, every blocked call and why, failures, log integrity. Useful for clients, security reviews and EU AI Act record-keeping (art. 12, 14, 26).
- **Rate limits** per minute and per session.

[Buy Guardwright Pro](https://buy.polar.sh/polar_cl_cxByzJq7voHr8MVjYKfcsEs5IjomKZPinnFcC1Hrm4Q), then:

```bash
npx -y github:operatorkitshq/guardwright activate GW-XXXX-XXXX
```

## Commands

| Command | What it does |
|---|---|
| `run [--name N] [--policy F] -- <cmd> [args]` | Start one MCP server behind Guardwright |
| `wrap [--config F] [--dry-run]` / `unwrap` | Put a whole MCP config behind Guardwright, or undo |
| `log [--days N] [--blocked] [--server N] [--json]` | Show tool calls |
| `mcp` | Run as an MCP server that reads the log |
| `init` | Write a starter policy |
| `report [--days N] [--out F]` | HTML audit report (Pro) |
| `verify` | Check the log chain (Pro) |
| `activate <KEY>` / `status` | Licence and settings |

Set `GUARDWRIGHT_HOME` to keep policy and logs somewhere other than `~/.guardwright`.

## Limits, honestly

- Guardwright sees **stdio** MCP servers. Remote (URL) servers in your config are left as they are.
- It guards what goes through MCP. It does not see an agent's built-in tools (for example Claude Code's own Bash tool); use your client's permission settings for those.
- Argument patterns catch common mistakes, not a determined attacker. Deny the tool when in doubt.

## License

MIT. Made by [Operator Kits](https://github.com/operatorkitshq). Questions: operatorkits.app@proton.me

## Try it on Glama

Browse the tools and quality score on the [Glama listing](https://glama.ai/mcp/servers/operatorkitshq/guardwright), or test it online with the [MCP Inspector](https://glama.ai/mcp/inspector).
