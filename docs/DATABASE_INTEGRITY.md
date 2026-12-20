# Toàn vẹn dữ liệu tin nhắn

## Thiết kế

Tên bảng thực tế là `Message` (số ít). `ChannelMember.lastReadMessageId` là khóa ngoại
tham chiếu `Message.id`, có `ON DELETE SET NULL`, `ON UPDATE CASCADE` và chỉ mục tra cứu.
Khi bản ghi tin bị xóa ở mức bảo trì CSDL, con trỏ tham chiếu tự chuyển NULL; các mốc seq không tự giảm.
Ứng dụng thu hồi tin bằng cách đặt `deletedAt`, không xóa bản ghi, không xóa nội dung gốc.
API che nội dung và tệp của tin đã thu hồi. Tổng tin thống kê bao gồm cả tin đã thu hồi.

Các CHECK >= 0 còn hiệu lực từ migration `3_message_integrity`:

- `User.tokenVersion`.
- `Channel.lastSeq`.
- `ChannelMember.lastReadSeq`, `lastDeliveredSeq`, `clearedSeq`.
- `Message.seq`.
- `Attachment.size`.

Số chưa đọc và tổng số tin trên màn hình là giá trị truy vấn/tính toán, không phải cột lưu riêng.
Prisma chưa biểu diễn CHECK trong schema; SQL migration là nguồn quản lý các CHECK này.
Không thêm trigger hoặc ràng buộc chéo bảng: kiểm tra tin trả lời/tệp cùng kênh và giới hạn mốc đọc
vẫn do service/transaction hiện tại xử lý.

## Quyền và bảo toàn lịch sử

Admin chỉ đọc nội dung trong các kênh được phép xem và xem thống kê. REST và Socket cùng dùng
service chặn admin gửi/sửa/thu hồi/ghim tin, kể cả tin admin đã gửi trước đây.
Không mở quyền xem tin riêng của người khác. Admin vẫn quản lý tài khoản, phân công và lưu trữ kênh.
Người gửi được sửa/thu hồi tin của mình theo quyền hiện có; người quản lý không phải ADMIN được
thu hồi tin trong phạm vi được giao. Thu hồi dùng UPDATE deletedAt, không dùng DELETE.

API DELETE kênh cũ hiện lưu trữ bằng `archived=true`, giữ thành viên, tin nhắn và tệp.
Các giao diện xác nhận đã đổi sang lưu trữ và có thể khôi phục bởi admin.
Nhờ đó thu hồi tin và lưu trữ kênh không làm giảm tổng số tin thống kê.
Các lệnh bảo trì phá hủy dữ liệu (`db:reset`, `db:seed`, SQL trực tiếp) không thuộc quyền API này;
không chạy chúng trên CSDL đang sử dụng.

## Triển khai an toàn

1. Dừng ứng dụng để ngăn ghi dữ liệu trong lúc sao lưu và đối chiếu.
2. Sao lưu đầy đủ bằng pg_dump -Fc, xuất schema-only và chép schema.prisma/migrations.
3. Khôi phục backup vào CSDL riêng, áp dụng migration và chạy kiểm thử.
4. Kiểm tra dữ liệu không âm, lastReadMessageId không mồ côi. Nếu vi phạm, migration dừng;
   không tự xóa hay sửa dữ liệu cũ. Migration được bọc BEGIN/COMMIT và đặt lock_timeout 10 giây.
5. Chạy `npm run db:migrate` trên CSDL chính đã baseline đúng. Không sửa migration cũ.
6. Đối chiếu số bản ghi và dấu kiểm tra nội dung các bảng nghiệp vụ trước/sau, kiểm tra migration status.

CHECK và FK được PostgreSQL kiểm tra với mọi đường ghi, kể cả SQL trực tiếp. Prisma Client
được sinh lại để nhận quan hệ lastReadMessage/readByMembers. Không cần chạy seed sau migration.

## Kiểm thử

`npm run build` kiểm tra biên dịch server/client và chép Prisma runtime vào bản build backend.
Bản build dùng CommonJS để chạy bằng `npm start -w server`; test chuyên biệt cũng chạy backend từ dist/index.js. Bộ `test:constraints` tự mở backend riêng,
chỉ nhận database có tên bắt đầu `constraints_verify` hoặc `constraints_test` để tránh chạy nhầm.
Sau khi migrate/khôi phục dữ liệu vào CSDL kiểm tra, đặt DATABASE_URL cho CSDL đó rồi chạy
`npm run test:constraints -w server`. Không chạy test trên CSDL đang dùng.
Migration `4_remove_invite_links` loại bỏ bảng kỹ thuật liên kết mời cùng hai CHECK trên bảng đó. Không dùng CASCADE để bảo vệ các bảng khác, không thay đổi tin nhắn hoặc thành viên hiện có. Các liên kết đã tạo sẽ mất hiệu lực; sao lưu trước khi nâng cấp.

Bộ kiểm thử kiểm tra 7 CHECK âm, xác nhận bảng liên kết mời đã được loại bỏ, FK/SET NULL, quyền admin qua REST/Socket, xóa mềm,
ẩn nội dung đã thu hồi và lưu trữ/khôi phục kênh không làm mất lịch sử.

## Đoạn mô tả dùng trong báo cáo

Hệ thống bảo đảm tính toàn vẹn dữ liệu bằng khóa ngoại, ràng buộc duy nhất, CHECK không âm
và kiểm tra nghiệp vụ trong transaction. Con trỏ tin đã đọc tham chiếu đến bảng tin nhắn bằng
khóa ngoại có ON DELETE SET NULL. Thu hồi tin nhắn sử dụng xóa mềm qua deletedAt, giữ nguyên
bản ghi để bảo toàn số liệu lịch sử. Quản trị viên có quyền xem nội dung trong phạm vi cho phép
và thống kê, không được gửi, sửa, thu hồi hoặc ghim tin nhắn. Việc ngừng sử dụng kênh được thực
hiện bằng lưu trữ thay cho xóa vĩnh viễn. Quy tắc tin trả lời/tệp phải cùng kênh và giới hạn mốc
đọc tiếp tục được kiểm soát ở tầng nghiệp vụ.
