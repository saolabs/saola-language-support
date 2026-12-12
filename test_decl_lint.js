const assert = require('node:assert/strict');
const { checkSetup } = require('./out/setupCheck.js');
const msgs = s => checkSetup(s).map(d => d.message);

// cùng luật với compiler (view/decl_lint.rs)
assert.deepEqual(msgs("@state n: number = 0\n@props { name: string = 'a' }\n<p>{{ n }}</p>"), []);
assert.ok(msgs("@state n: number = 0\n@vars { n: number = 1 }\n<p/>").every(m => m.includes('nhiều lần')));
assert.ok(msgs("@state n: number = 0\n@vars { n: number = 1 }\n<p/>").length >= 1);
assert.ok(msgs("<script setup>\n@state(count: number = 0)\nfunction count() {}\n</script>\n<p/>").some(m => m.includes('`count`') && m.includes('nhiều lần')));
for (const bad of ['__x', '__STATE__', 'App', 'useState']) {
  const m = msgs(`@state ${bad}: number = 0\n<p/>`);
  assert.equal(m.length, 1, bad + JSON.stringify(m));
  assert.ok(m[0].includes('dành riêng'), m[0]);
}
assert.deepEqual(msgs("@state view: number = 0\n<p/>"), []);
const src = "@state __x: number = 0\n<p/>";
const d = checkSetup(src)[0];
assert.equal(src.slice(d.start, d.start + d.length), '__x');
console.log('decl lint: all checks passed');
