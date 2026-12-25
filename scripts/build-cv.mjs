// Build CV công khai cho site: CV_full.tex -> public/CV_HoangThaiHuy.pdf
//
// - Làm trên bản sao trong thư mục tạm, KHÔNG sửa CV_full.tex.
// - Giữ nguyên số điện thoại như CV_full.tex. Muốn bỏ dòng \faPhone: HIDE_PHONE=1 npm run cv
// - Biên dịch bằng XeLaTeX + fontspec thay cho pdfLaTeX + vntex (máy không cần gói vntex).
//
// - Xuất thêm từng trang PDF thành SVG ở src/assets/cv/ cho pop-up xem CV ở trang chủ, cần pdftocairo, pdftotext (poppler-utils).
//
// Chạy: npm run cv
//       npm run cv -- --pages-only   (chỉ xuất lại SVG từ PDF đang có, không biên dịch LaTeX)

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = join(root, "CV_full.tex");
const output = join(root, "public", "CV_HoangThaiHuy.pdf");
const pagesDir = join(root, "src", "assets", "cv");
const keepPhone = process.env.HIDE_PHONE !== "1";

// PDF -> src/assets/cv/page-1.svg, page-2.svg... (vector: chữ nét ở mọi cỡ, không có khung màu quanh link)
// Cắt lề giấy còn 20pt quanh phần chữ (vị trí chữ lấy từ pdftotext -bbox): pop-up gọn hơn, đỡ phải cuộn qua khoảng trắng.
const PAGE_PADDING = 20;
function exportPages() {
  rmSync(pagesDir, { recursive: true, force: true });
  mkdirSync(pagesDir, { recursive: true });
  const bbox = execFileSync("pdftotext", ["-bbox", output, "-"], {
    encoding: "utf8",
  });
  const pages = bbox.match(/<page [\s\S]*?<\/page>/g) ?? [];
  pages.forEach((words, i) => {
    const page = String(i + 1);
    const file = join(pagesDir, `page-${page}.svg`);
    execFileSync("pdftocairo", ["-svg", "-f", page, "-l", page, output, file]);

    const edge = (name) =>
      [...words.matchAll(new RegExp(`${name}="([\\d.]+)"`, "g"))].map((m) =>
        Number(m[1]),
      );
    const x = Math.floor(Math.min(...edge("xMin")) - PAGE_PADDING);
    const y = Math.floor(Math.min(...edge("yMin")) - PAGE_PADDING);
    const width = Math.ceil(Math.max(...edge("xMax")) + PAGE_PADDING) - x;
    const height = Math.ceil(Math.max(...edge("yMax")) + PAGE_PADDING) - y;
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        /width="[^"]*" height="[^"]*" viewBox="[^"]*"/,
        `width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}"`,
      ),
    );
  });
  console.log(
    `Đã xuất ${pages.length} trang SVG vào ${pagesDir.replace(root + "/", "")}/`,
  );
}

if (process.argv.includes("--pages-only")) {
  exportPages();
  process.exit(0);
}

let tex = readFileSync(source, "utf8");

// pdfLaTeX + vntex -> XeLaTeX + fontspec
tex = tex
  .replace(/^\\usepackage\[utf8\]\{inputenc\}\s*\n/m, "")
  .replace(/^\\usepackage\[T1\]\{fontenc\}\s*\n/m, "")
  .replace(/^\\usepackage\{vntex\}\s*$/m, "\\usepackage{fontspec}");
if (!/\\usepackage\{fontspec\}/.test(tex)) {
  tex = tex.replace(
    /\\begin\{document\}/,
    "\\usepackage{fontspec}\n\\begin{document}",
  );
}

if (!keepPhone) {
  tex = tex
    .split("\n")
    .filter((line) => !line.includes("\\faPhone"))
    .join("\n");
  if (/\\faPhone|\+84\s?\d/.test(tex)) {
    console.error(
      "Vẫn còn số điện thoại trong CV, dừng lại để không đăng nhầm.",
    );
    process.exit(1);
  }
}

const work = mkdtempSync(join(tmpdir(), "cv-build-"));
let ok = false;
try {
  writeFileSync(join(work, "cv.tex"), tex);
  // Chạy 2 lần để link/tham chiếu ổn định
  for (let i = 0; i < 2; i++) {
    execFileSync(
      "xelatex",
      ["-interaction=nonstopmode", "-halt-on-error", "cv.tex"],
      {
        cwd: work,
        stdio: "ignore",
      },
    );
  }
  copyFileSync(join(work, "cv.pdf"), output);
  ok = true;
  console.log(
    `Đã tạo ${output.replace(root + "/", "")}${keepPhone ? " (có số điện thoại)" : " (đã bỏ số điện thoại)"}`,
  );
} catch {
  console.error(`Biên dịch LaTeX lỗi. Xem log: ${join(work, "cv.log")}`);
  process.exitCode = 1;
} finally {
  if (ok) rmSync(work, { recursive: true, force: true });
}

if (ok) exportPages();
