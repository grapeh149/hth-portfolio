// @ts-check
import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";

// Domain chính của site — dùng cho sitemap, canonical, hreflang, OG.
// Muốn build cho domain khác thì đặt biến môi trường SITE_URL.
const site = process.env.SITE_URL ?? "https://thaihuyhoang.me";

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
    // Khối code đổi màu theo giao diện sáng/tối (CSS ở cuối src/styles/global.css)
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: "light",
    },
  },
  vite: { plugins: [tailwindcss()] },
});
