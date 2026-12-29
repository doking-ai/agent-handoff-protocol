# Agent Handoff Protocol (`AHP/1`) Specification

`AHP/1` is a compact, line-oriented, provider-neutral wire format for multi-agent work handoffs (Claude Code, Codex, Devin, Cursor, LangGraph, CI bots).

## 1. Wire Format

```text
AHP/1 <id> <from>-><to> <intent>:<status> <repo>@<branch>[#<base>] [ref=<parent_id>] [ts=<unix_s>] [mode=delta]
g:<goal>
d:<decision_1>|<decision_2>
p:<path:Lstart-end[+|~|-|?]>|...
c:<constraint_1>|<constraint_2>
v:<check=result>|...
b:<blocker_or_question>|...
n:<next_action_1>|<next_action_2>
m:<note_1>|...
```

### Header Fields
- `<id>`: Short unique ID (e.g. `ahp_7b4e2d01`).
- `<from>-><to>`: Sender and receiver agent IDs (`*` for broadcast).
- `<intent>`: `FIX | FEAT | REV | INV | TEST | DEPLOY | HANDOFF | SYNC`.
- `<status>`: `OPEN | WIP | BLK | DONE | FAIL`.
- `<repo>@<branch>[#<base>]`: Repository, branch, and optional short commit SHA.
- `ref=<parent_id>`: Optional parent packet ID for delta chaining.
- `ts=<unix_s>`: Optional Unix timestamp in seconds.
- `mode=delta`: Marks list fields as diff operations (`+added`, `-removed`).

### Body Keys (Single-Letter)
| Key | Meaning | Type |
| --- | --- | --- |
| `g` | Goal (single-line) | Scalar |
| `d` | Decisions made | `\|`-delimited list |
| `p` | File/line pointers (`[+]` created, `[~]` modified, `[-]` deleted, `[?]` inspect) | `\|`-delimited list |
| `c` | Constraints / invariants (`!break:...`) | `\|`-delimited list |
| `v` | Verification results (`test=14/14`, `build=ok`) | `\|`-delimited list |
| `b` | Blockers / questions (`?need:...`) | `\|`-delimited list |
| `n` | Next actions | `\|`-delimited list |
| `m` | Short notes | `\|`-delimited list |

### Escaping
- `\\` → literal backslash
- `\n` → newline
- `\|` → literal pipe inside list items

## 2. Delta Chaining
When replying to an earlier packet (`ref=<parent_id>`), set `mode=delta` and omit unchanged fields. List fields emit only `-removed` and `+added` entries. `resolveChain([root, delta1, ...])` reconstructs the full current state losslessly.

## 3. Human Oracle
Agents read/write raw `AHP/1` wire packets. Humans read the rendered Markdown summary via `ahp explain` or the `explain_agent_handoff` MCP tool (English or Korean).
