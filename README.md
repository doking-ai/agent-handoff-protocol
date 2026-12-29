# Agent Handoff Protocol (`AHP/1`)

**Cut multi-agent handoff tokens by 60–85%** — zero-dependency CLI, local stdio MCP server, and interactive web playground for **Claude Code, Codex, Cursor, Devin**, and custom agent pipelines.

> Inspired by *Translating Neuralese* (ACL 2017) & *Activation Oracles* (`arXiv:2512.15674`): agents communicate in a compact machine-first format (`AHP/1`), while humans read translated summaries on demand via a **Human Oracle**.
>
> Looking for our GPU open-weight activation-vector experiment? See [**doking-ai/neuralese-oracle-poc**](https://github.com/doking-ai/neuralese-oracle-poc) (**70.9x faster** sender latency, **98.1%** field accuracy on Tesla T4).

---

## Live Interactive Playground

Try converting prose handoffs to `AHP/1`, inspect delta chaining, and preview English/Korean Human Oracle output directly in your browser (zero backend):

- **Live Demo:** [**https://doking-ai.github.io/agent-handoff-protocol/**](https://doking-ai.github.io/agent-handoff-protocol/)
- **Source:** [`docs/index.html`](./docs/index.html)

---

## Why `AHP/1`?

When handing off work between coding agents (e.g., Claude Code → Devin → Codex), natural-language summaries repeat goals, constraints, and file paths every turn — burning 250–1,000+ tokens and losing line-level pointers.

**Before (Natural Language — ~238 tokens):**
> Hey Devin, I investigated the 429 rate-limit failures happening in acme/voice-app on branch fix/groq-fallback (commit 88c1e2a)... *(8 lines of prose)*

**After (`AHP/1` Full Packet — ~109 tokens, -54.2%):**
```text
AHP/1 ahp_7b4e2d01 claude-code->devin FIX:BLK acme/voice-app@fix/groq-fallback#88c1e2a
g:Fallback Groq 429 to gateway fast alias
d:fallback=gw:/api/v1/llm:fast|retries=2:exp
p:src/app/api/translate/route.ts:L28-74[~]|src/lib/billing.ts:L12-50[?]
c:!break:safety-caps|!break:byok-groq
v:test:billing=4/4|e2e:voice=skip
b:?need:staging-gw-key(llm:use)
n:add-fallback-test|update-readme-env
```

**Follow-up Turn (`AHP/1` Delta — ~77 tokens, -67.6% to -84.4%):**
```text
AHP/1 ahp_7b4e2d02 devin->claude-code FIX:DONE acme/voice-app@fix/groq-fallback#91f0a3b ref=ahp_7b4e2d01 mode=delta
p:+tests/fallback.test.ts:L1-60[+]
v:-e2e:voice=skip|+test:fallback=3/3
b:-?need:staging-gw-key(llm:use)
n:-add-fallback-test|-update-readme-env|+merge-pr
```

### Measured Benchmark (`npm run bench`)

| Scenario | Prose | JSON | AHP/1 Full | AHP/1 Delta |
| --- | ---: | ---: | ---: | ---: |
| **Feature Handoff (Devin → Codex)** | ~357 tok | ~175 tok | **~99 tok (-72.3%)** | **~53 tok (-85.2%)** |
| **Bug Investigation (Claude Code → Devin)** | ~229 tok | ~178 tok | **~108 tok (-52.8%)** | **~75 tok (-67.2%)** |

---

## Quick Start (Zero Dependencies, Node 18+)

```bash
git clone https://github.com/doking-ai/agent-handoff-protocol.git
cd agent-handoff-protocol
npm test
npm run bench
```

### 1. Local MCP Server (Claude Code / Cursor / Codex / Claude Desktop)

Add `ahp-mcp` to your MCP client config — stores packets locally in `~/.ahp/mailbox.json` (override with `AHP_MAILBOX_PATH`):

```json
{
  "mcpServers": {
    "ahp": {
      "command": "node",
      "args": ["/absolute/path/to/agent-handoff-protocol/bin/ahp-mcp.mjs"]
    }
  }
}
```

Exposed MCP tools:
- `send_agent_handoff`: Save a raw `AHP/1` wire packet or structured fields (supports `ref` + `autoDelta: true`).
- `get_agent_handoff`: Query packets by `id`, `repo`, or `to`, with optional `resolveChain: true`.
- `explain_agent_handoff`: **Human Oracle** — translates any packet or delta chain into readable English or Korean Markdown.

### 2. CLI Usage

```bash
# Encode JSON -> AHP/1
node bin/ahp.mjs encode '{"from":"claude-code","to":"codex","intent":"FIX","status":"WIP","repo":"acme/app","branch":"fix/auth","g":"Fix refresh race","p":["src/auth.ts:L12-40[~]"],"n":["add-test"]}'

# Save & retrieve from local mailbox (~/.ahp/mailbox.json)
node bin/ahp.mjs send packet.ahp
node bin/ahp.mjs get --repo acme/app

# Human Oracle translation (English default, --ko for Korean)
node bin/ahp.mjs explain packet.ahp
node bin/ahp.mjs explain packet.ahp --ko

# Run compression benchmark
node bin/ahp.mjs bench
```

### 3. JavaScript / ESM Library

```js
import { encodePacket, encodeDelta, resolveChain, explainPacket } from "./src/index.mjs";
```

---

## Related Projects

- [**doking-ai/neuralese-oracle-poc**](https://github.com/doking-ai/neuralese-oracle-poc) — Open-weight GPU PoC comparing Text vs. `AHP/1` vs. Neuralese activation-vector communication (`K=16` sequence, 70.9x faster sender, 98.1% field accuracy) + Activation Oracle.
- [`SPEC.md`](./SPEC.md) — Complete `AHP/1` wire grammar, escaping rules, and delta resolution semantics.

## License

MIT — see [`LICENSE`](./LICENSE).
