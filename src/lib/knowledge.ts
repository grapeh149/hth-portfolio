import { getCollection, render, type CollectionEntry } from "astro:content";
import type { Lang } from "@/i18n/ui";

// Ở `astro dev` vẫn hiện ghi chú nháp (draft: true); khi build thì ẩn.
const SHOW_DRAFTS = import.meta.env.DEV;

export type Note = {
  id: string;
  data: CollectionEntry<"knowledge">["data"];
  /** Ngôn ngữ của nội dung đang hiển thị (bản dịch vi nếu có, không thì `lang` của file gốc) */
  contentLang: Lang;
  /** Số phút đọc ước tính */
  minutes: number;
  /** Thân bài Markdown đang hiển thị (dùng cho chỉ mục tìm kiếm) */
  body: string;
  render: () => ReturnType<typeof render>;
};

function readingMinutes(text = "") {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

/** Ngày dùng để sắp xếp và hiển thị: ngày cập nhật, không có thì ngày viết */
export const noteDate = (n: Note) => n.data.updated ?? n.data.created;

export async function getNotes(lang: Lang): Promise<Note[]> {
  const base = await getCollection(
    "knowledge",
    (e) => SHOW_DRAFTS || !e.data.draft,
  );
  const tr = lang === "vi" ? await getCollection("knowledgeVi") : [];
  const byId = new Map(tr.map((t) => [t.id, t]));

  return base
    .map((e): Note => {
      const t = byId.get(e.id);
      const translated =
        t && t.body && t.body.trim().length > 0 ? t : undefined;
      return {
        id: e.id,
        data: {
          ...e.data,
          ...(t?.data.title ? { title: t.data.title } : {}),
          ...(t?.data.summary ? { summary: t.data.summary } : {}),
        },
        contentLang: translated ? "vi" : e.data.lang,
        minutes: readingMinutes(translated ? translated.body : e.body),
        body: (translated ? translated.body : e.body) ?? "",
        render: () => (translated ? render(translated) : render(e)),
      };
    })
    .sort(
      (a, b) =>
        noteDate(b).getTime() - noteDate(a).getTime() ||
        a.data.title.localeCompare(b.data.title),
    );
}

/** Chuỗi tìm kiếm: chữ thường, bỏ dấu tiếng Việt (gõ "mang" vẫn ra "Mạng") */
export function searchKey(...parts: string[]) {
  return parts
    .join(" ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d");
}
