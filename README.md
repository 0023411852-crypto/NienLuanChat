# KhoaChat — Ứng dụng nhắn tin nội bộ cho lớp học & khoa

Niên luận: xây dựng ứng dụng nhắn tin riêng cho khoa thay cho các nhóm chat trên mạng xã hội.
Nhắn tin **thời gian thực**, **đồng bộ trạng thái đã đọc** trên nhiều thiết bị, **không mất tin khi mất mạng**.

![Giao diện KhoaChat](docs/screenshots/chat.png)

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Ngôn ngữ | TypeScript (cả server lẫn client) |
| Server | Node.js 20+, Express 4, Socket.IO 4, Prisma ORM 6, JWT + bcrypt, Zod |
| Cơ sở dữ liệu | PostgreSQL 16 (tìm kiếm an toàn theo phạm vi kênh, không phân biệt hoa thường) |
| Client | React 18, Vite 6, Tailwind CSS 3, socket.io-client, IndexedDB (thư viện `idb`) |

## Milestone 1 — đã làm được

- **Đăng nhập bằng tài khoản do quản trị viên cấp** bằng email + mật khẩu (bcrypt), cấp JWT; tài khoản bị khoá không đăng nhập được.
- **4 loại kênh**: Thông báo, Lớp học phần, Tin nhắn riêng và **Cộng đồng** (có nút `+` để mở tin nhắn riêng với bất kỳ ai, hoặc bấm vào tên thành viên).
- **Danh bạ nội bộ**: hiển thị tất cả thành viên không bị khoá (trừ tài khoản hiện tại), chia thành 3 nhóm **Sinh viên / Giảng viên / Quản trị viên**, phân trang 50 người/lần, lọc theo lớp học phần, lớp hành chính, khóa và tìm kiếm theo tên, MSSV hoặc email và mở tin nhắn riêng trực tiếp. Ứng dụng không còn quy trình gửi, duyệt hoặc huỷ kết bạn.
- **Nhắn tin realtime** qua Socket.IO, xác thực JWT ngay lúc bắt tay (handshake). Mỗi tin có `clientId` (UUID do client sinh) → server **chống gửi trùng** và trả `ack`.
- **Đang soạn tin...** và **trạng thái online** (chấm xanh, danh sách thành viên đang hoạt động / ngoại tuyến, "Hoạt động lúc ...").
- **Đồng bộ đã đọc nhiều thiết bị**: đọc ở tab/máy này thì badge chưa đọc ở tab/máy khác của cùng tài khoản tự mất (phòng `user:<id>`). Trạng thái đọc chỉ tiến lên, không bị lùi.
- **Chống mất tin khi mất mạng**:
  - Tin soạn khi mất mạng được lưu vào **hàng đợi outbox trong IndexedDB**, hiện trạng thái ⏳ *Đang gửi*, tự gửi khi có mạng lại (kể cả sau khi tải lại trang).
  - Khi kết nối lại, client gọi REST `/api/sync?cursors={"<channelId>":<seq>}` (con trỏ seq của từng kênh) để **tải bù** mọi tin bị lỡ.
  - Danh sách kênh và 50 tin gần nhất mỗi kênh được lưu cục bộ → mở app lúc offline vẫn xem được tin cũ.
  - Tin bị server từ chối (VD: sinh viên đăng vào kênh thông báo) hiện *Gửi thất bại* kèm nút **Thử lại / Xoá**.
- **Kênh thông báo**: chỉ giảng viên hoặc quản lý kênh không phải ADMIN được đăng (kiểm tra ở server; giao diện sinh viên hiện ô khoá).
- **Lịch sử có phân trang**: cuộn lên đầu để tải tin cũ hơn; vạch "Tin nhắn mới" đánh dấu chỗ bắt đầu chưa đọc; nhóm tin theo người gửi & theo ngày.

## Milestone 2 — đầy đủ tính năng chat

