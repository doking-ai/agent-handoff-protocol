import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const AHP_VERSION = "AHP/1";

export const VALID_INTENTS = new Set([
  "FIX",
  "FEAT",
  "REV",
  "INV",
  "TEST",
  "DEPLOY",
  "HANDOFF",
  "SYNC",
]);

export const VALID_STATUSES = new Set(["OPEN", "WIP", "BLK", "DONE", "FAIL"]);

export const LIST_KEYS = ["d", "p", "c", "v", "b", "n", "m"];

const INTENT_LABELS = {
  en: {
    FIX: "Bug Fix",
    FEAT: "Feature",
    REV: "Code Review",
    INV: "Investigation",
    TEST: "Testing",
    DEPLOY: "Deploy",
    HANDOFF: "Handoff",
    SYNC: "Sync",
  },
  ko: {
    FIX: "버그 수정",
    FEAT: "기능 구현",
    REV: "코드 리뷰",
    INV: "원인 조사",
    TEST: "테스트 검증",
    DEPLOY: "배포",
    HANDOFF: "작업 인계",
    SYNC: "상태 동기화",
  },
};

const STATUS_LABELS = {
  en: {
    OPEN: "Open",
    WIP: "In Progress",
    BLK: "Blocked",
    DONE: "Done",
    FAIL: "Failed",
  },
  ko: {
    OPEN: "대기",
    WIP: "진행 중",
    BLK: "차단됨",
    DONE: "완료",
    FAIL: "실패",
  },
};

const FIELD_LABELS = {
  en: {
    g: "Goal",
    d: "Decisions",
    p: "Pointers",
    c: "Constraints",
    v: "Verification",
    b: "Blockers",
    n: "Next Actions",
    m: "Notes",
  },
  ko: {
    g: "목표",
    d: "결정 사항",
    p: "관련 위치",
    c: "제약 / 불변식",
    v: "검증 결과",
    b: "블로커 / 확인 필요",
    n: "다음 작업",
    m: "메모",
  },
};

export function generatePacketId() {
  return `ahp_${crypto.randomBytes(4).toString("hex")}`;
}

function escapeScalar(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/\n/g, "\\n");
}

function unescapeScalar(value) {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\\" && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === "n") {
        out += "\n";
        i++;
        continue;
      }
      if (next === "\\" || next === "|") {
        out += next;
        i++;
        continue;
      }
    }
    out += value[i];
  }
  return out;
}

function escapeListItem(item) {
  return escapeScalar(item).replace(/\|/g, "\\|");
}

function splitEscapedList(raw) {
  if (!raw) return [];
  const items = [];
  let cur = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === "n") {
        cur += "\n";
        i++;
        continue;
      }
      if (next === "\\" || next === "|") {
        cur += next;
        i++;
        continue;
      }
    }
    if (raw[i] === "|") {
      items.push(cur);
      cur = "";
      continue;
    }
    cur += raw[i];
  }
  items.push(cur);
  return items;
}

function assertCleanToken(val, name) {
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`Invalid or missing ${name}`);
  }
  const trimmed = val.trim();
  if (/\s/.test(trimmed)) {
    throw new Error(`Header field ${name} must not contain whitespace: ${trimmed}`);
  }
  return trimmed;
}

export function normalizePacket(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Packet input must be an object");
  }
  const id = assertCleanToken(input.id || generatePacketId(), "id");
  const from = assertCleanToken(input.from, "from");
  const to = assertCleanToken(input.to || "*", "to");
  const intent = assertCleanToken(String(input.intent || "HANDOFF").toUpperCase(), "intent");
  const status = assertCleanToken(String(input.status || "WIP").toUpperCase(), "status");
  const repo = assertCleanToken(input.repo, "repo");
  const branch = assertCleanToken(input.branch || "main", "branch");

  if (!VALID_INTENTS.has(intent)) throw new Error(`Unknown intent: ${intent}`);
  if (!VALID_STATUSES.has(status)) throw new Error(`Unknown status: ${status}`);

  const out = { id, from, to, intent, status, repo, branch };
  if (input.base) out.base = assertCleanToken(String(input.base), "base");
  if (input.ref) out.ref = assertCleanToken(String(input.ref), "ref");
  if (input.ts !== undefined && input.ts !== null) {
    const ts = Number(input.ts);
    if (!Number.isFinite(ts) || ts < 0) throw new Error(`Invalid ts: ${input.ts}`);
    out.ts = Math.floor(ts);
  }
  if (input.delta) out.delta = true;
  if (typeof input.g === "string" && input.g.length > 0) out.g = input.g;

  for (const key of LIST_KEYS) {
    if (Array.isArray(input[key]) && input[key].length > 0) {
      out[key] = input[key].map((v) => String(v));
    }
  }
  return out;
}

