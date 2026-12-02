// Script chọn giao diện sáng/tối, chạy trong <head> TRƯỚC khi trang được vẽ (tránh nháy màu).
// Mặc định là tối (Dark Tech); chỉ sáng khi người xem đã chọn sáng bằng nút đổi theme (lưu trong localStorage).
// Người xem đã bấm dừng nền chuyển động (nút trong Header, lưu localStorage "motion") thì gắn data-motion="off"
// ngay từ đầu, gói tin không chạy dù chỉ một khung.
// Intro terminal "ssh session" của trang chủ (/ và /vi/): bật data-intro="on" mỗi lần MỞ hoặc TẢI LẠI site (chủ site chọn
// 2026-12-02): điều hướng kiểu "reload", hoặc "navigate" mà referrer không phải trang trong site (gõ địa chỉ,
// tab mới, link từ nơi khác). Đi từ trang khác trong site về trang chủ, hoặc Back/Forward: không chạy.
// (Cloudflare Pages gửi Referrer-Policy strict-origin-when-cross-origin nên đi trong site luôn có referrer.)
// Không chạy khi bật giảm chuyển động hoặc đã bấm dừng chuyển động. Quyết định ở đây (trước lần vẽ đầu) nên
// lớp phủ có ngay từ khung đầu tiên, không nháy nội dung; không có JS thì không có intro.
// Nó cũng gắn class "js" lên <html>: thanh lọc/tìm kiếm (.js-only) hiện ngay từ lần vẽ đầu,
// không đợi script của trang chạy xong rồi mới chèn vào làm xô cả danh sách (CLS).
// Chuỗi này được dùng ở 2 nơi:
//   - src/layouts/BaseLayout.astro chèn nguyên văn vào <script is:inline>
//   - astro.config.mjs tính hash SHA-256 của nó để đưa vào CSP (script-src)
// Sửa chuỗi ở đây thì hash tự cập nhật lúc build, không cần làm gì thêm.
export const THEME_INIT_SCRIPT =
  "(function(){var s=null,m=null;try{s=localStorage.getItem('theme');m=localStorage.getItem('motion')}catch(e){}" +
  "var d=s!=='light';" +
  "var h=document.documentElement;h.dataset.theme=d?'dark':'light';if(m==='off')h.dataset.motion='off';" +
  "var p=location.pathname;if(m!=='off'&&(p==='/'||p==='/vi/')&&!matchMedia('(prefers-reduced-motion: reduce)').matches){" +
  "var n=performance.getEntriesByType&&performance.getEntriesByType('navigation')[0],t=n?n.type:'navigate'," +
  "r=document.referrer,i=r&&r.indexOf(location.origin+'/')===0;" +
  "if(t==='reload'||(t==='navigate'&&!i))h.dataset.intro='on'}" +
  "h.classList.add('js')})();";