| Tính năng | Chi tiết |
|---|---|
| **Gửi file & ảnh** | Nút 📎, **kéo thả** vào khung chat, **dán ảnh** (Ctrl+V). Thanh tiến trình khi tải lên. Tối đa **20MB/tệp**, 10 tệp/tin. Chỉ cho phép ảnh (jpg, png, gif, webp), PDF, Word, Excel, PowerPoint, txt/csv/md, zip/rar/7z, mã nguồn (c, cpp, java, py, js, ts, sql...). Server kiểm tra phần mở rộng **và chữ ký tệp** (magic bytes) với ảnh/PDF. |
| Xem ảnh / tệp | Ảnh hiện **thumbnail** ngay trong tin, bấm để mở **lightbox** (← → để chuyển ảnh, Esc để đóng, nút tải xuống). Tệp khác hiện thẻ có biểu tượng loại tệp, tên, dung lượng, nút tải. |
| Bảo mật tệp | Tệp lưu ở `server/uploads/YYYY/MM/<uuid>.<ext>` (không public). Tải qua `/api/files/:id` — chỉ **thành viên kênh** mới xem được (dùng cookie httpOnly để thẻ `<img>` hoạt động), header `nosniff` + `CSP sandbox`. Tệp tải lên nhưng không gửi sẽ tự dọn sau 24 giờ. |
| File + mất mạng | Chọn tệp lúc offline → tệp được lưu (Blob) trong **outbox IndexedDB**; khi có mạng: tải tệp lên trước rồi mới gửi tin (không mất tệp kể cả khi tải lại trang). Đang online thì tệp được tải lên ngay khi chọn. |
| **@nhắc tên** | Gõ `@` → popup gợi ý thành viên kênh (lọc **không dấu**, ↑ ↓ Enter/Tab, Esc). Lưu bảng `Mention`. Tên được tô màu trong tin; tin nhắc đến **bạn** có nền vàng; sidebar có huy hiệu **@** đếm số lần bị nhắc chưa đọc. `@all` / `@channel` chỉ **người quản lý nội dung không phải ADMIN** dùng được. |
| **Ghim tin** | Quyền: GV/QTV ở mọi kênh; trong tin nhắn riêng ai cũng ghim được; trong lớp học phần chỉ GV/QTV (hoặc người được đặt làm quản lý kênh). Thanh "Tin đã ghim" trên đầu kênh + tab **Đã ghim** ở cột phải, bấm để **nhảy tới tin**. Cập nhật realtime cho mọi người. |
| **Trả lời / sửa / xoá** | Rê chuột vào tin → thanh công cụ: Trả lời (trích dẫn tin gốc, bấm trích dẫn để nhảy tới), Sửa (tin của mình, hiện "(đã sửa)"), Xoá (thu hồi với mọi người; giảng viên/quản lý kênh không phải ADMIN được thu hồi tin trong phạm vi phân công). Tất cả realtime. |
| **Tìm kiếm** | `Ctrl + K` (hoặc ô *Tìm kiếm* ở sidebar / biểu tượng 🔍 trên đầu kênh). Tab **Tin nhắn**: tìm kiếm từ khóa an toàn không phân biệt hoa thường, chỉ trong các kênh bạn tham gia, lọc theo kênh / người gửi / có tệp đính kèm, từ khoá được tô sáng. Tab **Tệp**: tìm theo tên tệp, lọc loại tệp. Bấm kết quả → mở kênh và **nhảy tới đúng tin** (tải kèm ngữ cảnh trước/sau). |
| **Tài liệu của kênh** | Tab *Tài liệu* ở cột phải: lưới ảnh + danh sách tệp của kênh, lọc Ảnh / PDF / Văn bản / Bảng tính / Trình chiếu / Nén / Khác. |
| **Thông báo** | Toast trong ứng dụng + âm báo (Web Audio, tắt được), số tin chưa đọc trên **tiêu đề tab** `(3) KhoaChat`. Tab đang ẩn → **Notification API** của trình duyệt. Đã đóng tab → **Web Push** (service worker `sw.js` + VAPID, thư viện `web-push`): server chỉ đẩy tới người **không còn kết nối** để tránh báo trùng. Bấm thông báo → mở đúng kênh & tin. |
| Mức thông báo từng kênh | Biểu tượng 🔔 trên đầu kênh: *Mặc định* (tin riêng & thông báo: mọi tin; lớp học phần: khi bị nhắc tên), *Tất cả tin nhắn*, *Chỉ khi được nhắc tên*, *Tắt*. Bật/tắt Web Push và âm thanh ở nút chuông cạnh tên mình (góc dưới sidebar). |
| **Trang quản trị** (ADMIN) | Sidebar → *Trang quản trị*. **Tổng quan**: số người dùng, đang online, tin nhắn, tệp, biểu đồ tin nhắn 7 ngày, kênh sôi nổi nhất. **Người dùng**: tìm / lọc vai trò / trạng thái, phân trang, tạo mới (mật khẩu tự sinh hiển thị 1 lần), sửa, đổi vai trò, **khoá / mở khoá** (bị khoá → đăng xuất ngay trên mọi thiết bị), đặt lại mật khẩu, **nhập CSV** (`email,họ tên,MSSV,lớp hành chính,khóa`, có thể thêm luôn vào một lớp). **Kênh**: tạo lớp học phần (bắt buộc mã HP) / kênh thông báo, chọn học kỳ, năm học và GV phụ trách, sửa, **lưu trữ / khôi phục**, không xóa vĩnh viễn lịch sử; quản lý thành viên (thêm từng người, **thêm hàng loạt bằng email/MSSV**, đổi vai trò trong kênh, xoá). |
| Giảng viên | Sidebar → *Quản lý lớp học phần*: chỉ thấy và quản lý thành viên các lớp mình phụ trách (cũng mở được từ tab *Thành viên* của kênh). |
| **Tìm kiếm không dấu** | Gõ `de cuong` vẫn ra `Đề cương`: mỗi tin lưu thêm cột `contentSearch` (nội dung đã bỏ dấu, chữ thường), khi tìm thì bỏ dấu từ khoá rồi so `LIKE` — không cần extension `unaccent`. Áp dụng cho tin nhắn, tệp, danh bạ. |
| **Web Push thật** | Chuẩn VAPID (thư viện `web-push`): người đang offline / đã đóng trình duyệt vẫn nhận thông báo theo mức thông báo từng kênh. Đăng ký ở chuông cạnh tên mình. |
| **Xoá đoạn chat** | Menu `…` của đoạn chat → *Xoá đoạn chat*: chỉ ẩn lịch sử phía mình, người khác vẫn giữ nguyên; có tin mới thì tự hiện lại. |
| **Kênh lưu trữ chỉ đọc** | Admin lưu trữ lớp khi hết học kỳ: vẫn xem lại được, không gửi / sửa / ghim được; *Khôi phục* để dùng lại. |
| **Theo dõi đã xem thông báo** | Hệ thống tự động ghi nhận đã đọc khi xem tin (dựa trên `lastReadSeq >= seq`). Người đăng / GV bấm vào thông báo xem danh sách **đã xem / chưa xem** chi tiết. |

### Ảnh chụp màn hình (Milestone 2)

| | |
|---|---|
| Gửi ảnh + PDF trong chat ![](docs/screenshots/m2-upload-image.png) | Đang đính kèm (chip + tiến trình) ![](docs/screenshots/m2-upload-chips.png) |
| Lightbox xem ảnh ![](docs/screenshots/m2-lightbox.png) | Gợi ý @nhắc tên ![](docs/screenshots/m2-mention-autocomplete.png) |
| Tin đã ghim (thanh + cột phải) ![](docs/screenshots/m2-pinned-panel.png) | Tab Tài liệu của kênh ![](docs/screenshots/m2-files-tab.png) |
| Tìm kiếm tin nhắn (không dấu) ![](docs/screenshots/m2-search-results.png) | Tìm kiếm tệp ![](docs/screenshots/m2-search-files.png) |
| Nhảy tới tin từ kết quả tìm kiếm ![](docs/screenshots/m2-jump-to-message.png) | Thông báo toast ![](docs/screenshots/m2-notification-toast.png) |
| Quản trị — Tổng quan ![](docs/screenshots/m2-admin-dashboard.png) | Quản trị — Người dùng ![](docs/screenshots/m2-admin-users.png) |
| Quản trị — Thành viên kênh ![](docs/screenshots/m2-admin-channel-members.png) | Gửi tệp khi mất mạng ![](docs/screenshots/m2-offline-attachment.png) |
| Gửi tệp khi mất mạng ![](docs/screenshots/m2-offline-attachment.png) | |

## Cài đặt & chạy trên máy

### 1. Yêu cầu

- **Node.js 20 trở lên** (kèm npm) — kiểm tra: `node -v` và `npm -v`. Bản vá thư viện đã được kiểm thử bằng Node.js 24.18.0, npm 11.16.0.
- **Docker Desktop** (để chạy PostgreSQL bằng docker-compose) — *hoặc* PostgreSQL 14+ cài trực tiếp.

### 2. Chạy PostgreSQL bằng Docker

```bash
docker compose up -d        # tạo container khoachat-postgres ở cổng 5432
docker compose ps           # trạng thái phải là "healthy"
```

