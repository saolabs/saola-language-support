// =============================================
// Component resolution & @props parsing (pure — fs only, no vscode API)
// =============================================
// Mirrors how saola-kit / saola-compiler name views:
//   __base__ = '<context>.', __layout__ = '<context>.layouts.', … (saola-kit `system_prefixes`)
//   '<ns>.a.b' → <saoView>/<contexts[*].views[ns]>/a/b.sao   (sao.config.json)
//   '_views.a' → <saoView>/_views/a.sao
//   'lib::group::Name' / 'lib.group.Name' → manifest `<lib root>/saola-ui.json` (root from storage/saola/ui-libraries.json)

import * as fs from 'fs';
import * as path from 'path';
import { closeParen, expandBare, maskComments } from './setupCheck';
import { ViewImport, collectViewImports } from './viewPath';

export interface PropInfo {
  name: string;
  type?: string;
  default?: string;
  required: boolean;
  /** Allowed values (UI library spec `enum`). */
  values?: string[];
  /** Offset of the name in the component source; -1 when it only comes from a spec. */
  offset: number;
}

export interface ResolvedComponent {
  view: string;
  file?: string;
  props: PropInfo[];
  /** UI library component: the compiler checks attributes against its spec (`library_attrs`). */
  library?: { props: string[]; events: string[]; layout: string[] };
}

// ── @props parsing ────────────────────────────────────────────────────────

/** Splits at top-level `sep` characters, ignoring quotes, brackets and generic `<…>` in type positions. */
function splitTop(s: string, seps: string): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = [];
  let depth = 0, angles = 0, quote = '', start = 0, inValue = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === '\\') { i++; } else if (c === quote) { quote = ''; } continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if ('([{'.includes(c)) { depth++; continue; }
    if (')]}'.includes(c)) { depth--; continue; }
    if (depth) { continue; }
    if (c === '=' && s[i + 1] !== '>' && s[i + 1] !== '=' && !'=!<>'.includes(s[i - 1])) { inValue = true; continue; }
    if (!inValue && c === '<') { angles++; continue; }
    if (!inValue && c === '>' && angles > 0 && s[i - 1] !== '=') { angles--; continue; }
    if (angles) { continue; }
    if (seps.includes(c)) { out.push({ text: s.slice(start, i), at: start }); start = i + 1; inValue = false; }
  }
  out.push({ text: s.slice(start), at: start });
  return out.filter(p => p.text.trim() !== '');
}

/** Index of the first top-level `=` (not `=>`, `==`, `<=`…), or -1. */
function topEquals(s: string): number {
  let depth = 0, quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === '\\') { i++; } else if (c === quote) { quote = ''; } continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if ('([{'.includes(c)) { depth++; } else if (')]}'.includes(c)) { depth--; }
    else if (!depth && c === '=' && s[i + 1] !== '>' && s[i + 1] !== '=' && !'=!<>'.includes(s[i - 1])) { return i; }
  }
  return -1;
}

const NAME = /^\s*\$?([A-Za-z_]\w*)\s*(\?)?\s*(?::([\s\S]*))?$/;
const tidy = (s: string | undefined) => s?.replace(/\s+/g, ' ').trim() || undefined;

/** One `name?: Type = default` entry. `colonIsDefault` for the old `{a: 1}` object form. */
function entry(text: string, at: number, colonIsDefault: boolean): PropInfo | undefined {
  const eq = colonIsDefault ? -1 : topEquals(text);
  const head = eq >= 0 ? text.slice(0, eq) : text;
  const m = NAME.exec(head);
  if (!m) { return undefined; }
  const offset = at + text.indexOf(m[1]);
  if (colonIsDefault) { return { name: m[1], default: tidy(m[3]), required: false, offset }; }
  const def = eq >= 0 ? tidy(text.slice(eq + 1)) : undefined;
  return { name: m[1], type: tidy(m[3]), default: def, required: def === undefined && !m[2], offset };
}

