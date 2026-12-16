// Self-check for component resolution & @props parsing: node test_components.js  (run `npm run compile` first)
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseProps, resolveComponent, resolveViewName, openTagAt, importForTag, componentMarkdown } = require('./out/components');
const { collectViewImports } = require('./out/viewPath');

const pick = props => props.map(({ name, type, default: d, required }) => ({ name, type, default: d, required }));

// ── @props parsing: every written form ──
const typed = `@viewtype('component')
@use saolaui::foundation::Icon
@props(
    icon: string,
    variant: string = 'standard',
    items: Record<string, number> = {},
    onPick?: (id: string) => void,
    label: 'a' | 'b' = 'a'
)
<template><div>{{ icon }}</div></template>`;
assert.deepStrictEqual(pick(parseProps(typed)), [
  { name: 'icon', type: 'string', default: undefined, required: true },
  { name: 'variant', type: 'string', default: "'standard'", required: false },
  { name: 'items', type: 'Record<string, number>', default: '{}', required: false },
  { name: 'onPick', type: '(id: string) => void', default: undefined, required: false },
  { name: 'label', type: "'a' | 'b'", default: "'a'", required: false },
]);
// offset points at the name in the original source
const p0 = parseProps(typed)[1];
assert.strictEqual(typed.slice(p0.offset, p0.offset + 7), 'variant');

// bare braces (lamson-rust style), @var lines, comments skipped
const bare = `@import type { Row } from '@sao/app/models'
{{-- @props(ghost: string) --}}
@vars {
    mobileNav: boolean = false,
    user: Row | null = null,
    title: string = 'Trợ lý'
}
@var features: Row[] = [
    {id: 'a', label: 'x'},
]
@state searching: boolean = false
<template><p>{{ title }}</p></template>`;
const bareProps = parseProps(bare);
assert.deepStrictEqual(pick(bareProps), [
  { name: 'mobileNav', type: 'boolean', default: 'false', required: false },
  { name: 'user', type: 'Row | null', default: 'null', required: false },
  { name: 'title', type: 'string', default: "'Trợ lý'", required: false },
  { name: 'features', type: 'Row[]', default: "[ {id: 'a', label: 'x'}, ]", required: false },
]);
assert.strictEqual(bare.slice(bareProps[1].offset, bareProps[1].offset + 4), 'user');
assert.strictEqual(bare.slice(bareProps[3].offset, bareProps[3].offset + 8), 'features');

// bare one-liners and @prop alias
assert.deepStrictEqual(pick(parseProps(`@prop name: string = 'x'\n@props { size: number }\n`)), [
  { name: 'name', type: 'string', default: "'x'", required: false },
  { name: 'size', type: 'number', default: undefined, required: true },
]);

// TS binding pattern and the old object form (also inside <script setup>)
assert.deepStrictEqual(pick(parseProps(`@props({a = 1, b}: {a: number; b?: string})`)), [
  { name: 'a', type: 'number', default: '1', required: false },
  { name: 'b', type: 'string', default: undefined, required: false },
]);
assert.deepStrictEqual(pick(parseProps(`<script setup>\n@vars({title: 'x', count: 0})\n</script>`)), [
  { name: 'title', type: undefined, default: "'x'", required: false },
  { name: 'count', type: undefined, default: '0', required: false },
]);

// ── @use collection incl. UI library syntax ──
const uses = `@use __component__ + 'agents-topbar' as AgentsTopbar
@use saolaui::{ Theme, Text }
@use saolaui::layout::{ Stack, ScrollView }
@use saolaui::foundation::Icon
`;
const imports = collectViewImports(uses);
assert.deepStrictEqual(imports.map(i => [i.name, i.path, i.aliasKey]), [
  ['AgentsTopbar', 'agents-topbar', '__component__'],
  ['Theme', 'saolaui::Theme', ''],
  ['Text', 'saolaui::Text', ''],
  ['Stack', 'saolaui::layout::Stack', ''],
  ['ScrollView', 'saolaui::layout::ScrollView', ''],
  ['Icon', 'saolaui::foundation::Icon', ''],
]);
for (const i of imports) { assert.strictEqual(uses.slice(i.nameOffset, i.nameOffset + i.name.length), i.name); }
assert.strictEqual(uses.slice(imports[0].pathOffset, imports[0].pathOffset + imports[0].pathLength), 'agents-topbar');
assert.strictEqual(importForTag(imports, 'agents-topbar').name, 'AgentsTopbar');

