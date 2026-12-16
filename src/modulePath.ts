import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export interface PathAliasEntry {
  prefix: string;
  suffix: string;
  hasStar: boolean;
  targets: string[];
}

export interface TsConfigAliases {
  baseDir: string;
  hasExplicitBaseUrl: boolean;
  paths: PathAliasEntry[];
}

export interface ImportedSymbol {
  local: string;
  exported: string;
  start: number;
  end: number;
}

export interface ParsedJsImport {
  specifier: string;
  start: number;
  end: number;
  symbols: ImportedSymbol[];
}

export interface FileJsImport extends ParsedJsImport {
  lineIndex: number;
}

interface CacheEntry {
  mtimeMs: number;
  aliases: TsConfigAliases;
}

const configCache = new Map<string, CacheEntry>();

const PROBE_EXTENSIONS = ['', '.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.sao'];
const INDEX_EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.mts', '.js', '.jsx', '.mjs', '.cjs'];

/** Walk ancestor directories from `fromFilePath` looking for tsconfig.json or jsconfig.json. */
export function findTsConfig(fromFilePath: string): string | undefined {
  if (!fromFilePath) { return undefined; }
  let dir = path.dirname(path.resolve(fromFilePath));
  while (dir.length > 0) {
    for (const fileName of ['tsconfig.json', 'jsconfig.json']) {
      const candidate = path.join(dir, fileName);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) { return undefined; }
    dir = parent;
  }
  return undefined;
}

function readRawTsConfig(
  configPath: string,
  visited: Set<string>
): { baseUrl?: string; baseUrlDir?: string; paths?: Record<string, string[]> } {
  const absPath = path.resolve(configPath);
  if (visited.has(absPath) || visited.size >= 8 || !fs.existsSync(absPath)) {
    return {};
  }
  visited.add(absPath);

  const parsed = ts.readConfigFile(absPath, p => fs.readFileSync(p, 'utf8'));
  if (parsed.error || !parsed.config || typeof parsed.config !== 'object') {
    return {};
  }
  const config = parsed.config as {
    extends?: string;
    compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> };
  };
  const configDir = path.dirname(absPath);

  let merged: { baseUrl?: string; baseUrlDir?: string; paths?: Record<string, string[]> } = {};
  if (typeof config.extends === 'string' && config.extends.trim()) {
    let parentPath = path.resolve(configDir, config.extends);
    if (!fs.existsSync(parentPath) && !parentPath.endsWith('.json')) {
      parentPath += '.json';
    }
    if (fs.existsSync(parentPath)) {
      merged = readRawTsConfig(parentPath, visited);
    }
  }

  const opts = config.compilerOptions;
  if (opts) {
    if (typeof opts.baseUrl === 'string') {
      merged.baseUrl = opts.baseUrl;
      merged.baseUrlDir = configDir;
    }
    if (opts.paths && typeof opts.paths === 'object') {
      merged.paths = { ...(merged.paths ?? {}), ...opts.paths };
    }
  }
  return merged;
}

/** Load and cache compilerOptions.paths / baseUrl from a tsconfig.json or jsconfig.json. */
export function loadPathAliases(configPath: string): TsConfigAliases {
  const absPath = path.resolve(configPath);
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(absPath).mtimeMs;
  } catch {
    return { baseDir: path.dirname(absPath), hasExplicitBaseUrl: false, paths: [] };
  }

  const cached = configCache.get(absPath);
  if (cached && cached.mtimeMs === mtimeMs) {
    return cached.aliases;
  }

  const raw = readRawTsConfig(absPath, new Set<string>());
  const configDir = path.dirname(absPath);
  const hasExplicitBaseUrl = typeof raw.baseUrl === 'string' && raw.baseUrl.length > 0;
  const baseDir = hasExplicitBaseUrl
    ? path.resolve(raw.baseUrlDir ?? configDir, raw.baseUrl!)
    : configDir;

  const entries: PathAliasEntry[] = [];
  if (raw.paths) {
    for (const [pattern, rawTargets] of Object.entries(raw.paths)) {
      if (!Array.isArray(rawTargets) || rawTargets.length === 0) { continue; }
      const star = pattern.indexOf('*');
      if (star >= 0) {
        entries.push({
          prefix: pattern.slice(0, star),
          suffix: pattern.slice(star + 1),
          hasStar: true,
          targets: rawTargets.filter((t): t is string => typeof t === 'string'),
        });
      } else {
        entries.push({
          prefix: pattern,
          suffix: '',
          hasStar: false,
          targets: rawTargets.filter((t): t is string => typeof t === 'string'),
        });
      }
    }
  }

  entries.sort((a, b) => {
    if (a.hasStar !== b.hasStar) { return a.hasStar ? 1 : -1; }
    if (b.prefix.length !== a.prefix.length) { return b.prefix.length - a.prefix.length; }
    return b.suffix.length - a.suffix.length;
  });

  const aliases: TsConfigAliases = { baseDir, hasExplicitBaseUrl, paths: entries };
  configCache.set(absPath, { mtimeMs, aliases });
  return aliases;
}