/** Parses the inside of `@props(…)` / `@vars(…)`; `base` is its offset in the scanned text. */
function parseInner(inner: string, base: number): PropInfo[] {
  const lead = inner.length - inner.trimStart().length;
  const t = inner.trim();
  if (!t.startsWith('{')) {
    return splitTop(inner, ',').map(p => entry(p.text, base + p.at, false)).filter((p): p is PropInfo => !!p);
  }
  const objEnd = closeParen(t, 0);
  if (objEnd < 0) { return []; }
  const body = t.slice(1, objEnd - 1);
  const bodyBase = base + lead + 1;
  const parts = splitTop(body, ',');
  // `{a: 1}` (old object form) vs `{a = 1}: {a: number}` (TS binding pattern)
  const colonForm = parts.some(p => topEquals(p.text) < 0 && /^\s*\$?\w+\s*:/.test(p.text));
  // `@props { a: string }` (bare, no defaults) keeps its braces: a colon value that reads as a type is a type.
  const looksLikeType = (text: string) => /^\s*\$?\w+\s*\??\s*:\s*(string|number|boolean|any|unknown|object|[A-Z])/.test(text);
  const props = parts.map(p => entry(p.text, bodyBase + p.at, colonForm && !looksLikeType(p.text))).filter((p): p is PropInfo => !!p);
  const typeObj = t.slice(objEnd).match(/^\s*:\s*\{/);
  if (typeObj) {
    const open = objEnd + typeObj[0].length - 1;
    const close = closeParen(t, open);
    for (const p of splitTop(t.slice(open + 1, close - 1), ',;')) {
      const m = NAME.exec(p.text);
      const prop = m && props.find(x => x.name === m[1]);
      if (prop) {
        prop.type = tidy(m[3]);
        if (m[2]) { prop.required = false; }
      }
    }
    for (const p of props) { if (p.default !== undefined) { p.required = false; } }
  }
  return props;
}

/** `toOriginal` is only approximate where expandBare dropped `{`: look for the name itself near that spot. */
function originalOffset(source: string, name: string, approx: number): number {
  const re = new RegExp(`\\$?\\b${name}\\b`, 'g');
  re.lastIndex = Math.max(0, approx - 8);
  const m = re.exec(source);
  return m ? m.index + (m[0].startsWith('$') ? 1 : 0) : approx;
}

const blankKeepLines = (s: string) => s.replace(/[^\n]/g, ' ');

/**
 * Data a view takes: every `@props`/`@prop`/`@vars`/`@var`, with or without parentheses, view-level or (old views)
 * inside `<script setup>`. Offsets point into `source`.
 */
export function parseProps(source: string): PropInfo[] {
  const expanded = expandBare(source);
  const text = maskComments(expanded.text).replace(/<(template|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, blankKeepLines);
  const re = /@(?:props?|vars?)\s*\(/g;
  const out: PropInfo[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (/[\w$]/.test(text[m.index - 1] ?? '')) { continue; }
    const open = m.index + m[0].length - 1;
    const close = closeParen(text, open);
    if (close < 0) { break; }
    for (const p of parseInner(text.slice(open + 1, close - 1), open + 1)) {
      if (!out.some(o => o.name === p.name)) { out.push({ ...p, offset: originalOffset(source, p.name, expanded.toOriginal(p.offset)) }); }
    }
    re.lastIndex = close;
  }
  return out;
}

// ── Project / library lookup ──────────────────────────────────────────────

interface Project {
  root: string;
  saoView: string;
  /** context name → absolute views dir */
  contextDirs: Map<string, string>;
  /** view namespace (first segment of a view name) → absolute views dir */
  namespaceDirs: Map<string, string>;
}

interface Library {
  name: string;
  root: string;
  manifest: { components?: Record<string, any>; exports?: Record<string, string>; layoutProps?: string[] };
}

const readJson = (p: string): any => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return undefined; } };
const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function ancestors(file: string): string[] {
  const out: string[] = [];
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    out.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) { return out; }
    dir = parent;
  }
}

