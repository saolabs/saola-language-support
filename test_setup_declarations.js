const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function functions(file, names, scope = {}) {
    const source = fs.readFileSync(file, 'utf8');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const body = names.map(name => {
        const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name.text === name);
        assert.ok(node, name);
        return node.getText(ast);
    }).join('\n');
    return new Function(...Object.keys(scope), `${body}; return {${names.join(',')}};`)(...Object.values(scope));
}

const { _collectImportedComponents, _collectSetupFunctions } = functions('./out/extension.js', ['_collectImportedComponents', '_collectSetupFunctions'], { viewPath_1: require('./out/viewPath.js') });
assert.deepEqual(_collectImportedComponents("<script setup>\n@importView(__component__ + 'statcard' as Card)\n</script>"), [{ name: 'Card', original: 'statcard' }]);
assert.deepEqual(_collectImportedComponents("@import('web.card' as Card)"), [{ name: 'Card', original: 'web.card' }]);
assert.deepEqual(_collectImportedComponents("@use(__module__ + 'roster.item' as RosterItem)\n@use __base__ + 'test-demo' as TestDemo"), [
    { name: 'RosterItem', original: 'roster.item' },
    { name: 'TestDemo', original: 'test-demo' },
]);
assert.deepEqual(_collectSetupFunctions('<script setup lang="ts">\nfunction increment(step: number): number { return step + 1 }\nconst reset = () => 0\n</script>'), [
    { name: 'increment', params: 'step: number' },
    { name: 'reset', params: '' },
]);
assert.deepEqual(_collectSetupFunctions('<script lang="ts">\nfunction ignored() {}\n</script>'), []);

const { _importForTag } = functions('./out/navigation.js', ['_normalizeTag', '_importForTag'], { viewPath_1: require('./out/viewPath.js') });
assert.equal(_importForTag("@importView('web.card' as Card)", 'Card').path, 'web.card');
assert.equal(_importForTag("@import('web.card' as Card)", 'Card').path, 'web.card');
assert.equal(_importForTag("@use(__module__ + 'roster.item' as RosterItem)", 'RosterItem').path, 'roster.item');
assert.equal(_importForTag("@use __base__ + 'test-demo' as TestDemo", 'TestDemo').path, 'test-demo');

const grammar = JSON.parse(fs.readFileSync('./syntaxes/sao.tmLanguage.json', 'utf8'));
const script = new RegExp(grammar.repository['setup-script'].begin);
assert.ok(script.test('<script setup lang="ts">'));
assert.ok(script.test('<script lang="ts" setup>'));
assert.ok(!script.test('<script lang="ts">'));
const directive = new RegExp(grammar.repository['setup-declaration'].begin);
assert.ok(directive.test('@importView(__component__ + "card" as Card)'));
assert.ok(directive.test('@state(count: number = 0)'));
assert.ok(!directive.test('import type { GridRow } from "./GridData"'));
console.log('setup declarations: completion, navigation and grammar checks passed');