> Nếu máy đã có PostgreSQL chiếm cổng 5432: sửa `"5432:5432"` thành `"5433:5432"` trong `docker-compose.yml`
> và đổi `localhost:5432` thành `localhost:5433` trong `server/.env`.
>
> Không dùng Docker? Tạo user & database bằng psql:
> `CREATE USER khoachat WITH PASSWORD 'khoachat' CREATEDB;` và `CREATE DATABASE khoachat OWNER khoachat;`

### 3. Cài thư viện & cấu hình

Chạy tại thư mục gốc source, nơi có `package.json` và `docker-compose.yml`.
Chỉ cần cài một lần cho cả hai workspace; giữ nguyên `package-lock.json` và `overrides` trong `package.json`.

Windows PowerShell (chỉ chép `.env` khi cài lần đầu):

```powershell
npm ci
Copy-Item server/.env.example server/.env
```

macOS/Linux dùng `cp server/.env.example server/.env` thay cho `Copy-Item`.
Prisma CLI hiện ở root workspace và được cài bởi `npm ci`; không cần cài Prisma toàn cục.
Cần cài cả devDependencies để chạy migration, tạo Prisma Client và build ứng dụng.
Sửa `DATABASE_URL` trong `server/.env` theo ví dụ Docker bên dưới; file `.env.example` dùng thông tin giữ chỗ.

`server/.env`:

```env
DATABASE_URL="postgresql://khoachat:khoachat@localhost:5432/khoachat?schema=public"
JWT_SECRET="doi-chuoi-bi-mat-nay-khi-trien-khai"
PORT=4001
CLIENT_ORIGIN="http://localhost:5173"
# VAPID_PUBLIC_KEY="" / VAPID_PRIVATE_KEY=""   # (tuỳ chọn) khoá Web Push
```

**Web Push (VAPID)**: nếu không khai báo `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`, lần chạy đầu server tự sinh cặp khoá và lưu vào
`server/.vapid.json` (đừng xoá file này, nếu không các trình duyệt đã đăng ký sẽ phải đăng ký lại). Muốn tự tạo: `npx web-push generate-vapid-keys`.
Web Push chỉ hoạt động trên `http://localhost` hoặc **HTTPS** (yêu cầu của trình duyệt); mở bằng IP mạng LAN thì vẫn có toast + âm báo nhưng không có push.

### 4. Tạo bảng & dữ liệu mẫu

```bash
npm run db:migrate     # áp dụng migration và sinh Prisma Client; gồm cả CHECK viết trong SQL
npm run db:seed        # tạo dữ liệu mẫu (XOÁ dữ liệu cũ!)
```

Dữ liệu mẫu gồm **8 tài khoản, 4 kênh, 7 tin nhắn**, không kèm tệp đính kèm.
Nếu đã khôi phục `KhoaChat.sql` từ gói CSDL nộp, **bỏ qua cả hai lệnh ở bước 4**;
chỉ chạy `npm run db:generate -w server` rồi chạy web. Không seed/reset CSDL đã có dữ liệu cần giữ.

### 5. Chạy chế độ phát triển

```bash
npm run dev            # chạy song song server (cổng 4001) và client (cổng 5173)
```

Mở **http://localhost:5173** và đăng nhập bằng một tài khoản bên dưới.
Client (Vite) chuyển tiếp `/api` sang backend. Socket.IO kết nối trực tiếp cổng 4001 khi frontend chạy cổng 5173; `CLIENT_ORIGIN` phải khớp địa chỉ mở frontend.
Điện thoại cùng mạng Wi-Fi có thể mở `http://<IP-máy-tính>:5173`.

### Cập nhật bản vá trên máy đã có dữ liệu

Sao lưu CSDL, giữ nguyên `server/.env`, `server/uploads` và `server/.vapid.json`.
Dừng ứng dụng trước khi cài lại thư viện; trên Windows, backend đang chạy có thể khóa DLL của Prisma.
Từ thư mục gốc source:

```bash
git pull --ff-only
npm ci
npm run db:generate -w server
npm audit
npm run dev
```

Bản cập nhật thư viện này không thay đổi schema hoặc migration. Nếu đang nâng từ bản source cũ hơn,
kiểm tra `npm run db:status -w server` và áp dụng migration còn thiếu theo
[quy trình an toàn](docs/DATABASE_INTEGRITY.md). Không chạy `db:seed` hay `db:reset` trên CSDL cần giữ.
Không chép đè `.env` đang dùng bằng `.env.example` khi cập nhật.

Nếu muốn kiểm tra bản build, chạy `npm run build`. Để chạy backend từ bản build,
dừng backend dev rồi chạy `npm start -w server`; frontend build được xem bằng `npm run preview -w client`.
Khi frontend dùng cổng khác 5173, cấu hình proxy/API, `VITE_SOCKET_URL` và `CLIENT_ORIGIN` tương ứng.

### 6. Kiểm thử tự động

Khi server đang chạy (`npm run dev`):

```bash
npm test                  # chạy cả hai bộ bên dưới
npm run test:realtime     # 25 tình huống realtime (Milestone 1)
npm run test:features     # 92 tình huống tính năng Milestone 2
npm run test:security     # kiểm thử bảo mật / phân quyền (chạy trong thư mục server/)
npm run test:seq          # seq theo kênh, gửi đồng thời, sync theo con trỏ, @all, chống trùng DM, xoá đoạn chat (trong server/)
npm run test:requirements # tìm kiếm không dấu, kênh lưu trữ chỉ đọc, Web Push thật (trong server/, xem ghi chú bên dưới)
```

- `scripts/tests/realtime.test.ts`: từ chối token sai, gửi/nhận realtime, chống trùng `clientId` (socket & REST), đang soạn tin,
  đồng bộ đã đọc giữa 2 tab, không lùi trạng thái đọc, phân quyền kênh thông báo, tải bù sau khi mất kết nối, phân trang, presence.
- `scripts/tests/features.test.ts`: tải tệp (giới hạn 20MB → 413, loại cấm → 415, giả mạo đuôi ảnh, tên tiếng Việt), **quyền xem tệp**
  (người ngoài kênh 403, cookie, tệp của tin đã xoá), @nhắc tên (lọc người ngoài kênh, `@all` chỉ GV, đếm huy hiệu), ghim / bỏ ghim
  theo quyền + realtime, trả lời / sửa / xoá, tìm kiếm không dấu + bộ lọc + phạm vi kênh, tìm tệp, nhảy tới tin (`around`),
  mức thông báo, xác nhận đã đọc, trang quản trị
  (người dùng, khoá → ngắt socket, CSV, kênh, thêm hàng loạt, giảng viên chỉ quản lý lớp mình, lưu trữ, xoá).