export function encodePacket(input) {
  const pkt = normalizePacket(input);
  const loc = pkt.base
    ? `${pkt.repo}@${pkt.branch}#${pkt.base}`
    : `${pkt.repo}@${pkt.branch}`;

  const headerParts = [
    AHP_VERSION,
    pkt.id,
    `${pkt.from}->${pkt.to}`,
    `${pkt.intent}:${pkt.status}`,
    loc,
  ];
  if (pkt.ref) headerParts.push(`ref=${pkt.ref}`);
  if (pkt.ts !== undefined) headerParts.push(`ts=${pkt.ts}`);
  if (pkt.delta) headerParts.push("mode=delta");

  const lines = [headerParts.join(" ")];
  if (pkt.g) lines.push(`g:${escapeScalar(pkt.g)}`);
  for (const key of LIST_KEYS) {
    if (pkt[key] && pkt[key].length > 0) {
      lines.push(`${key}:${pkt[key].map(escapeListItem).join("|")}`);
    }
  }
  return lines.join("\n");
}

export function decodePacket(wire) {
  if (typeof wire !== "string" || !wire.trim()) {
    throw new Error("Empty AHP wire packet");
  }
  const lines = wire
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.length > 0);

  const headerTokens = lines[0].trim().split(/\s+/);
  if (headerTokens.length < 5 || headerTokens[0] !== AHP_VERSION) {
    throw new Error(`Invalid AHP header: ${lines[0]}`);
  }

  const id = headerTokens[1];
  const routeMatch = headerTokens[2].match(/^([^\s]+)->([^\s]+)$/);
  if (!routeMatch) throw new Error(`Invalid route token: ${headerTokens[2]}`);
  const [, from, to] = routeMatch;

  const stateMatch = headerTokens[3].match(/^([A-Z]+):([A-Z]+)$/);
  if (!stateMatch) throw new Error(`Invalid intent:status token: ${headerTokens[3]}`);
  const [, intent, status] = stateMatch;

  const locToken = headerTokens[4];
  const atIdx = locToken.indexOf("@");
  if (atIdx <= 0) throw new Error(`Invalid repo@branch token: ${locToken}`);
  const repo = locToken.slice(0, atIdx);
  const branchAndBase = locToken.slice(atIdx + 1);
  const hashIdx = branchAndBase.indexOf("#");
  const branch = hashIdx >= 0 ? branchAndBase.slice(0, hashIdx) : branchAndBase;
  const base = hashIdx >= 0 ? branchAndBase.slice(hashIdx + 1) : undefined;

  const packet = { id, from, to, intent, status, repo, branch };
  if (base) packet.base = base;

  for (let i = 5; i < headerTokens.length; i++) {
    const tok = headerTokens[i];
    if (tok.startsWith("ref=")) packet.ref = tok.slice(4);
    else if (tok.startsWith("ts=")) packet.ts = Number(tok.slice(3));
    else if (tok === "mode=delta") packet.delta = true;
    else throw new Error(`Unknown header option: ${tok}`);
  }

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const colonIdx = line.indexOf(":");
    if (colonIdx !== 1) throw new Error(`Invalid AHP body line: ${line}`);
    const key = line[0];
    const rawVal = line.slice(2);
    if (key === "g") packet.g = unescapeScalar(rawVal);
    else if (LIST_KEYS.includes(key)) packet[key] = splitEscapedList(rawVal);
    else throw new Error(`Unknown AHP body key: ${key}`);
  }

  return normalizePacket(packet);
}

