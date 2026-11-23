---
title: "Chứng chỉ TLS và quản lý secret: niềm tin hoạt động thế nào, sửa lỗi chứng chỉ, tự động hoá, và giữ secret an toàn"
summary: Client quyết định tin một server ra sao, bên trong chứng chỉ và chuỗi chứng chỉ có gì, các lệnh openssl cần dùng, những thông báo lỗi thật đằng sau TLS hỏng và ý nghĩa của từng cái, vì sao gia hạn chứng chỉ giờ bắt buộc phải tự động, và cách lưu, cấp phát, xoay vòng secret cũng như xử lý khi secret bị lộ.
---

Dành cho người vận hành dịch vụ HTTPS hoặc phải giữ thông tin bí mật. Các lệnh và thông báo lỗi trong bài lấy từ một môi trường thử nghiệm: một root CA riêng, một intermediate CA và một chứng chỉ server, phục vụ bằng `openssl s_server` và kiểm bằng OpenSSL 3.5.9, curl 8.18 (Fedora 44) và curl 8.14 (Alpine 3.22), chạy lại ngày 23/11/2026. Ví dụ SOPS đã được chạy với SOPS 3.11 và age.

## Client quyết định tin một server như thế nào

Trong lúc bắt tay TLS, server gửi chứng chỉ của nó, cùng các chứng chỉ intermediate nằm giữa nó và root. Client kiểm bốn điều:

1. **Chuỗi chứng chỉ**: mỗi chứng chỉ được ký bởi chứng chỉ ở trên, và kết thúc ở một **root CA mà client đã tin sẵn** (trong trust store của hệ điều hành hoặc trình duyệt, hoặc file `--cacert` bạn truyền vào).
2. **Tên**: hostname bạn kết nối tới phải nằm trong **Subject Alternative Name** (SAN) của chứng chỉ. Client hiện đại bỏ qua trường Common Name cũ.
3. **Ngày**: thời điểm hiện tại phải nằm giữa `notBefore` và `notAfter`.
4. **Mục đích**: chứng chỉ phải được phép dùng để xác thực server.

Chuỗi chứng chỉ trong môi trường thử, từ trên xuống:

```plaintext
 Root CA           nằm trong trust store của client,
    │ ký           server không bao giờ gửi
    ▼
 Intermediate CA   server phải gửi; thiếu nó thì curl báo
    │ ký           unable to get local issuer certificate
    ▼
 app.example.com   server gửi; client kiểm tên (SAN),
                   thời hạn và mục đích sử dụng
```

Thêm hai chi tiết giải thích được nhiều sự cố:

- **SNI**: client gửi hostname nó muốn ngay trong lúc bắt tay, nhờ vậy một địa chỉ IP phục vụ được nhiều chứng chỉ. Không có SNI (client cũ, `openssl s_client` thiếu `-servername`) bạn có thể nhận chứng chỉ mặc định của server.
- **Server phải gửi cả intermediate.** Client chỉ có root. Cấu hình server với "full chain" (chứng chỉ server, tiếp theo là các intermediate), và đừng bao giờ trông chờ client có sẵn intermediate: trình duyệt thường tự bù intermediate còn thiếu, còn curl, Java, Go và phần lớn client khác thì không.

## Các lệnh sẽ dùng

```bash
# Server thực sự trả về cái gì? (chuỗi chứng chỉ, bên cấp, kết quả xác minh)
openssl s_client -connect app.example.com:443 -servername app.example.com -showcerts </dev/null

# Xem một file chứng chỉ
openssl x509 -in app.pem -noout -subject -issuer -dates -ext subjectAltName

# 30 ngày nữa còn hạn không? (mã thoát 0 = còn, 1 = hết)
openssl x509 -in app.pem -noout -checkend $((30 * 86400))

# Xác minh chuỗi với một root, có truyền kèm intermediate
openssl verify -CAfile root.pem -untrusted intermediate.pem app.pem

# Private key này có thuộc về chứng chỉ này không? (hai giá trị hash phải trùng nhau)
openssl x509 -noout -pubkey -in app.pem | sha256sum
openssl pkey -pubout -in app.key | sha256sum

# Key mới và certificate signing request có SAN
openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -keyout app.key -out app.csr -subj "/CN=app.example.com" \
  -addext "subjectAltName=DNS:app.example.com,DNS:www.app.example.com"
openssl req -in app.csr -noout -text | grep -A1 'Subject Alternative Name'

# Đổi định dạng
openssl pkcs12 -export -inkey app.key -in fullchain.pem -out app.p12   # PEM -> PKCS#12 (hỏi mật khẩu)
openssl pkcs12 -in app.p12 -noenc -out app-all.pem                     # PKCS#12 -> PEM
openssl x509 -inform der -in app.der -out app.pem                      # DER -> PEM
```