> `test:requirements` dùng một máy chủ HTTPS giả đóng vai dịch vụ push của trình duyệt (chứng chỉ tự ký, cần `openssl`), nên server khi chạy test này phải đặt
> `NODE_TLS_REJECT_UNAUTHORIZED=0`. Chỉ dùng cho test, không đặt biến này khi chạy thật.
>
> Các bài test **ghi vào DB** — chạy `npm run db:seed` để trả lại dữ liệu mẫu sạch trước khi demo.

### Các lệnh khác

| Lệnh | Tác dụng |
|---|---|
| `npm run db:reset` | Xoá sạch DB, chạy lại migration + seed |
| `npx prisma studio` (trong `server/`) | Xem/sửa dữ liệu bằng giao diện web |
| `npm run build` | Build server (`server/dist`) và client (`client/dist`) |

## Tài khoản mẫu

| Vai trò | Email | Mật khẩu | Ghi chú |
|---|---|---|---|
| Quản trị viên | `admin@khoachat.edu.vn` | `Admin@123` | Văn phòng Khoa CNTT |
| Giảng viên | `gv.an@khoachat.edu.vn` | `GiangVien@123` | ThS. Nguyễn Văn An — phụ trách CT299-01 |
| Giảng viên | `gv.mai@khoachat.edu.vn` | `GiangVien@123` | TS. Phạm Thị Mai — phụ trách CT177-02 |
| Sinh viên | `sv01@khoachat.edu.vn` | `SinhVien@123` | Nguyễn Văn Minh (Lớp trưởng) |
| Sinh viên | `sv02@khoachat.edu.vn` | `SinhVien@123` | Trần Thị Mỹ Linh (Bí thư) |
| Sinh viên | `sv03@khoachat.edu.vn` | `SinhVien@123` | Lê Hoàng Cường |
| Sinh viên | `sv04@khoachat.edu.vn` | `SinhVien@123` | Phạm Thu Dung |
| Sinh viên | `sv05@khoachat.edu.vn` | `SinhVien@123` | Đỗ Minh Đức |

Kênh mẫu: **Thông báo chung Khoa CNTT** (mọi người), **CT299-01 · Phát triển ứng dụng Web**, **CT177-02 · Cấu trúc dữ liệu & Giải thuật**,
và tin nhắn riêng giữa `gv.an` ↔ `sv01`. Dữ liệu mẫu có tin đã ghim, tin trả lời,
@nhắc tên / `@all` và thông báo đã có người xác nhận đọc.

## Gợi ý demo trước hội đồng

1. **Realtime + đang soạn tin**: mở 2 trình duyệt (hoặc 1 cửa sổ ẩn danh), đăng nhập `sv01` và `gv.an`, cùng mở kênh CT299-01.
2. **Đồng bộ đã đọc**: đăng nhập `sv01` ở 2 trình duyệt. Mở kênh có badge đỏ ở bên này → badge bên kia tự mất.
3. **Mất mạng không mất tin**: DevTools → tab *Network* → chọn *Offline* (hoặc tắt Wi-Fi / tắt server). Gửi vài tin → hiện ⏳ *Đang gửi*.
   Có thể tải lại trang, tin vẫn còn. Bật mạng lại → tin tự gửi, người nhận thấy ngay; tin người khác gửi lúc bạn offline được tải bù.
4. **Phân quyền**: `sv01` vào *Thông báo Khoa CNTT* thấy ô nhập bị khoá; `gv.an` đăng được.
5. **File & ảnh**: kéo một ảnh vào khung chat CT101 → thanh tiến trình → gửi → bên kia thấy thumbnail, bấm mở lightbox. Thử tệp `.exe` → bị từ chối.
6. **@nhắc tên**: `gv.an` gõ `@ch` → chọn *Nguyễn Văn Minh* → bên `sv01` có toast "đã nhắc đến bạn", tin nền vàng, huy hiệu **@** ở sidebar.
7. **Ghim & tìm kiếm**: `gv.an` ghim một tin → thanh ghim hiện ngay bên `sv01`. Bấm `Ctrl+K`, gõ `lich thi` (không dấu) → bấm kết quả để nhảy tới tin.
8. **Thông báo đẩy**: `sv01` bấm chuông cạnh tên mình → *Bật* → cho phép. Đóng tab. `sv02` nhắn riêng cho `sv01` → thông báo hệ điều hành hiện ra.
9. **Quản trị**: đăng nhập `admin` → *Trang quản trị* → khoá `sv04` (đang đăng nhập ở máy khác sẽ bị đăng xuất ngay), nhập CSV, tạo lớp mới và thêm hàng loạt bằng MSSV.
10. **Xác nhận đã đọc**: `sv01` bấm "Tôi đã đọc" ở kênh thông báo → `gv.an` / `admin` thấy số xác nhận tăng realtime, bấm xem ai chưa đọc.

## Cấu trúc thư mục