export function encodeDelta(prevInput, nextInput) {
  const prev = typeof prevInput === "string" ? decodePacket(prevInput) : normalizePacket(prevInput);
  const next = typeof nextInput === "string" ? decodePacket(nextInput) : normalizePacket(nextInput);

  const deltaPacket = {
    id: next.id === prev.id ? generatePacketId() : next.id,
    from: next.from,
    to: next.to,
    intent: next.intent,
    status: next.status,
    repo: next.repo,
    branch: next.branch,
    base: next.base,
    ref: prev.id,
    ts: next.ts,
    delta: true,
  };

  if (next.g && next.g !== prev.g) deltaPacket.g = next.g;

  for (const key of LIST_KEYS) {
    const prevList = prev[key] || [];
    const nextList = next[key] || [];
    if (JSON.stringify(prevList) === JSON.stringify(nextList)) continue;
    const prevSet = new Set(prevList);
    const nextSet = new Set(nextList);
    const removed = prevList.filter((item) => !nextSet.has(item));
    const added = nextList.filter((item) => !prevSet.has(item));
    const ops = [
      ...removed.map((item) => `-${item}`),
      ...added.map((item) => `+${item}`),
    ];
    if (ops.length > 0) deltaPacket[key] = ops;
  }

  return encodePacket(deltaPacket);
}

export function resolveChain(packets) {
  if (!Array.isArray(packets) || packets.length === 0) {
    throw new Error("resolveChain requires a non-empty array of packets");
  }
  const decoded = packets.map((p) => (typeof p === "string" ? decodePacket(p) : normalizePacket(p)));
  const state = { ...decoded[0] };
  delete state.delta;

  for (let i = 1; i < decoded.length; i++) {
    const cur = decoded[i];
    state.id = cur.id;
    state.from = cur.from;
    state.to = cur.to;
    state.intent = cur.intent;
    state.status = cur.status;
    state.repo = cur.repo;
    state.branch = cur.branch;
    if (cur.base) state.base = cur.base;
    if (cur.ref) state.ref = cur.ref;
    if (cur.ts !== undefined) state.ts = cur.ts;
    if (cur.g !== undefined) state.g = cur.g;

    for (const key of LIST_KEYS) {
      if (!cur[key]) continue;
      if (cur.delta) {
        const current = [...(state[key] || [])];
        for (const op of cur[key]) {
          if (op.startsWith("-")) {
            const idx = current.indexOf(op.slice(1));
            if (idx >= 0) current.splice(idx, 1);
          } else if (op.startsWith("+")) {
            const val = op.slice(1);
            if (!current.includes(val)) current.push(val);
          } else {
            current.push(op);
          }
        }
        if (current.length > 0) state[key] = current;
        else delete state[key];
      } else {
        state[key] = [...cur[key]];
      }
    }
  }

  return normalizePacket(state);
}

export function explainPacket(input, options = {}) {
  const lang = options.lang === "ko" ? "ko" : "en";
  const pkt = typeof input === "string" ? decodePacket(input) : normalizePacket(input);
  const intentLabel = INTENT_LABELS[lang][pkt.intent] || pkt.intent;
  const statusLabel = STATUS_LABELS[lang][pkt.status] || pkt.status;
  const labels = FIELD_LABELS[lang];

  const headerLine = `### [${intentLabel} · ${statusLabel}] ${pkt.from} → ${pkt.to} (\`${pkt.id}\`)`;
  const metaParts = [
    `**Repo:** \`${pkt.repo}@${pkt.branch}${pkt.base ? `#${pkt.base}` : ""}\``,
  ];
  if (pkt.ref) metaParts.push(`**Ref:** \`${pkt.ref}\``);
  if (pkt.delta) {
    metaParts.push(lang === "ko" ? "**형식:** 변경분(Delta)" : "**Mode:** Delta");
  }

  const out = [headerLine, metaParts.join(" · ")];
  if (pkt.g) out.push(`- **${labels.g}:** ${pkt.g}`);
  for (const key of LIST_KEYS) {
    if (pkt[key] && pkt[key].length > 0) {
      out.push(`- **${labels[key]}:** ${pkt[key].join(", ")}`);
    }
  }
  return out.join("\n");
}

export function estimateTokens(text) {
  const str = String(text || "");
  return str ? Math.ceil(str.length / 3.6) : 0;
}

