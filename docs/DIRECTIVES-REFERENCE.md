# Blade Directives - Tra cứu Nhanh & Ví dụ

> **Hướng dẫn Đầy đủ về Saola Custom Directives**  
> Nắm vững tất cả directives với bảng tra cứu nhanh và ví dụ chi tiết cho định dạng `.sao`.

---

## Mục lục

1. [Bảng Tra cứu Nhanh](#bảng-tra-cứu-nhanh)
2. [Quản lý State & Khai báo](#quản-lý-state--khai-báo)
3. [Xử lý Sự kiện](#xử-lý-sự-kiện)
4. [Data Binding](#data-binding)
5. [Attributes & Styling](#attributes--styling)
6. [Control Flow](#control-flow) — gồm cả dạng viết trên thẻ `#if`
7. [Cấu trúc Template & Component](#cấu-trúc-template--component)
8. [Tiện ích & Nâng cao](#tiện-ích--nâng-cao)

---

## Bảng Tra cứu Nhanh

### Directives Khai báo (Đặt ở đầu file)

| Directive | Mô tả | Ví dụ |
|-----------|-------|-------|
| `@state(var = val)` | Khai báo reactive state (gán) | `@state(count = 0)` |
| `@states({k: v})` | Khai báo reactive state (object) | `@states({isOpen: false})` |
| `@props(...)` | Khai báo component properties | `@props(title, theme='dark')` |
| `@let(var = val)` | Biến local có thể thay đổi | `@let(total = price * qty)` |
| `@const(var = val)` | Hằng số hoặc destructured state | `@const([x, setX] = useState(0))` |
| `@vars(a, b)` | Khai báo biến non-reactive | `@vars(users, posts)` |
| `@import(path as N)`| Import component khác | `@import('btn' as Button)` |
| `@await` | Đánh dấu component async | `@await` |

---

### Directives Xử lý Sự kiện

| Directive | Sự kiện | Ví dụ |
|-----------|---------|-------|
| `@click(h)` | Click | `<button @click(increment())>` |
| `@input(h)` | Input | `<input @input(handle($event))>` |
| `@change(h)` | Change | `<select @change(update())>` |
| `@submit(h)` | Submit | `<form @submit(save())>` |
| `@keydown(h)` | Key Down | `<input @keydown(check(event))>` |
| `@mouseenter(h)` | Mouse Enter | `<div @mouseenter(show())>` |

---

### Directives Binding & Attributes

| Directive | Mô tả | Ví dụ |
|-----------|-------|-------|
| `@bind(var)` | Two-way data binding | `<input @bind(name) />` |
| `@class({...})` | Class động dựa trên điều kiện | `<div @class({'active': active})>` |
| `@style({...})` | Style inline động | `<div @style({'color': color})>` |
| `@attr({...})` | Attributes động tùy chỉnh | `<div @attr({id: myId})>` |
| `@show(cond)` | Hiện/Ẩn (display: none) | `<div @show(isVisible)>` |
| `@disabled(c)` | Bind thuộc tính disabled | `<button @disabled(loading)>` |

---

## Quản lý State & Khai báo

### `@state` — Reactive State (Assignment)
Khai báo biến reactive và tự động tạo hàm setter `setVarName()`.

```saola
@state(count = 0)
@state(
    name = 'Alice',
    items = []
)

<button @click(setCount(count + 1))>+1</button>
```

### `@states` — Reactive State (Object)
Giống `@state` nhưng sử dụng cú pháp JS Object.

```saola
@states({
    user: { id: 1, name: 'Saola' },
    loading: false
})
```

### `@const` — Destructured State
Sử dụng pattern `useState` quen thuộc của React/Hooks.

```saola
@const([message, setMessage] = useState('Hello'))
```

---

## Xử lý Sự kiện

Tất cả các sự kiện HTML chuẩn đều được hỗ trợ qua tiền tố `@`.

```saola
{{-- Gọi phương thức trong <script setup> --}}
<button @click(handleClick(event))>Click Me</button>

{{-- Thay đổi state trực tiếp --}}
<button @click(setCount(count - 1))>-</button>
```

---

## Data Binding

### `@bind` — Two-way Binding
Liên kết 2 chiều giữa input và state (giống `v-model`).

```saola
@state(username = '')
<input @bind(username) placeholder="Tên" />
<p>Xin chào, {{ username }}</p>
```

### `@class` — Dynamic CSS Classes
```saola
<div @class({
    'btn',
    'btn-primary': isPrimary,
    'disabled': loading
})>
```

### Truy cập dữ liệu: `.key` hay `['key']`?

Compiler dịch `.` thành `->` cho nhánh Blade và giữ nguyên `['key']` cho cả hai nhánh.
Nên **chọn theo hình dạng thật của dữ liệu ở phía SSR**, nếu không SSR và CSR sẽ lệch
nhau mà không báo lỗi:

| Nguồn | SSR là gì | Viết |
|---|---|---|
| `@vars(user)` — controller truyền Eloquent/stdClass | object | `user.name` |
| `@states({rows: [{id: 1}]})` — object literal viết trong `.sao` | **mảng PHP** | `row['id']` |
| `@props({rec: {}})` — giá trị mặc định | **mảng PHP** (`[]`) | `rec['name']` |
| Props nhận qua `@include`/thẻ tuỳ chỉnh | theo đúng shape mà cha truyền | theo cha |
| Dữ liệu chỉ fetch ở client | SSR không chạm tới | cả hai đều được |

Object literal viết trong `.sao` **luôn** thành mảng PHP: preprocessor đổi `{` thành `[`
không phân biệt ngữ cảnh. Vì vậy `@states({rows: [{ id: 1 }]})` sinh ra
`@useState($rows, [[ 'id' => 1 ]])`, và trong `@foreach` phải viết `row['id']` —
`row.id` sẽ thành `$row->id` và trả `null` ở SSR trong khi CSR vẫn đúng.

```saola
{{-- ĐÚNG: literal → mảng --}}
@states({ todos: [{ id: 1, done: false }] })
@foreach(todos as todo)
    <li @class({'done': todo['done']})>{{ todo['id'] }}</li>
@endforeach

{{-- ĐÚNG: object do controller truyền vào --}}
@vars(user)
<p>{{ user.name }}</p>
```

### `<style scoped>` — phạm vi CSS

Compiler dán một class scope (suy từ chính nội dung CSS) lên **mọi element của
view**, rồi ghép class đó thẳng vào selector — cùng cách `data-v-` của Vue:

```css
.card { }        →  .card.s7k2f1 { }
.a .b { }        →  .a .b.s7k2f1 { }
.c:hover { }     →  .c.s7k2f1:hover { }
@keyframes x { } →  giữ nguyên
```

Vì scope được quyết định lúc BIÊN DỊCH, nó không cần view có wrapper — trang
`@extends` layout (render qua `@block`, không có wrapper riêng) vẫn ăn style
bình thường.

> **Selector chỉ trúng element của CHÍNH view này.** `.wrap a { }` không áp cho
> `<a>` do component con sinh ra. Muốn tác động vào con thì dùng CSS global,
> hoặc cho con nhận class qua prop.

---

## Control Flow

### Loop: `@foreach`
Saola hỗ trợ cú pháp JS-like trong `@foreach`.

```saola
@foreach(items as item)
    <li>{{ item.name }}</li>
@endforeach

{{-- Với index/key --}}
@foreach(items as key => item)
    <li>{{ key }}: {{ item.name }}</li>
@endforeach
```

### Condition: `@if` / `@elseif` / `@else`
```saola
@if(count > 10)
    <p>Nhiều</p>
@elseif(count > 0)
    <p>Vừa đủ</p>
@else
    <p>Trống</p>
@endif
```

### Viết thẳng trên thẻ: `#if`, `#switch`, `#foreach`

Khi khối chỉ bọc **đúng một thẻ**, viết directive thành thuộc tính của thẻ đó.
Compiler hạ về đúng khối tương ứng trước khi biên dịch — ngữ nghĩa, marker và
cách hoạt động y hệt, chỉ khác cách viết.

```saola
{{-- hai đoạn này biên dịch ra như nhau --}}
@if(open)
    <p class="msg">{{ label }}</p>
@endif

<p class="msg" #if="open">{{ label }}</p>
```

Chuỗi nhánh viết trên các thẻ **sibling liền kề**, chỉ cách nhau bởi khoảng trắng:

```saola
<a href="#" #if="a">A</a>
<p #elseif="b">B</p>
<span #else>C</span>
```

`#switch` là ngoại lệ duy nhất — nó bọc **ruột** thẻ, không bọc thẻ. Thẻ cha vẫn
render, các con phải toàn `#case`/`#default`; `@break` do compiler tự chèn:

```saola
<div class="tabs" #switch="tab">
    <p #case="'a'">Tab A</p>
    <p #case="'b'">Tab B</p>
    <span #default>Chưa chọn</span>
</div>
```

Vòng lặp nhận kèm `#key`, thứ tự viết không quan trọng:

```saola
<li class="row" #foreach="items as item" #key="item['id']">
    {{ item['label'] }}
</li>
```

| Viết trên thẻ | Tương đương | Bọc gì |
|---|---|---|
| `#if` `#elseif` `#else` | `@if` `@elseif` `@else` | cả thẻ |
| `#switch` | `@switch` | **ruột** thẻ |
| `#case` `#default` | `@case` `@default` | cả thẻ con |
| `#foreach` `#for` `#while` | `@foreach` `@for` `@while` | cả thẻ |
| `#key` | `@key` | bổ trợ cho vòng lặp |

**Khi nào dùng dạng khối:** cần bọc nhiều thẻ, bọc chữ trần, hoặc bọc một vùng
không trùng biên thẻ — dạng viết trên thẻ không làm được.

⚠️ Tên sau `#` là **tập đóng**: gõ sai như `#fi="x"` cho lỗi biên dịch ngay,
không âm thầm thành thuộc tính HTML. Dấu `#` ở chỗ khác vẫn bình thường —
`style="color: #fff"` và `href="#dau-trang"` không bị đụng tới.

⚠️ Một thẻ chỉ mang **một** directive điều khiển (`#key` là ngoại lệ, nó đi kèm
vòng lặp). `#if` và `#foreach` cùng thẻ cho lỗi biên dịch thay vì đoán thứ tự.

---

## Cấu trúc Template & Component

### Compiler Rust: `@use`, `@import … from`, khai báo không ngoặc

Chỉ áp dụng cho dự án dùng `saola-compiler` (Rust); chuẩn đầy đủ ở `docs/SAO_DECLARATION_STANDARD_2026-12-11.md`.

```saola
@use(__module__ + 'roster.item' as RosterItem)     {{-- nạp view con (thay @import(path as Name) / @importView) --}}
@import({ money } from '@web/lib/format')           {{-- import JS/TS; `type { T }` cũng được --}}
@vars { rows: any[] = [], n: number = 1 }           {{-- bỏ ngoặc ở đầu file, ngoài script --}}
@state title: string = 'Việc cần làm'
@const [a, b] = useState(0), c = 1;
@viewtype page                                      {{-- tùy chọn, chỉ là gợi ý: page | layout | component --}}
@extends __layout__ + 'app'                         {{-- trong <template>, bỏ ngoặc được --}}
```

`@var` là bí danh của `@vars`. Dạng có ngoặc vẫn chạy như cũ.

Dữ liệu vào dùng `@props` (bí danh `@prop`) cho mọi view, nhất là component; `@vars` cho cùng đầu ra, chỉ giữ ở view cũ. Mọi khai báo (`@import`, `@use`, `@props`, `@state`/`@computed`, `@const`/`@let`, `@asset`) đặt ở đầu file, ngoài `<script>`; `<script setup>` chỉ chứa hàm và lifecycle, không `import`.

### `@import` — Import Component
```saola
@import(__template__ + 'card' as Card)

<Card title="Sản phẩm" :data="product" />
```

Thuộc tính không tiền tố là chuỗi tĩnh; `:` trước tên thì giá trị là biểu thức.
Dạng `:` sinh ra đúng cùng lời gọi như `@include` với object props — kể cả
`stateKeys` — nên prop vẫn được đẩy lại khi state đổi.

Alias đặt bằng `as` còn dùng được ở mọi chỗ nhận **đường dẫn view**, hiện là
`@extends` và `@include`:

```saola
@import(__layout__ + 'docs' as layout)
@import('web.parts.card' as card)

@extends(layout)              {{-- y hệt @extends(__layout__ + 'docs') --}}
@include(card, {value: count})
```

Alias là **điểm neo lúc biên dịch, không phải biến**: preprocessor thay nó bằng
chính biểu thức đường dẫn trước khi transform, nên Blade và JS luôn trỏ cùng một
view. Chỉ alias khai báo tường minh (`as tên`, hoặc dạng object
`@import({tên: path})`) mới dùng được ở đây; dạng không có `as` chỉ sinh tên thẻ.

> `@includeIf` / `@includeWhen` / `@includeUnless` / `@includeFirst` chưa đi qua
> preprocessor — chúng chưa nhận alias, và cũng chưa đổi `{...}` thành mảng.

### Layout: `@extends` & `@block`
```saola
@extends(__layout__ + 'app')

@block('content')
    <h1>Trang Chủ</h1>
@endblock
```

---

## Tiện ích & Nâng cao

### `@exec` — Thực thi không Output
Dùng để chạy logic JS/PHP thầm lặng.

```saola
@exec(n = 0)
@while(n < 5)
    <p>{{ n }}</p>
    @exec(n++)
@endwhile
```

### `@show` / `@hide`
Điều khiển hiển thị bằng CSS `display`.

```saola
<div @show(isVisible)>Đang hiển thị</div>
```

---

**Cập nhật lần cuối:** 14 Tháng 4, 2026  
**Phiên bản:** 1.1.0