```
NienLuanChat-clone/
├── docker-compose.yml            # PostgreSQL 16
├── package.json                  # npm workspaces + lệnh chung (dev, db:migrate, db:seed, test...)
├── tsconfig.json
├── docs/
│   ├── reports/                  # báo cáo Mốc 1 (HTML nguồn + PDF)
│   └── screenshots/              # ảnh chụp giao diện
├── scripts/
│   ├── tests/                    # bộ kiểm thử tích hợp (chạy khi server đang chạy)
│   │   ├── run-tests.ts          #   chạy lần lượt các bộ test
│   │   ├── realtime.test.ts      #   realtime, chống trùng, đã đọc, mất mạng (M1)
│   │   ├── features.test.ts      #   file, mention, ghim, tìm kiếm, push, quản trị (M2)
│   │   ├── security.test.ts      #   bảo mật / phân quyền
│   │   ├── seq.test.ts           #   seq theo kênh, sync, @all, chống trùng DM, xoá đoạn chat
│   │   └── requirements.test.ts  #   tìm không dấu, kênh lưu trữ chỉ đọc, Web Push thật
│   ├── bench/latency.ts          # đo độ trễ tìm kiếm / gửi tin
│   └── docs/export_pdf.py        # xuất báo cáo HTML sang PDF
├── server/
│   ├── .env.example, .env.test.example
│   ├── uploads/                  # tệp đính kèm (không public, không đưa lên git)
│   ├── prisma/
│   │   ├── schema.prisma         # 7 models: User, Channel, ChannelMember, Message, Attachment, Mention, PushSubscription
│   │   └── migrations/           # SQL chuyển đổi dữ liệu (seq theo kênh, clearedSeq...)
│   └── src/
│       ├── index.ts              # điểm vào: gắn router, mở cổng
│       ├── config.ts             # cổng, thư mục uploads
│       ├── core/context.ts       # Express app, HTTP server, Socket.IO dùng chung
│       ├── db/                   # prisma.ts (client + cấp seq theo kênh), seed.ts (dữ liệu mẫu)
│       ├── middleware/auth.ts    # JWT (Bearer + cookie httpOnly cho GET), requireAuth
│       ├── routes/               # REST API, mỗi file một nhóm
│       │   ├── auth.ts, channels.ts, messages.ts, files.ts, channelAvatars.ts
│       │   ├── contacts.ts, sync.ts, search.ts, push.ts
│       │   └── admin.ts, moderation.ts, invites.ts, uploads.ts
│       ├── services/             # nghiệp vụ dùng chung: channels.ts (định dạng + quyền), direct.ts (kênh 1-1)
│       ├── realtime/socket.ts    # Socket.IO: handshake, phòng, tin nhắn, đang soạn, presence
│       ├── state/                # trạng thái trong bộ nhớ / file: moderation, delivered, invites, presence
│       └── lib/                  # uploads.ts (multer, magic bytes), rateLimit.ts
└── client/
    ├── index.html, vite.config.ts, tailwind.config.js
    ├── public/                   # sw.js (nhận Web Push), logo.svg
    └── src/
        ├── app/                  # main.tsx, App.tsx (đăng nhập / vào ứng dụng, service worker)
        ├── components/
        │   ├── auth/             # LoginPage
        │   ├── layout/           # AppLayout, NavRail, Sidebar, RightPanel, ToastContainer
        │   ├── chat/             # ChannelView, MessageList, MessageItem, MessageComposer, AttachmentView, FormattedText
        │   ├── contacts/         # ContactsView, ContactCardModal, NewDirectMessageModal
        │   ├── channels/         # CreateCommunityModal, EditChannelModal, EditChannelAvatarModal, MembersModal
        │   ├── search/           # SearchModal
        │   ├── settings/         # NotificationSettings
        │   ├── profile/          # Avatar, EditAvatarModal
        │   ├── admin/            # AdminPage, AdminDashboard, UserAdmin, ChannelAdmin
        │   └── common/           # Icons, Modal, UserPicker
        ├── state/                # reducer.ts, ChatContext.tsx (socket, outbox, tải bù, đã đọc), toast.tsx
        ├── lib/                  # api.ts, outbox.ts (IndexedDB), files.ts, text.ts, notify.ts, format.ts, theme.ts, uuid.ts
        └── types.ts
```

## Thiết kế chính

### Cơ sở dữ liệu (Prisma - 7 Models)

- `User` — `role` (STUDENT / LECTURER / ADMIN), `email`, `name`, `password` (bcrypt), `avatar`, `studentCode`, `locked`, `lastSeenAt`.
- `Channel` — `type` (CLASS / ANNOUNCEMENT / DIRECT / COMMUNITY), `name`, `courseCode`, `description`, `archived`, `lastSeq` (bộ đếm seq của kênh), `dmKey` (UNIQUE, "idNhỏ:idLớn" của kênh 1-1 để chống trùng) (DM 1-1 được truy vấn quan hệ qua `ChannelMember` không cần trường dư thừa).
- `ChannelMember` — `role` (OWNER / MODERATOR / MEMBER), `lastReadSeq` (tiến độ đọc tự động cập nhật khi xem kênh), `lastReadMessageId`, `lastReadAt`, `notifyLevel` (DEFAULT / ALL / MENTIONS / NONE).
- `Message` — `seq` (số thứ tự **riêng từng kênh** 1, 2, 3..., cấp bằng cách tăng nguyên tử `Channel.lastSeq`; `UNIQUE(channelId, seq)`; dùng để phân trang & tải bù), `mentionAll` (tin có @all), `clientId` (unique, chống gửi trùng), `content`, `type`, `replyToId`, `pinned`/`pinnedAt`/`pinnedById`, `createdAt`, `editedAt`, `deletedAt`.
- `Attachment` — `channelId` (kiểm quyền tải tệp), `messageId`, `uploaderId`, `filename`, `mime`, `size` (tối đa 20MB), `isImage`, `path`, `url`.
- `Mention` — tin nhắn ↔ người dùng được nhắc tên; khi nhắc `@all`, hệ thống tự động sinh liên kết mention cho toàn bộ thành viên kênh để đếm huy hiệu chính xác.
- `PushSubscription` — `endpoint`, `p256dh`, `auth` (chuẩn VAPID) để gửi Web Push khi offline.

> **Lưu ý kiến trúc đã tối ưu:** Theo góp ý của Thầy hướng dẫn, hệ thống **không cần bảng `MessageAck` riêng biệt** mà sử dụng trực tiếp điều kiện `ChannelMember.lastReadSeq >= Message.seq`. Nhờ đó, khi sinh viên mở xem kênh, hệ thống tự động ghi nhận là đã đọc thông báo, không yêu cầu sinh viên phải bấm nút thủ công và tránh tạo thêm bảng dữ liệu thừa.

### Tìm kiếm tin nhắn & tệp tin
Hệ thống cung cấp API tìm kiếm `/api/search`, `/api/search/messages` và `/api/search/files`:
- Tìm kiếm theo nội dung tin nhắn (`content`) không phân biệt hoa thường (`mode: 'insensitive'`).
- Tự động lọc phạm vi an toàn: Sinh viên/Giảng viên chỉ tìm thấy tin nhắn và tài liệu trong các kênh mà mình là thành viên (`where: { channelId: { in: myChannelIds } }`).
- Hỗ trợ lọc nâng cao theo kênh (`channelId`), theo người gửi (`senderId`) và lọc tin có tệp đính kèm (`hasFile: true`).

### Sự kiện Socket.IO

| Hướng | Sự kiện | Dữ liệu |
|---|---|---|
| client → server | `message:send` (có ack) | `{ channelId, clientId, content, replyToId?, attachmentIds?, mentionIds? }` → `{ ok, message, duplicate }` |
| client → server | `message:edit` · `message:delete` (có ack) | `{ messageId, content }` · `{ messageId }` |
| client → server | `message:pin` · `message:ack` (có ack) | `{ messageId, pinned }` · `{ messageId }` (xác nhận đã đọc thông báo) |
| client → server | `channel:read` (có ack) | `{ channelId, messageId }` → `{ ok, lastReadSeq, unreadCount, ... }` |
| client → server | `typing` | `{ channelId, isTyping }` |
| server → client | `message:new` | tin nhắn mới (phát vào phòng `channel:<id>`) |
| server → client | `message:updated` · `message:pinned` | tin được sửa / xoá / ghim / có người xác nhận |
| server → client | `channel:read` | trạng thái đọc mới, gửi tới **mọi thiết bị** của người đó (phòng `user:<id>`) |
| server → client | `channel:receipt` | người khác đã đọc tới đâu (cho tính năng "Đã xem" sau này) |
| server → client | `typing`, `presence`, `presence:init` | đang soạn tin, online/offline |
| server → client | `channel:new` · `channel:changed` · `channel:removed` | được thêm vào kênh · kênh đổi thông tin/thành viên · bị xoá khỏi kênh / kênh lưu trữ |
| server → client | `session:revoked` | tài khoản bị khoá → client đăng xuất |

