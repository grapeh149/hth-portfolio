// Speculation Rules: chuyển trang nhanh hơn mà không làm giật khi cuộn.
// Chỉ tải trước khi NHẤN chuột xuống / chạm ("conservative"): prefetch HTML và prerender cả trang, trong khoảng
// ~100ms giữa lúc nhấn và lúc thả chuột.
// KHÔNG tải trước khi rê chuột ("moderate"): lúc lăn chuột qua danh sách, con trỏ đứng yên nhưng link trôi qua bên dưới,
// nên trình duyệt tưởng đang rê lần lượt qua từng link.
//   - Prerender khi rê (cấu hình mặc định của Astro): trace 2026-11-24 có 6 lần mở/huỷ prerender trong 8 giây cuộn.
//   - Prefetch khi rê: 48 request trong 14 giây cuộn. Với extension chặn quảng cáo (AdBlock, Grammarly...), luồng chính
//     của Chrome bị chiếm ~90–100ms từng cặp, cập nhật cuộn trễ tới 123ms. Đã thử: bỏ extension thì hết khựng, bỏ
//     prefetch khi rê thì cũng hết khựng.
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
  prefetch: [{ source: "document", where: pages, eagerness: "conservative" }],
  prerender: [{ source: "document", where: pages, eagerness: "conservative" }],
});
