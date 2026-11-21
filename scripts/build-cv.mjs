// Build CV công khai cho site: CV_full.tex -> public/CV_HoangThaiHuy.pdf
//
// - Làm trên bản sao trong thư mục tạm, KHÔNG sửa CV_full.tex.
// - Giữ nguyên số điện thoại như CV_full.tex. Muốn bỏ dòng \faPhone: HIDE_PHONE=1 npm run cv
// - Biên dịch bằng XeLaTeX + fontspec thay cho pdfLaTeX + vntex (máy không cần gói vntex).
//
// Chạy: npm run cv

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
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
const keepPhone = process.env.HIDE_PHONE !== "1";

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
