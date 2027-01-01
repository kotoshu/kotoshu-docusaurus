#!/usr/bin/env node
// Fixture stand-in for `kotoshu check --format json --language <lang> <file>`
// used by the CI tests that cannot install the Ruby gem. Mirrors the real
// CLI's single-file JSON shape and exit codes:
//   0 clean, 1 findings, 2 usage error, 3 language not set up.
//
// File content containing `FAKE_EXIT:<mode>` exercises failure paths:
//   2 -> exit 2, 3 -> exit 3, 1-stack -> exit 1 + "not set up" stack
//   trace, garbage -> exit 1 + non-JSON stdout.

import { readFileSync } from "node:fs";

const SUGGESTIONS = {
  recieve: ["receive", "relieve", "recife", "recipe", "deceive"],
  seperate: ["separate", "serrate", "desperate"],
  teh: ["the", "tea", "ten"],
  wrold: ["world", "wold"],
};

const WORD_RE = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

function checkText(text, source) {
  const errors = [];
  for (const match of text.matchAll(WORD_RE)) {
    const word = match[0];
    const suggestions = SUGGESTIONS[word.toLowerCase()];
    if (!suggestions) continue;
    errors.push({
      word,
      correct: false,
      position: match.index,
      suggestions: suggestions.map((candidate, index) => ({
        word: candidate,
        distance: index + 1,
        confidence: Math.max(0.1, 1 - index * 0.2),
        source: "edit_distance",
      })),
    });
  }
  return {
    success: errors.length === 0,
    wordCount: (text.match(WORD_RE) ?? []).length,
    errorCount: errors.length,
    uniqueErrorCount: new Set(errors.map((e) => e.word)).size,
    errors,
    suppressedCount: 0,
    suppressedErrors: [],
    source,
  };
}

function fail(mode) {
  if (mode === "2") {
    process.stderr.write("Error: File not found: --bogus-flag\n");
    process.exit(2);
  }
  if (mode === "3") {
    process.stderr.write(
      "Language 'zz' is not set up (missing spelling). Run `kotoshu setup zz` first.\n",
    );
    process.exit(3);
  }
  if (mode === "1-stack") {
    process.stderr.write(
      "/gems/kotoshu/cli.rb:352:in 'Kotoshu::Cli::Cli.start': Language 'zz' is not set up (missing spelling). Run `kotoshu setup zz` or `Kotoshu.setup(:zz)` first. (Kotoshu::Cli::Errors::ResourceUnavailable)\n\tfrom /gems/kotoshu/exe/kotoshu:6:in '<top (required)>'\n",
    );
    process.exit(1);
  }
  if (mode === "garbage") {
    process.stdout.write("this is not json\n");
    process.exit(1);
  }
}

const rawArgs = process.argv.slice(2);
const args = rawArgs[0] === "check" ? rawArgs.slice(1) : rawArgs;
let target = null;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--language" || arg === "--format") {
    i += 1;
    continue;
  }
  if (arg.startsWith("--language=") || arg.startsWith("--format=")) continue;
  if (arg.startsWith("-")) continue;
  target = arg;
  break;
}
if (!target) {
  process.stderr.write("Error: No target given\n");
  process.exit(2);
}

const text = readFileSync(target, "utf8");
const marker = text.match(/FAKE_EXIT:([0-9a-z-]+)/);
if (marker) fail(marker[1]);
const result = checkText(text, target);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
process.exit(result.errorCount > 0 ? 1 : 0);
