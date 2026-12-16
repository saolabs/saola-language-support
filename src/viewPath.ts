// =============================================
// View path resolution (pure — no vscode API)
// =============================================
// The real mapping from a dotted view name to a file lives in the PHP
// ViewPathResolver and is config-driven, so we rank candidate files by how
// many trailing path segments they share with the requested view instead.

/** `__alias__ + 'name'` → directory hint used to break ties. */
export const ALIAS_DIRS: Record<string, string> = {
  __layout__: 'layouts',
  __template__: 'templates',
  __component__: 'components',
  __module__: 'modules',
  __page__: 'pages',
  __partial__: 'partials',
  __pagination__: 'pagination',
  __base__: '',
};

/** `web.modules.demo.card` → { dirs: ['web','modules','demo'], name: 'card' } */
export function splitViewPath(viewPath: string): { dirs: string[]; name: string } {
  const segments = viewPath.split(/[./\\]/).filter(Boolean);
  return { dirs: segments.slice(0, -1), name: segments[segments.length - 1] ?? '' };
}

/**
 * Picks the candidate file whose directory chain best matches `dirs`.
 * Scores the trailing segment run first, then adds a smaller bonus for the
 * remaining segments found anywhere in the path (the view root prefix, e.g.
 * `web`, is usually separated from the rest by a `views` directory) and for
 * the alias directory.
 */
export function pickBestCandidate(paths: string[], dirs: string[], aliasDir: string): string | undefined {
  let best: string | undefined;
  let bestScore = -1;
  for (const path of paths) {
    const candidateDirs = path.split(/[/\\]/).slice(0, -1);
    let run = 0;
    for (let i = 1; i <= dirs.length && i <= candidateDirs.length; i++) {
      if (candidateDirs[candidateDirs.length - i] !== dirs[dirs.length - i]) { break; }
      run++;
    }
    let score = run;
    for (const dir of dirs.slice(0, dirs.length - run)) {
      if (candidateDirs.includes(dir)) { score += 0.25; }
    }
  if (aliasDir && candidateDirs.includes(aliasDir)) { score += 0.5; }
    if (score > bestScore) { bestScore = score; best = path; }
  }
  return best;
}

export interface ViewImport {
  /** Directory hint (`components`, `layouts`…) of the `__alias__` prefix; '' when none. */
  alias: string;
  /** Dotted view path as written (`components.card`), or `lib::group::Name` for a UI library import. */
  path: string;
  /** Tag name the view is used under. */
  name: string;
  /** The raw `__alias__` (or ''). */
  aliasKey: string;
  /** Offsets in `text` of the local name and of the path as written. */
  nameOffset: number;
  pathOffset: number;
  pathLength: number;
}

/**
 * Collects child view imports from `@use`, `@import`, and `@importView`
 * (both parenthesized and bare forms), excluding PHP `@use('App\\...')`
 * and JS `@import(... from '...')`; plus UI library imports
 * `@use saolaui::{ A, B }`, `@use saolaui::layout::{ Stack }`, `@use saolaui::foundation::Icon`.
 */
export function collectViewImports(text: string): ViewImport[] {
  const re = /^[ \t]*@(use|importView|import)\s*(?:\(\s*(?:(__\w+__)\s*\+\s*)?(['"])([^'"]+)['"]\s*(?:as\s+([\w:.-]+))?\s*\)|(?:(__\w+__)\s*\+\s*)?(['"])([^'"]+)['"]\s*(?:as\s+([\w:.-]+))?[ \t]*;?[ \t]*(?=$|\r?\n))/gm;
  const results: ViewImport[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const directive = m[1];
    const aliasKey = m[2] ?? m[6] ?? '';
    const viewPath = m[4] ?? m[8];
    const asName = m[5] ?? m[9];
    if (directive === 'use' && viewPath.includes('\\') && !asName) { continue; }
    const name = asName ?? viewPath.split(/[./]/).pop()!;
    const quote = m[3] ?? m[7];
    const pathOffset = m.index + m[0].indexOf(quote + viewPath) + 1;
    const nameOffset = asName ? m.index + m[0].lastIndexOf(asName) : pathOffset + viewPath.length - name.length;
    results.push({ alias: ALIAS_DIRS[aliasKey] ?? '', path: viewPath, name, aliasKey, nameOffset, pathOffset, pathLength: viewPath.length });
  }
  const lib = /^[ \t]*@use[ \t(]+([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)::(?:\{([^}]*)\}|([A-Za-z_]\w*))/gm;
  while ((m = lib.exec(text)) !== null) {
    const prefix = m[1];
    const listAt = m.index + m[0].length - (m[2] !== undefined ? m[2].length + 1 : m[3].length);
    const items = m[2] !== undefined ? m[2] : m[3];
    const word = /[A-Za-z_]\w*/g;
    let w: RegExpExecArray | null;
    while ((w = word.exec(items)) !== null) {
      const at = listAt + w.index;
      results.push({ alias: '', path: `${prefix}::${w[0]}`, name: w[0], aliasKey: '', nameOffset: at, pathOffset: at, pathLength: w[0].length });
    }
  }
  return results;
}
