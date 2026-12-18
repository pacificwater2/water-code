import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRuntime } from "../src/core/runtime.js";
import { windowMessages } from "../src/provider/message-window.js";

function answer(text) {
  return { stop_reason: "end_turn", content: [{ type: "text", text }] };
}

function tool(name, input, id = "call1") {
  return { stop_reason: "tool_use", content: [{ type: "tool_use", id, name, input }] };
}

async function fixture(t, replies) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "wc-context-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const requests = [];
  t.mock.method(globalThis, "fetch", async (_, options) => {
    const payload = replies[requests.length];
    assert.ok(payload, "Unexpected provider request");
    requests.push(JSON.parse(options.body));
    return { ok: true, json: async () => payload };
  });
  for (const [key, value] of Object.entries({
    ANTHROPIC_API_KEY: "test",
    WATER_CODE_ANTHROPIC_MODEL: "test",
    WATER_CODE_MESSAGE_CHARS: "1024"
  })) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }

  async function start(permissionMode = "read-only") {
    const runtime = await createRuntime({ cwd, provider: "anthropic", maxTurns: 5, permissionMode });
    t.after(() => runtime.close());
    return runtime;
  }
  return { cwd, requests, start };
}

test("long tool output is bounded on the wire and preserved in the session", async t => {
  const { cwd, requests, start } = await fixture(t, [
    answer("Earlier answer"),
    tool("read_file", { path: "large.txt" }),
    answer("Read the file")
  ]);
  const body = "first " + '中文🔎"\\'.repeat(2000) + " last";
  await writeFile(path.join(cwd, "large.txt"), body);
  const runtime = await start();
  const events = [];
  await runtime.runPrompt("Earlier question");
  const result = await runtime.runPrompt("Inspect the file", { onEvent: e => events.push(e) });
  const { messages, system } = requests[2];
  assert.ok(JSON.stringify(messages).length <= 1024);
  assert.equal(messages.length, 3);
  assert.equal(messages[0].content, "Inspect the file");
  assert.equal(messages[1].content[0].id, messages[2].content[0].tool_use_id);
  assert.match(messages[2].content[0].content, /first.*tool output shortened.*last/s);
  assert.ok(messages[2].content[0].content.isWellFormed());
  assert.match(system, /2 earlier messages omitted/);
  const trimmed = events.find(e => e.type === "context.trimmed");
  assert.equal(trimmed.shortenedToolResult, true);
  assert.equal(trimmed.omittedMessages, 2);
  const session = await runtime.getSession(result.sessionId);
  assert.equal(session.messages.length, 6);
  assert.ok(session.messages[4].content.includes(body));
});

test("a JSON example in assistant text cannot write a file even with edit permissions", async t => {
  const example = JSON.stringify({ tool: "write_file", input: { path: "note.txt", content: "changed" } });
  const { cwd, start } = await fixture(t, [answer(example)]);
  const target = path.join(cwd, "note.txt");
  await writeFile(target, "original");
  const runtime = await start("accept-edits");
  const result = await runtime.runPrompt("Give me a JSON example");
  assert.equal(result.output, example);
  assert.equal(await readFile(target, "utf8"), "original");
});

test("native edits respect read-only permissions and replay the denial as a tool error", async t => {
  const { cwd, start, requests } = await fixture(t, [
    tool("write_file", { path: "note.txt", content: "changed" }),
    answer("Denied")
  ]);
  const target = path.join(cwd, "note.txt");
  await writeFile(target, "original");
  await (await start()).runPrompt("Try editing");
  assert.equal(await readFile(target, "utf8"), "original");
  assert.equal(requests[1].messages.at(-1).content[0].is_error, true);
});

test("directory skill discovery, manual activation, refresh and instruction precedence", async t => {
  const { cwd, start, requests } = await fixture(t, [answer("ok"), answer("ok")]);
  const root = path.join(cwd, ".agents", "skills", "review");
  const water = path.join(cwd, ".water-code", "skills");
  await mkdir(root, { recursive: true });
  await mkdir(water, { recursive: true });
  await writeFile(path.join(cwd, "AGENTS.md"), "Run focused tests.");
  await writeFile(path.join(root, "SKILL.md"),
    '\uFEFF---\r\nname: review\r\ndescription: "Review changes"\r\n---\r\nCheck {{literal}} first.');
  const runtime = await start();
  await runtime.runPrompt("List available skills");
  assert.match(requests[0].system, /Run focused tests/);
  assert.match(requests[0].system, /\.agents\/skills\/review\/SKILL.md.*Review changes/);
  assert.doesNotMatch(requests[0].system, /Check \{\{literal\}\}|Available tools:/);
  runtime.setActiveSkills(["review"]);
  await runtime.runPrompt("Review this file");
  assert.match(requests[1].system, /Check \{\{literal\}\} first/);
  await writeFile(path.join(water, "review.md"), "Water template");
  await runtime.refreshProjectSkills();
  assert.equal(runtime.getProjectSkills().length, 1);
  assert.equal(runtime.getActiveSkills()[0].prompt, "Water template");
  await writeFile(path.join(cwd, ".water-code", "WATER.md"), "Hidden");
  assert.equal((await runtime.refreshProjectInstructions()).content, "Hidden");
  await writeFile(path.join(cwd, "WATER.md"), "Root");
  assert.equal((await runtime.refreshProjectInstructions()).content, "Root");
});

test("window drops whole exchanges and pairs at exact boundaries", () => {
  const prompt = { role: "user", content: "current" };
  const pair = id => [
    { role: "assistant", content: [{ type: "tool_use", id }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "result" }] }
  ];
  const history = [{ role: "user", content: "old" }, ...pair("a"), { role: "assistant", content: "done" }];
  const current = [prompt, ...pair("b"), ...pair("c")];
  const all = [...history, ...current];
  const length = JSON.stringify(all).length;
  assert.deepEqual(windowMessages(all, length).messages, all);
  assert.deepEqual(windowMessages(all, length - 1).messages, current);
  assert.deepEqual(windowMessages(all, JSON.stringify(current).length - 1).messages, [prompt, ...pair("c")]);
  assert.throws(() => windowMessages(all, 5), /prompt exceeds/);
  assert.throws(() => windowMessages(all, 70), /tool call exceed/);
});
