import { getCollection, render, type CollectionEntry } from "astro:content";
import type { Lang } from "@/i18n/ui";

// Ở `astro dev` vẫn hiện bản nháp (draft: true) để xem trước; khi build thì ẩn.
const SHOW_DRAFTS = import.meta.env.DEV;

type Defined<T> = { [K in keyof T]: Exclude<T[K], undefined> };

function definedOnly<T extends object>(
  obj: T | undefined,
): Partial<Defined<T>> {
  if (!obj) return {};
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as Partial<Defined<T>>;
}

function hasBody(entry: { body?: string } | undefined) {
  return Boolean(entry?.body && entry.body.trim().length > 0);
}

const time = (d?: Date) => d?.getTime() ?? 0;

// ---------- profile ----------
export async function getProfile(lang: Lang) {
  const [base] = await getCollection("profile");
  if (!base) throw new Error("Thiếu src/content/profile/profile.md");
  const tr = lang === "vi" ? (await getCollection("profileVi"))[0] : undefined;
  const data = { ...base.data, ...definedOnly(tr?.data) };
  const Content = (await (tr && hasBody(tr) ? render(tr) : render(base)))
    .Content;
  return { data, Content };
}

// ---------- experience ----------
export type Experience = {
  id: string;
  data: CollectionEntry<"experience">["data"];
  render: () => ReturnType<typeof render>;
};

export async function getExperience(lang: Lang): Promise<Experience[]> {
  const base = await getCollection(
    "experience",
    (e) => SHOW_DRAFTS || !e.data.draft,
  );
  const tr = lang === "vi" ? await getCollection("experienceVi") : [];
  const byId = new Map(tr.map((t) => [t.id, t]));

  return base
    .map((e) => {
      const t = byId.get(e.id);
      return {
        id: e.id,
        data: { ...e.data, ...definedOnly(t?.data) },
        render: () => (t && hasBody(t) ? render(t) : render(e)),
      };
    })
    .sort((a, b) => {
      // Việc đang làm (không có end) lên trước, sau đó theo ngày bắt đầu mới nhất
      const endA = a.data.end ? time(a.data.end) : Infinity;
      const endB = b.data.end ? time(b.data.end) : Infinity;
      return endB - endA || time(b.data.start) - time(a.data.start);
    });
}

// ---------- projects ----------
export type Project = {
  id: string;
  data: CollectionEntry<"projects">["data"];
  render: () => ReturnType<typeof render>;
};

const STATUS_ORDER = { "in-progress": 0, done: 1, planned: 2 } as const;

export async function getProjects(lang: Lang): Promise<Project[]> {
  const base = await getCollection(
    "projects",
    (e) => SHOW_DRAFTS || !e.data.draft,
  );
  const tr = lang === "vi" ? await getCollection("projectsVi") : [];
  const byId = new Map(tr.map((t) => [t.id, t]));

  return base
    .map((e) => {
      const t = byId.get(e.id);
      return {
        id: e.id,
        data: { ...e.data, ...definedOnly(t?.data) },
        render: () => (t && hasBody(t) ? render(t) : render(e)),
      };
    })
    .sort(
      (a, b) =>
        STATUS_ORDER[a.data.status] - STATUS_ORDER[b.data.status] ||
        time(b.data.end ?? b.data.start) - time(a.data.end ?? a.data.start) ||
        a.data.title.localeCompare(b.data.title),
    );
}

export function progressOf(todo: { done: boolean }[]) {
  const total = todo.length;
  const done = todo.filter((t) => t.done).length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
}

export function allTags(projects: Project[]) {
  const count = new Map<string, number>();
  for (const p of projects)
    for (const t of p.data.tags) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag]) => tag);
}

// ---------- now ----------
/** Trang "Now": bản tiếng Việt nếu có thân bài, không thì tiếng Anh; ngày cập nhật luôn lấy từ bản gốc */
export async function getNow(lang: Lang) {
  const [base] = await getCollection("now");
  if (!base) return undefined;
  const tr = lang === "vi" ? (await getCollection("nowVi"))[0] : undefined;
  const { Content } = await (tr && hasBody(tr) ? render(tr) : render(base));
  return { updated: base.data.updated, Content };
}
