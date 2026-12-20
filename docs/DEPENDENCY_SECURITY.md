# Cập nhật phụ thuộc bảo mật – 20/12/2026

Báo cáo npm audit ban đầu: 10 gói bị ảnh hưởng (1 critical, 8 high, 1 moderate).
Đây là số gói trong cây phụ thuộc, có cả các gói cha bị đánh dấu vì phụ thuộc bị lỗi.

| Gói | Trước | Sau |
|---|---|---|
| vite | 6.4.4 | 6.4.6 |
| engine.io | 6.6.11 | 6.6.13 |
| engine.io-client | 6.6.7 | 6.6.9 |
| socket.io-adapter | 2.5.8 | 2.5.9 |
| ws | 8.21.3 | 8.23.4 |
| semver nhánh 7 | 7.8.5 | 7.8.6 |
| semver nhánh 6 (hai vị trí Babel) | 6.3.1 | 6.3.2 |
| deepmerge-ts | 7.1.5 | 8.0.3 |
| effect | 3.21.0 | 3.22.1 |

## Prisma CLI và overrides

Giữ Prisma Client và CLI ở nhánh 6.19.3 để không thay đổi cách kết nối hoặc thiết kế CSDL.
Prisma CLI được đặt ở devDependencies của root workspace, để npm xử lý overrides của root
nhất quán. Các lệnh npx prisma trong workspace server vẫn tìm thấy CLI ở node_modules root.

Root package.json ghi overrides chính xác deepmerge-ts 8.0.3 và effect 3.22.1: phiên bản
@prisma/config 6.19.3 ghim hai phụ thuộc cũ. Cập nhật các gói này loại bỏ các cảnh báo
lan truyền lên @prisma/config và prisma. Không sửa trực tiếp mã trong node_modules,
không tắt audit, không loại bỏ devDependencies khỏi báo cáo để che cảnh báo.

Đã kiểm tra khả năng chạy Prisma validate/generate/migrate, seed và backend/client build.
Lockfile chỉ đổi 10 mục phiên bản, giữ các gói không liên quan ở phiên bản đã khóa.
Dùng npm ci khi tải source về để cài chính xác các bản đã kiểm tra.
Không bỏ overrides cho đến khi phiên bản Prisma đang dùng đã tích hợp các bản vá tương ứng.

## Dữ liệu và phạm vi kiểm tra

Không sửa schema, migration hoặc dữ liệu CSDL chính. Có backup CSDL đầy đủ,
manifest và lockfile trước cập nhật. Các bài test ghi dữ liệu chạy trên CSDL riêng.
Số bản ghi, dấu kiểm nội dung cả 9 bảng nghiệp vụ và tệp uploads được đối chiếu
trước/sau để kiểm chứng không mất dữ liệu trong quá trình cập nhật.

Kết quả audit là ảnh chụp theo cơ sở dữ liệu cảnh báo npm tại thời điểm kiểm tra;
zero audit không có nghĩa mọi rủi ro bảo mật đều đã bị loại trừ. Multer 1.x vẫn được
upstream đánh dấu deprecated, nằm ngoài 10 mục audit lần này; việc chuyển sang Multer 2
cần được thực hiện như một cập nhật API riêng với kiểm thử upload tương ứng.

## Kiểm tra lại

```bash
npm ci
npm audit
npm ls deepmerge-ts effect
npm run db:generate -w server
npm run build
```

Các lệnh db:seed, npm test và test:* chỉ chạy khi DATABASE_URL trỏ CSDL kiểm tra riêng.

## Nguồn bản vá

- [Vite advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7).
- [DeepmergeTS advisory](https://github.com/advisories/GHSA-ggr8-5vv4-36mx).
- [Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw).
- [Engine.IO advisory](https://github.com/advisories/GHSA-c8pq-854x-25q2).
- [ws advisory](https://github.com/advisories/GHSA-37g9-w4hg-h9qr).
- [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6).


## Kết quả kiểm thử thực tế (bản vá thư viện trước khi loại bỏ liên kết mời)

Bản cài sạch bằng npm ci và bản làm việc đều báo npm audit 0 lỗ hổng;
npm ls xác nhận hai phụ thuộc Prisma được overridden hợp lệ.
Migration/generate, seed và build server/client đều chạy thành công.

| Bộ kiểm tra | Đạt |
|---|---:|
| Ràng buộc, xóa mềm, quyền admin | 24 |
| Realtime | 25 |
| Tính năng | 92 |
| Bảo mật và phân quyền | 5 |
| P0 | 22 |
| P1 | 11 |
| P2 | 13 |
| Thứ tự tin và đồng bộ | 8 |
| Yêu cầu đề bài, Web Push giả HTTPS | 17 |
| Dữ liệu sau restart | 9 |
| Tổng tự động | 226 |

Chrome headless đạt thêm 4 kiểm tra giao diện: đăng nhập/gửi nhận realtime giữa hai tài khoản,
upload và hiển thị file ở người nhận, xem lại lịch sử sau reload, trang thống kê admin không có ô soạn tin.
Kiểm thử Web Push dùng dịch vụ HTTPS giả và bỏ kiểm tra chứng chỉ CHỈ trong tiến trình test.
Không bật NODE_TLS_REJECT_UNAUTHORIZED=0 khi chạy ứng dụng chính.

Tại thời điểm bản vá thư viện này, dấu kiểm nội dung và số bản ghi cả 9 bảng nghiệp vụ cùng mọi file uploads không thay đổi.
CSDL chính giữ nguyên 10 tài khoản, 17 kênh, 85 tin nhắn và 13 bản ghi đính kèm.
