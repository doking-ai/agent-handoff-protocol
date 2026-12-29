#!/usr/bin/env node
/**
 * Zero-dependency local stdio MCP Server for AHP/1 (Agent Handoff Protocol).
 * Works directly with Claude Code, Cursor, Codex, Windsurf, and Claude Desktop.
 */
import readline from "node:readline";
import {
  decodePacket,
  encodeDelta,
  encodePacket,
  estimateTokens,
  explainPacket,
  FileMailbox,
} from "../src/index.mjs";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const mailbox = new FileMailbox();

const TOOLS = [
  {
    name: "send_agent_handoff",
    description:
      "Store a compact AHP/1 agent-to-agent handoff packet (raw wire string or structured fields, with optional ref auto-delta) in the local shared mailbox (~/.ahp/mailbox.json).",
    inputSchema: {
      type: "object",
      properties: {
        packet: { type: "string", description: "Raw AHP/1 wire string" },
        autoDelta: { type: "boolean", description: "Auto-compute minimal delta against ref chain" },
        id: { type: "string" },
        from: { type: "string" },
        to: { type: "string" },
        intent: { type: "string", description: "FIX|FEAT|REV|INV|TEST|DEPLOY|HANDOFF|SYNC" },
        status: { type: "string", description: "OPEN|WIP|BLK|DONE|FAIL" },
        repo: { type: "string" },
        branch: { type: "string" },
        base: { type: "string" },
        ref: { type: "string" },
        g: { type: "string" },
        d: { type: "array", items: { type: "string" } },
        p: { type: "array", items: { type: "string" } },
        c: { type: "array", items: { type: "string" } },
        v: { type: "array", items: { type: "string" } },
        b: { type: "array", items: { type: "string" } },
        n: { type: "array", items: { type: "string" } },
        m: { type: "array", items: { type: "string" } },
      },
    },
    handler(args) {
      let wire;
      if (typeof args.packet === "string" && args.packet.trim()) {
        wire = encodePacket(decodePacket(args.packet));
      } else {
        const input = { ...args, ts: typeof args.ts === "number" ? args.ts : Math.floor(Date.now() / 1000) };
        if (args.autoDelta && typeof args.ref === "string" && args.ref.trim()) {
          const parent = mailbox.resolveById(args.ref.trim());
          if (!parent) throw new Error(`Parent handoff packet not found for ref=${args.ref}`);
          wire = encodeDelta(parent.resolved, input);
        } else {
          wire = encodePacket(input);
        }
      }
      const packet = decodePacket(wire);
      const record = mailbox.save({
        id: packet.id,
        wire,
        packet,
        storedAt: new Date().toISOString(),
      });
      return {
        id: record.id,
        wire: record.wire,
        storedAt: record.storedAt,
        stats: { chars: record.wire.length, estTokens: estimateTokens(record.wire) },
      };
    },
  },
  {
    name: "get_agent_handoff",
    description:
      "Retrieve compact AHP/1 handoff packet(s) by id or filtered by repo/to agent, optionally resolving ref= delta chains.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        repo: { type: "string" },
        to: { type: "string" },
        limit: { type: "number" },
        resolveChain: { type: "boolean" },
      },
    },
    handler(args) {
      if (typeof args.id === "string" && args.id.trim()) {
        const id = args.id.trim();
        if (args.resolveChain) {
          const resolved = mailbox.resolveById(id);
          if (!resolved) throw new Error(`Handoff packet not found: ${id}`);
          const latest = resolved.chain[resolved.chain.length - 1];
          return {
            id: latest.id,
            wire: latest.wire,
            resolvedWire: encodePacket(resolved.resolved),
            resolvedPacket: resolved.resolved,
            chainDepth: resolved.chain.length,
            storedAt: latest.storedAt,
          };
        }
        const rec = mailbox.getById(id);
        if (!rec) throw new Error(`Handoff packet not found: ${id}`);
        return { id: rec.id, wire: rec.wire, storedAt: rec.storedAt };
      }
      const items = mailbox.list({
        repo: typeof args.repo === "string" ? args.repo.trim() : undefined,
        to: typeof args.to === "string" ? args.to.trim() : undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
      return {
        count: items.length,
        items: items.map((item) => {
          if (args.resolveChain) {
            const chain = mailbox.resolveById(item.id);
            return {
              id: item.id,
              wire: item.wire,
              resolvedWire: chain ? encodePacket(chain.resolved) : item.wire,
              chainDepth: chain ? chain.chain.length : 1,
              storedAt: item.storedAt,
            };
          }
          return { id: item.id, wire: item.wire, storedAt: item.storedAt };
        }),
      };
    },
  },
  {
    name: "explain_agent_handoff",
    description:
      "Human Oracle: translate a compact AHP/1 packet (or stored packet id, resolving delta chains by default) into readable English or Korean Markdown.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        packet: { type: "string" },
        lang: { type: "string", description: "en (default) or ko" },
        resolveChain: { type: "boolean" },
      },
    },
    handler(args) {
      const lang = args.lang === "ko" ? "ko" : "en";
      if (typeof args.packet === "string" && args.packet.trim()) {
        const pkt = decodePacket(args.packet);
        return { id: pkt.id, lang, chainDepth: 1, explanation: explainPacket(pkt, { lang }) };
      }
      if (typeof args.id === "string" && args.id.trim()) {
        const shouldResolve = args.resolveChain !== false;
        if (shouldResolve) {
          const resolved = mailbox.resolveById(args.id.trim());
          if (!resolved) throw new Error(`Handoff packet not found: ${args.id}`);
          return {
            id: resolved.resolved.id,
            lang,
            chainDepth: resolved.chain.length,
            explanation: explainPacket(resolved.resolved, { lang }),
          };
        }
        const rec = mailbox.getById(args.id.trim());
        if (!rec) throw new Error(`Handoff packet not found: ${args.id}`);
        return { id: rec.id, lang, chainDepth: 1, explanation: explainPacket(rec.packet, { lang }) };
      }
      throw new Error("Provide either 'id' or 'packet' to explain_agent_handoff");
    },
  },
];

function handleRpc(rpc) {
  if (!rpc || typeof rpc !== "object") return null;
  if (rpc.id === undefined || rpc.method === "notifications/initialized") return null;
  const id = rpc.id ?? null;

  if (rpc.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "agent-handoff-protocol", version: "0.1.0" },
      },
    };
  }
  if (rpc.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (rpc.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        tools: TOOLS.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
        })),
      },
    };
  }
  if (rpc.method === "tools/call") {
    const name = rpc.params?.name;
    const args = rpc.params?.arguments && typeof rpc.params.arguments === "object" ? rpc.params.arguments : {};
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) {
      return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${name}` } };
    }
    try {
      const result = tool.handler(args);
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: { isError: true, content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }] },
      };
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${rpc.method}` } };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const rpc = JSON.parse(trimmed);
    const res = handleRpc(rpc);
    if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
  } catch (err) {
    process.stdout.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },
      })}\n`
    );
  }
});