// ── open tag detection ──
const tpl = `<div><Card title="a > b" :size="x" `;
assert.deepStrictEqual(openTagAt(tpl, tpl.length), { tag: 'Card', tagOffset: 6, attributes: ['title', 'size'] });
assert.strictEqual(openTagAt('<div>text ', 10), undefined);
assert.strictEqual(openTagAt('<Car', 4), undefined);

// ── resolution on a synthetic project ──
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sao-comp-'));
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), text); };
write('sao.config.json', JSON.stringify({ contexts: { web: { mode: 'theme', theme: 'default' }, app: { views: { app: 'app/views' } } } }));
write('resources/saola/web/themes/default/views/components/project-card.sao', `@props { title: string, tone: string = 'info' }\n<template><b>{{ title }}</b></template>`);
write('resources/saola/web/themes/default/views/modules/home.sao', `@use __base__ + 'components.project-card' as ProjectCard\n`);
write('resources/saola/_views/shared/pill.sao', `@prop text: string\n`);
write('lib/resources/saola-ui.json', JSON.stringify({ library: 'saolaui', exports: { Button: 'actions::Button' }, components: { 'actions::Button': { name: 'Button', saoView: 'saolaui.actions.Button', spec: 'spec/Button.json', targets: { web: { sao: 'sao/actions/Button.sao' } } } } }));
write('lib/resources/sao/actions/Button.sao', `@props(label: string, variant: string = 'filled')\n`);
write('lib/resources/spec/Button.json', JSON.stringify({ props: { variant: { type: 'enum', values: ['filled', 'text'], default: 'filled' } } }));
write('storage/saola/ui-libraries.json', JSON.stringify({ saolaui: { root: 'lib/resources' } }));
const home = path.join(tmp, 'resources/saola/web/themes/default/views/modules/home.sao');

const card = resolveComponent({ aliasKey: '__base__', path: 'components.project-card' }, home);
assert.strictEqual(card.view, 'web.components.project-card');
assert.strictEqual(card.file, path.join(tmp, 'resources/saola/web/themes/default/views/components/project-card.sao'));
assert.deepStrictEqual(pick(card.props), [
  { name: 'title', type: 'string', default: undefined, required: true },
  { name: 'tone', type: 'string', default: "'info'", required: false },
]);
assert.strictEqual(resolveComponent({ aliasKey: '__component__', path: 'project-card' }, home).view, 'web.components.project-card');
assert.strictEqual(resolveViewName('_views.shared.pill', home).file, path.join(tmp, 'resources/saola/_views/shared/pill.sao'));

const button = resolveComponent({ aliasKey: '', path: 'saolaui::Button' }, home);
assert.strictEqual(button.view, 'saolaui.actions.Button');
assert.strictEqual(button.file, path.join(tmp, 'lib/resources/sao/actions/Button.sao'));
assert.deepStrictEqual(button.props.find(p => p.name === 'variant').values, ['filled', 'text']);
assert.strictEqual(resolveViewName('saolaui.actions.Button', home).file, button.file);
assert.match(componentMarkdown('Button', button), /\| `variant` \| `'filled' \\\| 'text'` \| `'filled'` \|/);

