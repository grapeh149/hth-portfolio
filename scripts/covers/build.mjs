// Ảnh bìa dự án: vẽ bằng SVG theo token màu của site, chụp bằng Chrome headless.
//   npm run covers              tạo lại tất cả
//   npm run covers -- <slug>    chỉ một dự án
// Kết quả: src/assets/projects/<slug>-dark.png và <slug>-light.png (bìa 1920×1080).
// Chỉ vẽ điều có thật: kiến trúc theo bài viết, số liệu từ repo/báo cáo của dự án (nguồn ghi ở từng hàm).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const out = join(root, "src/assets/projects");
// Khổ ảnh bìa; hình trong bài tự khai báo { w, h, draw }
const W = 1280;
const H = 720;

// Token lấy từ src/styles/global.css (màu viền đậm hơn một chút vì ảnh bị thu nhỏ)
const THEMES = {
  // Theme tối (2026-12-01): nền ngả xanh lạnh, cùng họ với --bg/--surface trong global.css
  dark: {
    bg: "#11151c",
    panel: "#181d26",
    panel2: "#1f2530",
    line: "rgb(255 255 255 / 0.16)",
    faint: "rgb(255 255 255 / 0.08)",
    dot: "rgb(255 255 255 / 0.05)",
    text: "#e8ebf0",
    muted: "#9aa3b2",
    accent: "#5ad1a0",
    soft: "rgb(90 209 160 / 0.14)",
    onAccent: "#05130d",
    warn: "#e8b75a",
    warnSoft: "rgb(232 183 90 / 0.14)",
    neutral: "#5d626c",
  },
  // Theme sáng "blueprint" (2026-12-01): cùng token với [data-theme="light"] trong global.css
  light: {
    bg: "#f8fbfd",
    panel: "#eef3f8",
    panel2: "#e3ebf3",
    line: "#a8bccf",
    faint: "#cdd9e5",
    dot: "rgb(28 78 140 / 0.08)",
    text: "#0b1d30",
    muted: "#4a5d72",
    accent: "#0a6a4f",
    soft: "#d5ebe2",
    onAccent: "#ffffff",
    warn: "#845500",
    warnSoft: "#f3e6cb",
    neutral: "#9aaabb",
  },
};

let c; // token của theme đang vẽ
let theme;
const asset = (f) => pathToFileURL(join(here, "assets", f)).href;
const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- Nét vẽ dùng chung ----------
const text = (x, y, s, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 24}" fill="${o.fill ?? c.text}" font-weight="${o.weight ?? 500}" text-anchor="${o.anchor ?? "start"}"${o.mono ? ' class="mono"' : ""}${o.ls ? ` letter-spacing="${o.ls}"` : ""}>${esc(s)}</text>`;
const mono = (x, y, s, o = {}) =>
  text(x, y, s, { size: 20, fill: c.muted, weight: 450, ...o, mono: true });
const rect = (x, y, w, h, o = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 8}" fill="${o.fill ?? c.panel}" stroke="${o.stroke ?? c.line}" stroke-width="${o.sw ?? 1.5}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ""}/>`;
const bar = (x, y, w, h, fill, rx = 4) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`;
const path = (d, o = {}) =>
  `<path d="${d}" fill="${o.fill ?? "none"}" stroke="${o.stroke ?? c.neutral}" stroke-width="${o.sw ?? 2}"${o.dash ? ` stroke-dasharray="${o.dash}"` : ""} stroke-linecap="round" stroke-linejoin="round"${o.arrow ? ` marker-end="url(#${o.arrow === true ? "arr" : o.arrow})"` : ""}/>`;
const go = (d) => path(d, { stroke: c.accent, sw: 2.5, arrow: "arrA" });
const flow = (d) => path(d, { arrow: true });
/** Ô có tiêu đề (và dòng phụ) canh giữa */
const node = (x, y, w, h, title, sub, o = {}) =>
  rect(x, y, w, h, o.hot ? { fill: c.soft, stroke: c.accent, ...o } : o) +
  text(x + w / 2, y + h / 2 + (sub ? -4 : 9), title, {
    anchor: "middle",
    weight: 600,
    size: o.size ?? 26,
  }) +
  (sub
    ? mono(x + w / 2, y + h / 2 + 26, sub, {
        anchor: "middle",
        size: o.subSize ?? 18,
      })
    : "");