/** Nearest sao.config.json above `file` (the Saola project). */
export function findProject(file: string): Project | undefined {
  const root = ancestors(file).find(d => isFile(path.join(d, 'sao.config.json')));
  if (!root) { return undefined; }
  const config = readJson(path.join(root, 'sao.config.json')) ?? {};
  const saoView = path.join(root, config.paths?.saoView ?? 'resources/saola');
  const contextDirs = new Map<string, string>();
  const namespaceDirs = new Map<string, string>();
  for (const [ctx, c] of Object.entries<any>(config.contexts ?? {})) {
    const views = c?.views && typeof c.views === 'object' ? c.views as Record<string, string> : undefined;
    const fallback = ['theme', 'package'].includes(c?.mode) ? `${ctx}/themes/${c?.theme ?? 'default'}/views` : `${ctx}/views`;
    const own = views?.[ctx] ?? (views ? Object.values(views).find(v => typeof v === 'string') : undefined) ?? fallback;
    contextDirs.set(ctx, path.join(saoView, own));
    namespaceDirs.set(ctx, path.join(saoView, own));
    for (const [ns, dir] of Object.entries(views ?? {})) {
      if (typeof dir === 'string') { namespaceDirs.set(ns, path.join(saoView, dir)); }
    }
  }
  return { root, saoView, contextDirs, namespaceDirs };
}

function loadLibrary(name: string, root: string): Library | undefined {
  const manifest = readJson(path.join(root, `${name}.json`)) ?? readJson(path.join(root, 'saola-ui.json'));
  return manifest ? { name, root, manifest } : undefined;
}

/**
 * UI libraries visible from `file`: the project's storage/saola/ui-libraries.json first, then a library the file
 * lives in or one checked out beside an ancestor (`saola-ui/resources/saola-ui.json`).
 */
export function findLibraries(file: string, project?: Project): Map<string, Library> {
  const libs = new Map<string, Library>();
  if (project) {
    for (const [name, e] of Object.entries<any>(readJson(path.join(project.root, 'storage/saola/ui-libraries.json')) ?? {})) {
      const root = typeof e?.root === 'string' ? path.resolve(project.root, e.root) : undefined;
      const lib = root && loadLibrary(name, root);
      if (lib) { libs.set(name, lib); }
    }
  }
  for (const dir of ancestors(file)) {
    for (const manifestPath of [path.join(dir, 'saola-ui.json'), path.join(dir, 'resources/saola-ui.json'), path.join(dir, 'saola-ui/resources/saola-ui.json')]) {
      const m = isFile(manifestPath) ? readJson(manifestPath) : undefined;
      if (m?.library && !libs.has(m.library)) { libs.set(m.library, { name: m.library, root: path.dirname(manifestPath), manifest: m }); }
    }
  }
  return libs;
}

/** Context of a file: the context whose views dir contains it. */
function contextOf(project: Project, file: string): string | undefined {
  let best: string | undefined, bestLen = -1;
  for (const [ctx, dir] of project.contextDirs) {
    if (file.startsWith(dir + path.sep) && dir.length > bestLen) { best = ctx; bestLen = dir.length; }
  }
  if (best) { return best; }
  // No config entry: resources/saola/<ctx>/…
  const rel = path.relative(project.saoView, file);
  return rel && !rel.startsWith('..') ? rel.split(path.sep)[0] : undefined;
}

const ALIAS_SUFFIX: Record<string, string> = {
  __base__: '', __layout__: 'layouts.', __module__: 'modules.', __component__: 'components.',
  __partial__: 'partials.', __page__: 'pages.', __template__: 'templates.', __pagination__: 'pagination.',
};

/** Full dotted view name of an import (`web.components.card`), or the library path unchanged. */
export function viewNameOf(imp: Pick<ViewImport, 'aliasKey' | 'path'>, fromFile: string, project?: Project): string {
  if (!imp.aliasKey || imp.path.includes('::')) { return imp.path; }
  const ctx = project ? contextOf(project, fromFile) : undefined;
  const suffix = ALIAS_SUFFIX[imp.aliasKey] ?? '';
  return ctx ? `${ctx}.${suffix}${imp.path}` : `${suffix}${imp.path}`;
}

interface LibEntry { view: string; file?: string; spec?: string; layoutProps?: string[] }

function libraryEntry(lib: Library, key: string): LibEntry | undefined {
  const comps = lib.manifest.components ?? {};
  const full = lib.manifest.exports?.[key] ?? key;
  let e = comps[full];
  if (!e && key.includes('.')) {
    e = Object.values<any>(comps).find(c => c?.saoView === `${lib.name}.${key}`);
  }
  if (e?.saoView) {
    const sao = e.targets?.web?.sao;
    return {
      view: e.saoView,
      file: sao ? path.join(lib.root, sao) : undefined,
      spec: e.spec ? path.join(lib.root, e.spec) : undefined,
      layoutProps: lib.manifest.layoutProps ?? [],
    };
  }
  // Manifest without that entry: sao/<group>/<Name>.sao
  const segs = key.split(/::|\./);
  const file = path.join(lib.root, 'sao', ...segs) + '.sao';
  return isFile(file) ? { view: `${lib.name}.${segs.join('.')}`, file } : undefined;
}

