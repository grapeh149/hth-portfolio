// Danh sách chủ đề của mục Knowledge. Thêm chủ đề mới: thêm vào đây,
// rồi thêm nhãn `kb.cat.<tên>` cho cả en và vi trong src/i18n/ui.ts.
// Thứ tự ở đây = thứ tự các nhóm trên trang /knowledge.
export const KNOWLEDGE_CATEGORIES = [
  "system",
  "networking",
  "containers",
  "cloud",
  "iac",
  "cicd",
  "observability",
  "reliability",
  "security",
  "database",
  "storage",
  "other",
] as const;

export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];
