// Dữ liệu có cấu trúc (JSON-LD, schema.org) cho máy tìm kiếm. BaseLayout chèn vào <script type="application/ld+json">;
// đây là khối dữ liệu, trình duyệt không chạy nên không cần hash trong CSP.
// Chỉ ghi điều đã hiện trên trang; không đưa email, số điện thoại vào đây.
import type { CollectionEntry } from "astro:content";

export type JsonLd = Record<string, unknown>;

/** Trang chủ: hồ sơ một người (Google hỗ trợ kiểu ProfilePage) */
export function profilePage(
  profile: CollectionEntry<"profile">["data"],
  opts: {
    url: string;
    lang: string;
    job?: { title: string; company: string; companyUrl?: string };
  },
): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url: opts.url,
    inLanguage: opts.lang,
    mainEntity: {
      "@type": "Person",
      name: profile.name,
      url: opts.url,
      description: profile.headline,
      jobTitle: opts.job?.title ?? profile.role,
      ...(opts.job && {
        worksFor: {
          "@type": "Organization",
          name: opts.job.company,
          url: opts.job.companyUrl,
        },
      }),
      alumniOf: profile.education.map((e) => ({
        "@type": "CollegeOrUniversity",
        name: e.school,
      })),
      knowsAbout: profile.focus,
      sameAs: profile.links.map((l) => l.url),
    },
  };
}

/** Đường dẫn phân cấp: Projects › tên dự án, Knowledge › tên ghi chú */
export function breadcrumbs(items: { name: string; url: string }[]): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/** Chuỗi an toàn để đặt trong <script>: "<" không thể đóng thẻ sớm */
export const serializeJsonLd = (data: JsonLd) =>
  JSON.stringify(data).replace(/</g, "\\u003c");