/** Resolves a view name (`web.components.card`, `_views.x`, `saolaui::Button`, `saolaui.actions.Button`). */
export function resolveViewName(view: string, fromFile: string): LibEntry | undefined {
  const project = findProject(fromFile);
  const lib = view.includes('::') ? view.split('::')[0] : view.split('.')[0];
  const libs = (view.includes('::') || !project?.namespaceDirs.has(lib)) ? findLibraries(fromFile, project) : undefined;
  const library = libs?.get(lib);
  if (library) {
    return libraryEntry(library, view.slice(lib.length + (view.includes('::') ? 2 : 1)));
  }
  if (!project || view.includes('::')) { return undefined; }
  const [ns, ...rest] = view.split('.');
  const dir = ns === '_views' ? path.join(project.saoView, '_views') : project.namespaceDirs.get(ns);
  if (!dir || rest.length === 0) { return undefined; }
  const base = path.join(dir, ...rest);
  for (const candidate of [base + '.sao', path.join(base, 'index.sao')]) {
    if (isFile(candidate)) { return { view, file: candidate }; }
  }
  return { view };
}

const cache = new Map<string, { mtime: number; props: PropInfo[] }>();

function propsOfFile(file: string): PropInfo[] {
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch { return []; }
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) { return hit.props; }
  const props = parseProps(fs.readFileSync(file, 'utf8'));
  cache.set(file, { mtime, props });
  return props;
}

/** Merges UI-library spec data (enum values, defaults, props the .sao lacks) into the parsed props. */
function withSpec(props: PropInfo[], specFile: string | undefined): PropInfo[] {
  const spec = specFile ? readJson(specFile) : undefined;
  if (!spec?.props) { return props; }
  const out = props.map(p => ({ ...p }));
  for (const [name, s] of Object.entries<any>(spec.props)) {
    let p = out.find(x => x.name === name);
    if (!p) {
      p = { name, type: s.type, required: !('default' in s) && s.optional !== true && s.required !== false, offset: -1 };
      out.push(p);
    }
    if (Array.isArray(s.values)) { p.values = s.values.map(String); }
    if (p.default === undefined && 'default' in s) { p.default = JSON.stringify(s.default); p.required = false; }
  }
  return out;
}

/** Everything about one imported component: view name, file, props. */
export function resolveComponent(imp: Pick<ViewImport, 'aliasKey' | 'path'>, fromFile: string): ResolvedComponent | undefined {
  const view = viewNameOf(imp, fromFile, findProject(fromFile));
  const hit = resolveViewName(view, fromFile);
  if (!hit) { return undefined; }
  const props = hit.file ? propsOfFile(hit.file) : [];
  const spec = hit.spec ? readJson(hit.spec) : undefined;
  const library = spec?.props ? {
    props: Object.keys(spec.props),
    events: Object.keys(spec.events ?? {}),
    layout: spec.layoutProps === false ? [] : hit.layoutProps ?? [],
  } : undefined;
  // A library tag only takes its spec props (the .sao's own `sui*` plumbing is filled in by the compiler).
  const merged = withSpec(props, hit.spec);
  return { view: hit.view, file: hit.file, props: library ? merged.filter(p => library.props.includes(p.name)) : merged, library };
}

// ── Template helpers ──────────────────────────────────────────────────────

export const normalizeTag = (name: string) => name.replace(/[-_:]/g, '').toLowerCase();

export interface OpenTag {
  tag: string;
  tagOffset: number;
  /** Attribute names already written (without `:`/`@` prefixes). */
  attributes: string[];
}

