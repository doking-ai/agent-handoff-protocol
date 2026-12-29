#!/usr/bin/env node
import fs from "node:fs";
import {
  decodePacket,
  encodeDelta,
  encodePacket,
  estimateTokens,
  explainPacket,
  FileMailbox,
  resolveChain,
  runBenchmark,
} from "../src/index.mjs";

function readInput(arg) {
  if (arg && arg !== "-") {
    return fs.existsSync(arg) ? fs.readFileSync(arg, "utf8") : arg;
  }
  return fs.readFileSync(0, "utf8");
}

const [, , cmd, ...rest] = process.argv;

if (!cmd || cmd === "-h" || cmd === "--help") {
  console.log(
    [
      "ahp — Agent Handoff Protocol (AHP/1) CLI",
      "",
      "Usage: ahp <command> [args]",
      "  encode <json-or-file>            Encode JSON object to AHP/1 wire packet",
      "  decode <ahp-or-file>             Decode AHP/1 wire packet to JSON",
      "  delta <prev> <next>              Encode minimal AHP/1 delta packet",
      "  resolve <p1> <p2> [...]          Resolve a chain of AHP/1 packets to JSON",
      "  explain <ahp-or-file> [--ko]     Human Oracle: translate AHP/1 to EN (or --ko)",
      "  send <ahp-or-json>               Save packet to local mailbox (~/.ahp/mailbox.json)",
      "  get [id] [--repo R] [--resolve]  Read packet(s) from local mailbox",
      "  bench                            Run token compression benchmark",
    ].join("\n")
  );
  process.exit(0);
}

const mailbox = new FileMailbox();

try {
  if (cmd === "encode") {
    console.log(encodePacket(JSON.parse(readInput(rest[0]))));
  } else if (cmd === "decode") {
    console.log(JSON.stringify(decodePacket(readInput(rest[0])), null, 2));
  } else if (cmd === "delta") {
    const prevRaw = readInput(rest[0]);
    const nextRaw = readInput(rest[1]);
    const prev = prevRaw.trim().startsWith("{") ? JSON.parse(prevRaw) : prevRaw;
    const next = nextRaw.trim().startsWith("{") ? JSON.parse(nextRaw) : nextRaw;
    console.log(encodeDelta(prev, next));
  } else if (cmd === "resolve") {
    const packets = rest.map((arg) => {
      const raw = readInput(arg);
      return raw.trim().startsWith("{") ? JSON.parse(raw) : raw;
    });
    console.log(JSON.stringify(resolveChain(packets), null, 2));
  } else if (cmd === "explain") {
    const lang = rest.includes("--ko") ? "ko" : "en";
    const target = rest.find((a) => !a.startsWith("--"));
    console.log(explainPacket(readInput(target), { lang }));
  } else if (cmd === "send") {
    const raw = readInput(rest[0]);
    const wire = raw.trim().startsWith("{") ? encodePacket(JSON.parse(raw)) : encodePacket(decodePacket(raw));
    const packet = decodePacket(wire);
    const rec = mailbox.save({ id: packet.id, wire, packet, storedAt: new Date().toISOString() });
    console.log(JSON.stringify({ id: rec.id, wire: rec.wire, estTokens: estimateTokens(rec.wire) }, null, 2));
  } else if (cmd === "get") {
    const resolve = rest.includes("--resolve");
    const repoIdx = rest.indexOf("--repo");
    const repo = repoIdx >= 0 ? rest[repoIdx + 1] : undefined;
    const id = rest.find((a, i) => !a.startsWith("--") && i !== repoIdx + 1);
    if (id) {
      if (resolve) {
        const chain = mailbox.resolveById(id);
        if (!chain) throw new Error(`Packet not found: ${id}`);
        console.log(encodePacket(chain.resolved));
      } else {
        const rec = mailbox.getById(id);
        if (!rec) throw new Error(`Packet not found: ${id}`);
        console.log(rec.wire);
      }
    } else {
      const items = mailbox.list({ repo });
      console.log(JSON.stringify(items.map((i) => ({ id: i.id, wire: i.wire, storedAt: i.storedAt })), null, 2));
    }
  } else if (cmd === "bench") {
    console.log(JSON.stringify(runBenchmark(), null, 2));
  } else {
    console.error(`Unknown command: ${cmd}`);
    process.exit(1);
  }
} catch (err) {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
