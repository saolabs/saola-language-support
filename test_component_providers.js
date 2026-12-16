// Runs the bundled dist/extension.js against a small vscode stand-in and asks its hover / definition / completion
// providers about real components in saola-example and lamson-rust (skipped when those projects are absent).
// node test_component_providers.js  (run `npm run build` first)
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');

class Position {
  constructor(line, character) { this.line = line; this.character = character; }
  translate(dl = 0, dc = 0) { return new Position(this.line + dl, this.character + dc); }
}
class Range { constructor(a, b, c, d) { if (a instanceof Position) { this.start = a; this.end = b; } else { this.start = new Position(a, b); this.end = new Position(c, d); } } }
const uri = p => ({ fsPath: p, path: p, scheme: 'file', toString: () => 'file://' + p });

function doc(file) {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split('\n');
  const offsetAt = p => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  const positionAt = o => { let line = 0; while (line < lines.length - 1 && o > lines[line].length) { o -= lines[line].length + 1; line++; } return new Position(line, o); };
  return {
    uri: uri(file), languageId: 'sao', lineCount: lines.length,
    getText: r => r ? text.slice(offsetAt(r.start), offsetAt(r.end)) : text,
    lineAt: l => ({ text: lines[typeof l === 'number' ? l : l.line] }),
    offsetAt, positionAt,
    getWordRangeAtPosition(p, re = /\w+/) {
      const g = new RegExp(re.source, 'g');
      let m;
      while ((m = g.exec(lines[p.line])) !== null) {
        if (p.character >= m.index && p.character <= m.index + m[0].length) { return new Range(p.line, m.index, p.line, m.index + m[0].length); }
        if (!m[0]) { g.lastIndex++; }
      }
      return undefined;
    },
  };
}

const providers = { hover: [], definition: [], completion: [] };
const noop = () => ({ dispose() {} });
const stub = new Proxy(function () {}, { get: (_, k) => k === Symbol.toPrimitive ? () => '' : stub, apply: () => ({ dispose() {} }) });
const events = { onDidChangeActiveTextEditor: noop, onDidOpenTextDocument: noop, onDidChangeTextDocument: noop, onDidCloseTextDocument: noop, onDidChangeConfiguration: noop };
const vscode = new Proxy({
  window: { ...events, activeTextEditor: undefined, showInformationMessage() {}, showErrorMessage() {} },
  commands: { registerCommand: noop, executeCommand: async () => {} },
  ConfigurationTarget: { Global: 1 },
  CodeActionKind: { QuickFix: 'quickfix' }, DiagnosticSeverity: { Error: 0, Warning: 1 },
  Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
  CodeAction: class { constructor(title, kind) { this.title = title; this.kind = kind; } },
  WorkspaceEdit: class { constructor() { this.edits = []; } insert(u, p, t) { this.edits.push(t); } replace(u, r, t) { this.edits.push(t); } },
  Position, Range, Uri: { file: uri, parse: uri },
  Location: class { constructor(u, p) { this.uri = u; this.range = p; } },
  Hover: class { constructor(c, r) { this.contents = [c]; this.range = r; } },
  MarkdownString: class { constructor(v = '') { this.value = v; } appendMarkdown(v) { this.value += v; return this; } appendCodeblock(v) { this.value += v; return this; } },
  CompletionList: class { constructor(items = [], inc) { this.items = items; this.isIncomplete = inc; } },
  CompletionItem: class { constructor(label, kind) { this.label = label; this.kind = kind; } },
  SnippetString: class { constructor(value) { this.value = value; } },
  CompletionItemKind: new Proxy({}, { get: (_, k) => k }),
  workspace: new Proxy({ ...events, getConfiguration: () => ({ get: () => undefined, update() {} }), asRelativePath: p => path.relative(path.resolve(__dirname, '..'), p), textDocuments: [], openTextDocument: async f => doc(f), findFiles: async () => [] }, { get: (t, k) => k in t ? t[k] : noop }),
  languages: new Proxy({
    createDiagnosticCollection: () => ({ set() {}, delete() {}, dispose() {} }),
    registerDocumentFormattingEditProvider: noop, registerDocumentRangeFormattingEditProvider: noop, registerOnTypeFormattingEditProvider: noop,
    registerDocumentLinkProvider: noop, setLanguageConfiguration: noop,
    registerHoverProvider: (l, p) => { if (l === 'sao') { providers.hover.push(p); } return { dispose() {} }; },
    registerDefinitionProvider: (l, p) => { if (l === 'sao') { providers.definition.push(p); } return { dispose() {} }; },
    registerCompletionItemProvider: (l, p) => { if (l === 'sao') { providers.completion.push(p); } return { dispose() {} }; },
  }, { get: (t, k) => k in t ? t[k] : (k === 'createDiagnosticCollection' ? () => ({ set() {}, delete() {}, dispose() {} }) : noop) }),
}, { get: (t, k) => k in t ? t[k] : stub });

const origLoad = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? vscode : origLoad.call(this, request, ...rest); };
const log = console.log; console.log = () => {};
require('./dist/extension.js').activate({ subscriptions: [], extensionPath: __dirname, extensionUri: uri(__dirname), globalState: { get() {}, update() {} } });
console.log = log;