/** The start tag `offset` sits inside (after its name), e.g. `<Card title="x" |`. */
export function openTagAt(text: string, offset: number): OpenTag | undefined {
  const lt = text.lastIndexOf('<', offset - 1);
  if (lt < 0 || offset - lt > 4000) { return undefined; }
  const m = /^<([A-Za-z][\w.:-]*)/.exec(text.slice(lt, offset));
  if (!m || lt + m[0].length > offset) { return undefined; }
  let quote = '', masked = '';
  for (let i = lt + m[0].length; i < offset; i++) {
    const c = text[i];
    if (quote) { if (c === quote) { quote = ''; } masked += ' '; continue; }
    if (c === '"' || c === "'") { quote = c; masked += ' '; continue; }
    if (c === '>') { return undefined; }
    masked += c;
  }
  if (lt + m[0].length === offset) { return undefined; } // still typing the tag name
  // Attributes after the cursor count too.
  for (let i = offset; i < text.length && i - offset < 4000; i++) {
    const c = text[i];
    if (quote) { if (c === quote) { quote = ''; } masked += ' '; continue; }
    if (c === '"' || c === "'") { quote = c; masked += ' '; continue; }
    if (c === '>') { break; }
    masked += c;
  }
  const attributes = [...masked.matchAll(/(?:^|\s)[:@#]?([A-Za-z_][\w-]*)/g)].map(a => a[1]);
  return { tag: m[1], tagOffset: lt + 1, attributes };
}

/** Finds the import a tag name refers to. */
export function importForTag(imports: ViewImport[], tag: string): ViewImport | undefined {
  const n = normalizeTag(tag);
  return imports.find(i => normalizeTag(i.name) === n);
}

/** Markdown for a component (hover). */
export function componentMarkdown(name: string, c: ResolvedComponent, relFile?: string): string {
  const lines = [`**<${name}>** — \`${c.view}\``];
  if (relFile) { lines.push('', `\`${relFile}\``); }
  if (c.props.length) {
    lines.push('', '| Tham số | Kiểu | Mặc định |', '|---|---|---|');
    for (const p of c.props) { lines.push(propRow(p)); }
  } else {
    lines.push('', '_Không khai báo tham số._');
  }
  return lines.join('\n');
}

const cell = (s: string) => s.replace(/\|/g, '\\|');

function propRow(p: PropInfo): string {
  const type = p.values?.length ? p.values.map(v => `'${v}'`).join(' \\| ') : cell(p.type ?? '');
  const def = p.default !== undefined ? `\`${cell(p.default)}\`` : (p.required ? '**bắt buộc**' : '');
  return `| \`${p.name}\` | ${type ? `\`${type}\`` : ''} | ${def} |`;
}

export function propMarkdown(tag: string, p: PropInfo): string {
  const type = p.values?.length ? p.values.map(v => `'${v}'`).join(' | ') : (p.type ?? 'any');
  const def = p.default !== undefined ? ` = ${p.default}` : '';
  return `\`\`\`ts\n(prop) ${tag}.${p.name}${p.required ? '' : '?'}: ${type}${def}\n\`\`\``;
}

// ── Template scan & checks ────────────────────────────────────────────────

export interface TagAttr {
  /** Name without its `:`/`@`/`#` sign. */
  name: string;
  sign: '' | ':' | '@' | '#';
  start: number;
  end: number;
  value?: string;
  valueStart?: number;
}

export interface TagUse { name: string; start: number; nameEnd: number; attrs: TagAttr[] }

/** Comments, `@verbatim`, `<script>`/`<style>` bodies blanked; offsets kept. */
function maskForTags(source: string): string {
  return maskComments(source)
    .replace(/<!--[\s\S]*?-->/g, blankKeepLines)
    .replace(/(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi, (_, a, _t, body, b) => a + blankKeepLines(body) + b);
}

/** Index past a quoted value starting at `pos` (closing quote counts only with brackets balanced, like the compiler). */
function quotedEnd(t: string, pos: number): number {
  const q = t[pos];
  let inner = '', depth = 0;
  for (let i = pos + 1; i < t.length; i++) {
    const c = t[i];
    if (inner) { if (c === inner && t[i - 1] !== '\\') { inner = ''; } }
    else if (c === q && depth <= 0) { return i + 1; }
    else if (c === '"' || c === "'") { inner = c; }
    else if ('[({'.includes(c)) { depth++; }
    else if (')]}'.includes(c)) { depth--; }
  }
  return t.length;
}

/** Start tags whose name is in `names` (normalized), with their attributes. */
export function scanTags(source: string, names: Set<string>): TagUse[] {
  const t = maskForTags(source);
  const out: TagUse[] = [];
  const re = /<([A-Za-z][\w.:-]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t)) !== null) {
    if (!names.has(normalizeTag(m[1]))) { continue; }
    const use: TagUse = { name: m[1], start: m.index + 1, nameEnd: m.index + 1 + m[1].length, attrs: [] };
    let i = use.nameEnd;
    while (i < t.length) {
      while (i < t.length && /\s/.test(t[i])) { i++; }
      if (i >= t.length || t[i] === '>' || (t[i] === '/' && t[i + 1] === '>')) { break; }
      const a = /^([:@#]?)([A-Za-z_$][\w$.:-]*)/.exec(t.slice(i, i + 200));
      if (!a) { i++; continue; }
      const attr: TagAttr = { name: a[2], sign: a[1] as TagAttr['sign'], start: i, end: i + a[0].length };
      i = attr.end;
      if (t[i] === '(') { i = closeParen(t, i); if (i < 0) { i = t.length; } }
      let j = i;
      while (t[j] === ' ' || t[j] === '\t') { j++; }
      if (t[j] === '=') {
        j++;
        while (t[j] === ' ' || t[j] === '\t') { j++; }
        if (t[j] === '"' || t[j] === "'") {
          const end = quotedEnd(t, j);
          attr.value = source.slice(j + 1, end - 1);
          attr.valueStart = j + 1;
          i = end;
        } else {
          const end = t.slice(j).search(/[\s>]/);
          i = end < 0 ? t.length : j + end;
          attr.value = source.slice(j, i);
          attr.valueStart = j;
        }
      }
      use.attrs.push(attr);
    }
    out.push(use);
    re.lastIndex = Math.max(i, re.lastIndex);
  }
  return out;
}

export interface UsageProblem { start: number; end: number; message: string; severity: 'error' | 'warning' }

/** Attributes a user component may get without declaring them. */
const PASSTHROUGH = new Set(['class', 'style', 'id', 'key', 'ref', 'slot']);

/**
 * Props on component tags checked against the component: unknown prop, invalid enum value, missing required prop.
 * UI library components follow the compiler's `library_attrs` (errors); user components only when they declare props
 * (warnings). Unresolved components are skipped.
 */
export function checkComponentUsages(source: string, fromFile: string): UsageProblem[] {
  const imports = collectViewImports(source);
  if (!imports.length) { return []; }
  const problems: UsageProblem[] = [];
  const resolved = new Map<string, ResolvedComponent | undefined>();
  for (const use of scanTags(source, new Set(imports.map(i => normalizeTag(i.name))))) {
    const imp = importForTag(imports, use.name)!;
    if (!resolved.has(imp.name)) { resolved.set(imp.name, resolveComponent(imp, fromFile)); }
    const c = resolved.get(imp.name);
    if (!c?.file) { continue; }
    const lib = c.library;
    if (!lib && !c.props.some(p => p.offset >= 0)) { continue; }
    const severity = lib ? 'error' : 'warning';
    const known = new Set(lib ? [...lib.props, ...lib.layout, 'class', 'style'] : [...c.props.map(p => p.name), ...PASSTHROUGH]);
    const seen = new Set<string>();
    for (const a of use.attrs) {
      if (a.sign === '#') { continue; }
      if (a.sign === '@') {
        const ev = a.name.split('.')[0];
        if (lib && ev !== 'on' && !lib.events.includes(ev)) {
          problems.push({ start: a.start, end: a.end, severity, message: `<${use.name}> không có sự kiện \`@${ev}\`${lib.events.length ? ` (có: ${lib.events.map(e => '@' + e).join(', ')})` : ''}` });
        }
        continue;
      }
      if (!lib && (a.name.startsWith('data-') || a.name.startsWith('aria-'))) { continue; }
      if (!known.has(a.name)) {
        const have = lib ? lib.props : c.props.map(p => p.name);
        problems.push({ start: a.start, end: a.end, severity, message: `<${use.name}> không có prop \`${a.name}\` (có: ${have.join(', ')}${lib?.layout.length ? ', prop bố cục' : ''})` });
        continue;
      }
      seen.add(a.name);
      const p = c.props.find(x => x.name === a.name);
      if (lib && p?.values?.length && a.sign === '' && a.value !== undefined && !a.value.includes('{{') && !p.values.includes(a.value)) {
        problems.push({ start: a.valueStart!, end: a.valueStart! + a.value.length, severity, message: `\`${a.name}="${a.value}"\` không hợp lệ (nhận: ${p.values.join(', ')})` });
      }
    }
    const required = c.props.filter(p => p.required && !seen.has(p.name) && (!lib || lib.props.includes(p.name)));
    if (required.length) {
      problems.push({ start: use.start, end: use.nameEnd, severity, message: `<${use.name}> thiếu prop bắt buộc ${required.map(p => '`' + p.name + '`').join(', ')}` });
    }
  }
  return problems;
}

// ── Components not imported yet ───────────────────────────────────────────

export interface ImportCandidate { label: string; view: string; file: string; edit: { line: number; replace: boolean; text: string } }

function walkSao(dir: string, out: string[], limit = 4000): string[] {
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (out.length >= limit) { break; }
    const p = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) { walkSao(p, out, limit); }
    else if (e.isFile() && e.name.endsWith('.sao')) { out.push(p); }
  }
  return out;
}

/** Line after the last top-level `@use`/`@import`, else after `@viewtype`, else the first line. */
function importLine(lines: string[]): number {
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*<(template|script|style|blade)\b/i.test(lines[i])) { break; }
    if (/^@(use|import|viewtype)\b/.test(lines[i])) { at = i; }
  }
  return at + 1;
}