### REST API

| Method | Đường dẫn | Mô tả |
|---|---|---|
| POST | `/api/auth/login` | Đăng nhập → `{ token, user }` |
| POST | `/api/auth/register` | Luôn từ chối 403; tài khoản do quản trị viên cấp |
| GET | `/api/auth/me` | Thông tin người dùng hiện tại |
| GET | `/api/channels` · `/api/channels/:id` | Kênh của tôi (kèm số chưa đọc, tin cuối, thành viên) |
| GET | `/api/channels/:id/messages?before=<seq>&limit=30` | Lịch sử (tin cũ hơn); `?after=<seq>` để lấy tin mới hơn. `seq` đánh số riêng từng kênh |
| POST | `/api/channels/:id/messages` | Gửi tin qua REST (dự phòng, cũng chống trùng `clientId`) |
| POST | `/api/channels/:id/read` | Đánh dấu đã đọc |
| GET | `/api/sync?cursors={"<channelId>":<seq>}` | Tải bù tin bị lỡ theo con trỏ từng kênh + danh sách kênh mới nhất |
| GET | `/api/contacts` · `/api/users` · POST `/api/direct` | Danh bạ nội bộ (loại trừ tài khoản hiện tại và tài khoản bị khoá) · danh sách người dùng · mở/tạo tin nhắn riêng; không có luồng kết bạn |
| GET | `/api/channels/:id/messages?around=<messageId>` | Ngữ cảnh quanh một tin (nhảy tới tin) |
| PATCH · DELETE | `/api/messages/:id` | Sửa · xoá tin |
| POST | `/api/messages/:id/pin` · GET `/api/channels/:id/pins` | Ghim/bỏ ghim `{ pinned }` · danh sách tin ghim |
| POST | `/api/messages/:id/ack` | Xác nhận đã đọc |
| PATCH | `/api/channels/:id/settings` | Mức thông báo `{ notifyLevel }` |
| POST | `/api/channels/:id/uploads` | Tải tệp lên (multipart, trường `file`, tuỳ chọn `clientId`) → `{ attachment }`; lặp cùng `clientId` trả lại attachment cũ |
| GET | `/api/files/:id` (`?download=1`) | Xem / tải tệp (chỉ thành viên kênh); tệp thuộc tin đã xoá trả về 404 |
| GET | `/api/channels/:id/files?kind=` · `/api/search/files?q=&kind=&channelId=&senderId=` | Tài liệu của kênh · tìm tệp |
| GET | `/api/search/messages?q=&channelId=&senderId=&hasFile=1` | Tìm tin nhắn |
| GET · POST | `/api/push/public-key` · `/api/push/subscribe` · `/api/push/unsubscribe` | Web Push |
| DELETE | `/api/admin/channels/:id` | Xoá kênh rỗng; kênh còn tin nhắn trả `409`, cần lưu trữ thay vì xoá |
| GET | `/api/admin/stats` | Thống kê (ADMIN) |
| GET · POST · PATCH | `/api/admin/users` · `/api/admin/users/:id` · `/reset-password` · `/import` | Quản lý người dùng (ADMIN) |
| GET · POST · PATCH · DELETE | `/api/admin/channels[/:id]` · `/api/admin/channels/:id/members[/:userId]` | Quản lý kênh & thành viên (ADMIN; GV với lớp mình phụ trách) |

Mọi API (trừ đăng ký/đăng nhập) cần header `Authorization: Bearer <token>`. Riêng các request GET cũng chấp nhận cookie httpOnly `kc_token`
(đặt khi đăng nhập) để ảnh/tệp hiển thị được bằng thẻ `<img>` / link tải.

Socket `message:send` giới hạn 30 tin / phút / người dùng; khi vượt giới hạn server trả `code: "RATE_LIMITED"`.
Để chạy test với DB riêng, đặt `DATABASE_URL_TEST` trong môi trường (tham khảo `server/.env.test.example`); test runner sẽ ưu tiên biến này thay cho `DATABASE_URL`.

## Lỗi thường gặp

- **`Can't reach database server at localhost:5432`** → chưa chạy `docker compose up -d` hoặc sai cổng trong `server/.env`.
- **`P1010 / permission denied` khi migrate** → user PostgreSQL cần quyền `CREATEDB` (Prisma tạo shadow database khi `migrate dev`).
- **Cảnh báo `package.json#prisma is deprecated`** → chỉ là cảnh báo của Prisma 6, không ảnh hưởng.
- **npm 11 báo `install-scripts ... not covered by allowScripts`** → đã khai báo sẵn trong `package.json` gốc; nếu vẫn báo, chạy
  `npm install-scripts approve @prisma/client @prisma/engines prisma esbuild` rồi `npm rebuild`.
- **Đăng nhập xong không thấy kênh** → chạy lại `npm run db:seed`.
- **Thử gửi tệp trên bản cài mới** → tải tệp của bạn lên trong khung chat. Dữ liệu mẫu không cài sẵn tệp đính kèm.
- **Không bật được thông báo đẩy** → trình duyệt đã chặn quyền thông báo cho trang (bấm biểu tượng ổ khoá trên thanh địa chỉ để cho phép), hoặc đang mở bằng IP LAN qua HTTP (Web Push cần `localhost` hoặc HTTPS).
- **Tải tệp báo "Loại tệp không được hỗ trợ"** → chỉ các đuôi trong danh sách cho phép; ảnh/PDF còn bị kiểm tra nội dung thật (đổi đuôi `.exe` thành `.png` sẽ bị chặn).

## Trạng thái gửi tin & lưu trạng thái (theo góp ý của thầy)

- **3 trạng thái tin:** *Đang gửi* (đồng hồ) → *Đã gửi* chỉ khi server trả về `seq` → hoặc *Lỗi* (chữ đỏ, nút **Gửi lại**).
  Tin chỉ bị xoá khỏi hàng đợi (IndexedDB) khi đã nhận `seq`. Mất mạng / hết thời gian chờ / lỗi máy chủ (5xx, mã `INTERNAL`) → giữ trong hàng đợi và tự gửi lại;
  lỗi 4xx (`NOT_FOUND`, `FORBIDDEN`, `RATE_LIMITED`…) → trạng thái Lỗi, không im lặng bỏ qua.
