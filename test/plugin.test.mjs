import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pluginKotoshu, {
  DEFAULT_OPTIONS,
  KotoshuPluginError,
  PLUGIN_NAME,
  checkArgs,
  checkFile,
  globToRegExp,
  isIncluded,
  locateWord,
  pluginKotoshu as namedPlugin,
  resolveCommand,
  runCheck,
} from "../src/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const FAKE = path.join(HERE, "fixtures", "fake-kotoshu.mjs");
const fakeCommand = [process.execPath, FAKE];
const SITE = path.join(HERE, "fixtures", "site");
const CLEAN_SITE = path.join(HERE, "fixtures", "cleansite");
const PARITY_SITE = path.join(HERE, "fixtures", "paritysite");
const ERROR_SITE = path.join(HERE, "fixtures", "errorsite");

function collectingLogger() {
  const messages = [];
  return { logger: { warn: (message) => messages.push(message) }, messages };
}

/** Locate a real kotoshu CLI when one is available (KOTOSHU_BIN or PATH). */
function realKotoshu() {
  const candidate = process.env.KOTOSHU_BIN || "kotoshu";
  const result = spawnSync(candidate, ["--version"], { encoding: "utf8" });
  return result.status === 0 ? candidate : null;
}

test("plugin shape: name and postBuild hook (default and named export)", () => {
  assert.equal(pluginKotoshu, namedPlugin);
  assert.equal(PLUGIN_NAME, "kotoshu-docusaurus-plugin");
  const { logger } = collectingLogger();
  const plugin = pluginKotoshu({ siteDir: SITE }, { command: fakeCommand, failOnError: false, logger });
  assert.equal(plugin.name, "kotoshu-docusaurus-plugin");
  assert.equal(typeof plugin.postBuild, "function");
  assert.equal(DEFAULT_OPTIONS.docsDir, "docs");
  assert.equal(DEFAULT_OPTIONS.blogDir, "blog");
  assert.equal(DEFAULT_OPTIONS.language, "en");
  assert.equal(DEFAULT_OPTIONS.failOnError, true);
});

test("postBuild scans docs and blog, logs exact diagnostics, and skips non-text files", async () => {
  const { logger, messages } = collectingLogger();
  const plugin = pluginKotoshu({ siteDir: SITE }, { command: fakeCommand, failOnError: false, logger });
  const result = await plugin.postBuild({ outDir: "/unused" });
  assert.equal(result.filesChecked, 7);
  assert.equal(result.findings.length, 8);
  assert.deepEqual(messages, [
    "blog/2027/post.md:1:18 wrold -> world, wold",
    "docs/deep/nested/more.md:1:6 recieve -> receive, relieve, recife",
    "docs/draft.draft.md:1:7 seperate -> separate, serrate, desperate",
    "docs/guide.md:1:18 recieve -> receive, relieve, recife",
    "docs/guide.md:1:44 seperate -> separate, serrate, desperate",
    "docs/guide.md:3:3 teh -> the, tea, ten",
    "docs/legacy/old.md:1:8 seperate -> separate, serrate, desperate",
    "docs/sub/notes.txt:2:6 seperate -> separate, serrate, desperate",
  ]);
  assert.deepEqual(result.findings[0], {
    file: "blog/2027/post.md",
    line: 1,
    column: 18,
    word: "wrold",
    suggestions: ["world", "wold"],
    message: "blog/2027/post.md:1:18 wrold -> world, wold",
  });
  // The clean doc, the png and node_modules are never in the messages.
  assert.equal(messages.some((m) => m.includes("clean.md")), false);
  assert.equal(messages.some((m) => m.includes("image.png")), false);
  assert.equal(messages.some((m) => m.includes("node_modules")), false);
});

test("failOnError true (default) throws KotoshuPluginError after logging", async () => {
  const { logger, messages } = collectingLogger();
  const plugin = pluginKotoshu({ siteDir: SITE }, { command: fakeCommand, logger });
  await assert.rejects(
    () => plugin.postBuild({ outDir: "/unused" }),
    (error) => {
      assert.ok(error instanceof KotoshuPluginError);
      assert.equal(error.exitCode, 1);
      assert.equal(error.findings.length, 8);
      assert.match(error.message, /8 spelling issue\(s\) in 6 file\(s\)/);
      assert.match(error.message, /blog\/2027\/post\.md:1:18 wrold -> world, wold/);
      assert.match(error.message, /failOnError: false/);
      return true;
    },
  );
  assert.equal(messages.length, 8);
});

test("clean site: no warnings, no throw, all files counted", async () => {
  const { logger, messages } = collectingLogger();
  const result = await pluginKotoshu(
    { siteDir: CLEAN_SITE },
    { command: fakeCommand, logger },
  ).postBuild();
  assert.deepEqual(result, { filesChecked: 2, findings: [] });
  assert.deepEqual(messages, []);
});