export class FileMailbox {
  constructor(filePath = process.env.AHP_MAILBOX_PATH || path.join(os.homedir(), ".ahp", "mailbox.json")) {
    this.filePath = filePath;
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return { order: [], byId: {} };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      return {
        order: Array.isArray(parsed.order) ? parsed.order : [],
        byId: parsed.byId && typeof parsed.byId === "object" ? parsed.byId : {},
      };
    } catch {
      return { order: [], byId: {} };
    }
  }

  _persist(data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), "utf8");
  }

  save(record) {
    const data = this._load();
    data.byId[record.id] = record;
    data.order = [record.id, ...data.order.filter((id) => id !== record.id)].slice(0, 200);
    for (const id of Object.keys(data.byId)) {
      if (!data.order.includes(id)) delete data.byId[id];
    }
    this._persist(data);
    return record;
  }

  getById(id) {
    const data = this._load();
    return data.byId[id] || null;
  }

  list({ repo, to, limit = 10 } = {}) {
    const data = this._load();
    const max = Math.min(Math.max(Number(limit) || 10, 1), 50);
    const out = [];
    for (const id of data.order) {
      const rec = data.byId[id];
      if (!rec || !rec.packet) continue;
      if (repo && rec.packet.repo !== repo) continue;
      if (to && rec.packet.to !== to && rec.packet.to !== "*") continue;
      out.push(rec);
      if (out.length >= max) break;
    }
    return out;
  }

  resolveById(id, maxDepth = 16) {
    const visited = new Set();
    const reversed = [];
    let curId = id;
    while (curId && reversed.length < maxDepth) {
      if (visited.has(curId)) break;
      visited.add(curId);
      const rec = this.getById(curId);
      if (!rec) break;
      reversed.push(rec);
      curId = rec.packet.ref;
    }
    if (reversed.length === 0) return null;
    const chain = reversed.reverse();
    return { chain, resolved: resolveChain(chain.map((r) => r.packet)) };
  }
}

