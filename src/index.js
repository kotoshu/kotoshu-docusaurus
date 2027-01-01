/**
 * kotoshu-docusaurus-plugin
 *
 * A Docusaurus plugin that spell-checks the Markdown sources (docs and
 * blog) with the Kotoshu CLI at postBuild time. Each finding is logged as
 * a warning with `file:line:column word -> suggestions`, matching
 * `kotoshu check --format json` offsets; the build fails on findings by
 * default (`failOnError`).
 *
 * CLI contract: exit 0 clean, 1 findings, 2 usage error, 3 language not
 * set up. Exit 2/3 and unexpected outcomes throw KotoshuPluginError;
 * findings throw too when failOnError is true and only warn otherwise.
 */

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const PLUGIN_NAME = "kotoshu-docusaurus-plugin";
export const DEFAULT_OPTIONS = Object.freeze({
  docsDir: "docs",
  blogDir: "blog",
  language: "en",
  failOnError: true,
  include: Object.freeze([".md", ".mdx", ".adoc", ".asciidoc", ".rst", ".txt"]),
  exclude: Object.freeze([]),
  maxSuggestions: 3,
  timeoutMs: 30_000,
});

const SKIP_DIRS = new Set(["node_modules", ".git", "build", ".docusaurus", "dist"]);

