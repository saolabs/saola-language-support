# Công cụ component trong editor: so sánh và ưu tiên cho `.sao`

Ngày: 16/12/2026. Phạm vi: những gì extension của các ngôn ngữ template/component khác làm với **component và
tham số của nó**, và cái nào đáng làm cho extension `.sao`.

## 1. Họ có gì

| Tính năng | Vue (Vue Official / Volar) | Svelte | Astro | Laravel Blade / Livewire | Angular LS | JSX/TSX (TypeScript) |
|---|---|---|---|---|---|---|
| Hover trên thẻ component | Có (kiểu component, JSDoc) | Có | Có | Có (đường dẫn view) | Có (selector, lớp) | Có (chữ ký kiểu) |
| Hover trên thuộc tính/prop | Có (kiểu prop, JSDoc) | Có | Có | Ít | Có (input + kiểu) | Có |
| Go to definition: thẻ → tệp | Có | Có | Có | Có (view hoặc lớp component) | Có (lớp component) | Có |
| Go to definition: prop → khai báo | Có | Có | Có | Không | Có (`@Input`) | Có |
| Gợi ý tên component | Có (kèm tự thêm import) | Có (tự import) | Có (tự import) | Có (`<x-…>`, `<livewire:…>`) | Có (selector đã khai báo trong module) | Có (tự import) |
| Gợi ý tên prop/sự kiện trên thẻ | Có (props, events, `:xxx`, `@xxx`) | Có | Có | Có (`@props` của component — 2026) | Có (inputs/outputs) | Có |
| Kiểm prop sai/thiếu | Có (qua TS; inlay hint `missingProps` tùy chọn) | Có (svelte-check) | Có (astro check) | Một phần (LSP chẩn đoán) | Có (strict templates) | Có (lỗi kiểu) |
| Find references component/prop | Có | Có | Có | Không | Có | Có |
| Rename component/prop xuyên tệp | Có | Có | Có | Không | Có | Có |
| Document symbols / outline | Có (template + script) | Có | Có | Không đáng kể | Có | Có |
| Inlay hints | Có (thiếu prop, kiểu sự kiện, prop rút gọn) | Có (qua TS) | Có (qua TS) | Không | Có (kiểu) | Có |
| Code lens | Không mặc định (cộng đồng: số tham chiếu) | Không | Không | Không | Không | Có (references/implementations, tùy chọn) |
| Document links (Cmd+click chuỗi đường dẫn) | Có | Có | Có | Có (view, route, config, env) | Có (templateUrl, styleUrls) | Có (chuỗi import) |

Ghi chú nguồn: Vue Official liệt kê gợi ý components/props/events/slots/directives và tùy chọn
`vue.inlayHints.missingProps`; Laravel LSP (gói `laravel/lsp`, dùng cho extension chính thức) có completion, hover,
diagnostics, document links, go to definition, code action; bản 1.5.0 (01/2026) thêm intellisense cho `@props` của
Blade component. Phần còn lại là hành vi đã biết của các extension đó.

Điểm chung: tất cả đều có **một nguồn sự thật cho tham số** (kiểu TS của props, `@Input`, `@props` Blade) và một
**bộ phân giải tên → tệp** giống hệt cái compiler dùng. Mọi tính năng khác xây trên hai thứ đó.

## 2. Áp vào `.sao`

`.sao` có sẵn cả hai nguồn:

- Tham số: khai báo `@props`/`@prop` (và `@vars`/`@var` ở view cũ) đầu tệp, dạng `tên: Kiểu = mặc_định`, có ngoặc
  hoặc không; thư viện UI còn có spec JSON (`resources/spec/components/…`) với `enum` values.
- Phân giải: `__base__`/`__layout__`/`__component__`/… = `<context>.` + thư mục (saola-kit `system_prefixes`),
  namespace đầu tên view → thư mục `views` của context trong `sao.config.json`; `saolaui::nhóm::Tên` → manifest
  `saola-ui.json` (gốc lấy ở `storage/saola/ui-libraries.json`).

## 3. Ưu tiên

| # | Tính năng | Đáng làm? | Trạng thái |
|---|---|---|---|
| P1 | Bộ phân giải view giống compiler (alias, context, theme, `_views`, thư viện UI) | Bắt buộc — nền của mọi thứ | **Xong** (`src/components.ts`) |
| P1 | Hover thẻ component / tên trong `@use`: view, tệp, bảng props (tên, kiểu, mặc định, bắt buộc, enum) | Có | **Xong** |
| P1 | Go to definition: `@use` (tên, chuỗi, `saolaui::{ A, B }`), thẻ `<Tên>` → tệp `.sao` | Có | **Xong** |
| P1 | Gợi ý tên prop khi gõ thuộc tính trên thẻ component (cả `:prop`) | Có | **Xong** |
| P1 | Hover/definition trên thuộc tính của thẻ component → khai báo prop | Có, rẻ | **Xong** |
| P2 | Chẩn đoán prop không tồn tại / thiếu prop bắt buộc / enum sai / sự kiện lạ | Có — theo đúng `library_attrs` của compiler (lỗi) với thư viện UI; cảnh báo với component dự án có khai báo prop; không phân giải được thì im | **Xong** (0 báo sai trên saola-example, lamson-rust, vn360plus-rust, saola-ui) |
| P2 | Gợi ý giá trị enum trong `variant="…"`; thẻ component chỉ gợi ý prop + prop bố cục + `:key`/`:class`/`:style` | Có, rẻ khi đã có spec | **Xong** |
| P2 | Thẻ PascalCase chưa `@use` → cảnh báo + quick fix chèn `@use` (thư viện: gộp vào `@use lib::{ … }`; dự án: `__component__`/`__base__`) | Có | **Xong** (chỉ báo khi có ứng viên) |
| P3 | Find references / rename component và prop xuyên tệp | Có ích, cần chỉ mục workspace | Chưa |
| P3 | Inlay hint thiếu prop bắt buộc (như Vue, tắt mặc định) | Tùy | Chưa |
| P3 | Document symbols (khai báo đầu tệp, block, component dùng) | Tùy | Chưa |
| — | Code lens | Không: ít giá trị, nhiễu | Bỏ |

P3 cần một chỉ mục `.sao` toàn workspace nên để sau.
