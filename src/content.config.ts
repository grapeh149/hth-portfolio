import { defineCollection, type SchemaContext } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";
import { KNOWLEDGE_CATEGORIES } from "./lib/knowledge-categories";

/*
 * Cấu trúc nội dung
 * - File tiếng Anh (gốc, đủ field):     src/content/<collection>/<slug>.md
 * - Bản dịch tiếng Việt (tuỳ chọn):     src/content/<collection>/vi/<slug>.md
 *   Bản dịch chỉ chứa field chữ + thân bài. Field nào bỏ trống sẽ lấy từ bản tiếng Anh.
 */

const link = z.object({
  label: z.string(),
  url: z.url(),
  icon: z
    .enum(["github", "linkedin", "mail", "globe", "file"])
    .default("globe"),
});

const skillGroup = z.object({
  group: z.string(),
  items: z.array(z.string()).min(1),
});

const education = (image: SchemaContext["image"]) =>
  z.object({
    school: z.string(),
    degree: z.string(),
    start: z.coerce.date(),
    end: z.coerce.date().optional(),
    details: z.string().optional(),
    gpa: z.string().optional(),
    url: z.url().optional(),
    logo: image().optional(), // logo trường: PNG vuông nền trong suốt (chỉ dùng alpha, màu lấy theo --accent), trong src/assets/logos/
  });

const credential = z.object({
  name: z.string(),
  issuer: z.string().optional(), // tổ chức cấp
  date: z.coerce.date().optional(), // ngày cấp (hiện dạng tháng/năm)
  detail: z.string().optional(),
  url: z.url().optional(), // link xác minh / minh chứng
});

const todo = z.object({ text: z.string(), done: z.boolean().default(false) });

// ---------- profile ----------
const profile = defineCollection({
  loader: glob({ base: "./src/content/profile", pattern: "*.md" }),
  schema: ({ image }) =>
    z.object({
      name: z.string(),
      role: z.string(),
      headline: z.string(),
      location: z.string(),
      email: z.email().optional(),
      phone: z.string().optional(), // hiện dạng chữ, link tel: tự bỏ khoảng trắng
      avatar: z.string().optional(),
      cv: z.string().optional(),
      openToWork: z.boolean().default(false),
      focus: z.array(z.string()).default([]),
      links: z.array(link).default([]),
      skills: z.array(skillGroup).default([]),
      education: z.array(education(image)).default([]),
      certifications: z.array(credential).default([]),
      awards: z.array(credential).default([]),
    }),
});

const profileVi = defineCollection({
  loader: glob({ base: "./src/content/profile/vi", pattern: "*.md" }),
  schema: ({ image }) =>
    z.object({
      role: z.string().optional(),
      headline: z.string().optional(),
      location: z.string().optional(),
      focus: z.array(z.string()).optional(),
      skills: z.array(skillGroup).optional(),
      education: z.array(education(image)).optional(),
      certifications: z.array(credential).optional(),
      awards: z.array(credential).optional(),
    }),
});

// ---------- experience ----------
const experience = defineCollection({
  loader: glob({ base: "./src/content/experience", pattern: "*.md" }),
  schema: z.object({
    title: z.string(),
    company: z.string(),
    companyUrl: z.url().optional(),
    type: z
      .enum(["full-time", "part-time", "freelance", "internship", "contract"])
      .optional(),
    location: z.string().optional(),
    start: z.coerce.date(),
    end: z.coerce.date().optional(), // bỏ trống = hiện tại
    tags: z.array(z.string()).default([]),
    summary: z.string(),
    draft: z.boolean().default(false),
  }),
});

const experienceVi = defineCollection({
  loader: glob({ base: "./src/content/experience/vi", pattern: "*.md" }),
  schema: z.object({
    title: z.string().optional(),
    location: z.string().optional(),
    summary: z.string().optional(),
  }),
});

// ---------- projects ----------
const projects = defineCollection({
  loader: glob({ base: "./src/content/projects", pattern: "*.md" }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      status: z.enum(["done", "in-progress", "planned"]),
      start: z.coerce.date().optional(),
      end: z.coerce.date().optional(),
      role: z.string().optional(),
      tags: z.array(z.string()).default([]),
      summary: z.string(),
      repo: z.url().optional(),
      demo: z.url().optional(),
      // Ảnh bìa 16:9 trong src/assets/projects/ (tạo bằng `npm run covers`): bản tối, bản sáng và mô tả cho trình đọc màn hình
      cover: image().optional(),
      coverLight: image().optional(),
      coverAlt: z.string().optional(),
      grade: z.string().optional(),
      featured: z.boolean().default(false),
      // Thứ tự trong lưới Bento trang chủ (nhỏ lên trước); ô đầu tiên là ô lớn
      order: z.number().optional(),
      // Nhóm trên trang Projects: hạ tầng/DevOps, hay dự án trước đây (dữ liệu, phần mềm, bài tập)
      area: z.enum(["infra", "earlier"]).default("infra"),
      // Một câu ngắn cho card trên trang chủ (không có thì dùng summary)
      tagline: z.string().optional(),
      // Con số kết quả hiện cỡ lớn ở ô lớn của Bento, VD { value: "20 → 5 min", label: "..." }
      metric: z.object({ value: z.string(), label: z.string() }).optional(),
      todo: z.array(todo).default([]),
      draft: z.boolean().default(false),
    }),
});

const projectsVi = defineCollection({
  loader: glob({ base: "./src/content/projects/vi", pattern: "*.md" }),
  schema: z.object({
    title: z.string().optional(),
    role: z.string().optional(),
    summary: z.string().optional(),
    tagline: z.string().optional(),
    coverAlt: z.string().optional(),
    metric: z.object({ value: z.string(), label: z.string() }).optional(),
    todo: z.array(todo).optional(),
  }),
});

// ---------- knowledge (ghi chú kiến thức) ----------
const knowledge = defineCollection({
  loader: glob({ base: "./src/content/knowledge", pattern: "*.md" }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    category: z.enum(KNOWLEDGE_CATEGORIES),
    tags: z.array(z.string()).default([]),
    created: z.coerce.date(),
    updated: z.coerce.date().optional(),
    lang: z.enum(["en", "vi"]).default("en"), // ngôn ngữ viết file gốc
    draft: z.boolean().default(false),
  }),
});

const knowledgeVi = defineCollection({
  loader: glob({ base: "./src/content/knowledge/vi", pattern: "*.md" }),
  schema: z.object({
    title: z.string().optional(),
    summary: z.string().optional(),
  }),
});

// ---------- now (trang "Hiện tại") ----------
const now = defineCollection({
  loader: glob({ base: "./src/content/now", pattern: "*.md" }),
  schema: z.object({ updated: z.coerce.date() }),
});

const nowVi = defineCollection({
  loader: glob({ base: "./src/content/now/vi", pattern: "*.md" }),
  schema: z.object({}),
});

export const collections = {
  profile,
  profileVi,
  experience,
  experienceVi,
  projects,
  projectsVi,
  knowledge,
  knowledgeVi,
  now,
  nowVi,
};