- **PEM** là văn bản base64 nằm giữa các dòng `-----BEGIN …-----`, và một file có thể chứa nhiều chứng chỉ (full chain). **DER** là cùng nội dung đó ở dạng nhị phân. **PKCS#12** (`.p12`, `.pfx`) gói key và các chứng chỉ dưới một mật khẩu; công cụ trên Windows và Java hay cần định dạng này.
- Trong output của `s_client`, các dòng `0 s:… i:…` và `1 s:… i:…` là chuỗi server đã gửi (subject và issuer của từng chứng chỉ), còn `Verify return code: 0 (ok)` là kết luận.

## Lỗi chứng chỉ và ý nghĩa

Đây là các thông báo từ môi trường thử nghiệm, theo cách curl 8.18 in ra; curl 8.14 trở về trước ghi `SSL certificate problem: …` thay cho `SSL certificate OpenSSL verify result: …`.

| Lỗi | Nguyên nhân | Cách sửa |
|---|---|---|
| `unable to get local issuer certificate (20)` | Server chỉ gửi chứng chỉ của nó mà thiếu intermediate, **hoặc** chuỗi kết thúc ở một root client không tin (CA riêng) | Phục vụ full chain. Với CA riêng, thêm root của nó vào trust store của client hoặc truyền `--cacert` |
| `no alternative certificate subject name matches target hostname 'api.example.com'` | Các SAN của chứng chỉ không chứa tên bạn dùng | Dùng đúng tên, hoặc cấp chứng chỉ có chứa tên đó. Kiểm xem có đang dùng địa chỉ IP thay cho tên, hoặc load balancer đang trả chứng chỉ mặc định (SNI) không |
| `certificate has expired (10)` | Đã qua `notAfter`, hoặc đồng hồ của client sai | Gia hạn, và tự động hoá việc đó (bên dưới). Kiểm đồng hồ (`timedatectl`) trên máy báo lỗi |
| `self-signed certificate` / `self-signed certificate in certificate chain` | Chuỗi kết thúc ở một chứng chỉ không ai tin, thường là proxy kiểm tra TLS của công ty | Tin root đó một cách tường minh; đừng tắt việc xác minh |
| `openssl verify`: `error 20 at 0 depth lookup: unable to get local issuer certificate` | Giống dòng đầu tiên, từ dòng lệnh | Thêm `-untrusted intermediate.pem` và đúng `-CAfile` |
| Server không khởi động: nginx báo `key values mismatch`, `openssl s_server` báo `error setting private key` | Private key không thuộc về chứng chỉ | So hash của public key như ở trên |

Đừng bao giờ "sửa" mấy lỗi này bằng `curl -k`, `verify=False` hay `InsecureSkipVerify`, trừ khi đang thử nghiệm dùng một lần. Làm vậy là tắt đi thứ duy nhất ngăn tấn công man-in-the-middle.

## Tự động hoá chứng chỉ

Thời hạn chứng chỉ ngày càng ngắn, và gia hạn bằng tay không còn là lựa chọn:

- CA/Browser Forum đã thông qua lộ trình rút thời hạn tối đa của chứng chỉ TLS công khai từ 398 ngày xuống **47 ngày**, theo từng bước từ tháng 3/2026 tới tháng 3/2029.
- Lịch Let's Encrypt đã công bố: chứng chỉ mặc định hiện là 90 ngày, sẽ còn 64 ngày từ 10/2/2027 và 45 ngày từ 16/2/2028; profile `tlsserver` (tự chọn tham gia) đã chuyển sang 45 ngày từ 13/5/2026.
- Let's Encrypt ngừng gửi email nhắc hết hạn từ ngày 4/6/2025. Sẽ không ai cảnh báo bạn nếu hệ thống giám sát của chính bạn không làm việc đó.

**ACME** là giao thức tự động hoá việc cấp và gia hạn. CA kiểm bạn có quyền với tên miền bằng một thử thách (challenge):

| Challenge | Chứng minh quyền kiểm soát bằng cách | Hợp với |
|---|---|---|
| HTTP-01 | Phục vụ một token ở `http://<tên>/.well-known/acme-challenge/…` trên cổng 80 | Web server công khai |
| DNS-01 | Tạo bản ghi TXT `_acme-challenge.<tên>` qua API của nhà cung cấp DNS | Wildcard, server không truy cập được từ internet, nhiều server sau một load balancer |
| TLS-ALPN-01 | Trả lời một kiểu bắt tay TLS đặc biệt trên cổng 443 | Hệ thống chỉ mở cổng 443 |

