// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { satteri } from "@astrojs/markdown-satteri";

// Domain chính của site — dùng cho sitemap, canonical, hreflang, OG.
// Muốn build cho domain khác thì đặt biến môi trường SITE_URL.
const site = process.env.SITE_URL ?? "https://thaihuyhoang.me";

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
  vite: { plugins: [tailwindcss()] },
});