function isFile(p: string): boolean {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.existsSync(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function probeFile(candidateBase: string): string | undefined {
  for (const ext of PROBE_EXTENSIONS) {
    const full = candidateBase + ext;
    if (isFile(full)) { return full; }
  }
  if (isDir(candidateBase)) {
    for (const ext of INDEX_EXTENSIONS) {
      const full = path.join(candidateBase, 'index' + ext);
      if (isFile(full)) { return full; }
    }
  }
  return undefined;
}

/** Resolve a JS/TS module specifier (relative or tsconfig path alias) to an actual file path. */
export function resolveModuleFile(specifier: string, fromFilePath: string): string | undefined {
  if (!specifier || !fromFilePath) { return undefined; }

  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier === '.' || specifier === '..') {
    return probeFile(path.resolve(path.dirname(fromFilePath), specifier));
  }

  const configPath = findTsConfig(fromFilePath);
  if (!configPath) { return undefined; }

  const aliases = loadPathAliases(configPath);
  for (const entry of aliases.paths) {
    if (!entry.hasStar) {
      if (specifier !== entry.prefix) { continue; }
      for (const target of entry.targets) {
        const hit = probeFile(path.resolve(aliases.baseDir, target));
        if (hit) { return hit; }
      }
      continue;
    }

    if (
      specifier.length >= entry.prefix.length + entry.suffix.length &&
      specifier.startsWith(entry.prefix) &&
      specifier.endsWith(entry.suffix)
    ) {
      const matched = specifier.slice(entry.prefix.length, specifier.length - entry.suffix.length);
      for (const target of entry.targets) {
        const substituted = target.includes('*') ? target.replace('*', matched) : target;
        const hit = probeFile(path.resolve(aliases.baseDir, substituted));
        if (hit) { return hit; }
      }
    }
  }

  if (aliases.hasExplicitBaseUrl) {
    return probeFile(path.resolve(aliases.baseDir, specifier));
  }

  return undefined;
}

function parseImportClause(clause: string, baseOffset: number): ImportedSymbol[] {
  const symbols: ImportedSymbol[] = [];
  let rest = clause.trimStart();
  let restOffset = baseOffset + (clause.length - rest.length);

  if (rest.startsWith('type') && /\s|\{/.test(rest[4] ?? '')) {
    const afterType = rest.slice(4);
    const trimmed = afterType.trimStart();
    restOffset += 4 + (afterType.length - trimmed.length);
    rest = trimmed;
  }

  const pushNamed = (segment: string, segOffset: number) => {
    const clean = segment.replace(/^\s*type\b\s+/, match => {
      segOffset += match.length;
      return '';
    });
    const mAs = /^\s*([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)\s*$/.exec(clean);
    if (mAs) {
      const expStart = segOffset + clean.indexOf(mAs[1]);
      symbols.push({ local: mAs[1], exported: mAs[1], start: expStart, end: expStart + mAs[1].length });
      const locIdx = clean.indexOf(mAs[2], clean.indexOf(mAs[1]) + mAs[1].length + 2);
      symbols.push({
        local: mAs[2],
        exported: mAs[1],
        start: segOffset + locIdx,
        end: segOffset + locIdx + mAs[2].length,
      });
      return;
    }
    const mOne = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(clean);
    if (mOne) {
      const idStart = segOffset + clean.indexOf(mOne[1]);
      symbols.push({
        local: mOne[1],
        exported: mOne[1],
        start: idStart,
        end: idStart + mOne[1].length,
      });
    }
  };

  // Optional default binding before `{ ... }` or `* as Ns`
  const braceIdx = rest.indexOf('{');
  const starIdx = rest.indexOf('*');
  const firstSpecial = braceIdx >= 0 && starIdx >= 0 ? Math.min(braceIdx, starIdx) : Math.max(braceIdx, starIdx);

  if (firstSpecial < 0) {
    const defMatch = /^([A-Za-z_$][\w$]*)\s*$/.exec(rest.trimEnd());
    if (defMatch) {
      symbols.push({
        local: defMatch[1],
        exported: 'default',
        start: restOffset,
        end: restOffset + defMatch[1].length,
      });
    }
    return symbols;
  }

  if (firstSpecial > 0) {
    const defPart = rest.slice(0, firstSpecial);
    const defMatch = /^([A-Za-z_$][\w$]*)\s*,\s*$/.exec(defPart);
    if (defMatch) {
      symbols.push({
        local: defMatch[1],
        exported: 'default',
        start: restOffset,
        end: restOffset + defMatch[1].length,
      });
    }
  }

  if (braceIdx >= 0) {
    const closeBrace = rest.indexOf('}', braceIdx + 1);
    if (closeBrace > braceIdx) {
      const inner = rest.slice(braceIdx + 1, closeBrace);
      let cursor = 0;
      for (const rawPart of inner.split(',')) {
        pushNamed(rawPart, restOffset + braceIdx + 1 + cursor);
        cursor += rawPart.length + 1;
      }
    }
  } else if (starIdx >= 0) {
    const nsMatch = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(rest.slice(starIdx));
    if (nsMatch) {
      const nsIdx = starIdx + nsMatch[0].indexOf(nsMatch[1]);
      symbols.push({
        local: nsMatch[1],
        exported: '*',
        start: restOffset + nsIdx,
        end: restOffset + nsIdx + nsMatch[1].length,
      });
    }
  }

  return symbols;
}

/**
 * Parse a single line that represents `@import ... from '...'`, `@import(... from '...')`,
 * `import ... from '...'`, `export ... from '...'`, or side-effect `@import 'spec'` / `import 'spec'`.
 */
export function parseJsImportLine(line: string): ParsedJsImport | undefined {
  const lead = /^[ \t]*(@?import|export)(?=[ \t({*'"])/.exec(line);
  if (!lead) { return undefined; }

  const directive = lead[1];
  let inner = line.slice(lead[0].length);
  let innerOffset = lead[0].length;

  const trimmedRight = inner.trimEnd();
  if (directive === '@import' && trimmedRight.startsWith('(') && trimmedRight.endsWith(')')) {
    inner = trimmedRight.slice(1, -1);
    innerOffset += 1;
  }

  // Strip trailing `;` (and optional inline `// comment` when outside strings)
  const cleanInner = inner.replace(/\s*;?\s*$/, '');

  // Side-effect import: `@import 'spec'` or `import 'spec'`
  const sideEffect = /^[ \t]*(['"])([^'"\r\n]+)\1[ \t]*$/.exec(cleanInner);
  if (sideEffect && directive !== 'export') {
    const spec = sideEffect[2];
    const start = innerOffset + sideEffect[0].indexOf(sideEffect[1]) + 1;
    return { specifier: spec, start, end: start + spec.length, symbols: [] };
  }

  // Require `from '<specifier>'` at end (excludes view imports like `@import('card' as Card)`).
  const fromMatch = /\bfrom[ \t]+(['"])([^'"\r\n]+)\1[ \t]*$/.exec(cleanInner);
  if (!fromMatch) { return undefined; }

  const clause = cleanInner.slice(0, fromMatch.index);
  const quoteIdx = fromMatch[0].indexOf(fromMatch[1]);
  const start = innerOffset + fromMatch.index + quoteIdx + 1;
  const specifier = fromMatch[2];
  const symbols = directive === 'export' ? [] : parseImportClause(clause, innerOffset);

  return { specifier, start, end: start + specifier.length, symbols };
}

/** Collect all JS/TS import lines in a `.sao` document, skipping comments. */
export function collectJsImports(text: string): FileJsImport[] {
  const masked = text
    .replace(/\{\{--[\s\S]*?--\}\}/g, m => m.replace(/[^\n]/g, ' '))
    .replace(/@verbatim\b[\s\S]*?@endverbatim\b/gi, m => m.replace(/[^\n]/g, ' '));
  const lines = masked.split(/\r?\n/);
  const out: FileJsImport[] = [];
  for (let i = 0; i < lines.length; i++) {
    const parsed = parseJsImportLine(lines[i]);
    if (parsed) {
      out.push({ ...parsed, lineIndex: i });
    }
  }
  return out;
}

/** Find the line/character of an exported symbol inside a target TS/JS file. */
export function findExportLocation(targetFilePath: string, symbolName: string): { line: number; character: number } {
  if (!symbolName || symbolName === '*') {
    return { line: 0, character: 0 };
  }
  let content: string;
  try {
    content = fs.readFileSync(targetFilePath, 'utf8');
  } catch {
    return { line: 0, character: 0 };
  }

  const lines = content.split(/\r?\n/);
  if (symbolName === 'default') {
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*export\s+(default)\b/.exec(lines[i]);
      if (m) {
        return { line: i, character: lines[i].indexOf(m[1]) };
      }
    }
    return { line: 0, character: 0 };
  }

  const directRe = /^\s*export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)\b/;
  for (let i = 0; i < lines.length; i++) {
    const m = directRe.exec(lines[i]);
    if (m && m[1] === symbolName) {
      return { line: i, character: lines[i].indexOf(symbolName) };
    }
  }

  const reexportRe = new RegExp(`^\\s*export\\s+(?:type\\s+)?\\{[^}]*\\b${symbolName}\\b`);
  for (let i = 0; i < lines.length; i++) {
    if (reexportRe.test(lines[i])) {
      return { line: i, character: lines[i].indexOf(symbolName) };
    }
  }

  return { line: 0, character: 0 };
}
