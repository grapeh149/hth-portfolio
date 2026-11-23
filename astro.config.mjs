// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { satteri } from "@astrojs/markdown-satteri";
import { createHash } from "node:crypto";
import { THEME_INIT_SCRIPT } from "./src/lib/theme-init.mjs";
import { VT_NAMES_SCRIPT } from "./src/lib/vt-names.mjs";

// Domain chính của site — dùng cho sitemap, canonical, hreflang, OG.
// Muốn build cho domain khác thì đặt biến môi trường SITE_URL.
const site = process.env.SITE_URL ?? "https://thaihuyhoang.me";

// Hash của các script nội tuyến trong <head> (Astro không tự hash script is:inline)
const inlineHash = (/** @type {string} */ src) =>
  /** @type {`sha256-${string}`} */ (
    `sha256-${createHash("sha256").update(src).digest("base64")}`
  );
const themeInitHash = inlineHash(THEME_INIT_SCRIPT);
const vtNamesHash = inlineHash(VT_NAMES_SCRIPT);

/**
 * Plugin cho bộ xử lý Markdown Sätteri (mặc định của Astro 7):
 * link ra ngoài site trong file .md mở tab mới; link nội bộ giữ nguyên.
 * @type {import("satteri").HastPluginDefinition}
 */
const externalLinks = {
  name: "external-links",
  element: {
    filter: ["a"],
    visit(node, ctx) {
      const href = String(node.properties?.href ?? "");
      if (/^https?:\/\//.test(href) && !href.startsWith(site)) {
        ctx.setProperty(node, "target", "_blank");
        ctx.setProperty(node, "rel", "noopener noreferrer");
      }
    },
  },
};

export default defineConfig({
  site,
  trailingSlash: "ignore",
  i18n: {
    defaultLocale: "en",
    locales: ["en", "vi"],
    routing: { prefixDefaultLocale: false },
  },
  // Chuyển trang không phải chờ mạng: trình duyệt dựng sẵn trang kế tiếp (Speculation Rules, "moderate" =
  // khi rê chuột ~200ms hoặc khi bấm xuống). Astro sinh rule tĩnh và tự thêm hash của nó vào CSP.
  // Trình duyệt không hỗ trợ thì Astro dùng <link rel="prefetch"> khi rê chuột.
  prefetch: { prefetchAll: true, defaultStrategy: "hover" },
  experimental: { clientPrerender: true },
  integrations: [
    sitemap({
      i18n: { defaultLocale: "en", locales: { en: "en", vi: "vi" } },
    }),
  ],
  markdown: {
    processor: satteri({ hastPlugins: [externalLinks] }),
    // Khối code đổi màu theo giao diện sáng/tối (CSS ở cuối src/styles/global.css)
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: "light",
    },
  },
  // Content Security Policy: Astro chèn <meta http-equiv="content-security-policy"> vào mỗi trang,
  // script nội tuyến được cho phép bằng hash (tự tính lúc build).
  // style-src cần 'unsafe-inline' vì Shiki tô màu code bằng style nội tuyến.
  // static.cloudflareinsights.com / cloudflareinsights.com: cho Cloudflare Web Analytics.
  // frame-ancestors không đặt được trong <meta>, nằm ở public/_headers.
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data:",
        "font-src 'self' data:", // Vite nhúng font nhỏ (< 4KB) dạng data: vào CSS
        "connect-src 'self' https://cloudflareinsights.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "upgrade-insecure-requests",
      ],
      scriptDirective: {
        resources: ["'self'", "https://static.cloudflareinsights.com"],
        hashes: [themeInitHash, vtNamesHash],
      },
      styleDirective: { resources: ["'self'", "'unsafe-inline'"] },
    },
  },
  vite: { plugins: [tailwindcss()] },
});