// ── usage checks (compiler rules for library components, warnings for user components) ──
const { checkComponentUsages, importCandidates, unimportedTags } = require('./out/components');
write('lib/resources/saola-ui.json', JSON.stringify({ library: 'saolaui', layoutProps: ['margin', 'width'], exports: { Button: 'actions::Button' }, components: { 'actions::Button': { name: 'Button', saoView: 'saolaui.actions.Button', spec: 'spec/Button.json', targets: { web: { sao: 'sao/actions/Button.sao' } } }, 'layout::Stack': { name: 'Stack', saoView: 'saolaui.layout.Stack', spec: 'spec/Stack.json', targets: { web: { sao: 'sao/layout/Stack.sao' } } } } }));
write('lib/resources/spec/Button.json', JSON.stringify({ props: { label: { type: 'string' }, variant: { type: 'enum', values: ['filled', 'text'], default: 'filled' } }, events: { click: {} } }));
write('lib/resources/sao/actions/Button.sao', `@props(label: string, variant: string = 'filled', suiClass: string = '')\n`);
write('lib/resources/spec/Stack.json', JSON.stringify({ props: { gap: { type: 'string', default: '0' } } }));
write('lib/resources/sao/layout/Stack.sao', `@props(gap: string = '0')\n`);
const page = `@use saolaui::{ Button }
@use __base__ + 'components.project-card' as ProjectCard
@use __base__ + 'components.missing' as Ghost
{{-- <Button bogus="1" /> --}}
<template>
  <Button label="Ok" variant="filled" margin="md" class="x" #if="ok" @click(go()) />
  <Button :label="t" variant="{{ v }}" :variant="v" @click(a => a > 1) />
  <Button label="Ok" variant="outline" size="lg" @hover(x) />
  <Button />
  <ProjectCard :title="t" tone="warn" class="c" data-x="1" />
  <ProjectCard tonee="x" />
  <Ghost anything="1" />
  <Stack gap="md" />
</template>`;
const problems = checkComponentUsages(page, home).map(p => [p.severity, page.slice(0, p.start).split('\n').length, p.message]);
assert.deepStrictEqual(problems, [
  ['error', 8, '`variant="outline"` không hợp lệ (nhận: filled, text)'],
  ['error', 8, '<Button> không có prop `size` (có: label, variant, prop bố cục)'],
  ['error', 8, '<Button> không có sự kiện `@hover` (có: @click)'],
  ['error', 9, '<Button> thiếu prop bắt buộc `label`'],
  ['warning', 11, '<ProjectCard> không có prop `tonee` (có: title, tone)'],
  ['warning', 11, '<ProjectCard> thiếu prop bắt buộc `title`'],
]);

// <Stack> is not imported: offered from the library; the existing root `@use saolaui::{ … }` line is not merged for a grouped name
assert.deepStrictEqual(unimportedTags(page).map(u => u.name), ['Stack']);
assert.deepStrictEqual(importCandidates(page, 'Stack', home).map(c => [c.label, c.edit]), [
  ['@use saolaui::layout::Stack', { line: 3, replace: false, text: '@use saolaui::layout::Stack' }],
]);
// a root export merges into the existing root line; a project view gets __component__
const page2 = `@viewtype('page')\n@use saolaui::{ Theme }\n<template><Button /><ProjectCard /></template>`;
assert.deepStrictEqual(importCandidates(page2, 'Button', home)[0].edit, { line: 1, replace: true, text: '@use saolaui::{ Theme, Button }' });
assert.deepStrictEqual(importCandidates(page2, 'ProjectCard', home).map(c => c.edit), [
  { line: 2, replace: false, text: "@use __component__ + 'project-card' as ProjectCard" },
]);
assert.deepStrictEqual(importCandidates(page2, 'Nowhere', home), []);
fs.rmSync(tmp, { recursive: true });

// ── real projects in this ecosystem (skipped when absent) ──
const eco = path.resolve(__dirname, '..');
const real = [
  ['saola-example/resources/saola/web/themes/default/views/modules/lamson/index.sao', { aliasKey: '', path: 'saolaui::IconButton' }, 'saolaui.actions.IconButton', 'saola-ui/resources/sao/actions/IconButton.sao'],
  ['lamson-rust/resources/saola/app/views/modules/agents/edit.sao', { aliasKey: '__component__', path: 'agents-topbar' }, 'app.components.agents-topbar', 'lamson-rust/resources/saola/app/views/components/agents-topbar.sao'],
  ['lamson-rust/resources/saola/app/views/modules/agents/edit.sao', { aliasKey: '', path: 'saolaui::layout::Stack' }, 'saolaui.layout.Stack', 'saola-ui/resources/sao/layout/Stack.sao'],
];
for (const [from, imp, view, file] of real) {
  if (!fs.existsSync(path.join(eco, from))) { continue; }
  const c = resolveComponent(imp, path.join(eco, from));
  assert.strictEqual(c.view, view);
  assert.strictEqual(fs.realpathSync(c.file), fs.realpathSync(path.join(eco, file)));
  assert.ok(c.props.length > 0, `${view} has props`);
}

console.log('components OK');
