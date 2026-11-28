# Kịch bản video demo Mốc 2 (4 – 4,5 phút)

**Yêu cầu của đề:** 3–5 phút, thể hiện đăng nhập, các chức năng quản lý chính và yêu cầu đặc biệt của đề (chạy được, chưa cần hoàn hảo).
**Yêu cầu của thầy:** mỗi bạn tự giải thích phần mình làm → kịch bản chia làm 2 người nói: **Linh** (Frontend & Client) và **Phát** (Backend & Database).

## Chuẩn bị trước khi quay (làm một lần)

1. Bật Docker Desktop, rồi chạy `docker compose up -d` (hoặc `docker start khoachat-postgres`).
2. **Nạp dữ liệu mẫu sạch:** `npm run db:seed` — ⚠️ lệnh này **xoá toàn bộ dữ liệu cũ** trong DB phát triển (dữ liệu mẫu có sẵn đề cương, slide, tin ghim, @all). Chỉ chạy nếu bạn chấp nhận mất dữ liệu hiện tại.
3. Chạy `npm run dev`, mở http://localhost:5173.
4. Mở **hai trình duyệt** (hoặc 1 cửa sổ thường + 1 cửa sổ ẩn danh) để đóng vai giảng viên và sinh viên cùng lúc.
5. Chuẩn bị sẵn 1 ảnh (jpg/png) và 1 file PDF nhỏ trên Desktop để gửi; tắt thông báo hệ thống làm phiền (Zalo, Facebook...).
6. Trình duyệt: phóng to 100%, ẩn thanh dấu trang; quay màn hình bằng **Win + G** (Xbox Game Bar) hoặc OBS, nhớ bật micro.

**Tài khoản (dữ liệu mẫu):**

| Vai trò | Email | Mật khẩu |
|---|---|---|
| Quản trị viên | `admin@khoachat.edu.vn` | `Admin@123` |
| Giảng viên | `gv.an@khoachat.edu.vn` | `GiangVien@123` |
| Sinh viên | `sv01@khoachat.edu.vn` (Lớp trưởng) · `sv02` … `sv05` | `SinhVien@123` |

## Kịch bản theo thời gian

| Thời gian | Người nói | Hình ảnh trên màn hình | Lời thoại gợi ý |
|---|---|---|---|
| 0:00 – 0:20 | Linh | Trang đăng nhập KhoaChat | “Đề tài: ứng dụng nhắn tin nội bộ cho lớp học và khoa thay các nhóm chat mạng xã hội. Công nghệ: React, Node.js, Socket.IO, PostgreSQL. Ba yêu cầu đặc biệt: realtime, đồng bộ đã đọc nhiều thiết bị, không mất tin khi mất mạng.” |
| 0:20 – 0:45 | Linh | Đăng nhập `admin` → **vào thẳng Trang quản trị**; xem tab *Tổng quan* | “Tài khoản quản trị vào thẳng trang quản trị: số người dùng, số người đang trực tuyến, tin nhắn trong 7 ngày.” |
| 0:45 – 1:20 | Phát | Tab *Người dùng*: tìm kiếm, **Thêm người dùng**, **Khoá** một sinh viên; tab *Kênh & lớp học phần*: **Tạo kênh**, **Thành viên**, **Lưu trữ** | “Quản trị viên tạo tài khoản, nhập CSV, khoá tài khoản (người đó bị đăng xuất ngay), tạo lớp học phần và thêm thành viên. Phân quyền do server kiểm tra bằng JWT, không chỉ ẩn nút ở giao diện.” |
| 1:20 – 2:00 | Phát | Cửa sổ 1: `gv.an`; cửa sổ 2: `sv01`; cùng mở kênh *Phát triển ứng dụng Web*. Gõ ở một bên → bên kia thấy **“đang soạn tin…”**; gửi tin → bên kia nhận ngay | “Tin nhắn realtime qua Socket.IO. Mỗi tin có `clientId` do client sinh nên gửi lặp không bị trùng; `seq` được server đánh số riêng cho từng kênh để phân trang và tải bù.” |
| 2:00 – 2:20 | Phát | Đăng nhập `sv01` ở **2 tab**; mở kênh có huy hiệu đỏ ở tab 1 → huy hiệu **tab 2 tự mất** | “Đồng bộ đã đọc: server lưu `lastReadSeq` theo từng thành viên và đẩy sự kiện tới mọi thiết bị của cùng tài khoản.” |
| 2:20 – 2:55 | Linh | `gv.an` kéo thả **ảnh** và PDF vào khung chat → thanh tiến trình → gửi; `sv01` bấm ảnh mở **lightbox**; `gv.an` gõ `@ch…` chọn một sinh viên → bên kia có toast + nền vàng; **ghim** một tin | “Gửi tệp tối đa 20MB, chỉ nhận định dạng cho phép và kiểm tra cả nội dung thật của tệp. Nhắc tên, `@all` (chỉ người quản lý) và ghim tin hiện ngay cho mọi người.” |
| 2:55 – 3:15 | Linh | `Ctrl + K`, gõ `de cuong` (không dấu) → kết quả “Đề cương…”; bấm để nhảy tới tin; thử tab tệp | “Tìm kiếm tin nhắn và tệp, không phân biệt dấu tiếng Việt, chỉ trong các kênh mình tham gia.” |
| 3:15 – 3:50 | Linh | **Không mất tin:** F12 → Network → **Offline**; `sv01` gửi 2 tin → hiện ⏳ *Đang gửi*; **tải lại trang** (tin vẫn còn) → bật lại mạng → tin tự gửi, bên kia nhận | “Khi mất mạng, tin được lưu vào hàng đợi trong IndexedDB, giữ cả khi tải lại trang; có mạng lại thì tự gửi, đồng thời tải bù những tin mình bị lỡ.” |
| 3:50 – 4:15 | Phát | Kênh *Thông báo Khoa*: `sv01` thấy ô nhập bị khoá, `gv.an` đăng được; admin lưu trữ một lớp → thấy “Kênh đã được lưu trữ”; **Xoá đoạn chat** ở menu `…` | “Quyền theo vai trò được kiểm tra ở server. Kênh lưu trữ chuyển sang chỉ đọc. ‘Xoá đoạn chat’ chỉ ẩn lịch sử phía mình.” |
| 4:15 – 4:30 | Cả hai | Màn hình kết quả test (terminal `npm test`) hoặc slide tóm tắt | “Tổng cộng 140 tình huống kiểm thử tự động đều đạt. Phần còn lại sẽ hoàn thiện ở mốc sau: kiểm thử Web Push trên nhiều trình duyệt, triển khai lên máy chủ.” |

