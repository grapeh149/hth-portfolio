import type { APIRoute } from "astro";
import { buildSearchIndex } from "@/lib/knowledge-search";

// Chỉ mục tìm kiếm toàn văn của tab Knowledge (en). Tạo lúc build; trang chỉ tải khi người dùng bắt đầu tìm.
export const GET: APIRoute = async () =>
  new Response(JSON.stringify(await buildSearchIndex("en")), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