- **seq theo kênh** được cấp bằng `UPDATE "Channel" SET "lastSeq" = "lastSeq" + 1 … RETURNING` **trong cùng transaction** với lệnh tạo tin (`nextSeq` trong `server/src/db/prisma.ts`) → không trùng, không nhảy cóc.
- **Lưu trong PostgreSQL** (không còn bộ nhớ / file JSON): `ChannelMember.lastDeliveredSeq` (đã nhận, chỉ tăng bằng `GREATEST`), bảng `channel_bans` (cấm chat, có thời hạn), `Channel.chatLocked` (khoá chat nhóm), bảng `invite_links` (liên kết mời có hạn dùng / số lượt / thu hồi).
  Kiểm tra: cấm 1 sinh viên, tạo 1 link mời, tắt server rồi bật lại → cả hai vẫn còn hiệu lực.

## Phân quyền & phiên đăng nhập (nhóm P0 của kế hoạch tối ưu)

- **Một chính sách quyền chung** (`checkChannelAccess` trong `server/src/services/channels.ts`), REST và Socket cùng gọi qua `server/src/services/messages.ts`:
  - **DM:** chỉ 2 người tham gia mới đọc/gửi/tìm/tải tệp; **ADMIN không đọc DM** của người khác.
  - **Lớp học phần / nhóm:** phải là thành viên. GV chỉ quản lý lớp mình là thành viên (không phải mọi lớp). ADMIN quản trị kênh nhưng tìm kiếm chỉ trong kênh mình tham gia.
  - **Thông báo chung:** mọi tài khoản xem; giảng viên hoặc quản lý kênh không phải ADMIN đăng. **Kênh lưu trữ:** chỉ đọc (không gửi/sửa/thu hồi/ghim).
  - **Liên kết mời:** chỉ chủ/phó nhóm, GV của lớp, ADMIN; không dùng cho DM / kênh thông báo.
- **Gửi tin an toàn:** kiểm tra quyền xem kênh *trước* khi trả bản trùng `clientId` (clientId của người khác → `CONFLICT`, không lộ nội dung).
  Reply phải cùng kênh; mention chỉ thành viên kênh; tệp phải cùng kênh, do chính mình tải lên và chưa gắn tin khác.
  Cấp seq, tạo tin, gắn tệp, mention nằm trong **một transaction** — lỗi ở bất kỳ bước nào thì rollback toàn bộ (không tin rác, không nhảy seq).
- **Phiên:** JWT mang `tokenVersion`; REST và Socket cùng kiểm tra trong CSDL (còn tồn tại, chưa khoá, phiên chưa bị thu hồi, vai trò lấy từ CSDL).
  Khoá tài khoản / đặt lại mật khẩu → mọi phiên cũ hết hiệu lực và socket đang mở bị ngắt ngay. Đổi vai trò → socket đang mở dùng vai trò mới.
  *Giới hạn:* `POST /api/auth/logout` chỉ đăng xuất máy hiện tại (xoá token phía client); `POST /api/auth/logout-all` thu hồi phiên ở mọi thiết bị.
- **Đa thiết bị** Đăng nhập mới giữ các phiên trước. Khoá tài khoản, đặt lại mật khẩu hoặc đăng xuất tất cả vẫn thu hồi phiên.
- **Tài khoản do quản trị viên cấp**: quản trị viên tạo tài khoản sinh viên, giảng viên hoặc nhập danh sách CSV. Giao diện không có chức năng tự đăng ký; API đăng ký công khai luôn từ chối, kể cả khi cấu hình môi trường cũ còn tồn tại.
- Regression test: `cd server && npm run test:p0` (cần DB test đã `npm run db:reset`).

## Đồng bộ, hàng đợi và giới hạn (nhóm P1)

- **Đã đọc / đã nhận** (`server/src/services/reads.ts`): REST `/read`, Socket `channel:read` và `message:ack` dùng chung một hàm —
  con trỏ chỉ tăng (cập nhật nguyên tử), không vượt `Channel.lastSeq`, `lastReadMessageId` lấy đúng tin theo seq; kết quả thực tế được phát cho
  mọi tab của chính mình (`user:<id>`) và cho kênh. Đọc đồng nghĩa đã nhận. "Đã nhận" chỉ ghi khi client báo, không suy ra từ online.
- **Hàng đợi gửi (outbox):** lỗi tạm thời (mất mạng, hết giờ chờ, 5xx, `RATE_LIMITED`) tự gửi lại với thời gian chờ tăng dần (2 s → tối đa 60 s);
  lỗi khác hiện *Lỗi* + *Gửi lại*. Không lưu được vào IndexedDB (hết dung lượng) thì báo lỗi ngay. Hàng đợi tách theo tài khoản;
  đăng xuất khi còn tin chưa gửi sẽ hỏi xác nhận (tin vẫn giữ trên máy, tự gửi khi tài khoản đó đăng nhập lại).
- **Tải bù** `GET /api/sync?cursors={...}&limit=1..200&channels=0|1`: tối đa `limit` tin *mỗi kênh* mỗi lần (mặc định 100), trả `cursors` và
  `hasMore` thật; client lặp đến hết và chỉ nâng con trỏ liên tiếp (không nhảy qua khoảng trống). Cursor sai kiểu → 400.
  Socket vào phòng kênh ngay trong handshake nên không lỡ tin giữa lúc kết nối và lúc tải bù. Tải bù lỗi → tự thử lại.
  *Giới hạn:* sửa / thu hồi / ghim lúc mất mạng không tạo seq mới; khi kết nối lại chỉ làm mới 50 tin mới nhất và danh sách ghim của kênh đang mở.
- **Thành viên:** thêm / xoá / rời kênh / tham gia qua link cập nhật phòng Socket ở mọi tab; người bị xoá ngừng nhận tin ngay, nhận
  `channel:removed` và bản sao offline của kênh bị xoá khỏi máy. `typing` chỉ phát trong kênh mình tham gia, có giới hạn tần suất.