export function runBenchmark() {
  const scenarios = [
    {
      name: "Feature Handoff (Devin -> Codex)",
      prose: `Hi Codex, I have been working on adding the Agent Handoff Protocol (AHP/1) MCP tools to acme/api-gateway on branch feat/ahp based on commit a1b2c3d.
The goal is to let multiple coding agents exchange compact structured handoffs and translate them for humans via an Oracle tool.
Key decisions made so far:
- Reuse the existing mcp:use scope so currently provisioned agent API keys work immediately without minting new scopes.
- Store handoff packets in Redis with a 7-day TTL and fall back to an in-memory map when Redis env vars are missing (for unit tests).
- Keep the gateway Fail-Closed security invariant intact and avoid adding any new npm dependencies.
Files touched:
- Created src/lib/ahp.ts (lines 1-180) with encode, decode, delta, resolveChain, and explainPacket.
- Modified src/lib/mcp.ts (lines 43-162) to register send_agent_handoff, get_agent_handoff, and explain_agent_handoff.
- Created tests/ahp.test.ts (lines 1-95) covering round-trip serialization, delta chaining, and MCP JSON-RPC calls.
Verification so far: npm run typecheck passed, npm test passed (14/14), and npm run build succeeded.
Current blocker: we need confirmation from the user before deploying to production.
Next actions for you: open the pull request and run an end-to-end check against /api/mcp.`,
      packet: {
        id: "ahp_9f2a1c01",
        from: "devin",
        to: "codex",
        intent: "FEAT",
        status: "WIP",
        repo: "acme/api-gateway",
        branch: "feat/ahp",
        base: "a1b2c3d",
        g: "Add AHP/1 MCP handoff & oracle tools",
        d: ["scope=mcp:use", "ttl=7d", "store=redis+mem"],
        p: [
          "src/lib/ahp.ts:L1-180[+]",
          "src/lib/mcp.ts:L43-162[~]",
          "tests/ahp.test.ts:L1-95[+]",
        ],
        c: ["!break:fail-closed", "no-new-deps"],
        v: ["typecheck=ok", "test=14/14", "build=ok"],
        b: ["?need:prod-deploy-approval"],
        n: ["open-pr", "verify-mcp-e2e"],
      },
      followUpPacket: {
        id: "ahp_9f2a1c02",
        from: "codex",
        to: "devin",
        intent: "FEAT",
        status: "DONE",
        repo: "acme/api-gateway",
        branch: "feat/ahp",
        base: "d4e5f6a",
        g: "Add AHP/1 MCP handoff & oracle tools",
        d: ["scope=mcp:use", "ttl=7d", "store=redis+mem"],
        p: [
          "src/lib/ahp.ts:L1-180[+]",
          "src/lib/mcp.ts:L43-162[~]",
          "tests/ahp.test.ts:L1-95[+]",
        ],
        c: ["!break:fail-closed", "no-new-deps"],
        v: ["typecheck=ok", "test=14/14", "build=ok", "mcp-e2e=ok"],
        b: [],
        n: ["ready-to-merge"],
      },
    },
    {
      name: "Bug Investigation (Claude Code -> Devin)",
      prose: `Hey Devin, I investigated the 429 rate-limit failures happening in acme/voice-app on branch fix/groq-fallback (commit 88c1e2a).
The goal is to prevent voice translation turns from failing when Groq free-tier hits its per-minute quota.
Decisions made: route fallback calls through the LLM gateway using the fast alias, and cap retries at 2 with exponential backoff.
Please inspect src/app/api/translate/route.ts lines 28-74 (modified) and src/lib/billing.ts lines 12-50 (check safety caps).
Constraints: never bypass monthly budget or daily turn safety caps, and keep BYOK Groq keys working untouched.
Verification: billing unit tests pass (4/4), but full voice flow was not tested yet.
Blocker: need a valid gateway API key with llm:use scope in staging.
Next steps: add fallback integration test and update README env vars.`,
      packet: {
        id: "ahp_7b4e2d01",
        from: "claude-code",
        to: "devin",
        intent: "FIX",
        status: "BLK",
        repo: "acme/voice-app",
        branch: "fix/groq-fallback",
        base: "88c1e2a",
        g: "Fallback Groq 429 to gateway fast alias",
        d: ["fallback=gw:/api/v1/llm:fast", "retries=2:exp"],
        p: [
          "src/app/api/translate/route.ts:L28-74[~]",
          "src/lib/billing.ts:L12-50[?]",
        ],
        c: ["!break:safety-caps", "!break:byok-groq"],
        v: ["test:billing=4/4", "e2e:voice=skip"],
        b: ["?need:staging-gw-key(llm:use)"],
        n: ["add-fallback-test", "update-readme-env"],
      },
      followUpPacket: {
        id: "ahp_7b4e2d02",
        from: "devin",
        to: "claude-code",
        intent: "FIX",
        status: "DONE",
        repo: "acme/voice-app",
        branch: "fix/groq-fallback",
        base: "91f0a3b",
        g: "Fallback Groq 429 to gateway fast alias",
        d: ["fallback=gw:/api/v1/llm:fast", "retries=2:exp"],
        p: [
          "src/app/api/translate/route.ts:L28-74[~]",
          "src/lib/billing.ts:L12-50[?]",
          "tests/fallback.test.ts:L1-60[+]",
        ],
        c: ["!break:safety-caps", "!break:byok-groq"],
        v: ["test:billing=4/4", "test:fallback=3/3"],
        b: [],
        n: ["merge-pr"],
      },
    },
  ];

  return scenarios.map((sc) => {
    const jsonStr = JSON.stringify(sc.packet, null, 2);
    const ahpFull = encodePacket(sc.packet);
    const ahpDelta = encodeDelta(sc.packet, sc.followUpPacket);
    const proseTokens = estimateTokens(sc.prose);
    const jsonTokens = estimateTokens(jsonStr);
    const ahpFullTokens = estimateTokens(ahpFull);
    const ahpDeltaTokens = estimateTokens(ahpDelta);
    return {
      name: sc.name,
      prose: { chars: sc.prose.length, estTokens: proseTokens },
      json: { chars: jsonStr.length, estTokens: jsonTokens },
      ahpFull: {
        chars: ahpFull.length,
        estTokens: ahpFullTokens,
        savedVsProsePct: Number((((proseTokens - ahpFullTokens) / proseTokens) * 100).toFixed(1)),
        savedVsJsonPct: Number((((jsonTokens - ahpFullTokens) / jsonTokens) * 100).toFixed(1)),
      },
      ahpDelta: {
        chars: ahpDelta.length,
        estTokens: ahpDeltaTokens,
        savedVsProsePct: Number((((proseTokens - ahpDeltaTokens) / proseTokens) * 100).toFixed(1)),
      },
    };
  });
}
