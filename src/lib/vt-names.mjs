// Chuyển trang: chỉ tiêu đề vừa bấm mới "bay" sang trang chi tiết (view transition).
// Ở trang danh sách, tiêu đề chỉ mang data-vt="pj-<slug>" / "kb-<slug>", không có view-transition-name cố định:
// đặt tên cho cả chục tiêu đề thì Chrome phải chụp và animate từng cái mỗi lần chuyển trang, gây khựng.
//   - pageswap (rời trang danh sách): gắn tên cho tiêu đề có link trùng URL sắp tới.
//   - pagereveal: chỉ khi quay lại bằng Back/Forward (navigationType "traverse") và tiêu đề đó đang nằm trong
//     màn hình thì mới gắn tên, gỡ khi hiệu ứng xong. Bấm link "All notes" thì không: tiêu đề sẽ bay tới chỗ
//     nằm ngoài màn hình, vừa trễ vừa giật; khi đó chỉ hoà mờ.
// Phải chạy trong <head> trước lần vẽ đầu tiên (pagereveal bắn ngay lúc đó), nên là script nội tuyến:
//   - src/layouts/BaseLayout.astro chèn nguyên văn vào <script is:inline>
//   - astro.config.mjs tính hash SHA-256 để đưa vào CSP (script-src), giống theme-init.mjs
export const VT_NAMES_SCRIPT =
  "(function(){function p(u){return new URL(u,location.href).pathname.replace(/\\/$/,'')}" +
  "function f(u){var t=p(u),l=document.querySelectorAll('[data-vt]');for(var i=0;i<l.length;i++){" +
  "var a=l[i].querySelector('a[href]');if(a&&p(a.href)===t)return l[i]}return null}" +
  "addEventListener('pageswap',function(e){if(!e.viewTransition||!e.activation||!e.activation.entry)return;" +
  "var el=f(e.activation.entry.url);if(el)el.style.viewTransitionName=el.dataset.vt});" +
  "addEventListener('pagereveal',function(e){var n=window.navigation;" +
  "if(!e.viewTransition||!n||!n.activation||!n.activation.from||n.activation.navigationType!=='traverse')return;" +
  "var el=f(n.activation.from.url);if(!el)return;var r=el.getBoundingClientRect();" +
  "if(r.bottom<0||r.top>innerHeight)return;el.style.viewTransitionName=el.dataset.vt;" +
  "e.viewTransition.finished.finally(function(){el.style.viewTransitionName=''})})})();";
