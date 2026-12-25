import test from "node:test";
import assert from "node:assert/strict";
import {
  BTW_CHROME_LINES,
  BTW_INSTRUCTIONS,
  buildBtwContext,
  buildBtwUserMessage,
  clampScroll,
  extractAnswerText,
  questionPreview,
  renderBtwView,
  scrollWindow,
} from "../extensions/pi-harness/src/btw-core.ts";

const SYSTEM = { role: "system", content: "prompt", toolsAdded: [{ name: "read", description: "r", parameters: {} }] };
const USER = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: 1 };
const ASSISTANT = { role: "assistant", content: [{ type: "text", text: "hello" }], timestamp: 2 };
const TOOLS = [{ name: "read", description: "r", parameters: {} }];

test("user message carries the instructions and the question", () => {
  const message = buildBtwUserMessage("what was the bug?", 123);
  assert.equal(message.role, "user");
  assert.equal(message.timestamp, 123);
  assert.equal(message.content.length, 1);
  assert.equal(message.content[0].type, "text");
  assert.ok(message.content[0].text.startsWith(BTW_INSTRUCTIONS));
  assert.ok(message.content[0].text.endsWith("what was the bug?"));
});

test("context without a leading system message gets prompt and tools", () => {
  const context = buildBtwContext({
    messages: [USER, ASSISTANT],
    systemPrompt: "prompt",
    tools: TOOLS,
    question: "why?",
    now: 5,
  });
  assert.equal(context.systemPrompt, "prompt");
  assert.deepEqual(context.tools, TOOLS);
  assert.equal(context.messages.length, 3);
  assert.equal(context.messages[2].role, "user");
  assert.equal(context.messages[2].timestamp, 5);
});

test("context that already starts with a system message keeps it and adds no prompt or tools", () => {
  const context = buildBtwContext({
    messages: [SYSTEM, USER, ASSISTANT],
    systemPrompt: "prompt",
    tools: TOOLS,
    question: "why?",
    now: 5,
  });
  assert.equal(context.systemPrompt, undefined);
  assert.equal(context.tools, undefined);
  assert.equal(context.messages.length, 4);
  assert.equal(context.messages[0], SYSTEM);
  assert.equal(context.messages[3].role, "user");
});

test("empty history still sends the system prompt", () => {
  const context = buildBtwContext({ messages: [], systemPrompt: "prompt", tools: [], question: "q", now: 1 });
  assert.equal(context.systemPrompt, "prompt");
  assert.equal(context.tools, undefined);
  assert.equal(context.messages.length, 1);
});

test("answer text ignores thinking and tool calls", () => {
  assert.equal(
    extractAnswerText([
      { type: "thinking", thinking: "hmm" },
      { type: "text", text: "first" },
      { type: "toolCall", id: "1", name: "read", arguments: {} },
      { type: "text", text: "second" },
    ]),
    "first\nsecond",
  );
  assert.equal(extractAnswerText("  plain  "), "plain");
  assert.equal(extractAnswerText([{ type: "toolCall", id: "1", name: "read", arguments: {} }]), "");
  assert.equal(extractAnswerText(undefined), "");
});

test("scroll clamping keeps the window inside the body", () => {
  assert.equal(clampScroll(-5, 10, 4), 0);
  assert.equal(clampScroll(3, 10, 4), 3);
  assert.equal(clampScroll(99, 10, 4), 6);
  assert.equal(clampScroll(5, 2, 4), 0);
  assert.equal(clampScroll(Number.NaN, 10, 4), 0);
});

test("scroll window returns at most the visible rows", () => {
  const lines = ["a", "b", "c", "d", "e"];
  assert.deepEqual(scrollWindow(lines, 0, 3), ["a", "b", "c"]);
  assert.deepEqual(scrollWindow(lines, 2, 3), ["c", "d", "e"]);
  assert.deepEqual(scrollWindow(lines, 99, 3), ["c", "d", "e"]);
  assert.deepEqual(scrollWindow(lines, 0, 10), lines);
});

test("question preview collapses whitespace and truncates", () => {
  assert.equal(questionPreview("  what\n was   the bug?  "), "what was the bug?");
  assert.equal(questionPreview("abcdefghij", 5), "abcd…");
});

const THEME = {
  fg: (_token, text) => text,
  bold: (text) => text,
};
const truncate = (text, width) => text.slice(0, width);

function view(overrides = {}) {
  return renderBtwView({
    width: 40,
    visibleRows: 3,
    question: "what was the bug?",
    bodyLines: ["a", "b", "c", "d", "e"],
    scrollTop: 0,
    copied: false,
    theme: THEME,
    truncate,
    ...overrides,
  });
}

test("overlay view has header, rules, a body window and a footer", () => {
  const { lines, scrollTop } = view();
  assert.equal(lines.length, 3 + BTW_CHROME_LINES);
  assert.equal(scrollTop, 0);
  assert.ok(lines[0].includes("/btw"));
  assert.ok(lines[0].includes("what was the bug?"));
  assert.ok(lines[1].includes("─".repeat(40)));
  assert.deepEqual(lines.slice(2, 5), ["a", "b", "c"]);
  assert.ok(lines[5].includes("─".repeat(40)));
  assert.ok(lines[6].includes("1–3 of 5"));
  assert.ok(lines[6].includes("c copy"));
});

test("overlay view clamps the scroll offset and shows the last window", () => {
  const { lines, scrollTop } = view({ scrollTop: 99 });
  assert.equal(scrollTop, 2);
  assert.deepEqual(lines.slice(2, 5), ["c", "d", "e"]);
  assert.ok(lines[6].includes("3–5 of 5"));
});

test("overlay view pads a short body and hides the position", () => {
  const { lines } = view({ bodyLines: ["only"], visibleRows: 3 });
  assert.deepEqual(lines.slice(2, 5), ["only", "", ""]);
  assert.ok(!lines[6].includes(" of "));
});

test("overlay view shows the copied state", () => {
  const { lines } = view({ copied: true });
  assert.ok(lines[6].includes("✓ copied"));
  assert.ok(!lines[6].includes("c copy"));
});

test("overlay view truncates every line to the width", () => {
  const { lines } = view({ width: 12, bodyLines: ["a very long answer line here"] });
  for (const line of lines) assert.ok(line.length <= 12, line);
});