/** Ways to `@use` a PascalCase tag that this file does not import: UI libraries first, then views of its own context. */
export function importCandidates(source: string, tag: string, fromFile: string): ImportCandidate[] {
  const lines = source.split('\n');
  const insertAt = importLine(lines);
  const out: ImportCandidate[] = [];
  const project = findProject(fromFile);
  for (const lib of findLibraries(fromFile, project).values()) {
    const root = lib.manifest.exports?.[tag];
    const key = root ?? Object.keys(lib.manifest.components ?? {}).find(k => k.split('::').pop() === tag);
    const entry = key ? libraryEntry(lib, key) : undefined;
    if (!entry?.file || path.resolve(entry.file) === path.resolve(fromFile)) { continue; }
    if (root) {
      const merge = lines.findIndex(l => new RegExp(`^@use[ \\t]+${lib.name}::\\{[^}]*\\}\\s*$`).test(l));
      out.push({
        label: `@use ${lib.name}::{ ${tag} }`, view: entry.view, file: entry.file,
        edit: merge >= 0
          ? { line: merge, replace: true, text: lines[merge].replace(/\s*\}\s*$/, `, ${tag} }`) }
          : { line: insertAt, replace: false, text: `@use ${lib.name}::{ ${tag} }` },
      });
    } else {
      const text = `@use ${lib.name}::${key!}`;
      out.push({ label: text, view: entry.view, file: entry.file, edit: { line: insertAt, replace: false, text } });
    }
  }
  const ctx = project && contextOf(project, fromFile);
  const dir = ctx && project!.contextDirs.get(ctx);
  if (dir) {
    for (const f of walkSao(dir, [])) {
      if (normalizeTag(path.basename(f, '.sao')) !== normalizeTag(tag) || f === fromFile) { continue; }
      const rel = path.relative(dir, f).replace(/\.sao$/, '').split(path.sep).join('.');
      const text = rel.startsWith('components.')
        ? `@use __component__ + '${rel.slice('components.'.length)}' as ${tag}`
        : `@use __base__ + '${rel}' as ${tag}`;
      out.push({ label: text, view: `${ctx}.${rel}`, file: f, edit: { line: insertAt, replace: false, text } });
    }
  }
  return out;
}

/** PascalCase start tags with no `@use`/`@import` behind them. */
export function unimportedTags(source: string): Array<{ name: string; start: number; end: number }> {
  const imported = new Set(collectViewImports(source).map(i => normalizeTag(i.name)));
  const t = maskForTags(source).replace(/@(?:import|use)\b[^\n]*/g, blankKeepLines);
  const out: Array<{ name: string; start: number; end: number }> = [];
  for (const m of t.matchAll(/<([A-Z][A-Za-z0-9]*)(?=[\s/>])/g)) {
    if (!imported.has(normalizeTag(m[1]))) { out.push({ name: m[1], start: m.index! + 1, end: m.index! + 1 + m[1].length }); }
  }
  return out;
}