/** Hình trụ (database) */
const cyl = (x, y, w, h, title, sub, o = {}) => {
  const r = 16;
  const stroke = o.hot ? c.accent : c.line;
  const fill = o.hot ? c.soft : c.panel;
  return (
    `<path d="M${x} ${y + r} a${w / 2} ${r} 0 0 1 ${w} 0 v${h - 2 * r} a${w / 2} ${r} 0 0 1 ${-w} 0 z" fill="${c.bg}"/>` +
    path(
      `M${x} ${y + r} a${w / 2} ${r} 0 0 1 ${w} 0 v${h - 2 * r} a${w / 2} ${r} 0 0 1 ${-w} 0 z`,
      { fill, stroke, sw: 1.5 },
    ) +
    path(`M${x} ${y + r} a${w / 2} ${r} 0 0 0 ${w} 0`, { stroke, sw: 1.5 }) +
    text(x + w / 2, y + h / 2 + (sub ? 8 : 18), title, {
      anchor: "middle",
      weight: 600,
      size: o.size ?? 26,
    }) +
    (sub
      ? mono(x + w / 2, y + h / 2 + 38, sub, { anchor: "middle", size: 18 })
      : "")
  );
};
const check = (x, y, s = 1, col = c.accent) =>
  path(`M${x} ${y} l${6 * s} ${6 * s} l${12 * s} ${-13 * s}`, {
    stroke: col,
    sw: 3,
  });
const cross = (x, y, r = 8, col = c.warn) =>
  path(
    `M${x - r} ${y - r} L${x + r} ${y + r} M${x + r} ${y - r} L${x - r} ${y + r}`,
    { stroke: col, sw: 3 },
  );
/** Khung cửa sổ có ảnh chụp thật bên trong */
const shot = (id, x, y, w, h, href, o = {}) =>
  `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 8}"/></clipPath>` +
  `<image href="${href}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${id})"/>` +
  rect(x, y, w, h, { fill: "none", stroke: o.stroke ?? c.line, rx: o.rx ?? 8 });

// ---------- Sơ đồ dùng cho nhiều ngôn ngữ ----------
/** Luồng đặt sân: giữa là trạng thái đơn, trái là việc của khách, phải là việc của chủ sân/hệ thống */
function sportsFlow(t) {
  let s = "";
  const [lx, mx, rx] = [32, 290, 548];
  const w = 220;
  for (const [x, label] of [
    [lx, t.customer],
    [mx, t.status],
    [rx, t.other],
  ])
    s += text(x + w / 2, 58, label, {
      anchor: "middle",
      size: 24,
      weight: 650,
      fill: x === mx ? c.accent : c.text,
    });
  const cell = (x, y, lines, o = {}) => {
    let r = rect(x, y, w, 96, o);
    lines.forEach((l, i) => {
      r += text(x + w / 2, y + (lines.length > 1 ? 42 : 56) + i * 30, l, {
        anchor: "middle",
        size: 22,
      });
    });
    return r;
  };
  const rows = [92, 244, 396, 548];
  const st = ["PENDING_PAYMENT", "PENDING_CONFIRM", "CONFIRMED", "CHECKED_IN"];
  rows.forEach((y, i) => {
    s += rect(mx, y, w, 96, { fill: c.soft, stroke: c.accent });
    s += mono(mx + w / 2, y + 56, st[i], {
      anchor: "middle",
      size: 21,
      fill: c.text,
      weight: 600,
    });
    if (i < 3) s += go(`M${mx + w / 2} ${y + 98} V${y + 144}`);
  });
  const toMid = (y) => flow(`M${lx + w + 2} ${y + 48} H${mx - 8}`);
  const fromMid = (y) => flow(`M${mx - 2} ${y + 48} H${lx + w + 10}`);
  s += cell(lx, rows[0], t.pick) + toMid(rows[0]);
  s +=
    cell(rx, rows[0], t.free) +
    flow(`M${rx - 2} ${rows[0] + 48} H${mx + w + 10}`);
  s += cell(lx, rows[1], t.pay) + toMid(rows[1]);
  s +=
    cell(rx, rows[1], t.notify) +
    flow(`M${mx + w + 2} ${rows[1] + 48} H${rx - 8}`);
  s +=
    cell(rx, rows[2], t.confirm) +
    flow(`M${rx - 2} ${rows[2] + 48} H${mx + w + 10}`);
  s +=
    cell(lx, rows[2], [], { fill: c.warnSoft, stroke: c.warn }) +
    text(lx + w / 2, rows[2] + 42, t.cancel, { anchor: "middle", size: 22 }) +
    mono(lx + w / 2, rows[2] + 72, "CANCELLED", {
      anchor: "middle",
      fill: c.warn,
      weight: 600,
    });
  s += path(`M${mx - 2} ${rows[2] + 48} H${lx + w + 10}`, {
    dash: "5 6",
    arrow: true,
  });
  s +=
    cell(rx, rows[3], t.checkin) +
    flow(`M${rx - 2} ${rows[3] + 48} H${mx + w + 10}`);
  s += cell(lx, rows[3], t.review) + fromMid(rows[3]);
  return s;
}

