export interface KotoshuDocusaurusOptions {
  /** Docs source directory relative to siteDir (default "docs"; false disables). */
  docsDir?: string | false | null;
  /** Blog source directory relative to siteDir (default "blog"; false disables). */
  blogDir?: string | false | null;
  /** Language code passed to `kotoshu check --language` (default "en"). */
  language?: string;
  /** Throw on findings (default true); when false findings are warnings only. */
  failOnError?: boolean;
  /** CLI executable or [executable, ...args] (default KOTOSHU_BIN env, then "kotoshu"). */
  command?: string | string[];
  /** Extensions (".md") or path globs ("docs/**/*.md") to check. */
  include?: string[];
  /** Path globs to skip, relative to siteDir; exclude wins over include. */
  exclude?: string[];
  /** Maximum suggestions shown per finding (default 3). */
  maxSuggestions?: number;
  /** CLI timeout in milliseconds (default 30000). */
  timeoutMs?: number;
  /** Logger: a function, an object with warn(), or console.warn by default. */
  logger?: ((message: string) => void) | { warn(message: string): void };
  /** Overrides context.siteDir (for tests). */
  siteDir?: string;
}

export interface KotoshuFinding {
  file: string;
  line: number;
  column: number;
  word: string;
  suggestions: string[];
  message: string;
}

export interface KotoshuPlugin {
  name: "kotoshu-docusaurus-plugin";
  postBuild(): Promise<{ filesChecked: number; findings: KotoshuFinding[] }>;
}

export declare const PLUGIN_NAME: "kotoshu-docusaurus-plugin";
export declare const DEFAULT_OPTIONS: Readonly<Required<Omit<KotoshuDocusaurusOptions, "command" | "logger" | "siteDir">>>;

export declare class KotoshuPluginError extends Error {
  readonly exitCode: number;
  readonly findings: KotoshuFinding[];
}

export declare function pluginKotoshu(
  context?: { siteDir?: string },
  options?: KotoshuDocusaurusOptions,
): KotoshuPlugin;
export default pluginKotoshu;

export declare function runCheck(
  context?: { siteDir?: string },
  options?: KotoshuDocusaurusOptions,
): { filesChecked: number; findings: KotoshuFinding[] };
export declare function resolveCommand(options?: { command?: string | string[] }): string[];
export declare function globToRegExp(pattern: string): RegExp;
export declare function isIncluded(relPath: string, include: string[], exclude?: string[]): boolean;
export declare function locateWord(
  text: string,
  position: number | null | undefined,
  word: string,
): { line: number; column: number } | null;
export declare function checkArgs(
  options: { language?: string; command?: string | string[] },
  file: string,
): { exe: string; args: string[] };
export declare function checkFile(
  file: string,
  options?: { language?: string; command?: string | string[]; timeoutMs?: number; cwd?: string },
): { errors: Array<Record<string, any>>; exitCode: number };
