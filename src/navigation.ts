import * as vscode from 'vscode';
import { ALIAS_DIRS, collectViewImports, splitViewPath, pickBestCandidate, ViewImport } from './viewPath';
import { importForTag, openTagAt, resolveComponent } from './components';
import {
  collectJsImports,
  findExportLocation,
  parseJsImportLine,
  resolveModuleFile,
} from './modulePath';

// =============================================
// Go to Definition for .sao view paths
// =============================================
// Resolves @extends/@include/@import targets and <component> tags to the
// matching .sao file. The real path mapping lives in the PHP ViewPathResolver
// (config-driven), so we match by trailing path segments instead of trying to
// mirror that config here.

const VIEW_DIRECTIVE = /@(extends|include|includeIf|includeWhen|includeUnless|includeFirst|importView|import|use|each|component)\b/;

/** The quoted string literal containing `character`, if any. */
function _stringAt(line: string, character: number): { value: string; start: number; end: number } | undefined {
  const re = /'([^']*)'|"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (character > m.index && character < m.index + m[0].length) {
      return { value: m[1] ?? m[2], start: m.index + 1, end: m.index + m[0].length - 1 };
    }
  }
  return undefined;
}

/** The `__alias__` of a `__alias__ +` prefix sitting before the string. */
function _aliasKey(line: string, before: number): string {
  return line.substring(0, before).match(/(__\w+__)\s*\+\s*$/)?.[1] ?? '';
}

/**
 * Finds the .sao file for a dotted/slashed view path.
 * Candidates are ranked by how many trailing path segments they share with
 * the requested path, so 'web.modules.demo.card' still finds
 * resources/saola/web/views/modules/demo/card.sao.
 */
async function _findView(viewPath: string, aliasDir: string, aliasKey = '', fromFile = ''): Promise<vscode.Uri | undefined> {
  if (fromFile) {
    const file = resolveComponent({ aliasKey, path: viewPath }, fromFile)?.file;
    if (file) { return vscode.Uri.file(file); }
  }
  if (viewPath.includes('::')) { return undefined; }
  const { dirs, name } = splitViewPath(viewPath);
  if (!name) { return undefined; }

  const files = await vscode.workspace.findFiles(`**/${name}.sao`, '**/node_modules/**', 50);
  if (files.length === 0) { return undefined; }
  if (files.length === 1) { return files[0]; }

  const best = pickBestCandidate(files.map(f => f.path), dirs, aliasDir);
  return files.find(f => f.path === best) ?? files[0];
}

/** Normalizes tag/export names for case-insensitive and kebab/pascal agnostic matching */
function _normalizeTag(name: string): string {
  return name.replace(/[-_:]/g, '').toLowerCase();
}

/** Tag name under the cursor, e.g. `<post-list :x="y">` → `post-list`, `<UserItem>` → `UserItem`. */
function _tagAt(line: string, character: number): string | undefined {
  const re = /<\/?([A-Za-z_:][\w:.-]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const start = m.index + m[0].length - m[1].length;
    if (character >= start && character <= start + m[1].length) { return m[1]; }
  }
  return undefined;
}

/** Resolves a component tag through the file's @use / @import lines. */
function _importForTag(text: string, tag: string): ViewImport | undefined {
  const normalizedTag = _normalizeTag(tag);
  return collectViewImports(text).find(item => _normalizeTag(item.name) === normalizedTag);
}

/** Attribute name under the cursor on a component's start tag, with the component and the matching prop. */
export function componentAttributeAt(document: vscode.TextDocument, position: vscode.Position, imports: ViewImport[] = collectViewImports(document.getText())) {
  const range = document.getWordRangeAtPosition(position, /[A-Za-z_][\w-]*/);
  if (!range) { return undefined; }
  const before = document.lineAt(range.start.line).text.charAt(range.start.character - 1);
  if (!/[\s:]/.test(before)) { return undefined; }
  const tag = openTagAt(document.getText(), document.offsetAt(range.start));
  const imp = tag && importForTag(imports, tag.tag);
  const component = imp && resolveComponent(imp, document.uri.fsPath);
  if (!component || !tag) { return undefined; }
  const name = document.getText(range);
  return { tag: tag.tag, range, component, prop: component.props.find(p => p.name === name) };
}

