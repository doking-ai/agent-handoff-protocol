import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  decodePacket,
  encodeDelta,
  encodePacket,
  explainPacket,
  resolveChain,
  runBenchmark,
} from "../src/index.mjs";

function runMcpSession(messages, mailboxPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve("bin/ahp-mcp.mjs")], {
      env: { ...process.env, AHP_MAILBOX_PATH: mailboxPath },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`MCP exited ${code}: ${err}`));
      const lines = out
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));
      resolve(lines);
    });
    for (const msg of messages) {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    }
    child.stdin.end();
  });
}

describe("agent-handoff-protocol (AHP/1)", () => {
  it("losslessly round-trips packets with escaped pipes and newlines", () => {
    const input = {
      id: "ahp_a1b2c3d4",
      from: "claude-code",
      to: "codex",
      intent: "FIX",
      status: "WIP",
      repo: "acme/app",
      branch: "fix/auth",
      base: "1234abc",
      g: "Fix session refresh\nedge case",
      d: ["mode=fail-closed", "sep=a|b\\c"],
      p: ["src/auth.ts:L12-48[~]"],
      n: ["run-tests"],
    };
    const wire = encodePacket(input);
    assert.deepEqual(decodePacket(wire), input);
  });

  it("compresses follow-up turns with delta chaining and resolves full state", () => {
    const p1 = {
      id: "ahp_0001",
      from: "claude-code",
      to: "devin",
      intent: "FEAT",
      status: "WIP",
      repo: "acme/app",
      branch: "feat/x",
      g: "Add OAuth callback",
      c: ["!break:csrf"],
      p: ["src/callback.ts:L1-40[+]"],
      b: ["?need:staging-secret"],
      n: ["add-test", "open-pr"],
    };
    const p2 = {
      ...p1,
      id: "ahp_0002",
      from: "devin",
      to: "claude-code",
      status: "DONE",
      p: ["src/callback.ts:L1-40[+]", "test/callback.test.ts:L1-30[+]"],
      v: ["test=5/5"],
      b: [],
      n: ["merge-pr"],
    };
    const delta = encodeDelta(p1, p2);
    assert.ok(delta.includes("ref=ahp_0001"));
    assert.ok(delta.includes("mode=delta"));
    assert.ok(!delta.includes("g:Add OAuth callback"));

    const resolved = resolveChain([encodePacket(p1), delta]);
    assert.equal(resolved.status, "DONE");
    assert.equal(resolved.g, "Add OAuth callback");
    assert.deepEqual(resolved.c, ["!break:csrf"]);
    assert.equal(resolved.b, undefined);
    assert.deepEqual(resolved.n, ["merge-pr"]);
  });

  it("serves send/get/explain over live stdio MCP JSON-RPC 2.0", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ahp-mcp-"));
    const mailboxPath = path.join(tmpDir, "mailbox.json");

    const responses = await runMcpSession(
      [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        {
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "send_agent_handoff",
            arguments: {
              id: "ahp_mcp1",
              from: "claude-code",
              to: "codex",
              intent: "FIX",
              status: "WIP",
              repo: "acme/demo",
              branch: "fix/1",
              g: "Fix 429 fallback",
              p: ["src/router.ts:L10-30[~]"],
              n: ["add-test"],
            },
          },
        },
        {
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "send_agent_handoff",
            arguments: {
              id: "ahp_mcp2",
              ref: "ahp_mcp1",
              autoDelta: true,
              from: "codex",
              to: "claude-code",
              intent: "FIX",
              status: "DONE",
              repo: "acme/demo",
              branch: "fix/1",
              g: "Fix 429 fallback",
              p: ["src/router.ts:L10-30[~]", "test/router.test.ts:L1-25[+]"],
              v: ["test=3/3"],
              n: ["merge"],
            },
          },
        },
        {
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "explain_agent_handoff",
            arguments: { id: "ahp_mcp2", lang: "en" },
          },
        },
      ],
      mailboxPath
    );

    assert.equal(responses.length, 5);
    assert.equal(responses[0].result.serverInfo.name, "agent-handoff-protocol");
    assert.equal(responses[1].result.tools.length, 3);

    const deltaPayload = JSON.parse(responses[3].result.content[0].text);
    assert.ok(deltaPayload.wire.includes("mode=delta"));

    const oraclePayload = JSON.parse(responses[4].result.content[0].text);
    assert.equal(oraclePayload.chainDepth, 2);
    assert.ok(oraclePayload.explanation.includes("Fix 429 fallback"));
    assert.ok(oraclePayload.explanation.includes("test=3/3"));
  });

  it("achieves >50% full and >65% delta token savings in benchmark", () => {
    const res = runBenchmark();
    for (const r of res) {
      assert.ok(r.ahpFull.savedVsProsePct >= 50);
      assert.ok(r.ahpDelta.savedVsProsePct >= 65);
    }
  });

  it("rejects malformed headers, unknown intents, and invalid body keys", () => {
    assert.throws(() => decodePacket(""), /Empty AHP/);
    assert.throws(() => decodePacket("BAD/1 id a->b FIX:WIP r@b"), /Invalid AHP header/);
    assert.throws(() => decodePacket("AHP/1 id a->b NOPE:WIP r@b"), /Unknown intent/);
    assert.throws(() => decodePacket("AHP/1 id a->b FIX:WIP r@b\nz:bad"), /Unknown AHP body key/);
  });

  it("supports Korean and English Human Oracle explanations", () => {
    const wire = encodePacket({
      id: "ahp_ko1",
      from: "claude-code",
      to: "devin",
      intent: "FIX",
      status: "BLK",
      repo: "acme/app",
      branch: "fix/1",
      g: "Resolve rate limit",
      b: ["?need:key"],
    });
    const ko = explainPacket(wire, { lang: "ko" });
    const en = explainPacket(wire, { lang: "en" });
    assert.ok(ko.includes("버그 수정"));
    assert.ok(ko.includes("블로커 / 확인 필요"));
    assert.ok(en.includes("Bug Fix"));
    assert.ok(en.includes("Blockers"));
  });

  it("runs CLI send/get/explain end-to-end with clean error exit on bad input", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ahp-cli-"));
    const mailboxPath = path.join(tmpDir, "mailbox.json");
    const runCli = (args) =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [path.resolve("bin/ahp.mjs"), ...args], {
          env: { ...process.env, AHP_MAILBOX_PATH: mailboxPath },
          stdio: ["pipe", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        child.stdout.on("data", (d) => (out += d.toString()));
        child.stderr.on("data", (d) => (err += d.toString()));
        child.on("close", (code) => resolve({ code, out, err }));
      });

    const json = JSON.stringify({
      id: "ahp_cli1",
      from: "cursor",
      to: "codex",
      intent: "REV",
      status: "WIP",
      repo: "acme/cli",
      branch: "main",
      g: "Review PR #12",
    });
    const sent = await runCli(["send", json]);
    assert.equal(sent.code, 0);
    const got = await runCli(["get", "ahp_cli1"]);
    assert.equal(got.code, 0);
    assert.ok(got.out.includes("AHP/1 ahp_cli1 cursor->codex REV:WIP acme/cli@main"));
    const bad = await runCli(["decode", "INVALID"]);
    assert.equal(bad.code, 1);
    assert.ok(bad.err.startsWith("Error:"));
  });
});
