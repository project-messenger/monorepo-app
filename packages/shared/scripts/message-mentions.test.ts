import assert from "node:assert/strict";
import test from "node:test";
import { extractMentionUserIds, mentionToken } from "../src/schemas/message.ts";

const ann = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";

test("formats a mention token with a lower-case uuid", () => {
  assert.equal(
    mentionToken("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"),
    "<@aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa>",
  );
});

test("extracts unique mentions in order of first appearance", () => {
  const text = `Hi <@${bob}> and <@${ann.toUpperCase()}> and <@${bob}>`;
  assert.deepEqual(extractMentionUserIds(text), [bob, ann]);
});

test("ignores tokens inside inline code and fenced code blocks", () => {
  const text = [
    `<@${ann}>`,
    `inline \`<@${bob}> code\` and <@${bob}>`,
    "```ts",
    `const x = "<@${ann}>";`,
    "```",
    `after <@${ann}>`,
  ].join("\n");
  assert.deepEqual(extractMentionUserIds(text), [ann, bob]);
});

test("supports multiple backtick runs and unclosed code spans", () => {
  assert.deepEqual(extractMentionUserIds(`\`\`<@${ann}>\`\` <@${bob}>`), [bob]);
  assert.deepEqual(extractMentionUserIds(`\` <@${ann}>`), [ann]);
  assert.deepEqual(
    extractMentionUserIds(`<@${ann}>\n\`\`\`\n<@${bob}>\n<@${ann}>`),
    [ann],
  );
});

test("stops an inline code span at a paragraph break", () => {
  const text = `start \`unclosed\n\n<@${ann}> and \`tail\``;
  assert.deepEqual(extractMentionUserIds(text), [ann]);
});

test("keeps an inline code span within one paragraph across a line break", () => {
  const text = `\`multi\nline <@${bob}>\` <@${ann}>`;
  assert.deepEqual(extractMentionUserIds(text), [ann]);
});

test("stops an inline backtick before a fenced code block", () => {
  const text = [
    "`stray",
    "```ts",
    "const s = `code`;",
    `<@${bob}>`,
    "```",
    `<@${ann}>`,
  ].join("\n");
  assert.deepEqual(extractMentionUserIds(text), [ann]);
});

test("finds mentions in every item of bullet and ordered lists", () => {
  assert.deepEqual(
    extractMentionUserIds(`- first <@${ann}>\n- second <@${bob}>`),
    [ann, bob],
  );
  assert.deepEqual(
    extractMentionUserIds(`1. first <@${ann}>\n2. second <@${bob}>`),
    [ann, bob],
  );
});

test("stops an inline code span at a new list item", () => {
  const bullet = `- Здесь случайно осталась \`\n- Привет, <@${ann}>, смотри \`пример\``;
  assert.deepEqual(extractMentionUserIds(bullet), [ann]);
  const numbered = `1. Здесь случайно осталась \`\n2. Привет, <@${ann}>, смотри \`пример\``;
  assert.deepEqual(extractMentionUserIds(numbered), [ann]);
});

test("stops an inline code span at CommonMark list markers", () => {
  for (const marker of ["-", "+", "*", "1.", "1)"]) {
    const text = `${marker} stray \`\n${marker} <@${ann}> \`code\``;
    assert.deepEqual(extractMentionUserIds(text), [ann]);
  }
});

test("keeps an inline code span across an ordered marker that cannot start a list", () => {
  assert.deepEqual(extractMentionUserIds(`\`multi\n2. <@${ann}>\``), []);
  assert.deepEqual(
    extractMentionUserIds(`text \`multi\n2. <@${ann}>\``),
    [],
  );
});

test("stops an inline code span at the next item of an open ordered list", () => {
  const fromOne = `1. stray \`\n2. <@${ann}> \`code\``;
  assert.deepEqual(extractMentionUserIds(fromOne), [ann]);
  const fromTwo = `2. stray \`\n3. <@${ann}> \`code\``;
  assert.deepEqual(extractMentionUserIds(fromTwo), [ann]);
});