- **Client**: certbot hoặc lego trên một server, Caddy và Traefik (có sẵn bên trong), **cert-manager** trên Kubernetes (resource `Certificate` và `ClusterIssuer`).
- **Trên AWS**, ACM cấp chứng chỉ công khai miễn phí cho load balancer và CloudFront, và tự gia hạn khi được xác minh qua DNS. Chứng chỉ cho CloudFront phải được yêu cầu ở `us-east-1`.
- **Gia hạn ở khoảng hai phần ba thời hạn**, reload server sau khi gia hạn (file đã gia hạn mà server không reload thì vẫn hết hạn), và thử toàn bộ quy trình với môi trường staging của CA.
- **Giám sát ngày hết hạn từ bên ngoài.** Với blackbox_exporter của Prometheus, cảnh báo khi `probe_ssl_earliest_cert_expiry - time() < 14 * 86400` ([thiết lập cảnh báo](/vi/knowledge/prometheus-grafana-loki/#rule-cảnh-báo-có-test-trước-khi-gọi-ai-dậy)). Cách này bắt được chứng chỉ đã gia hạn nhưng chưa reload, và cả những chứng chỉ không ai biết là đang tồn tại.

## Thiết lập server nên làm đúng

- **Giao thức**: chỉ TLS 1.2 và 1.3. TLS 1.0 và 1.1 đã bị deprecated và bị tắt trên các client hiện nay.
- **Cipher**: dùng profile "intermediate" của Mozilla SSL Configuration Generator (ssl-config.mozilla.org) cho đúng server và phiên bản của bạn, thay vì tự chọn từng cipher.
- **Full chain** trong cấu hình server, như ở trên.
- **HSTS** (`Strict-Transport-Security`) bảo trình duyệt chỉ dùng HTTPS. Bắt đầu với `max-age` ngắn, và chỉ thêm `includeSubDomains` khi mọi subdomain thật sự đã phục vụ HTTPS.
- Phần nginx của tất cả những điều này nằm trong [Nginx làm reverse proxy](/vi/knowledge/nginx-reverse-proxy/).

**Mutual TLS (mTLS)** thêm chiều ngược lại: client cũng trình một chứng chỉ, và server xác minh nó với một CA mà server tin. Cách này được dùng giữa các service (thường thông qua service mesh) và cho các client là máy. Các lệnh và lỗi ở trên vẫn áp dụng, chỉ là nhìn từ phía server.

## Quản lý secret

### Những quy tắc ngăn được phần lớn sự cố

- **Không bao giờ để trong git, image, log hay dòng lệnh.** Tham số dòng lệnh hiện ra với mọi user trên máy (`ps`) và nằm lại trong lịch sử shell lẫn log CI. Hãy truyền secret qua file hoặc biến môi trường được bơm vào lúc chạy.
- **Mỗi workload một danh tính, quyền tối thiểu.** Mỗi service có role riêng và chỉ đọc được secret của chính nó.
- **Ngắn hạn tốt hơn dài hạn.** OIDC thay cho key cloud lưu sẵn trong CI, IAM role thay cho access key, credential database cấp theo từng phiên khi có thể.
- **Tính tới việc xoay vòng ngay từ đầu.** Secret không đổi được mà không gây gián đoạn thì cũng sẽ không được đổi sau khi bị lộ.
- **Kiểm tra truy cập.** Biết ai đã đọc secret nào và lúc nào (CloudTrail cho AWS Secrets Manager và Parameter Store).

### Lưu ở đâu

| Lựa chọn | Điểm mạnh | Cần để ý |
|---|---|---|
| AWS Secrets Manager | Xoay vòng (có sẵn cho RDS), resource policy, truy cập chéo tài khoản, versioning | $0.40 mỗi secret mỗi tháng cộng tiền gọi API; cache trong ứng dụng |
| SSM Parameter Store (`SecureString`) | Parameter loại standard không tốn thêm phí; mã hoá bằng KMS; hợp cho cấu hình kèm vài secret | Không có sẵn xoay vòng; parameter standard có giới hạn throughput |
| HashiCorp Vault / OpenBao | Secret động (mỗi lease một user database mới), PKI, nhiều backend | Một dịch vụ quan trọng phải tự vận hành và tự unseal |
| SOPS (với age hoặc KMS) | Giá trị được mã hoá nằm trong git, review như code, diff vẫn đọc được | Quản lý key để giải mã; ai có key là đọc được tất cả |
| Kubernetes Secret | Tích hợp sẵn với pod | Chỉ là base64; cần mã hoá at rest, RBAC, và một nguồn chuẩn bên ngoài ([chi tiết](/vi/knowledge/kubernetes-essentials/#configmap-và-secret)) |

### Cấu hình mã hoá trong git với SOPS

SOPS chỉ mã hoá giá trị, nên key và cấu trúc vẫn đọc được khi review:

```yaml
# .sops.yaml ở thư mục gốc của repo
creation_rules:
  - path_regex: \.enc\.yaml$
    encrypted_regex: ^(password|token|key)$
    age: age1fg6edql426nhwqt7gaevdaw376504fmdh49szatzmj52pdtpk35ssgyex3
```

```bash
age-keygen -o ~/.config/sops/age/keys.txt   # private key nằm ở đây, không bao giờ vào git
sops encrypt --in-place app.enc.yaml        # chỉ các key khớp mới bị mã hoá
sops edit app.enc.yaml                       # giải mã vào editor, mã hoá lại khi lưu
sops decrypt app.enc.yaml                    # trong CI, key được cấp qua một biến dạng file có protected
```

File được commit khi đó trông như sau, chỉ mật khẩu bị mã hoá:

```yaml
database:
    host: db.internal
    user: app
    password: ENC[AES256_GCM,data:6yFxeEHWd1VorqR/wmDbQ+4wHrQ=,iv:…,tag:…,type:str]
log_level: info
sops:
    # danh sách người nhận và metadata
```

Với AWS, có thể dùng KMS key thay cho age, khi đó quyền giải mã do IAM kiểm soát thay vì do ai đang giữ file key. Trên Kubernetes, External Secrets Operator đồng bộ giá trị từ Secrets Manager hoặc Vault vào Kubernetes Secret, nên manifest không chứa gì bí mật cả.

### Đọc secret lúc chạy

- Ứng dụng đọc secret qua SDK lúc khởi động, cache lại, và làm mới khi xoay vòng hoặc khi xác thực thất bại. Đừng gọi API secret ở mỗi request.
- Khi kiểm nhanh từ shell, chỉ in đúng thứ cần và không in vào log dùng chung, ví dụ `aws secretsmanager get-secret-value --secret-id prod/app/db --query SecretString --output text | jq -r .username`.
- Trong CI, dùng biến protected và masked hoặc OIDC ([chi tiết](/vi/knowledge/gitlab-ci-runners/#biến-và-secret)); dùng biến dạng file cho mọi thứ mà công cụ cần ở dạng file.

## Khi secret bị lộ

Hãy coi nó đã bị lộ ngay từ lúc bị push, bị dán hay bị ghi vào log, kể cả khi repo là private hay commit đã được revert ngay.

1. **Xoay vòng hoặc thu hồi trước tiên.** Tạo giá trị mới, deploy, rồi vô hiệu hoá giá trị cũ. Với access key AWS: deactivate nó, tạo key mới hoặc chuyển sang role, rồi xoá key cũ.
2. **Kiểm xem nó đã bị dùng chưa.** CloudTrail với key AWS, log của database, audit log của nhà cung cấp với API token.
3. **Rồi mới dọn dẹp**: gỡ nó khỏi code và khỏi lịch sử (`git filter-repo`), và nhờ nền tảng lưu trữ xoá cache nếu cần. Viết lại lịch sử **không** xoá được việc đã lộ; các bản clone và fork đã có nó, vì vậy xoay vòng phải làm trước.
4. **Ngăn lần sau**: công cụ quét secret trong pre-commit và CI (gitleaks, GitLab secret detection với push protection), và tìm hiểu vì sao secret lọt vào đó.

## Đi xa hơn

- **Tự vận hành CA riêng**: step-ca hoặc Vault PKI cho các service nội bộ, với chứng chỉ ngắn hạn được cấp tự động.
- **Certificate Transparency**: mọi chứng chỉ công khai đều được ghi vào log công khai; theo dõi log (crt.sh, các công cụ CT monitor) cho thấy những chứng chỉ được cấp cho domain của bạn, kể cả cái bạn không yêu cầu. Bản ghi DNS `CAA` giới hạn những CA nào được phép cấp chứng chỉ cho bạn.
- **Service mesh** (Istio, Linkerd, Cilium) cho mTLS giữa mọi service mà không phải sửa ứng dụng.
- **Danh tính cho workload**: SPIFFE/SPIRE, EKS Pod Identity và các hệ thống tương tự thay secret tĩnh bằng danh tính cấp cho workload đang chạy.
- **TLS hậu lượng tử**: trao đổi khoá lai (X25519 kết hợp ML-KEM) đã được trình duyệt hiện nay, OpenSSL 3.5 và curl dùng, như nhóm `X25519MLKEM768` hiện trong output `curl -v`.
