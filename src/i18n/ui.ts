export const languages = { en: "English", vi: "Tiếng Việt" } as const;
export type Lang = keyof typeof languages;
export const defaultLang: Lang = "en";

const en = {
  "site.description":
    "DevOps engineer in Ho Chi Minh City working on CI/CD, Linux servers and AWS.",
  "nav.experience": "Experience",
  "nav.projects": "Projects",
  "nav.skip": "Skip to content",
  "theme.toggle": "Toggle dark mode",
  "motion.toggle": "Pause background animation",
  "lang.switch": "Đọc bằng tiếng Việt",

  "home.now": "Currently",
  "a11y.newTab": "(opens in a new tab)",
  "home.about": "About",
  "home.focus": "Focus areas",
  "home.featured": "Selected projects",
  "home.allProjects": "All projects",
  "home.recent": "Experience",
  "home.allExperience": "Full experience",
  "home.skills": "Skills",
  "home.contact": "Get in touch",
  "home.contactText":
    "Email is the quickest way to reach me.\nHappy to connect.",
  "home.openToWork": "Open to opportunities",
  "home.viewCv": "View CV",

  "cv.download": "Download PDF",
  "cv.open": "Open PDF",
  "cv.close": "Close",
  "cv.page": "CV, page",

  "exp.title": "Experience",
  "exp.intro": "Where I've worked, what I did there, and the skills I use.",
  "exp.education": "Education",
  "exp.certifications": "Certifications",
  "exp.awards": "Awards",
  "exp.gpa": "GPA",
  "exp.verify": "Verify",
  "exp.evidence": "Evidence",

  "proj.title": "Projects",
  "proj.intro":
    "Infrastructure work first, then earlier data and software projects.",
  "proj.all": "All",
  "proj.filterStatus": "Filter by status",
  "proj.filterTag": "Filter by technology",
  "proj.allTags": "All tech",
  "proj.empty": "No projects match this filter.",
  "proj.groupInfra": "Infrastructure & DevOps",
  "proj.groupEarlier": "Earlier: data & software",
  "proj.repo": "Source",
  "proj.demo": "Live demo",
  "proj.role": "Role",
  "proj.period": "Period",
  "proj.grade": "Grade",
  "proj.status": "Status",
  "proj.stack": "Stack",
  "proj.todo": "Next steps",
  "proj.back": "Back to projects",
  "proj.view": "Details",

  "status.done": "Done",
  "status.in-progress": "In progress",
  "status.planned": "Planned",
  draft: "Draft",

  "proj.progress": "Progress",

  "date.present": "Present",
  "date.from": "From",
  "type.full-time": "Full-time",
  "type.part-time": "Part-time",
  "type.freelance": "Freelance",
  "type.internship": "Internship",
  "type.contract": "Contract",

  "404.title": "Page not found",
  "404.text": "The page you're looking for doesn't exist or has moved.",
  "404.home": "Go home",
  "footer.built": "All rights reserved",
  "nav.backToTop": "Back to top",
  "contact.phone": "Phone",
  "nav.knowledge": "Knowledge",
  "nav.now": "Now",
  "now.title": "Now",
  "now.intro":
    "What I'm focused on at the moment. I update this page every few months.",
  "now.what": "What is a now page?",
  "now.updated": "Last updated",
  "kb.title": "Knowledge",
  "kb.intro":
    "Notes on systems, networking, containers and the rest of the stack. Mostly things I had to look up more than once.",
  "kb.search": "Search titles and content…",
  "kb.searchLabel": "Search notes",
  "kb.filterCategory": "Filter by topic",
  "kb.all": "All",
  "kb.empty": "No notes yet.",
  "kb.noMatch": "No notes match your search.",
  "kb.overview": "Overview",
  "kb.moreSections": "more matching sections in this note",
  "kb.minRead": "min read",
  "kb.toc": "On this page",
  "kb.back": "All notes",
  "kb.more": "More on",
  "kb.copy": "Copy",
  "kb.copied": "Copied",
  "kb.writtenIn.en": "Written in English",
  "kb.writtenIn.vi": "Written in Vietnamese",
  "kb.cat.system": "Linux & Systems",
  "kb.cat.networking": "Networking",
  "kb.cat.containers": "Containers (Docker, Kubernetes)",
  "kb.cat.cloud": "Cloud",
  "kb.cat.iac": "Infrastructure as Code",
  "kb.cat.cicd": "CI/CD & GitOps",
  "kb.cat.observability": "Observability",
  "kb.cat.reliability": "Reliability & Incidents",
  "kb.cat.security": "Security",
  "kb.cat.database": "Databases",
  "kb.cat.storage": "Storage",
  "kb.cat.other": "Other",
} as const;