// ---------- Từng dự án ----------
const covers = {
  // Bài viết: 4 nền tảng, runner tự dựng, cache layer, ECR, staging; 20 → 5 phút
  "pmax-ci-cd-self-hosted-runners"() {
    let s = "";
    const apps = ["CreativeOS", "MediaOS", "CompanyOS", "FinOS"];
    const ys = [72, 160, 248, 336];
    apps.forEach((a, i) => {
      s +=
        rect(64, ys[i], 200, 64) +
        text(164, ys[i] + 41, a, { anchor: "middle", weight: 600 });
      s += path(`M264 ${ys[i] + 32} C310 ${ys[i] + 32} 300 236 346 236`);
    });
    s += flow("M340 236 H362");
    s += rect(368, 56, 500, 360, {
      fill: c.panel,
      stroke: c.accent,
      dash: "6 7",
    });
    s += mono(392, 92, "self-hosted GitLab Runner", { fill: c.accent });
    const steps = ["build", "push", "deploy"];
    const sy = [116, 214, 312];
    steps.forEach((t, i) => {
      s += rect(392, sy[i], 230, 76, { fill: c.panel2 });
      s += mono(414, sy[i] + 46, String(i + 1), { fill: c.accent, size: 22 });
      s += text(448, sy[i] + 47, t, { weight: 600, size: 26 });
      if (i < 2) s += flow(`M507 ${sy[i] + 78} V${sy[i] + 96}`);
    });
    // Cache layer: các tấm xếp chồng
    for (let i = 3; i >= 0; i--) {
      const y = 112 + i * 13;
      s += path(`M742 ${y} l80 20 l-80 20 l-80 -20 z`, {
        fill: i === 0 ? c.soft : c.panel2,
        stroke: i === 0 ? c.accent : c.line,
        sw: 1.5,
      });
    }
    s += text(742, 222, "Docker layer cache", { anchor: "middle", size: 21 });
    s += path("M626 152 H656", { dash: "2 7" });
    // ECR, staging
    s += go("M622 252 H860 C912 252 872 146 918 146");
    s += cyl(930, 80, 286, 130, "AWS ECR", "images");
    s += node(930, 286, 286, 130, "staging", "4 platforms", { hot: true });
    s += go("M622 352 H918");
    // Thời gian, vẽ đúng tỉ lệ: 20 phút = 900px
    const x0 = 250;
    const k = 45;
    for (let m = 0; m <= 20; m += 5)
      s +=
        path(`M${x0 + m * k} 466 V632`, { stroke: c.faint, sw: 1.5 }) +
        mono(x0 + m * k, 664, m === 0 ? "0" : `${m} min`, {
          anchor: "middle",
          size: 18,
        });
    s +=
      text(64, 513, "by hand", { fill: c.muted }) +
      text(64, 601, "pipeline", { weight: 650 });
    s +=
      bar(x0, 480, 20 * k, 50, c.neutral) + bar(x0, 568, 5 * k, 50, c.accent);
    s += text(x0 + 24, 514, "about 20 minutes", {
      size: 24,
      weight: 600,
      fill: theme === "dark" ? "#ffffff" : "#0b1d30",
    });
    s += text(x0 + 5 * k + 20, 602, "about 5 minutes", {
      weight: 650,
      size: 26,
    });
    return s;
  },

  // Bài viết: RDS → CloudWatch → Grafana, 5 tín hiệu. Đường cong chỉ là minh hoạ, không phải số production.
  "pmax-rds-monitoring-grafana"() {
    let s = "";
    s += cyl(64, 96, 270, 160, "Amazon RDS", "PostgreSQL");
    s += flow("M199 260 V380");
    s +=
      mono(216, 314, "metrics", { size: 18 }) +
      mono(216, 342, "database logs", { size: 18 });
    s += node(64, 392, 270, 110, "CloudWatch", "one data source");
    s += go("M336 447 H398");
    s +=
      mono(64, 580, "staging first,", { size: 18 }) +
      mono(64, 608, "then production", { size: 18 });
    s += rect(410, 56, 806, 608, { fill: c.panel });
    s += text(436, 98, "Grafana", { weight: 650, size: 26 });
    s += mono(1190, 96, "schematic, not live data", {
      anchor: "end",
      size: 17,
    });
    s += path("M410 120 H1216", { stroke: c.faint, sw: 1.5 });
    // Đường cong giả ngẫu nhiên cố định (không có trục, không có số)
    const wave = (x, y, w, h, seed, kind) => {
      const n = 44;
      const pts = [];
      let r = seed;
      const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i <= n; i++) {
        const u = i / n;
        let v;
        if (kind === "cpu")
          v =
            0.35 +
            0.18 * Math.sin(u * 9) +
            0.28 * Math.exp(-(((u - 0.68) / 0.06) ** 2)) +
            0.08 * rnd();
        else if (kind === "conn")
          v =
            0.3 +
            (0.25 * Math.round(u * 5 + 0.6 * Math.sin(u * 14))) / 5 +
            0.04 * rnd();
        else if (kind === "disk") v = 0.86 - 0.5 * u + 0.01 * rnd();
        else
          v =
            0.22 +
            0.07 * rnd() +
            0.45 * Math.exp(-(((u - 0.3) / 0.03) ** 2)) +
            0.3 * Math.exp(-(((u - 0.82) / 0.04) ** 2));
        pts.push([x + u * w, y + h - v * h]);
      }
      const d =
        "M" + pts.map((p) => p.map((q) => q.toFixed(1)).join(" ")).join(" L");
      return (
        path(`${d} L${x + w} ${y + h} L${x} ${y + h} Z`, {
          fill: c.soft,
          stroke: "none",
          sw: 0,
        }) + path(d, { stroke: c.accent, sw: 2.5 })
      );
    };
    const pan = [
      ["CPU", "cpu", 434, 140, 7],
      ["Connections", "conn", 824, 140, 21],
      ["Storage left", "disk", 434, 316, 5],
      ["Latency", "lat", 824, 316, 99],
    ];
    for (const [label, kind, x, y, seed] of pan) {
      s += rect(x, y, 368, 160, { fill: c.bg, stroke: c.faint });
      s += text(x + 20, y + 36, label, { size: 21, weight: 550 });
      for (const g of [0, 1, 2])
        s += path(`M${x + 20} ${y + 60 + g * 40} H${x + 348}`, {
          stroke: c.faint,
          sw: 1,
        });
      s += wave(x + 20, y + 52, 328, 92, seed, kind);
    }
    s += rect(434, 492, 758, 148, { fill: c.bg, stroke: c.faint });
    s += text(454, 528, "Slow queries", { size: 21, weight: 550 });
    [
      ["SELECT", 480],
      ["UPDATE", 270],
      ["SELECT", 150],
    ].forEach(([q, w], i) => {
      const y = 546 + i * 29;
      s +=
        mono(454, y + 16, q, { size: 17 }) +
        bar(560, y + 2, w, 18, i === 0 ? c.accent : c.neutral, 4);
    });
    return s;
  },

  // Bài viết: Google Chat → bot → kiểm tra vai trò → PostgreSQL; audit log Google Sheets (user, action, status)
  "pmax-chat-bot-rbac"() {
    let s = "";
    s += rect(64, 72, 380, 576, { fill: c.panel });
    s += text(92, 118, "Google Chat", { weight: 650, size: 25 });
    s += path("M64 144 H444", { stroke: c.faint, sw: 1.5 });
    const bubble = (x, y, w, label, o = {}) =>
      rect(x, y, w, 62, {
        rx: 8,
        fill: o.bot ? c.bg : c.panel2,
        stroke: o.stroke ?? c.faint,
      }) +
      text(x + (o.icon ? 58 : 22), y + 39, label, { size: 22 }) +
      (o.icon === "ok"
        ? check(x + 22, y + 32)
        : o.icon === "no"
          ? cross(x + 32, y + 31)
          : "");
    s += mono(416, 190, "user A", { anchor: "end", size: 18 });
    s += bubble(226, 204, 190, "write record");
    s += mono(92, 304, "bot", { size: 18 });
    s += bubble(92, 318, 180, "saved", {
      bot: true,
      icon: "ok",
      stroke: c.accent,
    });
    s += mono(416, 424, "user B", { anchor: "end", size: 18 });
    s += bubble(226, 438, 190, "write record");
    s += mono(92, 538, "bot", { size: 18 });
    s += bubble(92, 552, 230, "not allowed", {
      bot: true,
      icon: "no",
      stroke: c.warn,
    });
    s += go("M446 190 H530");
    s += rect(542, 72, 266, 236, { fill: c.panel2, stroke: c.accent });
    s += text(675, 128, "bot", { anchor: "middle", weight: 650, size: 28 });
    s += mono(675, 160, "AWS Lightsail", { anchor: "middle", size: 18 });
    s += rect(570, 192, 210, 82, { fill: c.soft, stroke: c.accent });
    s += text(675, 242, "role check", {
      anchor: "middle",
      weight: 600,
      size: 25,
    });
    s += go("M782 222 C860 222 880 160 948 160");
    s += text(862, 158, "allowed", {
      size: 20,
      weight: 500,
      anchor: "middle",
      fill: c.accent,
    });
    s += cyl(960, 80, 256, 150, "PostgreSQL", "on AWS");
    s +=
      path("M782 254 H900", { stroke: c.warn, sw: 2.5 }) +
      path("M908 234 V274", { stroke: c.warn, sw: 4 });
    s += text(928, 282, "stops at the bot", {
      size: 20,
      weight: 500,
      fill: c.warn,
    });
    s += path("M675 310 V394", { arrow: true, dash: "6 7" });
    s += mono(696, 356, "every interaction", { size: 18 });
    // Audit log
    s += rect(500, 406, 716, 242, { fill: c.panel });
    s +=
      text(526, 448, "Audit log", { weight: 650, size: 25 }) +
      mono(1190, 446, "Google Sheets", { anchor: "end", size: 18 });
    const cols = [526, 776, 1010];
    const rows = [
      ["user", "action", "status"],
      ["user A", "write", "done"],
      ["user B", "write", "denied"],
    ];
    rows.forEach((r, i) => {
      const y = 474 + i * 58;
      s += path(`M500 ${y} H1216`, { stroke: c.faint, sw: 1.5 });
      r.forEach((v, j) => {
        const st = i > 0 && j === 2;
        if (st)
          s +=
            v === "done"
              ? check(cols[j], y + 28, 0.9)
              : cross(cols[j] + 8, y + 29, 7);
        s += mono(cols[j] + (st ? 32 : 0), y + 37, v, {
          size: i ? 21 : 19,
          fill: i ? c.text : c.muted,
        });
      });
    });
    return s;
  },

  // Ảnh chụp thật của site (scripts/covers/assets/site-*.png)
  "portfolio-site"() {
    const other = theme === "dark" ? "light" : "dark";
    let s = "";
    // Một cửa sổ, nửa trái theo theme của ảnh, phần phải là theme kia
    const [x, y, w, h] = [64, 56, 940, 595];
    const cut = 540;
    s += shot("w1", x, y, w, h, asset(`site-${other}.png`));
    s += `<clipPath id="half"><rect x="${x}" y="${y}" width="${cut}" height="${h}"/></clipPath>`;
    s += `<g clip-path="url(#half)">${shot("w2", x, y, w, h, asset(`site-${theme}.png`))}</g>`;
    s += path(`M${x + cut} ${y} V${y + h}`, { stroke: c.accent, sw: 2 });
    s += `<rect x="906" y="154" width="322" height="522" rx="26" fill="${c.bg}"/>`;
    s += shot("w3", 918, 166, 298, 498, asset(`site-mobile-${theme}.png`), {
      rx: 16,
    });
    return s;
  },

  // Bài viết: nguồn do người dùng khai báo → Airflow → MinIO (raw) / MySQL (processed) → Flask; container trên EC2, VPC tự thiết kế
  "saas-etl-platform"() {
    let s = "";
    s +=
      text(64, 110, "User-defined", { weight: 650, size: 25 }) +
      text(64, 142, "sources", { weight: 650, size: 25 });
    ["source A", "source B", "source C"].forEach((t, i) => {
      const y = 196 + i * 110;
      s +=
        rect(64, y, 196, 76) +
        mono(162, y + 46, t, { anchor: "middle", fill: c.text });
      s += path(
        `M260 ${y + 38} C320 ${y + 38} 320 344 372 344`,
        i === 1 ? {} : {},
      );
    });
    s += flow("M366 344 H388");
    s += rect(330, 56, 886, 608, { fill: "none", stroke: c.line, dash: "6 7" });
    s += mono(1192, 94, "AWS VPC · Docker on EC2", { anchor: "end" });
    s += rect(400, 168, 330, 352, { fill: c.panel, stroke: c.accent });
    s += text(424, 212, "Apache Airflow", { weight: 650, size: 25 });
    s += mono(424, 244, "scheduled DAG", { size: 18 });
    // DAG: extract → raw / processed
    const dag = [
      [424, 336, 112, "extract"],
      [594, 280, 112, "raw"],
      [594, 392, 112, "process"],
    ];
    s +=
      flow("M538 350 C566 350 556 306 584 306") +
      flow("M538 372 C566 372 556 418 584 418");
    for (const [x, y, w, t] of dag)
      s +=
        rect(x, y, w, 52, {
          fill: t === "extract" ? c.soft : c.panel2,
          stroke: t === "extract" ? c.accent : c.line,
        }) +
        mono(x + w / 2, y + 33, t, {
          anchor: "middle",
          fill: c.text,
          size: 19,
        });
    s += go("M708 306 C770 306 760 222 818 222");
    s += go("M708 418 C770 418 760 470 818 470");
    s += cyl(830, 148, 300, 144, "MinIO", "raw files, S3-compatible");
    s += cyl(830, 396, 300, 144, "MySQL", "processed data");
    s += node(830, 576, 300, 64, "Flask web app", "", { size: 23 });
    s += flow("M980 542 V566");
    return s;
  },

  // Ảnh chụp thật trang chủ ứng dụng (docs/screenshots/home, đã xoá tên người dùng) + .github/workflows/deploy.yml
  "sports-facility-management"() {
    let s = shot("land", 64, 48, 1152, 484, asset("sports-landing.png"));
    const steps = [
      ["JUnit 5 tests", "push to main"],
      ["docker build", "frontend + backend"],
      ["Azure ACR", "images by commit"],
      ["App Service × 2", "frontend + backend", true],
    ];
    steps.forEach(([title, sub, hot], i) => {
      const x = 64 + i * 298;
      s += node(x, 572, 258, 100, title, sub, { hot, size: 25 });
      if (i < 3) s += go(`M${x + 260} 622 H${x + 290}`);
    });
    return s;
  },

  // Hình trong bài Sports: luồng đặt sân, trạng thái lấy từ BookingService, PaymentService,
  // CheckInService và BookingScheduler của repo (hai bản ngôn ngữ)
  "sports-flow": {
    w: 800,
    h: 676,
    draw: () =>
      sportsFlow({
        customer: "Customer",
        status: "Booking status",
        other: "Owner / system",
        pick: ["Searches and", "picks a slot"],
        free: ["System checks the", "slot is still free"],
        pay: ["Pays the deposit", "through VNPay"],
        notify: ["Owner gets", "a notification"],
        cancel: "Can still cancel",
        confirm: ["Owner confirms, or", "the 00:01 job does"],
        review: ["Leaves a review"],
        checkin: ["Owner checks in", "on the day"],
      }),
  },
  "sports-flow-vi": {
    w: 800,
    h: 676,
    draw: () =>
      sportsFlow({
        customer: "Khách",
        status: "Trạng thái đơn",
        other: "Chủ sân / hệ thống",
        pick: ["Tìm sân,", "chọn khung giờ"],
        free: ["Hệ thống kiểm tra", "khung giờ còn trống"],
        pay: ["Trả tiền cọc", "qua VNPay"],
        notify: ["Chủ sân nhận", "thông báo"],
        cancel: "Vẫn huỷ được",
        confirm: ["Chủ sân xác nhận,", "hoặc job lúc 00:01"],
        review: ["Viết đánh giá"],
        checkin: ["Chủ sân check-in", "vào ngày đặt"],
      }),
  },

  // Số tính lại từ cust.csv + aum.csv của repo (113.066 khách), khớp báo cáo PDF
  "bank-region-performance"() {
    let s = "";
    const x0 = 220;
    const full = 996;
    const pair = (y, title, parts) => {
      let o = text(64, y, title, { weight: 650, size: 30 });
      ["customers", "deposits"].forEach((lab, r) => {
        const by = y + 34 + r * 112;
        o += text(64, by + 44, lab, { fill: c.muted, size: 25 });
        let x = x0;
        parts.forEach((p, i) => {
          const w = (p[r + 1] / 100) * full;
          const hot = p[3];
          o += bar(
            x,
            by,
            Math.max(w - 3, 3),
            70,
            hot ? c.accent : i % 2 ? c.neutral : c.panel2,
            4,
          );
          if (!hot && i % 2 === 0)
            o += rect(x, by, Math.max(w - 3, 3), 70, {
              rx: 4,
              fill: "none",
              stroke: c.line,
            });
          const v = `${p[r + 1].toFixed(p[r + 1] < 10 ? 1 : 0)}%`;
          if (w > 86) {
            const ink = hot
              ? c.onAccent
              : i % 2
                ? theme === "dark"
                  ? "#ffffff"
                  : "#0f1012"
                : c.text;
            o += text(x + 14, by + 31, p[0], {
              size: 19,
              weight: 600,
              fill: ink,
            });
            o += text(x + 14, by + 57, v, { size: 20, weight: 500, fill: ink });
          } else if (hot) {
            o += text(x0 + full, by + 94, `${p[0]} ${v}`, {
              size: 19,
              weight: 600,
              fill: c.accent,
              anchor: "end",
            });
          }
          x += w;
        });
      });
      return o;
    };
    s += pair(86, "By segment", [
      ["Regular", 80.63, 11.59],
      ["Silver", 16.16, 10.44],
      ["Gold", 3.21, 77.97, true],
    ]);
    s += path("M64 372 H1216", { stroke: c.faint, sw: 1.5 });
    s += pair(424, "By region", [
      ["Ho Chi Minh City", 33.65, 60.37, true],
      ["Hanoi", 33.74, 16.35],
      ["Other provinces", 32.61, 23.28],
    ]);
    return s;
  },

  // Báo cáo CUSTOMER360_RFM: số khách 262/212/158/136K, chi tiêu TB 17/60/70/16K. 1 chấm = 2.000 khách.
  "customer360-segmentation"() {
    let s = "";
    const q = [
      ["New", "Question marks", 136, 16, 108, 56, false],
      ["Champions", "Stars", 158, 70, 674, 56, true],
      ["Lost", "Dogs", 262, 17, 108, 352, false],
      ["Loyal", "Cash cows", 212, 60, 674, 352, true],
    ];
    for (const [name, bcg, cust, avg, x, y, hot] of q) {
      s += rect(x, y, 542, 272, {
        fill: hot ? c.soft : c.panel,
        stroke: hot ? c.accent : c.faint,
      });
      s += text(x + 24, y + 46, name, { weight: 650, size: 30 });
      s += mono(x + 24, y + 78, bcg, { size: 18 });
      s += text(x + 518, y + 46, `${cust}K customers`, {
        anchor: "end",
        size: 22,
        weight: 600,
      });
      s += mono(x + 518, y + 78, `${avg}K avg spend`, {
        anchor: "end",
        size: 18,
      });
      const n = Math.round(cust / 2);
      for (let i = 0; i < n; i++) {
        const cx = x + 32 + (i % 27) * 18.4;
        const cy = y + 118 + Math.floor(i / 27) * 27;
        s += `<circle cx="${cx.toFixed(1)}" cy="${cy}" r="6" fill="${hot ? c.accent : c.neutral}"/>`;
      }
    }
    s += `<g transform="translate(78 340) rotate(-90)">${mono(0, 0, "recent purchases →", { anchor: "middle", size: 19 })}</g>`;
    s += mono(662, 668, "frequency + spend →", { anchor: "middle", size: 19 });
    s += mono(1216, 668, "1 dot = 2,000 customers", {
      anchor: "end",
      size: 17,
    });
    return s;
  },

  // figure/confusion_matrix.jpg và eval.jpg của repo (7.932 mẫu kiểm thử)
  "house-price-prediction"() {
    let s = "";
    const lab = ["High", "Low", "Average"];
    const m = [
      [2225, 76, 354],
      [64, 2143, 445],
      [355, 356, 1914],
    ];
    const x0 = 210;
    const y0 = 110;
    const w = 168;
    s += mono(x0 + w * 1.5, 56, "predicted", { anchor: "middle", size: 19 });
    s += `<g transform="translate(80 ${y0 + w * 1.5 + 8}) rotate(-90)">${mono(0, 0, "actual", { anchor: "middle", size: 19 })}</g>`;
    lab.forEach((l, i) => {
      s += text(x0 + w * i + w / 2, y0 - 16, l, {
        anchor: "middle",
        size: 23,
        weight: 600,
      });
      s += text(x0 - 18, y0 + w * i + w / 2 + 8, l, {
        anchor: "end",
        size: 23,
        weight: 600,
      });
    });
    m.forEach((r, i) =>
      r.forEach((v, j) => {
        const x = x0 + j * w;
        const y = y0 + i * w;
        const d = i === j;
        s += rect(x + 3, y + 3, w - 6, w - 6, {
          fill: c.panel,
          stroke: c.faint,
        });
        s += `<rect x="${x + 3}" y="${y + 3}" width="${w - 6}" height="${w - 6}" rx="8" fill="${c.accent}" fill-opacity="${d ? 1 : (v / 2225).toFixed(3)}"/>`;
        s += text(x + w / 2, y + w / 2 + 11, v.toLocaleString("en-US"), {
          anchor: "middle",
          size: 32,
          weight: 650,
          fill: d ? c.onAccent : c.text,
        });
      }),
    );
    const rx = 800;
    s += text(rx, 190, "79%", {
      size: 112,
      weight: 650,
      fill: c.accent,
      ls: -4,
    });
    s += text(rx, 238, "accuracy on 7,932 test listings", {
      size: 23,
      fill: c.muted,
    });
    s += path(`M${rx} 290 H1216`, { stroke: c.faint, sw: 1.5 });
    s += text(rx, 342, "F1 score by price class", { size: 23, weight: 600 });
    [
      ["High", 0.84],
      ["Low", 0.82],
      ["Average", 0.71],
    ].forEach(([l, v], i) => {
      const y = 378 + i * 78;
      s += text(rx, y + 30, l, { size: 23, fill: c.muted });
      s +=
        bar(rx + 112, y + 6, 220, 32, c.panel2) +
        bar(rx + 112, y + 6, 220 * v, 32, c.accent);
      s += text(1216, y + 31, v.toFixed(2), {
        size: 25,
        weight: 650,
        anchor: "end",
      });
    });
    return s;
  },
};

