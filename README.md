# KhoaChat

Ứng dụng nhắn tin nội bộ cho lớp học và khoa, sử dụng React, Node.js, Socket.IO và PostgreSQL.
Hỗ trợ nhắn tin, gửi file/ảnh, đồng bộ đã đọc nhiều thiết bị và hàng đợi tin khi mất mạng.

## Yêu cầu

- Node.js 20 trở lên và npm.
- Docker Desktop đang chạy.

## Cài đặt và chạy

Chạy các lệnh dưới đây trong PowerShell.

**1. Tải source và cài thư viện:**

```powershell
git clone https://github.com/0023411852-crypto/NienLuanChat.git
cd NienLuanChat
npm ci
Copy-Item server/.env.example server/.env
```

**2. Sửa `server/.env`:**

```env
DATABASE_URL="postgresql://khoachat:khoachat@localhost:5432/khoachat?schema=public"
JWT_SECRET="thay-bang-chuoi-bi-mat-ngau-nhien-tu-32-ky-tu"
PORT=4001
CLIENT_ORIGIN="http://localhost:5173"
```

Đặt `JWT_SECRET` thành chuỗi ngẫu nhiên riêng dài ít nhất 32 ký tự.

**3. Chạy CSDL và tạo dữ liệu ban đầu trên máy mới:**

```powershell
docker compose up -d
```

Chờ `docker compose ps` báo PostgreSQL `healthy`, rồi chạy:

```powershell
npm run db:migrate
npm run db:seed
npm run dev
```

Mở **http://localhost:5173**. Backend chạy ở cổng **4001**.
Dữ liệu ban đầu gồm 8 tài khoản, 4 kênh và 7 tin nhắn.

**Nếu dùng CSDL nộp bài:** nhập `KhoaChat.sql` và chép thư mục `uploads` theo
`HUONG_DAN.txt` trong ZIP. Bỏ qua `db:seed` ở bước 3; sau khi nhập CSDL có lịch sử migration,
chạy `npm run db:migrate` rồi `npm run dev`.

> `db:seed` và `db:reset` xóa dữ liệu cũ. Không chạy khi CSDL có dữ liệu cần giữ.

## Tài khoản truy cập

| Vai trò | Email | Mật khẩu |
|---|---|---|
| Quản trị | `admin@khoachat.edu.vn` | `Admin@123` |
| Giảng viên | `gv.an@khoachat.edu.vn` | `GiangVien@123` |
| Sinh viên | `sv01@khoachat.edu.vn` | `SinhVien@123` |

Admin cấp tài khoản cho sinh viên, giảng viên; ứng dụng không cho tự đăng ký.

## Một số lưu ý

- Luôn chạy lệnh tại thư mục gốc source; dùng `npm ci` để cài đúng phiên bản đã khóa.
- Khi cập nhật: dừng web, giữ `.env`, `server/uploads` và `server/.vapid.json`;
  sao lưu CSDL, chạy `git pull --ff-only`, `npm ci`, `npm run db:migrate`, rồi `npm run dev`.
- Migration mới chỉ loại bỏ bảng liên kết mời cũ; không xóa tài khoản, kênh, thành viên, tin nhắn hay tệp. Xem [hướng dẫn migration](docs/DATABASE_INTEGRITY.md).
- `npm run build`: kiểm tra và tạo bản build. `npm audit`: kiểm tra cảnh báo thư viện.
- Chi tiết các bản vá: [DEPENDENCY_SECURITY.md](docs/DEPENDENCY_SECURITY.md).
