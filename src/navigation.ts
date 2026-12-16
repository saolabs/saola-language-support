import * as vscode from 'vscode';
import { ALIAS_DIRS, collectViewImports, splitViewPath, pickBestCandidate } from './viewPath';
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

/** Directory hint from a `__alias__ +` prefix sitting before the string. */
function _aliasHint(line: string, before: number): string {
  const m = line.substring(0, before).match(/(__\w+__)\s*\+\s*$/);
  return m ? (ALIAS_DIRS[m[1]] ?? '') : '';
}

/**
 * Finds the .sao file for a dotted/slashed view path.
 * Candidates are ranked by how many trailing path segments they share with
 * the requested path, so 'web.modules.demo.card' still finds
 * resources/saola/web/views/modules/demo/card.sao.
 */
async function _findView(viewPath: string, aliasDir: string): Promise<vscode.Uri | undefined> {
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
function _importForTag(text: string, tag: string): { path: string; alias: string } | undefined {
  const normalizedTag = _normalizeTag(tag);
  for (const item of collectViewImports(text)) {
    if (_normalizeTag(item.name) === normalizedTag) {
      return { path: item.path, alias: item.alias };
    }
  }
  return undefined;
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
      const target = await _findView(literal.value, _aliasHint(line, literal.start - 1));
      if (target) {
        return [{
          originSelectionRange: new vscode.Range(position.line, literal.start, position.line, literal.end),
          targetUri: target,
          targetRange: new vscode.Range(0, 0, 0, 0),
        }];
      }
      return undefined;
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
      const imported = _importForTag(document.getText(), tag);
      if (imported) {
        const target = await _findView(imported.path, imported.alias);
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