test("include filters by extension or glob; exclude wins", async () => {
  const first = collectingLogger();
  const mdOnly = await runCheck(
    { siteDir: SITE },
    { command: fakeCommand, failOnError: false, logger: first.logger, include: [".md"], blogDir: false },
  );
  // docs: clean.md, deep/nested/more.md, draft.draft.md, guide.md, legacy/old.md
  assert.equal(mdOnly.filesChecked, 5);
  assert.equal(mdOnly.findings.length, 6);
  assert.equal(first.messages.some((m) => m.includes("notes.txt")), false);

  const globInclude = collectingLogger();
  const notesOnly = await runCheck(
    { siteDir: SITE },
    {
      command: fakeCommand,
      failOnError: false,
      logger: globInclude.logger,
      include: ["docs/**/notes.txt"],
      blogDir: false,
    },
  );
  assert.equal(notesOnly.filesChecked, 1);
  assert.deepEqual(globInclude.messages, [
    "docs/sub/notes.txt:2:6 seperate -> separate, serrate, desperate",
  ]);

  const excluded = collectingLogger();
  const filtered = await runCheck(
    { siteDir: SITE },
    {
      command: fakeCommand,
      failOnError: false,
      logger: excluded.logger,
      exclude: ["docs/legacy/**", "*.draft.md"],
    },
  );
  // 7 files minus legacy/old.md and draft.draft.md.
  assert.equal(filtered.filesChecked, 5);
  assert.equal(filtered.findings.length, 6);
  assert.equal(excluded.messages.some((m) => m.includes("legacy")), false);
  assert.equal(excluded.messages.some((m) => m.includes("draft.draft")), false);

  const noBlog = collectingLogger();
  const blogOff = await runCheck(
    { siteDir: SITE },
    { command: fakeCommand, failOnError: false, logger: noBlog.logger, docsDir: false },
  );
  assert.equal(blogOff.filesChecked, 1);
  assert.deepEqual(noBlog.messages, ["blog/2027/post.md:1:18 wrold -> world, wold"]);
});

test("custom docsDir and missing directories", async () => {
  const custom = collectingLogger();
  const result = await runCheck(
    { siteDir: SITE },
    { command: fakeCommand, failOnError: false, logger: custom.logger, docsDir: "blog", blogDir: false },
  );
  assert.equal(result.filesChecked, 1);
  assert.equal(result.findings.length, 1);

  const missing = collectingLogger();
  const empty = await runCheck(
    { siteDir: SITE },
    { command: fakeCommand, logger: missing.logger, docsDir: "does-not-exist", blogDir: false },
  );
  assert.deepEqual(empty, { filesChecked: 0, findings: [] });
  assert.deepEqual(missing.messages, []);
});

test("CLI failures throw KotoshuPluginError with exit 2 or 3 even when failOnError is false", async () => {
  const cases = [
    ["usage.md", 2, /usage error \(exit 2\)/],
    ["lang.md", 3, /not set up/i],
    ["stack.md", 3, /not set up/i],
    ["garbage.md", 2, /without a JSON result/],
  ];
  for (const [file, exitCode, pattern] of cases) {
    const { logger, messages } = collectingLogger();
    assert.throws(
      () =>
        runCheck(
          { siteDir: ERROR_SITE },
          { command: fakeCommand, failOnError: false, logger, docsDir: "docs", blogDir: false, include: [`docs/${file}`] },
        ),
      (error) => {
        assert.ok(error instanceof KotoshuPluginError, file);
        assert.equal(error.exitCode, exitCode, file);
        assert.match(error.message, pattern, file);
        return true;
      },
    );
    assert.deepEqual(messages, [], file);
  }
});

test("missing kotoshu binary throws an actionable error", async () => {
  const { logger } = collectingLogger();
  assert.throws(
    () =>
      runCheck(
        { siteDir: CLEAN_SITE },
        { command: "/nonexistent/kotoshu-cli", logger, docsDir: "docs", blogDir: false },
      ),
    (error) => {
      assert.ok(error instanceof KotoshuPluginError);
      assert.equal(error.exitCode, 2);
      assert.match(error.message, /kotoshu CLI not found/);
      assert.match(error.message, /gem install kotoshu/);
      return true;
    },
  );
});

