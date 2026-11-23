// Speculation Rules: chuyển trang gần như tức thì mà không làm giật khi cuộn.
//   - Rê chuột (~200ms, "moderate"): chỉ PREFETCH = tải sẵn HTML qua mạng, không mở process, gần như không tốn CPU.
//   - Nhấn chuột xuống / chạm ("conservative"): PRERENDER = dựng sẵn cả trang trong process riêng, từ HTML đã prefetch.
// Không prerender khi rê chuột: lúc lăn chuột, danh sách trôi dưới con trỏ đứng yên nên trình duyệt tưởng đang rê
// lần lượt qua từng link; trace 2026-11-24 cho thấy 6 lần mở/huỷ prerender trong 8 giây cuộn, mỗi lần kéo theo
// 3 tác vụ ~100ms trên luồng chính của trình duyệt và 3 frame bị trễ ~100ms.
// Chỉ áp cho trang trong site (đường dẫn kết thúc bằng "/"), bỏ link tải file, link mở tab mới.
// Chuỗi này được dùng ở 2 nơi (giống theme-init.mjs):
//   - src/layouts/BaseLayout.astro chèn nguyên văn vào <script type="speculationrules">
//   - astro.config.mjs tính hash SHA-256 của nó để đưa vào CSP (script-src)
const pages = {
  and: [
    { or: [{ href_matches: "/" }, { href_matches: "/*/" }] },
    { not: { selector_matches: "[download], [target=_blank]" } },
  ],
};
export const SPECULATION_RULES = JSON.stringify({
  prefetch: [{ source: "document", where: pages, eagerness: "moderate" }],
  prerender: [{ source: "document", where: pages, eagerness: "conservative" }],
});