test("does not treat a different ordered delimiter as a list continuation", () => {
  // `2)` does not continue the `1.` list: CommonMark starts a new list, so the
  // backtick from the first item cannot hide the mention in the second one.
  assert.deepEqual(extractMentionUserIds(`1. stray \`\n2) <@${ann}>\``), [ann]);
});

test("stops an inline code span at an ordered item that interrupts a paragraph", () => {
  assert.deepEqual(
    extractMentionUserIds(`text \`multi\n1. <@${ann}> \`code\``),
    [ann],
  );
});

test("ignores list markers inside fenced code blocks when determining list context", () => {
  const inCode = [
    "```",
    "1. Первый",
    "```",
    `Пример \`первый шаг`,
    `2. <@${ann}>\``,
  ].join("\n");
  assert.deepEqual(extractMentionUserIds(inCode), []);

  const beforeCode = [
    "1. Первый",
    "```",
    "code",
    "```",
    `Пример \`первый шаг`,
    `2. <@${ann}>\``,
  ].join("\n");
  assert.deepEqual(extractMentionUserIds(beforeCode), []);
});

test("keeps an inline code span within one list item across a continuation line", () => {
  const text = `- \`multi\n  line <@${bob}>\` <@${ann}>\n- <@${bob}>`;
  assert.deepEqual(extractMentionUserIds(text), [ann, bob]);
});

test("consumes a closing fence run longer than the opening run", () => {
  const text = [
    "```text",
    "x",
    "````",
    `<@${ann}> \`tail\``,
  ].join("\n");
  assert.deepEqual(extractMentionUserIds(text), [ann]);
});

test("closes a fenced block only with a closing fence line", () => {
  const text = [
    "```ts",
    'const fence = "```";',
    "  ``` not a closing fence",
    `const mention = "<@${bob}>";`,
    "  ```  ",
    `<@${ann}>`,
  ].join("\n");
  assert.deepEqual(extractMentionUserIds(text), [ann]);
});

test("closes a fenced block with trailing tabs or CRLF line endings", () => {
  const tab = ["```text", `x <@${ann}>`, "```\t", `<@${bob}>`].join("\n");
  assert.deepEqual(extractMentionUserIds(tab), [bob]);
  const crlf = ["```text", `x <@${ann}>`, "```", `<@${bob}>`].join("\r\n");
  assert.deepEqual(extractMentionUserIds(crlf), [bob]);
});

test("respects CommonMark backslash escapes before backticks", () => {
  // One backslash escapes the backtick, so the mention is outside code.
  assert.deepEqual(
    extractMentionUserIds(`\\\`<@${ann}> plain \`tail\``),
    [ann],
  );
  // Two backslashes do not escape the backtick: the mention stays in code.
  assert.deepEqual(
    extractMentionUserIds(`\\\\\`<@${ann}>\` <@${bob}>`),
    [bob],
  );
  // Only the first backtick is escaped; the next starts a code span.
  assert.deepEqual(
    extractMentionUserIds(`\\\`\`<@${ann}>\` <@${bob}>`),
    [bob],
  );
  // Backslashes inside code spans do not escape the closing backtick.
  assert.deepEqual(extractMentionUserIds(`\`a\\\` <@${ann}>\``), [ann]);
});

test("treats malformed tokens, HTML and UUID-looking text as ordinary text", () => {
  assert.deepEqual(
    extractMentionUserIds(
      `<@not-a-uuid> <@${ann.slice(0, -1)}> <script>alert(1)</script> @${bob}`,
    ),
    [],
  );
});

test("finds mentions in formatted text and link labels, but not link URLs or image alt text", () => {
  assert.deepEqual(
    extractMentionUserIds(
      `**<@${ann}>** [<@${bob}>](https://example.test/<@${ann}>)\n\n> <@${ann}>\n\n![<@${ann}>](https://example.test/image.png)`,
    ),
    [ann, bob],
  );
});

test("does not combine a mention token split across Markdown nodes", () => {
  const split = `<@**${ann.slice(0, 8)}**${ann.slice(8)}>`;
  assert.deepEqual(extractMentionUserIds(split), []);
});

test("reads mentions from decoded CommonMark text nodes", () => {
  assert.deepEqual(
    extractMentionUserIds(`&#x3C;@${ann}> and \\<@${bob}>`),
    [ann, bob],
  );
});
