import assert from "node:assert/strict";
import test from "node:test";
import { File } from "node:buffer";

import { extract } from "../cloudflare/document-parsers.js";

test("extracts plain text without modifying its content", async () => {
  const file = new File(["Vanakkam\nவணக்கம்"], "notes.txt");

  assert.equal(await extract(file), "Vanakkam\nவணக்கம்");
});

test("extracts readable text from common RTF control words and skips font metadata", async () => {
  const file = new File(
    ["{\\rtf1\\ansi Hello\\par \\b world\\b0\\~r\\{x\\} \\'e9 {\\fonttbl{\\f0 Arial;}}}"],
    "notes.rtf",
  );

  assert.equal(await extract(file), "Hello\nworld r{x} é");
});

test("rejects attachments larger than 10 MB before parsing", async () => {
  const file = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "notes.txt");

  await assert.rejects(extract(file), /10 MB or smaller/);
});
