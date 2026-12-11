const assert = require('node:assert/strict');
const { expandBare, checkSetup, checkTemplate } = require('./out/setupCheck.js');
const x = s => expandBare(s).text;

assert.equal(x("@state n: number = 0\n<p/>"), "@state(n: number = 0)\n<p/>");
assert.equal(x("@var rows: any[] = []"), "@vars(rows: any[] = [])");
assert.equal(x("@props {\n  name: string = 'a',\n  id: number = 0\n}\nx"), "@props(\n  name: string = 'a',\n  id: number = 0\n)\nx");
assert.equal(x("@vars { a: any[] = [], n: number = 1 }"), "@vars( a: any[] = [], n: number = 1 )");
assert.equal(x("@props { a: 0 }"), "@props({ a: 0 })");
assert.equal(x("@const [a, b] = useState(0), c = 1;"), "@const([a, b] = useState(0), c = 1)");
assert.equal(x("@state n: number = 1 // ghi chú"), "@state(n: number = 1) // ghi chú");
for (const same of ["@state(n = 0)", "@state (n = 0)", "@vars", "<p>@state</p>", "@useState(x)", "<script setup>\n@state n = 0\n</script>", "{{-- @state n = 0 --}}"]) assert.equal(x(same), same);
assert.equal(x("a\n@props {\n a: string = 'x'\n}\nz").split('\n').length, 5);

// vị trí chẩn đoán trở về nguồn gốc: lỗi kiểu ở dòng sau khai báo không ngoặc phải chỉ đúng chữ
const src = "@state n: number = 0\n@props {\n  name: string = 'a'\n}\n<script setup lang=\"ts\">\nfunction bad() { const s: string = n; }\n</script>\n<template><p>{{ n }} {{ name }}</p></template>\n";
const d = checkSetup(src);
assert.equal(d.length, 1, JSON.stringify(d));
assert.equal(src.slice(d[0].start, d[0].start + d[0].length), 's');
// biến khai báo không ngoặc không bị báo "chưa khai báo" trong template
assert.deepEqual(checkTemplate(src), []);
const bad = checkTemplate(src.replace('{{ n }}', '{{ nope }}'));
assert.equal(bad.length, 1);
console.log('bare declarations: all checks passed');
