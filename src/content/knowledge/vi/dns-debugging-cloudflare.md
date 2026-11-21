---
title: "Debug DNS: uỷ quyền, nameserver cũ và lỗi 1000 của Cloudflare"
summary: Những gì tôi rút ra khi trỏ thaihuyhoang.me về Cloudflare Pages. Vì sao một số resolver vẫn đưa người xem tới server cũ, và cách biết một câu trả lời DNS thực sự đến từ đâu.
---

## Chuyện gì đã xảy ra

Tôi chuyển site này sang Cloudflare Pages và trỏ `thaihuyhoang.me` về đó. Hỏi qua resolver công cộng (1.1.1.1, 8.8.8.8) thì domain đã về Cloudflare, nhưng ở mạng nhà tôi nó vẫn đi tới một server cũ trả `502 Bad Gateway`. Chưa hết, phía Cloudflare còn trả **lỗi 1000: DNS points to prohibited IP**.

Hoá ra là hai vấn đề riêng:

1. Domain tồn tại thành hai zone ở hai tài khoản Cloudflare, mỗi zone một cặp nameserver. Nhà đăng ký domain chỉ trỏ tới một cặp.
2. Trong zone đang chạy, bản ghi `A` của `@` và `www` trỏ vào chính IP của Cloudflare.

## Câu trả lời DNS đến từ đâu

- **TLD** (ở đây là `.me`) giữ phần uỷ quyền: nameserver nào chịu trách nhiệm cho domain. Đây là nguồn chuẩn.
- **Nameserver có thẩm quyền** (authoritative) giữ các bản ghi thật (`A`, `CNAME`, `MX`...).
- **Resolver đệ quy** (router nhà, nhà mạng, 1.1.1.1) lưu cache cả phần uỷ quyền lẫn bản ghi, lâu bao nhiêu thì tuỳ TTL.

Khi hai câu trả lời khác nhau, hãy tìm xem mỗi câu đến từ tầng nào.

## Lệnh

```bash
# 1. Lấy uỷ quyền thẳng từ TLD (không đệ quy, không cache)
dig +norec @a0.nic.me thaihuyhoang.me NS +noall +authority

# 2. Hỏi thẳng một nameserver có thẩm quyền
dig +short @lina.ns.cloudflare.com thaihuyhoang.me A

# 3. Xem resolver đang cache gì; cột thứ hai là TTL còn lại
dig @1.1.1.1 thaihuyhoang.me A +noall +answer
dig @123.23.23.23 thaihuyhoang.me NS +noall +answer   # resolver của VNPT

# 4. DNS over HTTPS, phòng khi mạng nội bộ can thiệp vào cổng 53
curl -s 'https://dns.google/resolve?name=thaihuyhoang.me&type=A'

# 5. Gửi request tới đúng một IP, bỏ qua DNS
curl -sI --resolve thaihuyhoang.me:443:104.21.65.74 https://thaihuyhoang.me/
```

## Bài học

### `dig NS` qua resolver của mình có thể là dữ liệu cũ

Router nhà tôi trả về cặp nameserver cũ từ cache. Hỏi thẳng TLD (lệnh 1) mới thấy uỷ quyền thật.

### Zone thừa vẫn tiếp tục trả lời

Zone không còn được uỷ quyền vẫn trả lời như thể nó có thẩm quyền, và tự khai cặp nameserver của nó với TTL 86400 giây. Resolver của nhà mạng đã cache cặp đó nên cứ quay lại hỏi nó, vì vậy khởi động lại router nhà chẳng thay đổi gì. Cách sửa là xoá zone thừa. Khi nameserver cũ thôi trả lời cho domain, resolver sẽ quay về uỷ quyền từ TLD.

### Lỗi 1000 nghĩa là bản ghi có proxy đang trỏ vào Cloudflare

Rất dễ chép nhầm địa chỉ `104.21.x.x` / `172.67.x.x` từ kết quả `nslookup` vào bản ghi `A`. Với Pages, hãy xoá các bản ghi đó và thêm domain ở **Pages → Custom domains**. Cloudflare sẽ tự tạo `CNAME → <project>.pages.dev`.

### Bản ghi có proxy che IP gốc

Bật mây cam thì nameserver trả IP của Cloudflare. Tắt (mây xám) thì trả IP gốc. Nhìn vào khác biệt này là biết ngay mình đang xem zone nào.
