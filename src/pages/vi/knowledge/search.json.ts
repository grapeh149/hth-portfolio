import type { APIRoute } from "astro";
import { buildSearchIndex } from "@/lib/knowledge-search";

// Chỉ mục tìm kiếm toàn văn của tab Knowledge (vi). Tạo lúc build; trang chỉ tải khi người dùng bắt đầu tìm.
export const GET: APIRoute = async () =>
  new Response(JSON.stringify(await buildSearchIndex("vi")), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
