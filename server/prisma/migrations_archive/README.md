# Migration cũ (lưu trữ)

Đây là các migration tăng dần viết tay trước khi có baseline. Chúng **không tự chạy được trên CSDL trắng**
(migration đầu tiên là `ALTER` lên bảng chưa có), vì trước đây dự án tạo bảng bằng `prisma db push`.

Từ nay CSDL dùng `prisma/migrations/0_init` (sinh từ `schema.prisma` bằng `prisma migrate diff --from-empty`).
Giữ thư mục này để tham khảo cách đã chuyển dữ liệu cũ (vd. đánh số lại seq theo kênh).

- CSDL **mới**: `npm run db:deploy` (hoặc `npm run db:reset` cho môi trường dev/test, có nạp dữ liệu mẫu).
- CSDL **đang có dữ liệu** (đã tạo bằng `db push`): sao lưu trước, rồi `npm run db:migrate` (db push — chỉ thêm cột/bảng/index mới,
  không xoá dữ liệu; nếu Prisma cảnh báo mất dữ liệu thì DỪNG lại), sau đó `npm run db:baseline` để đánh dấu 0_init đã áp dụng.