export type UIKey = keyof typeof en;

const vi: Record<UIKey, string> = {
  "site.description": "Kỹ sư DevOps ở TP.HCM, làm CI/CD, server Linux và AWS.",
  "nav.experience": "Kinh nghiệm",
  "nav.projects": "Dự án",
  "nav.skip": "Bỏ qua tới nội dung",
  "theme.toggle": "Bật/tắt chế độ tối",
  "motion.toggle": "Dừng nền chuyển động",
  "lang.switch": "Read in English",

  "home.now": "Hiện tại",
  "a11y.newTab": "(mở trong tab mới)",
  "home.about": "Giới thiệu",
  "home.focus": "Định hướng",
  "home.featured": "Dự án tiêu biểu",
  "home.allProjects": "Tất cả dự án",
  "home.recent": "Kinh nghiệm",
  "home.allExperience": "Xem toàn bộ",
  "home.skills": "Kỹ năng",
  "home.contact": "Liên hệ",
  "home.contactText":
    "Email là cách nhanh nhất để liên hệ với tôi.\nRất sẵn lòng kết nối.",
  "home.openToWork": "Đang tìm cơ hội mới",
  "home.viewCv": "Xem CV",

  "cv.download": "Tải PDF",
  "cv.open": "Mở PDF",
  "cv.close": "Đóng",
  "cv.page": "CV, trang",

  "exp.title": "Kinh nghiệm",
  "exp.intro":
    "Những nơi tôi đã làm, công việc cụ thể ở từng nơi và các kỹ năng tôi dùng.",
  "exp.education": "Học vấn",
  "exp.certifications": "Chứng chỉ",
  "exp.awards": "Thành tích",
  "exp.gpa": "GPA",
  "exp.verify": "Xác minh",
  "exp.evidence": "Minh chứng",

  "proj.title": "Dự án",
  "proj.intro":
    "Dự án hạ tầng trước, rồi tới các dự án dữ liệu và phần mềm trước đây.",
  "proj.all": "Tất cả",
  "proj.filterStatus": "Lọc theo trạng thái",
  "proj.filterTag": "Lọc theo công nghệ",
  "proj.allTags": "Mọi công nghệ",
  "proj.empty": "Không có dự án nào khớp bộ lọc.",
  "proj.groupInfra": "Hạ tầng & DevOps",
  "proj.groupEarlier": "Trước đây: dữ liệu & phần mềm",
  "proj.repo": "Mã nguồn",
  "proj.demo": "Bản demo",
  "proj.role": "Vai trò",
  "proj.period": "Thời gian",
  "proj.grade": "Điểm",
  "proj.status": "Trạng thái",
  "proj.stack": "Công nghệ",
  "proj.todo": "Việc tiếp theo",
  "proj.back": "Quay lại danh sách dự án",
  "proj.view": "Chi tiết",

  "status.done": "Đã xong",
  "status.in-progress": "Đang làm",
  "status.planned": "Dự định",
  draft: "Bản nháp",

  "proj.progress": "Tiến độ",

  "date.present": "Hiện tại",
  "date.from": "Từ",
  "type.full-time": "Toàn thời gian",
  "type.part-time": "Bán thời gian",
  "type.freelance": "Freelance",
  "type.internship": "Thực tập",
  "type.contract": "Hợp đồng",

  "404.title": "Không tìm thấy trang",
  "404.text": "Trang bạn tìm không tồn tại hoặc đã được chuyển đi.",
  "404.home": "Về trang chủ",
  "footer.built": "All rights reserved",
  "nav.backToTop": "Lên đầu trang",
  "contact.phone": "Điện thoại",
  "nav.knowledge": "Kiến thức",
  "nav.now": "Hiện tại",
  "now.title": "Hiện tại",
  "now.intro":
    "Những gì tôi đang tập trung lúc này. Trang này được cập nhật vài tháng một lần.",
  "now.what": 'Trang "now" là gì?',
  "now.updated": "Cập nhật lần cuối",
  "kb.title": "Kiến thức",
  "kb.intro":
    "Ghi chép về hệ thống, mạng, container và những phần khác của hạ tầng. Phần lớn là những thứ tôi đã phải tra lại hơn một lần.",
  "kb.search": "Tìm theo tiêu đề và nội dung…",
  "kb.searchLabel": "Tìm ghi chú",
  "kb.filterCategory": "Lọc theo chủ đề",
  "kb.all": "Tất cả",
  "kb.empty": "Chưa có ghi chú nào.",
  "kb.noMatch": "Không có ghi chú nào khớp.",
  "kb.overview": "Tổng quan",
  "kb.moreSections": "mục khác cũng khớp trong bài này",
  "kb.minRead": "phút đọc",
  "kb.toc": "Trong bài này",
  "kb.back": "Tất cả ghi chú",
  "kb.more": "Thêm về",
  "kb.copy": "Copy",
  "kb.copied": "Đã copy",
  "kb.writtenIn.en": "Bài viết bằng tiếng Anh",
  "kb.writtenIn.vi": "Bài viết bằng tiếng Việt",
  "kb.cat.system": "Linux & Hệ thống",
  "kb.cat.networking": "Mạng",
  "kb.cat.containers": "Container (Docker, Kubernetes)",
  "kb.cat.cloud": "Cloud",
  "kb.cat.iac": "Hạ tầng dưới dạng code (IaC)",
  "kb.cat.cicd": "CI/CD & GitOps",
  "kb.cat.observability": "Giám sát (Observability)",
  "kb.cat.reliability": "Độ tin cậy & sự cố",
  "kb.cat.security": "Bảo mật",
  "kb.cat.database": "Cơ sở dữ liệu",
  "kb.cat.storage": "Lưu trữ",
  "kb.cat.other": "Khác",
};

