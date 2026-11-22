import type { Lang } from "@/i18n/ui";
import { useTranslations } from "@/i18n/ui";

// Ngày trong frontmatter được parse ở UTC, nên luôn format theo UTC để không lệch tháng.
export function formatMonth(date: Date, lang: Lang) {
  if (lang === "vi") {
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    return `${m}/${date.getUTCFullYear()}`;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function formatRange(
  start: Date | undefined,
  end: Date | undefined,
  lang: Lang,
) {
  const t = useTranslations(lang);
  if (!start) return end ? formatMonth(end, lang) : "";
  // Bắt đầu và kết thúc cùng tháng -> chỉ hiện một mốc
  if (end && formatMonth(start, lang) === formatMonth(end, lang)) {
    return formatMonth(start, lang);
  }
  return `${formatMonth(start, lang)} – ${end ? formatMonth(end, lang) : t("date.present")}`;
}

/** Khoảng thời gian, tính cả tháng bắt đầu: 03/2026 – 06/2026 = 4 tháng */
export function formatDuration(start: Date, end: Date | undefined, lang: Lang) {
  const to = end ?? new Date();
  let months =
    (to.getUTCFullYear() - start.getUTCFullYear()) * 12 +
    (to.getUTCMonth() - start.getUTCMonth()) +
    1;
  if (months < 1) months = 1;
  const y = Math.floor(months / 12);
  const m = months % 12;

  if (lang === "vi") {
    return [y && `${y} năm`, m && `${m} tháng`].filter(Boolean).join(" ");
  }
  const yy = y ? `${y} yr${y > 1 ? "s" : ""}` : "";
  const mm = m ? `${m} mo${m > 1 ? "s" : ""}` : "";
  return [yy, mm].filter(Boolean).join(" ");
}

/** Ngày đầy đủ: "Nov 21, 2026" / "21/11/2026" */
export function formatDate(date: Date, lang: Lang) {
  if (lang === "vi") {
    const d = String(date.getUTCDate()).padStart(2, "0");
    const m = String(date.getUTCMonth() + 1).padStart(2, "0");
    return `${d}/${m}/${date.getUTCFullYear()}`;
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** Thời gian của dự án: đã xong mà không ghi `end` thì chỉ hiện tháng bắt đầu, không ghi "Present" */
export function projectPeriod(
  status: "done" | "in-progress" | "planned",
  start: Date | undefined,
  end: Date | undefined,
  lang: Lang,
) {
  return formatRange(
    start,
    end ?? (status === "done" ? start : undefined),
    lang,
  );
}