const eco = path.resolve(__dirname, '..');
const at = (d, needle, delta = 1) => { const o = d.getText().indexOf(needle); assert.ok(o >= 0, needle); return d.positionAt(o + delta); };
const hover = async (d, p) => { for (const h of providers.hover) { const r = await h.provideHover(d, p); if (r) { return r.contents[0].value; } } };
const define = async (d, p) => { for (const h of providers.definition) { const r = await h.provideDefinition(d, p); if (r) { const x = Array.isArray(r) ? r[0] : r; return { file: (x.targetUri ?? x.uri).fsPath, line: (x.targetRange ?? x.range).start?.line ?? x.range?.line }; } } };
const complete = async (d, p) => (await Promise.all(providers.completion.map(c => c.provideCompletionItems(d, p, {}, { triggerCharacter: ' ' })))).flatMap(r => r?.items ?? r ?? []).filter(Boolean).map(i => typeof i.label === 'string' ? i.label : i.label.label);

(async () => {
  let ran = 0;
  // lamson-rust: @use __component__ + 'agents-topbar' as AgentsTopbar (old @vars component)
  const edit = path.join(eco, 'lamson-rust/resources/saola/app/views/modules/agents/edit.sao');
  if (fs.existsSync(edit)) {
    const d = doc(edit);
    const topbar = path.join(eco, 'lamson-rust/resources/saola/app/views/components/agents-topbar.sao');
    const h = await hover(d, at(d, '<AgentsTopbar'));
    assert.match(h, /app\.components\.agents-topbar/);
    assert.match(h, /\| `title` \| `string` \| `'Trợ lý'` \|/);
    assert.equal((await define(d, at(d, 'as AgentsTopbar', 4))).file, topbar);
    assert.equal((await define(d, at(d, "'agents-topbar'"))).file, topbar);
    assert.equal((await define(d, at(d, '<AgentsTopbar'))).file, topbar);
    const prop = await define(d, at(d, 'backLabel="'));
    assert.equal(prop.file, topbar);
    assert.match(fs.readFileSync(topbar, 'utf8').split('\n')[prop.line], /backLabel/);
    assert.match(await hover(d, at(d, 'backLabel="')), /\(prop\) AgentsTopbar\.backLabel\?: string = 'Quay lại'/);
    // completion right after the tag name, before existing attributes are re-typed
    const tagEnd = at(d, '<AgentsTopbar tab="mine"', '<AgentsTopbar '.length);
    const names = await complete(d, tagEnd);
    assert.ok(names.includes('mobileNav') && names.includes('vendorUsername'), names.join(','));
    assert.ok(!names.includes('tab'), 'already written props are left out');
    ran++;
  }
  // saola-example: @use saolaui::{ …, IconButton, … } → saola-ui (via storage/saola/ui-libraries.json)
  const lamson = path.join(eco, 'saola-example/resources/saola/web/themes/default/views/modules/lamson/index.sao');
  if (fs.existsSync(lamson)) {
    const d = doc(lamson);
    const iconButton = fs.realpathSync(path.join(eco, 'saola-ui/resources/sao/actions/IconButton.sao'));
    const h = await hover(d, at(d, '<IconButton'));
    assert.match(h, /saolaui\.actions\.IconButton/);
    assert.match(h, /\| `variant` \| `'standard' \\\| 'filled' \\\| 'tonal' \\\| 'outlined'` \| `'standard'` \|/);
    assert.match(h, /\| `icon` \| `string` \| \*\*bắt buộc\*\* \|/);
    assert.equal(fs.realpathSync((await define(d, at(d, 'IconButton,'))).file), iconButton);
    assert.equal(fs.realpathSync((await define(d, at(d, '<IconButton'))).file), iconButton);
    assert.match(await hover(d, at(d, 'IconButton,')), /saolaui\.actions\.IconButton/);
    assert.equal(fs.realpathSync((await define(d, at(d, 'layout::{ Stack', 11))).file), fs.realpathSync(path.join(eco, 'saola-ui/resources/sao/layout/Stack.sao')));
    const names = await complete(d, at(d, '<IconButton #slot="leading" ', '<IconButton '.length));
    assert.ok(names.includes('variant') && names.includes('disabled'), names.join(','));
    assert.ok(!names.includes(':alt') && !names.includes(':href'), 'no generic HTML bindings on a component tag');
    assert.ok(names.includes(':class') && names.includes(':key'), 'Saola bindings stay');
    assert.ok(!names.includes('suiClass') && names.includes('margin'), 'spec props + layout props, not the internal sui* ones');
    assert.doesNotMatch(h, /suiClass/);
    // enum values inside variant="…" (cursor after `variant="`)
    const values = await complete(d, at(d, '<Button variant="tonal"', '<Button variant="'.length));
    assert.deepEqual(values.slice(0, 4), ['filled', 'tonal', 'outlined', 'text']);
    ran++;
  }
  console.log(`component providers: hover, definition, completion on real projects passed (${ran}/2 projects)`);
})().catch(e => { console.error(e); process.exit(1); });
