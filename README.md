# kotoshu-docusaurus-plugin

A [Docusaurus](https://docusaurus.io/) plugin that spell-checks the site's
Markdown sources (`docs/` and `blog/` by default) with the
[Kotoshu](https://github.com/kotoshu/kotoshu) CLI after the build and fails
the build on findings.

It runs `kotoshu check --format json --language <language> <file>` on each
matching source file at `postBuild` time, so diagnostics carry the CLI's own
words, offsets and suggestions, and the exit-code contract is the CLI's:
`0` clean, `1` findings, `2` usage error, `3` language not set up.

## Requirements

- Node.js 20 or later (zero npm dependencies).
- The `kotoshu` CLI on `PATH`, or `KOTOSHU_BIN` / the `command` option:

  ```sh
  gem install kotoshu
  kotoshu setup en        # dictionaries are never downloaded implicitly
  ```

The npm package is not published yet; publishing needs the owner's npm
credentials (`kotoshu-docusaurus-plugin` is not claimed). From a checkout,
`npm link` or a local `file:` dependency works.

## Usage

```js
// docusaurus.config.js
export default {
  // ...
  plugins: [
    [
      "kotoshu-docusaurus-plugin",
      {
        language: "en",
        failOnError: true,
        docsDir: "docs",
        blogDir: "blog",
        exclude: ["docs/legacy/**"],
      },
    ],
  ],
};
```

`npm run build` then logs each finding as a warning and exits non-zero when
findings remain (`failOnError: true`, the default). With `failOnError: false`
the warnings are logged and the build succeeds.

## Options

| Option | Default | Meaning |
|---|---|---|
| `docsDir` | `docs` | docs source directory, relative to the site root; `false` disables the docs scan |
| `blogDir` | `blog` | blog source directory, relative to the site root; `false` disables the blog scan |
| `language` | `en` | language passed to `kotoshu check --language` |
| `failOnError` | `true` | throw and fail the build on findings; `false` logs warnings only |
| `command` | `KOTOSHU_BIN`, then `kotoshu` | CLI executable, or `[executable, ...args]` |
| `include` | `[".md", ".mdx", ".adoc", ".asciidoc", ".rst", ".txt"]` | extensions (`.md`, `md`) or path globs (`docs/**/*.md`) to check |
| `exclude` | `[]` | path globs relative to the site root, e.g. `docs/legacy/**` or `*.draft.md`; exclude wins over include |
| `maxSuggestions` | `3` | suggestions shown in each warning (0–20) |
| `timeoutMs` | `30000` | CLI timeout per file |
| `logger` | `console.warn` | function or `{ warn(message) }` object receiving warnings |

Globs support `**` (any path segments), `*` (within one segment) and `?`.
A pattern without `/` is matched against the file's basename
(`*.draft.md`), one with `/` against the path relative to the site root.
Glob and extension matching is case-insensitive for extensions only; paths
are compared as-is. Directories named `node_modules`, `.git`, `build`,
`.docusaurus`, `dist` and hidden directories are never walked. A configured
directory that does not exist (for example a site without a blog) is
skipped silently.

## Diagnostics

Each finding is logged as:

```text
docs/guide.md:1:18 recieve -> receive, relieve, recife
```

`file:line:column` is relative to the site root; `line` and `column` are
1-based, computed from the CLI's 0-based `position` in the file. When the
CLI returns no suggestions the message is `word is not in the dictionary`.

## Exit-code contract

| CLI exit | Meaning | Plugin behaviour |
|---|---|---|
| 0 | No errors | File clean |
| 1 | Errors found (JSON on stdout) | Warnings logged; `KotoshuPluginError` (exitCode 1) thrown when `failOnError` is true |
| 2 | Usage error | `KotoshuPluginError` (exitCode 2) thrown, even with `failOnError: false` |
| 3 | Language not set up | `KotoshuPluginError` (exitCode 3) thrown |

A missing binary or unparseable output also throws `KotoshuPluginError`
(exitCode 2). Known quirk: the `kotoshu` gem 1.0.24 exits 1 with a Ruby stack
trace instead of 3 when the requested language is not set up; the plugin
recognises the "not set up" message and reports it as exitCode 3.

## Limits

- The check runs at `postBuild` only; there is no dev-server or per-page
  lint hook, and the build output is the only consumer of the diagnostics.
- It checks the raw source files with the CLI (so inline code in Markdown is
  checked, exactly as `kotoshu check --format json file.md` does); JSX/MDX
  component props and code blocks are not treated specially.
- One CLI process per matching file: large sites pay the CLI's startup cost
  per file.
- `kotoshu check --format json` is the spelling path; the neural grammar
  endpoints are not called.

## Development

```sh
npm ci
npm test                                 # fixture CLI tests; real-CLI parity test skips
KOTOSHU_BIN=$(which kotoshu) npm test    # also runs the parity test
```

CI runs the fixture suite on Node 22 and a second job with the `kotoshu` gem
and English dictionary installed for the parity test.

## License

BSD-2-Clause, same as Kotoshu.
