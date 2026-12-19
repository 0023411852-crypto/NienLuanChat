# Kiểm thử tích hợp KhoaChat

Bản kiểm thử tích hợp các thay đổi cục bộ trên nền Git 3b1bcd2. Máy chạy Windows, Node.js 24, PostgreSQL 16 trên Docker và Chrome. Bộ thử dùng cơ sở dữ liệu tạm, độc lập với ứng dụng đang dùng.

## Kết quả

| Bộ kiểm thử | Đạt |
|---|---:|
| Requirements | 17/17 |
| Features | 92/92 |
| Realtime | 25/25 |
| Security | 5/5 |
| P0 | 22/22 |
| P1 | 11/11 |
| P2 | 13/13 |
| Seq | 8/8 |
| Persistence trước và sau khởi động lại | 2/2 và 7/7 |

Tổng cộng 202 lượt kiểm tra đạt. Lệnh npm run build hoàn thành cho cả máy chủ và giao diện. Các bộ được chạy riêng với dữ liệu mẫu mới, trừ hai bước persistence dùng chung dữ liệu. Web Push sử dụng dịch vụ HTTPS mô phỏng. Hai phiên đăng nhập độc lập sử dụng hai kết nối Socket.IO.

## Kiểm tra bổ sung

- Chrome đã mở ứng dụng khi có mạng. Sau khi ngắt mạng, gửi văn bản kèm tệp TXT rồi tải lại trang. IndexedDB giữ tin và tệp. Khi có mạng, hàng đợi trống và PostgreSQL có một tin kèm một tệp.
- Mô phỏng mất phản hồi sau khi máy chủ đã nhận tệp. Sau khi tải lại ngoại tuyến rồi kết nối lại, chỉ có một bản ghi tệp gắn với tin nhắn.
- Với 1.000 tài khoản, danh bạ trả đủ 999 người khác qua 20 trang, mỗi trang tối đa 50 người.
- Trong một lượt thử trên máy cục bộ, 100 tài khoản mở 100 kết nối Socket.IO, đồng thời tải trang đầu danh bạ và sau đó mỗi tài khoản gửi một tin vào cùng lớp. 100 yêu cầu danh bạ thành công, trung vị 148 ms và P95 158 ms. Máy chủ xác nhận 100 tin và lưu đúng 100 bản ghi. Đây là phép đo ngắn trên máy cục bộ.
- Sinh viên ngoài lớp nhận HTTP 403 khi đọc lịch sử. Giảng viên chỉ tham gia lớp không quản lý được thành viên. Giảng viên phụ trách quản lý được lớp của mình.
- Thử trùng MSSV khi tạo, sửa và nhập CSV. Chỉ tài khoản đầu được lưu.
- Khôi phục thử bản sao lưu trên PostgreSQL riêng. Số tài khoản, kênh, tin nhắn và tệp đồng nhất với cơ sở dữ liệu chính.

## Phạm vi

Chưa thử trên hai điện thoại thật, dịch vụ đẩy thông báo bên ngoài hay tải kéo dài qua Internet. Cần mở ứng dụng trực tuyến lần đầu để lưu giao diện ngoại tuyến. Khi chạy lại các bộ thử, dùng máy chủ và cơ sở dữ liệu riêng vì các kịch bản có tạo và thay đổi dữ liệu.