const dict: Record<Lang, Record<UIKey, string>> = { en, vi };

export function useTranslations(lang: Lang) {
  return (key: UIKey) => dict[lang][key] ?? en[key];
}

/** Đường dẫn theo ngôn ngữ: localePath("vi", "/projects") -> "/vi/projects/" */
export function localePath(lang: Lang, path = "/") {
  const clean = path.startsWith("/") ? path : `/${path}`;
  // Trang nằm ở thư mục (/knowledge/x/index.html): link thẳng tới URL có "/" cuối. Thiếu "/" thì
  // Cloudflare Pages trả 308 rồi mới tới trang thật, mỗi lần bấm mất thêm một vòng mạng (~150–200ms).
  // File (search.json, .pdf) giữ nguyên.
  const page =
    clean.endsWith("/") || /\.[a-z0-9]+$/i.test(clean) ? clean : `${clean}/`;
  if (lang === defaultLang) return page;
  return `/${lang}${page}`;
}

/** Bỏ tiền tố ngôn ngữ khỏi pathname: "/vi/projects" -> "/projects" */
export function stripLang(pathname: string) {
  const m = pathname.match(/^\/(vi)(\/|$)/);
  if (!m) return pathname || "/";
  const rest = pathname.slice(m[1].length + 1);
  return rest === "" ? "/" : rest;
}
