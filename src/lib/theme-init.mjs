// Script chọn giao diện sáng/tối, chạy trong <head> TRƯỚC khi trang được vẽ (tránh nháy màu).
// Nó cũng gắn class "js" lên <html>: thanh lọc/tìm kiếm (.js-only) hiện ngay từ lần vẽ đầu,
// không đợi script của trang chạy xong rồi mới chèn vào làm xô cả danh sách (CLS).
// Chuỗi này được dùng ở 2 nơi:
//   - src/layouts/BaseLayout.astro chèn nguyên văn vào <script is:inline>
//   - astro.config.mjs tính hash SHA-256 của nó để đưa vào CSP (script-src)
// Sửa chuỗi ở đây thì hash tự cập nhật lúc build, không cần làm gì thêm.
export const THEME_INIT_SCRIPT =
  "(function(){var s=null;try{s=localStorage.getItem('theme')}catch(e){}" +
  "var d=s==='dark'||(s!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);" +
  "var h=document.documentElement;h.dataset.theme=d?'dark':'light';h.classList.add('js')})();";