export class SaoDefinitionProvider implements vscode.DefinitionProvider {
  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.Definition | vscode.DefinitionLink[] | undefined> {
    const line = document.lineAt(position.line).text;

    // 1. Cursor inside a JS/TS module specifier on @import ... from '...' or import ... from '...'
    const jsImport = parseJsImportLine(line);
    if (jsImport && position.character >= jsImport.start && position.character <= jsImport.end) {
      const targetFile = resolveModuleFile(jsImport.specifier, document.uri.fsPath);
      if (targetFile) {
        const originSelectionRange = new vscode.Range(
          position.line,
          jsImport.start,
          position.line,
          jsImport.end
        );
        return [{
          originSelectionRange,
          targetUri: vscode.Uri.file(targetFile),
          targetRange: new vscode.Range(0, 0, 0, 0),
        }];
      }
    }

    // 2. Cursor inside a quoted path of a view directive
    const literal = _stringAt(line, position.character);
    if (literal && VIEW_DIRECTIVE.test(line)) {
      const key = _aliasKey(line, literal.start - 1);
      const target = await _findView(literal.value, ALIAS_DIRS[key] ?? '', key, document.uri.fsPath);
      if (target) {
        return [{
          originSelectionRange: new vscode.Range(position.line, literal.start, position.line, literal.end),
          targetUri: target,
          targetRange: new vscode.Range(0, 0, 0, 0),
        }];
      }
      return undefined;
    }

    // 2b. Cursor on a name in a view/library import line (`as ProjectCard`, `saolaui::{ Stack }`)
    const text = document.getText();
    const offset = document.offsetAt(position);
    const imports = collectViewImports(text);
    const onImport = imports.find(i =>
      (offset >= i.nameOffset && offset <= i.nameOffset + i.name.length) ||
      (offset >= i.pathOffset && offset <= i.pathOffset + i.pathLength));
    if (onImport) {
      const target = await _findView(onImport.path, onImport.alias, onImport.aliasKey, document.uri.fsPath);
      if (!target) { return undefined; }
      const start = offset >= onImport.nameOffset && offset <= onImport.nameOffset + onImport.name.length ? onImport.nameOffset : onImport.pathOffset;
      const len = start === onImport.nameOffset ? onImport.name.length : onImport.pathLength;
      return [{
        originSelectionRange: new vscode.Range(document.positionAt(start), document.positionAt(start + len)),
        targetUri: target,
        targetRange: new vscode.Range(0, 0, 0, 0),
      }];
    }

    // 2c. Attribute of a component tag → its @props declaration
    const attr = componentAttributeAt(document, position, imports);
    if (attr?.prop && attr.component.file && attr.prop.offset >= 0) {
      const targetDoc = await vscode.workspace.openTextDocument(attr.component.file);
      const at = targetDoc.positionAt(attr.prop.offset);
      return [{
        originSelectionRange: attr.range,
        targetUri: targetDoc.uri,
        targetRange: new vscode.Range(at, at.translate(0, attr.prop.name.length)),
      }];
    }

    // 3. Cursor on a symbol name declared on an import line or referenced in the file
    const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_$][\w$]*/);
    if (wordRange) {
      const word = document.getText(wordRange);
      const imports = collectJsImports(document.getText());
      // Exact hit on the import line first (prefer matching exported symbol if aliased)
      const onSameLine = imports.find(imp => imp.lineIndex === position.line);
      if (onSameLine) {
        const sym = onSameLine.symbols.find(
          s => position.character >= s.start && position.character <= s.end
        );
        if (sym) {
          const targetFile = resolveModuleFile(onSameLine.specifier, document.uri.fsPath);
          if (targetFile) {
            const loc = findExportLocation(targetFile, sym.exported);
            const targetPos = new vscode.Position(loc.line, loc.character);
            return [{
              originSelectionRange: new vscode.Range(position.line, sym.start, position.line, sym.end),
              targetUri: vscode.Uri.file(targetFile),
              targetRange: new vscode.Range(targetPos, targetPos),
            }];
          }
        }
      }

      // Reference in <script setup> or template -> jump to exported definition in module
      for (const imp of imports) {
        const sym = imp.symbols.find(s => s.local === word);
        if (!sym) { continue; }
        const targetFile = resolveModuleFile(imp.specifier, document.uri.fsPath);
        if (!targetFile) { continue; }
        const loc = findExportLocation(targetFile, sym.exported);
        return new vscode.Location(vscode.Uri.file(targetFile), new vscode.Position(loc.line, loc.character));
      }
    }

    // 4. Cursor on a component tag → follow its @use / @import
    const tag = _tagAt(line, position.character);
    if (tag) {
      const imported = _importForTag(text, tag);
      if (imported) {
        const target = await _findView(imported.path, imported.alias, imported.aliasKey, document.uri.fsPath);
        if (target) { return new vscode.Location(target, new vscode.Position(0, 0)); }
      }
    }

    return undefined;
  }
}

export class SaoDocumentLinkProvider implements vscode.DocumentLinkProvider {
  provideDocumentLinks(document: vscode.TextDocument): vscode.DocumentLink[] {
    const links: vscode.DocumentLink[] = [];
    for (const imp of collectJsImports(document.getText())) {
      const targetFile = resolveModuleFile(imp.specifier, document.uri.fsPath);
      if (!targetFile) { continue; }
      const range = new vscode.Range(imp.lineIndex, imp.start, imp.lineIndex, imp.end);
      const link = new vscode.DocumentLink(range, vscode.Uri.file(targetFile));
      link.tooltip = vscode.workspace.asRelativePath(targetFile, false);
      links.push(link);
    }
    return links;
  }
}
