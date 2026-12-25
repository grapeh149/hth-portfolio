---
# Thông tin chung (bản tiếng Anh, đủ field). Bản dịch: ./vi/profile.md
# Nguồn: CV_full.tex (bản chính), bổ sung từ CV_Infras.tex.
name: Hoang Thai Huy
role: DevOps / System / Infrastructure
headline: I run Linux servers, CI/CD pipelines and cloud infrastructure, and I like building systems that scale and stay up.
location: Ho Chi Minh City, Vietnam
email: hoangthaihuy.work@gmail.com
phone: "+84 902 650 802"
cv: /CV_HoangThaiHuy.pdf   # tạo/cập nhật bằng: npm run cv (từ CV_full.tex)
openToWork: false
focus:
  - Private & public cloud
  - Distributed storage
  - HPC networking
  - CI/CD & GitOps
  - Observability
links:
  - { label: GitHub, url: "https://github.com/grapeh149", icon: github }
  - { label: LinkedIn, url: "https://linkedin.com/in/grapeh149", icon: linkedin }

# Mỗi nhóm một ô; số nhóm chẵn thì lưới đẹp nhất.
# Phần tử có dấu phẩy phải đặt trong ngoặc kép.
# Theo CV_Infras.tex (bản CV hướng hạ tầng). Phần tử có dấu phẩy phải đặt trong ngoặc kép.
skills:
  - group: Linux & Systems
    items: [Linux administration, SSH keys, Firewall rules]
  - group: Networking
    items: [TCP/IP, DNS, Subnetting, AWS VPC & subnets, "Cloudflare (DNS, TLS, proxy)"]
  - group: Containers & VMs
    items: [Docker, Docker Compose, "GitLab Runner (Docker executor)", AWS EC2 & Lightsail instances]
  - group: Automation & CI/CD
    items: [Bash, Python, YAML, Git, GitLab CI/CD, GitHub Actions]
  - group: Cloud & Monitoring
    items:
      - "AWS (EC2, Lightsail, VPC, IAM, S3, ECR, RDS, CloudWatch)"
      - Grafana
      - Azure (familiar)
      - Google Cloud (familiar)
  - group: Data & Other
    items: [PostgreSQL, MySQL, SQL Server, Apache Airflow, BigQuery, SQL, Java]
  # Đang học: chủ đề có bài trong tab Knowledge, chưa dùng ở công việc (không ghi là kỹ năng thành thạo)
  - group: Learning
    items: [Kubernetes (k3s), Terraform, Ansible, Ceph, Prometheus & Loki, Nginx]

education:
  - school: Ho Chi Minh City Open University (HCMCOU)
    degree: Bachelor of Computer Science (Major in Data Science)
    start: 2022-09-01
    end: 2026-07-01
    gpa: 3.29/4.0
    logo: ../../assets/logos/hcmcou.png
    details: "Relevant coursework: Data Structures & Algorithms, Statistics, Database, Database Management, Systems Analysis and Design, Cloud Computing, Data Analysis, Data Mining."

certifications:
  - name: Data Engineer Certificate
    issuer: DataCamp
    date: 2026-06-01
    url: "https://www.datacamp.com/certificate/DE0011001291436"
  - name: EF SET English 74/100 (C2)
    issuer: EF SET
    date: 2026-05-01
    url: "https://cert.efset.org/aBML4m"
  - name: TOEIC Listening & Reading 815/990
    issuer: IIG Vietnam
    date: 2026-05-01
    url: "https://drive.google.com/file/d/1cyHTY4FFf2Yc3tYrhQ08RG9F0vTyRybD/view?usp=drivesdk"
  - name: Big Data Course Certificate
    issuer: Samsung Innovation Campus
    date: 2024-08-01
    url: "https://drive.google.com/file/d/1lXbTS9jAijK_viXpHmDjwY0Xh-YXEQoG/view?usp=sharing"

awards:
  - name: Outstanding Student of the Year 2025
    issuer: HCMC Open University
    url: "https://drive.google.com/file/d/15R5zmS16VtYDC0hZzMjO7CuivG5Pm84p/view?usp=sharing"
  - name: Scholarships in 5 of 11 semesters
    issuer: HCMC Open University
    detail: 70%–100% of tuition fees each semester
    url: "https://drive.google.com/file/d/1uzJkZnXaNlMMs-WSmn2e9g4SALC8wi0M/view?usp=sharing"
  - name: Certificate of Merit for Outstanding University Entrance Examination Performance
    issuer: Ho Chi Minh City Civil Servants' Trade Union
    detail: Công đoàn Viên chức Thành phố Hồ Chí Minh
---

I'm a DevOps engineer at PMAX in Ho Chi Minh City. I graduated from HCMC Open University in 2026 with a degree in Computer Science, majoring in Data Science.

Most of my day goes to CI/CD and servers. I run our self-hosted GitLab Runners on VPS and AWS Lightsail, maintain the pipelines that deploy CreativeOS, MediaOS, CompanyOS and FinOS, handle DNS and TLS on Cloudflare, and watch our RDS PostgreSQL databases in Grafana. Before this I worked with data at GiaoHangNhanh and FPT Information System, which still helps when I need to work out what a service needs from the infrastructure under it.

I want systems that scale, don't waste resources, and are easy to bring back when something breaks: I automate the repetitive parts, write runbooks, and dry-run every change before it goes out. Next I want to go deeper into private and public cloud, distributed storage and HPC networking, and I keep what I learn as runbook-style notes in [Knowledge](/knowledge/).