test("logger option: function, object with warn, and console.warn by default", async () => {
  const viaFunction = [];
  await runCheck(
    { siteDir: CLEAN_SITE },
    { command: fakeCommand, logger: (m) => viaFunction.push(m), docsDir: "docs", blogDir: false },
  );
  const { logger, messages } = collectingLogger();
  const viaObject = [];
  await runCheck(
    { siteDir: SITE },
    {
      command: fakeCommand,
      failOnError: false,
      logger: { warn: (m) => viaObject.push(m) },
      docsDir: "docs",
      blogDir: false,
      include: ["docs/clean.md", "docs/guide.md"],
    },
  );
  assert.equal(viaObject.length, 3);
  assert.deepEqual(messages, []);

  const original = console.warn;
  const captured = [];
  console.warn = (message) => captured.push(message);
  try {
    await runCheck(
      { siteDir: SITE },
      { command: fakeCommand, failOnError: false, docsDir: "docs", blogDir: false, include: ["docs/guide.md"] },
    );
  } finally {
    console.warn = original;
  }
  assert.equal(captured.length, 3);
  assert.equal(viaFunction.length, 0);
  assert.equal(logger.warn instanceof Function, true);
});

test("unit helpers: globs, include matching, locateWord, command resolution, args", () => {
  assert.equal(globToRegExp("**/*.md").test("a.md"), true);
  assert.equal(globToRegExp("**/*.md").test("x/y/a.md"), true);
  assert.equal(globToRegExp("docs/**").test("docs/a.md"), true);
  assert.equal(globToRegExp("docs/**").test("docs/sub/b.md"), true);
  assert.equal(globToRegExp("docs/*.md").test("docs/sub/b.md"), false);
  assert.equal(globToRegExp("a?c.md").test("abc.md"), true);
  assert.equal(globToRegExp("a?c.md").test("a/c.md"), false);
  assert.equal(globToRegExp("docs/a+b.md").test("docs/a+b.md"), true);

  assert.equal(isIncluded("docs/guide.md", [".md"], []), true);
  assert.equal(isIncluded("docs/guide.md", ["md"], []), true);
  assert.equal(isIncluded("docs/image.png", [".md", ".txt"], []), false);
  assert.equal(isIncluded("docs/legacy/old.md", [".md"], ["docs/legacy/**"]), false);
  assert.equal(isIncluded("docs/draft.draft.md", [".md"], ["*.draft.md"]), false);
  assert.equal(isIncluded("docs/guide.md", ["docs/**/*.md"], []), true);

  assert.deepEqual(locateWord("first\nsecond recieve", 14, "recieve"), { line: 2, column: 8 });
  assert.equal(locateWord("nothing here", 0, "recieve"), null);

  const previous = process.env.KOTOSHU_BIN;
  try {
    delete process.env.KOTOSHU_BIN;
    assert.deepEqual(resolveCommand({}), ["kotoshu"]);
    assert.deepEqual(resolveCommand({ command: "/opt/kotoshu" }), ["/opt/kotoshu"]);
    process.env.KOTOSHU_BIN = "/env/kotoshu";
    assert.deepEqual(resolveCommand({}), ["/env/kotoshu"]);
    assert.deepEqual(resolveCommand({ command: ["ruby", "x.rb"] }), ["ruby", "x.rb"]);
  } finally {
    if (previous === undefined) delete process.env.KOTOSHU_BIN;
    else process.env.KOTOSHU_BIN = previous;
  }
  assert.deepEqual(checkArgs({ language: "de", command: "/opt/kotoshu" }, "docs/a.md"), {
    exe: "/opt/kotoshu",
    args: ["check", "--format", "json", "--language", "de", "docs/a.md"],
  });
  const { errors, exitCode } = checkFile(path.join(CLEAN_SITE, "docs", "index.md"), {
    language: "en",
    command: fakeCommand,
  });
  assert.deepEqual(errors, []);
  assert.equal(exitCode, 0);
});

test("parity: warnings match kotoshu check --format json on the same file", async (t) => {
  const kotoshu = realKotoshu();
  if (!kotoshu) {
    t.skip("kotoshu CLI not available (set KOTOSHU_BIN or install the gem)");
    return;
  }
  const { logger, messages } = collectingLogger();
  const result = await runCheck(
    { siteDir: PARITY_SITE },
    { command: kotoshu, failOnError: false, logger, docsDir: "docs", blogDir: false, language: "en" },
  );

  const file = path.join(PARITY_SITE, "docs", "guide.md");
  const direct = spawnSync(
    kotoshu,
    ["check", "--format", "json", "--language", "en", file],
    { encoding: "utf8" },
  );
  assert.equal(direct.status, 1);
  const payload = JSON.parse(direct.stdout);
  assert.equal(result.findings.length, payload.errors.length);
  assert.equal(messages.length, payload.errors.length);
  for (const [index, error] of payload.errors.entries()) {
    const finding = result.findings[index];
    assert.equal(finding.word, error.word);
    assert.equal(finding.line, 1);
    assert.equal(finding.column, error.position + 1);
    assert.deepEqual(
      finding.suggestions,
      error.suggestions.slice(0, 3).map((s) => s.word),
    );
    assert.equal(
      finding.message,
      `docs/guide.md:1:${error.position + 1} ${error.word} -> ${error.suggestions.slice(0, 3).map((s) => s.word).join(", ")}`,
    );
  }
});
