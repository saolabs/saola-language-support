const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  resolveModuleFile,
  parseJsImportLine,
  collectJsImports,
  findExportLocation,
} = require('./out/modulePath.js');

// 1. Self-contained tsconfig paths & relative module resolution
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sao-modnav-'));
try {
  fs.writeFileSync(path.join(root, 'tsconfig.json'), `{
    // comment support via ts.readConfigFile
    "compilerOptions": {
      "paths": {
        "@/*": ["./resources/saola/_app/*"],
        "@sao/*": ["./resources/saola/*"],
        "@app/*": ["./resources/saola/app/*"],
        "@exact": ["./resources/saola/exact.ts"]
      }
    }
  }`);

  const files = {
    view: path.join(root, 'resources/saola/app/views/modules/account/index.sao'),
    api: path.join(root, 'resources/saola/app/app/api.ts'),
    models: path.join(root, 'resources/saola/app/app/contracts/models.ts'),
    helperIndex: path.join(root, 'resources/saola/_app/utils/index.ts'),
    exact: path.join(root, 'resources/saola/exact.ts'),
    local: path.join(root, 'resources/saola/app/views/modules/account/local.ts'),
  };
  for (const p of Object.values(files)) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
  }
  fs.writeFileSync(files.view, '');
  fs.writeFileSync(
    files.api,
    [
      'export function apiRoot(): string { return ""; }',
      'export async function api(m: string): Promise<void> {}',
      'export const failure = (e: unknown) => String(e);',
    ].join('\n')
  );
  fs.writeFileSync(files.models, 'export type Row = Record<string, unknown>;\n');
  fs.writeFileSync(files.helperIndex, 'export default function helperMain() {}\n');
  fs.writeFileSync(files.exact, 'export const EXACT = 1;\n');
  fs.writeFileSync(files.local, 'export interface LocalCfg { ok: boolean }\n');

  assert.equal(resolveModuleFile('@app/app/api', files.view), files.api);
  assert.equal(resolveModuleFile('@sao/app/app/contracts/models', files.view), files.models);
  assert.equal(resolveModuleFile('@/utils', files.view), files.helperIndex);
  assert.equal(resolveModuleFile('@exact', files.view), files.exact);
  assert.equal(resolveModuleFile('./local', files.view), files.local);
  assert.equal(resolveModuleFile('../../../app/api', files.view), files.api);
  assert.equal(resolveModuleFile('@app/does-not-exist', files.view), undefined);

  // 2. Import parsing across bare, paren, script native, type-only, and alias forms
  const line1 = "@import { api, apiRoot, failure } from '@app/app/api'";
  const parsed1 = parseJsImportLine(line1);
  assert.ok(parsed1);
  assert.equal(parsed1.specifier, '@app/app/api');
  assert.equal(line1.slice(parsed1.start, parsed1.end), '@app/app/api');
  assert.deepEqual(
    parsed1.symbols.map(s => [s.local, s.exported, line1.slice(s.start, s.end)]),
    [
      ['api', 'api', 'api'],
      ['apiRoot', 'apiRoot', 'apiRoot'],
      ['failure', 'failure', 'failure'],
    ]
  );

  const line2 = "@import type { Row as DataRow } from '@sao/app/app/contracts/models'";
  const parsed2 = parseJsImportLine(line2);
  assert.ok(parsed2);
  assert.equal(line2.slice(parsed2.start, parsed2.end), '@sao/app/app/contracts/models');
  assert.ok(parsed2.symbols.some(s => s.local === 'DataRow' && s.exported === 'Row'));

  const line3 = "@import({ api } from '@app/app/api')";
  const parsed3 = parseJsImportLine(line3);
  assert.ok(parsed3);
  assert.equal(line3.slice(parsed3.start, parsed3.end), '@app/app/api');

  const line4 = "  import { api } from '@app/app/api';";
  const parsed4 = parseJsImportLine(line4);
  assert.ok(parsed4);
  assert.equal(line4.slice(parsed4.start, parsed4.end), '@app/app/api');

  // Legacy view import without `from` must NOT be treated as a JS module import
  assert.equal(parseJsImportLine("@import('web.card' as Card)"), undefined);
  assert.equal(parseJsImportLine("@use __component__ + 'nav' as Nav"), undefined);

  // Comment skipping in collectJsImports
  const doc = [
    '{{-- @import { fake } from "@app/app/api" --}}',
    line1,
    line2,
  ].join('\n');
  assert.equal(collectJsImports(doc).length, 2);

  // 3. Export location lookup
  assert.deepEqual(findExportLocation(files.api, 'apiRoot'), { line: 0, character: 16 });
  assert.deepEqual(findExportLocation(files.api, 'api'), { line: 1, character: 22 });
  assert.deepEqual(findExportLocation(files.api, 'failure'), { line: 2, character: 13 });
  assert.deepEqual(findExportLocation(files.models, 'Row'), { line: 0, character: 12 });
  assert.deepEqual(findExportLocation(files.helperIndex, 'default'), { line: 0, character: 7 });

  // 4. Smoke check real workspace lamson-rust imports if present
  const realView = path.join(__dirname, '../lamson-rust/resources/saola/app/views/modules/account/index.sao');
  if (fs.existsSync(realView)) {
    assert.ok(resolveModuleFile('@app/app/api', realView)?.endsWith('app/app/api.ts'));
    assert.ok(resolveModuleFile('@sao/app/app/contracts/models', realView)?.endsWith('contracts/models.ts'));
    assert.ok(resolveModuleFile('@app/app/helpers/viewBridge', realView)?.endsWith('helpers/viewBridge.ts'));
    assert.ok(resolveModuleFile('@app/app/services/AccountService', realView)?.endsWith('AccountService.ts'));
  }

  console.log('module navigation: tsconfig alias, @import parsing and export lookup checks passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