- **Giới hạn & lỗi:** nội dung ≤ 10.000 ký tự, ≤ 10 tệp, ≤ 50 mention mỗi tin; JSON ≤ 2 MB; gói Socket.IO ≤ 1 MB. Giới hạn tần suất:
  gửi tin 30/phút, đăng nhập 30/phút/IP, đăng ký 5/10 phút/IP, tìm kiếm 60/phút, tải tệp 30/phút. `X-Forwarded-For` chỉ được tin khi đặt `TRUST_PROXY`.
  Lỗi trả mã chuẩn (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL`), không lộ stack.
  Lỗi trong route async được bắt (`server/src/lib/asyncErrors.ts`) thay vì làm sập tiến trình.
- **Tải tệp:** kiểm tra quyền gửi *trước* khi ghi tệp ra đĩa; MIME do server xác định theo đuôi đã kiểm tra (bỏ qua MIME trình duyệt gửi);
  chỉ ảnh / PDF / âm thanh / video hiển thị inline, còn lại luôn tải xuống; lỗi CSDL thì xoá tệp tạm.
- Regression test: `cd server && npm run test:p1` (nếu vừa chạy `test:p0` thì đợi 1 phút vì giới hạn 30 tin/phút).

## CSDL, hiệu năng và vận hành (nhóm P2)

- **Migration:** `prisma/migrations/0_init` là baseline sinh từ `schema.prisma` (các migration viết tay cũ chuyển sang
  `prisma/migrations_archive/`, xem README trong đó). DB mới: `npm run db:deploy`. DB dev/test: `npm run db:reset` (xoá sạch + seed — **không**
  dùng trên DB thật). DB cũ tạo bằng `db push` cần sao lưu, đối chiếu schema và đánh dấu baseline các migration tương ứng trước khi chạy `db:deploy`. Không baseline một migration chưa có đủ cấu trúc tương ứng.
- **Index theo truy vấn thực tế:** `ChannelMember(userId)`, `Attachment(channelId, createdAt)`, `Attachment(messageId)`, `Mention(userId)`,
  `PushSubscription(userId)`, `Message(channelId, pinned)`, `User(studentCode)` (chưa kiểm bằng `EXPLAIN ANALYZE` vì chưa có DB test có dữ liệu lớn).
- **Tìm không dấu không còn tải cả bảng vào Node:** thêm cột `User.nameSearch`, `Channel.nameSearch`, `Attachment.filenameSearch`
  (cùng `Message.contentSearch`) — tự ghi khi tạo/sửa, điền bù khi khởi động; tìm bằng `LIKE` trong PostgreSQL. Không dùng extension.
- **Lịch sử tin:** keyset theo seq, `limit` 1..100, lấy `limit+1` nên `hasMore` / `hasNewer` chính xác; hỗ trợ `?around=<messageId>`
  (nhảy tới kết quả tìm kiếm). Danh sách ghim tối đa 100, ẩn tin đã thu hồi.
- **Không tải dữ liệu nhạy cảm:** tin nhắn chỉ lấy `id, name, avatar, role` của người gửi; API quản trị không trả hash mật khẩu.
  bcrypt chạy async (không chặn realtime khi đăng nhập / nhập CSV). Mật khẩu đặt lại dùng `crypto.randomBytes`.
- **Web:** CORS chỉ cho `CLIENT_ORIGIN`; header `nosniff`, `no-referrer`, `X-Frame-Options: DENY`; `.gitignore` chặn mọi `.env.*` (trừ file mẫu).
- **Vận hành:** `GET /api/health?db=1` kiểm tra CSDL (503 nếu lỗi); Ctrl+C / SIGTERM tắt êm (đóng socket, HTTP, Prisma).
- **Còn lại (chưa làm):** chưa đo benchmark / EXPLAIN; danh sách `ackUserIds` vẫn tính cho từng tin (ổn với lớp vài chục người, nhóm rất đông nên đổi
  sang tổng số + endpoint chi tiết); chưa có CI.

## Hướng phát triển khi có thể

- **Web Push thật** (không bắt buộc): `localhost` được trình duyệt coi như HTTPS nên thử được trên Chrome/Edge cùng máy bằng VAPID key thật; thử trên điện thoại qua Cloudflare Tunnel.
- **Triển khai lên server thật:** đề không yêu cầu, demo chạy local bằng Docker.
- **Mở rộng ngang** (Redis adapter, lưu tệp lên cloud): vượt phạm vi niên luận.
- **Quét virus:** không làm; thay vào đó kiểm tra loại tệp theo nội dung thật (magic bytes), giới hạn dung lượng, đổi tên tệp ngẫu nhiên khi lưu.
- **Xem trước PDF:** trình duyệt tự mở khi server trả `Content-Type: application/pdf`.
- **Kiểm thử giao diện tự động:** không bắt buộc; dùng bảng 15 dòng kiểm thử thủ công của mốc 3.

### Sơ đồ luồng chính

```mermaid
erDiagram
  User ||--o{ ChannelMember : joins
  Channel ||--o{ ChannelMember : has
  Channel ||--o{ Message : contains
  Message ||--o{ Attachment : includes
  Message ||--o{ Mention : references
  User ||--o{ Message : sends
  User ||--o{ Attachment : uploads
  User ||--o{ Mention : receives
  User ||--o{ PushSubscription : owns
  ChannelMember {
    int lastReadSeq
  }
```

```mermaid
sequenceDiagram
  participant C as Client
  participant O as IndexedDB outbox
  participant S as Server
  C->>O: Lưu tin và tệp khi offline
  C->>S: Upload với clientId khi online
  S-->>C: Attachment cũ/mới (idempotent)
  C->>S: message:send
  S-->>C: message:new + ack
```

```mermaid
sequenceDiagram
  participant A as Thiết bị A
  participant S as Server
  participant B as Thiết bị B
  A->>S: channel:read(maxSeq)
  S->>S: UPDATE có điều kiện lastReadSeq < maxSeq
  S-->>A: channel:read
  S-->>B: channel:read qua user:<id>
```

```mermaid
sequenceDiagram
  participant S as Server
  participant P as Web Push
  participant W as Service Worker
  S->>P: Push tới người dùng offline
  P->>W: Push event
  W-->>W: Hiển thị notification
```


## Toàn vẹn dữ liệu và quyền trên tin nhắn

Xem [thiết kế và quy trình migration an toàn](docs/DATABASE_INTEGRITY.md).
Migration `3_message_integrity` bổ sung khóa ngoại `ChannelMember.lastReadMessageId` → `Message.id`
với `ON DELETE SET NULL`, chỉ mục và 9 ràng buộc CHECK không âm. Phải dùng migration để triển khai CHECK;
`db:push` chỉ phục vụ thử nghiệm, không thay thế `db:migrate`/`db:deploy`.
Admin chỉ đọc nội dung và xem thống kê, không gửi/sửa/thu hồi/ghim tin; vẫn cấp tài khoản và quản lý kênh.
Thu hồi tin dùng `deletedAt`; thao tác giải tán cũ chuyển thành lưu trữ kênh để giữ số liệu lịch sử.


Chi tiết phiên bản vá thư viện và cách kiểm tra lại: [DEPENDENCY_SECURITY.md](docs/DEPENDENCY_SECURITY.md).