/** Error raised for CLI failures and (by default) for findings. */
export class KotoshuPluginError extends Error {
  /**
   * @param {string} message
   * @param {{ exitCode?: number, findings?: Array<Record<string, any>>, cause?: unknown }} [details]
   */
  constructor(message, { exitCode = 1, findings = [], cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "KotoshuPluginError";
    this.exitCode = exitCode;
    this.findings = findings;
  }
}

function firstLine(text, max = 300) {
  const line = String(text ?? "").trim().split(/\r?\n/, 1)[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
}

/** Resolve the CLI command: option, then KOTOSHU_BIN, then `kotoshu`. */
export function resolveCommand(options = {}) {
  const raw = options?.command ?? process.env.KOTOSHU_BIN ?? "kotoshu";
  const parts = (Array.isArray(raw) ? raw : [raw]).map((part) => String(part));
  return parts.length === 0 || parts[0] === "" ? ["kotoshu"] : parts;
}

/**
 * Translate a glob pattern to a RegExp. Supports `**` (any path segment
 * sequence), `*` (within a segment) and `?` (one non-slash character).
 */
export function globToRegExp(pattern) {
  const normalized = String(pattern).replaceAll("\\", "/").replace(/^\.\//, "");
  let source = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        if (normalized[index + 2] === "/") {
          source += "(?:.*/)?";
          index += 2;
        } else {
          source += ".*";
          index += 1;
        }
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source);
}

function matchPattern(pattern, relPath) {
  const normalized = String(pattern).replaceAll("\\", "/").replace(/^\.\//, "");
  const target = normalized.includes("/") ? relPath : path.posix.basename(relPath);
  return globToRegExp(normalized).test(target);
}

function normalizeInclude(include) {
  const entries = include === undefined || include === null ? [...DEFAULT_OPTIONS.include] : include;
  if (!Array.isArray(entries)) {
    throw new KotoshuPluginError("include must be an array of extensions or globs", { exitCode: 2 });
  }
  return entries.map((entry) => String(entry));
}

function normalizeExclude(exclude) {
  const entries = exclude === undefined || exclude === null ? [] : exclude;
  if (!Array.isArray(entries)) {
    throw new KotoshuPluginError("exclude must be an array of globs", { exitCode: 2 });
  }
  return entries.map((entry) => String(entry));
}

/** True when relPath passes the include/exclude filters. */
export function isIncluded(relPath, include, exclude = []) {
  const ext = path.posix.extname(relPath).toLowerCase();
  const included = include.some((entry) => {
    const pattern = String(entry);
    if (!pattern.includes("*") && !pattern.includes("/")) {
      const wanted = pattern.startsWith(".") ? pattern.toLowerCase() : `.${pattern.toLowerCase()}`;
      return ext === wanted;
    }
    return matchPattern(pattern, relPath);
  });
  if (!included) return false;
  return !exclude.some((pattern) => matchPattern(pattern, relPath));
}

function walk(dir, out = []) {
  let names;
  try {
    names = readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const name of names) {
    if (name.startsWith(".") || SKIP_DIRS.has(name)) continue;
    const full = path.join(dir, name);
    let info;
    try {
      info = statSync(full);
    } catch {
      continue;
    }
    if (info.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Locate a word: 0-based code point offset -> 1-based line and column. */
export function locateWord(text, position, word) {
  const cps = Array.from(String(text ?? ""));
  const wordCps = Array.from(String(word ?? ""));
  if (wordCps.length === 0) return null;
  const matches = (at) =>
    at >= 0 &&
    at + wordCps.length <= cps.length &&
    wordCps.every((ch, index) => cps[at + index] === ch);
  let found = Number.isInteger(position) ? position : -1;
  if (!matches(found)) {
    found = -1;
    for (let at = 0; at <= cps.length - wordCps.length; at += 1) {
      if (matches(at)) {
        found = at;
        break;
      }
    }
    if (found < 0) return null;
  }
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < found; index += 1) {
    if (cps[index] === "\n") {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { line, column: found - lineStart + 1 };
}

/** Build the executable and arguments for one CLI check invocation. */
export function checkArgs({ language = DEFAULT_OPTIONS.language, command } = {}, file) {
  const [exe, ...prefix] = resolveCommand({ command });
  return {
    exe,
    args: [...prefix, "check", "--format", "json", "--language", String(language), file],
  };
}

/** Run `kotoshu check --format json --language <lang> <file>`. */
export function checkFile(file, { language = DEFAULT_OPTIONS.language, command, timeoutMs = DEFAULT_OPTIONS.timeoutMs, cwd } = {}) {
  const { exe, args } = checkArgs({ language, command }, file);
  const result = spawnSync(exe, args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) {
    if (result.error.code === "ENOENT") {
      throw new KotoshuPluginError(
        `kotoshu CLI not found (${exe}). Install it (gem install kotoshu, then ` +
          `kotoshu setup ${language}) or set the plugin's "command" option / KOTOSHU_BIN.`,
        { exitCode: 2, cause: result.error },
      );
    }
    throw new KotoshuPluginError(`failed to run kotoshu CLI (${exe}): ${result.error.message}`, {
      exitCode: 2,
      cause: result.error,
    });
  }
  const status = result.status;
  const stdout = String(result.stdout ?? "").trim();
  const stderr = String(result.stderr ?? "").trim();

  if (status === 0 || status === 1) {
    let payload = null;
    try {
      payload = JSON.parse(stdout);
    } catch {
      payload = null;
    }
    if (payload && typeof payload === "object" && Array.isArray(payload.errors)) {
      return { errors: payload.errors, exitCode: status };
    }
    // kotoshu 1.0.24 aborts on an unset language with exit 1 and a Ruby
    // stack trace instead of the documented exit 3.
    if (/not set up/i.test(stderr)) {
      throw new KotoshuPluginError(
        `kotoshu language "${language}" is not set up (exit 3): ${firstLine(stderr)}`,
        { exitCode: 3 },
      );
    }
    throw new KotoshuPluginError(
      `kotoshu CLI exited ${status} without a JSON result: ${firstLine(stderr || stdout) || "no output"}`,
      { exitCode: 2 },
    );
  }
  if (status === 3 || /not set up/i.test(stderr)) {
    throw new KotoshuPluginError(
      `kotoshu language "${language}" is not set up (exit 3): ${firstLine(stderr || stdout) || "no message"}`,
      { exitCode: 3 },
    );
  }
  if (status === 2) {
    throw new KotoshuPluginError(
      `kotoshu CLI usage error (exit 2): ${firstLine(stderr || stdout) || "no message"}`,
      { exitCode: 2 },
    );
  }
  throw new KotoshuPluginError(
    `kotoshu CLI failed (exit ${status}): ${firstLine(stderr || stdout) || "no message"}`,
    { exitCode: 2 },
  );
}

function resolveLogger(logger) {
  if (typeof logger === "function") return { warn: logger };
  if (logger && typeof logger.warn === "function") return { warn: (message) => logger.warn(message) };
  return { warn: (message) => console.warn(message) };
}

function formatFinding(relPath, error, text, maxSuggestions) {
  const word = typeof error?.word === "string" ? error.word : "";
  if (word.length === 0) return null;
  const location = locateWord(text, error.position, word);
  if (!location) return null;
  const suggestions = (Array.isArray(error.suggestions) ? error.suggestions : [])
    .map((row) => (typeof row === "string" ? row : row?.word))
    .filter((candidate) => typeof candidate === "string" && candidate.length > 0)
    .slice(0, maxSuggestions);
  const detail = suggestions.length > 0 ? `${word} -> ${suggestions.join(", ")}` : `${word} is not in the dictionary`;
  return {
    file: relPath,
    line: location.line,
    column: location.column,
    word,
    suggestions,
    message: `${relPath}:${location.line}:${location.column} ${detail}`,
  };
}

/**
 * Core check routine: walk the configured source directories, run the CLI
 * on each matching file, log warnings, and throw on findings when
 * `failOnError` is true.
 */
export function runCheck(context = {}, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const siteDir = path.resolve(opts.siteDir ?? context?.siteDir ?? process.cwd());
  const language =
    typeof opts.language === "string" && opts.language.trim() !== ""
      ? opts.language.trim()
      : DEFAULT_OPTIONS.language;
  const failOnError = opts.failOnError !== undefined ? Boolean(opts.failOnError) : DEFAULT_OPTIONS.failOnError;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : DEFAULT_OPTIONS.timeoutMs;
  const maxSuggestions = Number.isFinite(Number(opts.maxSuggestions))
    ? Math.max(0, Math.min(20, Math.trunc(Number(opts.maxSuggestions))))
    : DEFAULT_OPTIONS.maxSuggestions;
  const include = normalizeInclude(opts.include);
  const exclude = normalizeExclude(opts.exclude);
  const logger = resolveLogger(opts.logger);
  const docsDir = opts.docsDir === undefined ? DEFAULT_OPTIONS.docsDir : opts.docsDir;
  const blogDir = opts.blogDir === undefined ? DEFAULT_OPTIONS.blogDir : opts.blogDir;

  const roots = [];
  for (const dir of [docsDir, blogDir]) {
    if (dir === false || dir === null || dir === "") continue;
    roots.push(path.resolve(siteDir, String(dir)));
  }

  const files = [];
  const seen = new Set();
  for (const root of roots) {
    let info;
    try {
      info = statSync(root);
    } catch {
      continue; // a site without a blog (or docs) directory is fine
    }
    if (!info.isDirectory()) continue;
    for (const full of walk(root)) {
      const relPath = path.relative(siteDir, full).split(path.sep).join("/");
      if (seen.has(relPath)) continue;
      if (!isIncluded(relPath, include, exclude)) continue;
      seen.add(relPath);
      files.push({ full, relPath });
    }
  }
  files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));

  const findings = [];
  for (const { full, relPath } of files) {
    const { errors } = checkFile(full, {
      language,
      command: opts.command,
      timeoutMs,
      cwd: siteDir,
    });
    if (errors.length === 0) continue;
    const text = readFileSync(full, "utf8");
    for (const error of errors) {
      const finding = formatFinding(relPath, error, text, maxSuggestions);
      if (finding) findings.push(finding);
    }
  }

  for (const finding of findings) logger.warn(finding.message);

  if (findings.length > 0 && failOnError) {
    const affected = new Set(findings.map((finding) => finding.file)).size;
    throw new KotoshuPluginError(
      `Kotoshu found ${findings.length} spelling issue(s) in ${affected} file(s) ` +
        `(first: ${findings[0].message}). Fix them or set failOnError: false to warn only.`,
      { exitCode: 1, findings },
    );
  }

  return { filesChecked: files.length, findings };
}

/**
 * Docusaurus plugin entry. Docusaurus calls `pluginKotoshu(context, options)`
 * and runs the returned plugin's `postBuild` hook after the site is built.
 */
export function pluginKotoshu(context = {}, options = {}) {
  return {
    name: PLUGIN_NAME,
    async postBuild() {
      return runCheck(context, options);
    },
  };
}

export default pluginKotoshu;