const font = (pkg, file) =>
  pathToFileURL(
    join(root, "node_modules/@fontsource-variable", pkg, "files", file),
  ).href;
const html = (body, W, H) => `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url("${font("inter", "inter-latin-opsz-normal.woff2")}") format("woff2");font-weight:100 900}
@font-face{font-family:Inter;src:url("${font("inter", "inter-vietnamese-opsz-normal.woff2")}") format("woff2");font-weight:100 900;unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB}
@font-face{font-family:JBM;src:url("${font("jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2")}") format("woff2");font-weight:100 800}
*{margin:0}body{width:${W}px;height:${H}px;overflow:hidden;background:${c.bg}}
svg{display:block}text{font-family:Inter,sans-serif;letter-spacing:-.01em}.mono{font-family:JBM,monospace;letter-spacing:0}
</style><svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="12" cy="12" r="1.2" fill="${c.dot}"/></pattern>
${[
  ["arr", c.neutral],
  ["arrA", c.accent],
]
  .map(
    ([id, f]) =>
      `<marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="${f}"/></marker>`,
  )
  .join("")}
</defs>
<rect width="${W}" height="${H}" fill="${c.bg}"/><rect width="${W}" height="${H}" fill="url(#dots)"/>
${body}</svg>`;

const only = process.argv.slice(2);
const bad = only.filter((s) => !covers[s]);
if (bad.length) {
  console.error(
    `Không có ảnh bìa cho: ${bad.join(", ")}\nCó: ${Object.keys(covers).join(", ")}`,
  );
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "covers-"));
try {
  for (const slug of only.length ? only : Object.keys(covers))
    for (theme of Object.keys(THEMES)) {
      c = THEMES[theme];
      const entry = covers[slug];
      const { w, h, draw } =
        typeof entry === "function" ? { w: W, h: H, draw: entry } : entry;
      const f = join(tmp, `${slug}-${theme}.html`);
      const png = join(out, `${slug}-${theme}.png`);
      writeFileSync(f, html(draw(), w, h));
      execFileSync(
        process.env.CHROME ?? "google-chrome",
        [
          "--headless=new",
          "--disable-gpu",
          "--hide-scrollbars",
          "--allow-file-access-from-files",
          `--user-data-dir=${join(tmp, "profile")}`,
          "--force-device-scale-factor=1.5",
          `--window-size=${w},${h}`,
          "--virtual-time-budget=2000",
          `--screenshot=${png}`,
          pathToFileURL(f).href,
        ],
        { stdio: "ignore" },
      );
      console.log(png.replace(`${root}/`, ""));
    }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
