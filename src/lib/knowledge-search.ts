// Chỉ mục tìm kiếm toàn văn cho tab Knowledge, tạo lúc build (xem src/pages/knowledge/search.json.ts).
// Mỗi ghi chú được cắt theo heading để kết quả trỏ thẳng tới đúng mục (#anchor) trong bài.
import type { MarkdownHeading } from "astro";
import type { Lang } from "@/i18n/ui";
import { localePath } from "@/i18n/ui";
import { getNotes } from "./knowledge";

/** [heading, anchor, nội dung]; mục đầu tiên (heading "", anchor "") là phần mở đầu + tóm tắt + tag */
export type SearchSection = [heading: string, anchor: string, text: string];

export type SearchNote = {
  title: string;
  cat: string;
  url: string;
  sections: SearchSection[];
};

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s+\S/;

type Line = { text: string; code: boolean };
type RawSection = { heading: string; anchor: string; lines: Line[] };

/** Cắt Markdown theo heading (bỏ qua dấu # trong khối code). Trả null nếu không khớp với danh sách heading đã render. */
function splitSections(body: string, headings: MarkdownHeading[]) {
  const out: RawSection[] = [{ heading: "", anchor: "", lines: [] }];
  let inFence = false;
  let next = 0;
  for (const line of body.split("\n")) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && HEADING.test(line)) {
      const h = headings[next++];
      if (!h) return null;
      out.push({ heading: h.text, anchor: h.slug, lines: [] });
      continue;
    }
    out[out.length - 1].lines.push({ text: line, code: inFence });
  }
  return next === headings.length ? out : null;
}

/** Markdown -> chữ thường để tìm và trích đoạn. Code giữ nguyên (người ta hay tìm theo lệnh). */
function toPlain(lines: Line[]) {
  return lines
    .map(({ text, code }) => {
      if (code) return text;
      if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(text))
        return ""; // dòng kẻ của bảng
      let s = text;
      if (/^\s*\|/.test(s)) {
        s = s
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim())
          .join(" · ");
      }
      return s
        .replace(/^\s{0,3}>\s?/, "")
        .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/`+/g, "")
        .replace(/\*\*/g, "")
        .replace(/(^|[\s(])\*(\S[^*]*?)\*(?=[\s.,;:!?)]|$)/g, "$1$2");
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function buildSearchIndex(lang: Lang): Promise<SearchNote[]> {
  const notes = await getNotes(lang);
  return Promise.all(
    notes.map(async (n) => {
      const { headings } = await n.render();
      const raw = splitSections(n.body, headings) ?? [
        { heading: "", anchor: "", lines: [{ text: n.body, code: false }] },
      ];
      const sections: SearchSection[] = raw
        .map((s, i): SearchSection => {
          const text = toPlain(s.lines);
          // Mục đầu: thêm tóm tắt và tag để tìm theo đó vẫn ra bài
          return i === 0
            ? [
                "",
                "",
                [n.data.summary, text, n.data.tags.join(" · ")]
                  .filter(Boolean)
                  .join(" "),
              ]
            : [s.heading, s.anchor, text];
        })
        .filter(([h, , text]) => h || text);
      return {
        title: n.data.title,
        cat: n.data.category,
        url: localePath(lang, `/knowledge/${n.id}/`),
        sections,
      };
    }),
  );
}