> **Tuỳ chọn (nếu còn thời gian dưới 5 phút):** bật chuông thông báo cạnh tên `sv01` → *Bật* → cho phép → **đóng tab** → `gv.an` nhắn riêng → thông báo hệ điều hành hiện ra (Web Push, chỉ chạy trên `localhost` hoặc HTTPS).

## Ý chính mỗi bạn nên nói (để thầy nghe đúng phần mình làm)

**Nguyễn Huyền Linh — Frontend & Client**
- Cấu trúc `client/src/components` chia theo chức năng (chat, layout, admin...), trạng thái tập trung ở `state/reducer.ts` và `ChatContext.tsx`.
- Hàng đợi **outbox** bằng IndexedDB, trạng thái ⏳ / thất bại / thử lại; tải bù tin khi kết nối lại.
- Giao diện gửi tệp (kéo thả, dán ảnh, tiến trình, lightbox), gợi ý `@nhắc tên` không dấu, tìm kiếm `Ctrl + K`, thông báo.

**Nguyễn Tấn Phát — Backend & Database**
- Schema PostgreSQL 7 bảng; `seq` đánh số riêng từng kênh (tăng nguyên tử `Channel.lastSeq`, ràng buộc `UNIQUE(channelId, seq)`) — nêu rõ đây là chỉnh sửa theo góp ý của thầy.
- Chống gửi trùng bằng `clientId`; một cặp người dùng chỉ có một kênh 1-1 (`dmKey` duy nhất).
- Socket.IO: xác thực ở bước handshake, phòng theo kênh và người dùng; REST API tách thành `routes/` (auth, channels, messages, files, admin...).
- Phân quyền RBAC kiểm tra ở server; bảo mật tệp (không public thư mục `uploads`, kiểm tra magic bytes); Web Push VAPID.

## Lưu ý khi quay

- Quay thử một lần để canh thời gian; tổng không vượt 5 phút.
- Không để lộ mật khẩu thật, email cá nhân hay thanh dấu trang riêng trong video.
- Nếu một thao tác lỗi, không cần quay lại từ đầu: nói rõ “phần này chạy được ở mức cơ bản” rồi chuyển tiếp — đề cho phép chưa hoàn hảo.
