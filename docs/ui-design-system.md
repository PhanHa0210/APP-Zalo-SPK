# Giao diện Phòng khám Màu Hồng

## Token trung tâm
`app/globals.css` là nguồn duy nhất của màu thương hiệu: `--brand` → Tailwind `primary`. `brand-soft`, `brand-hover`, `brand-border`, `brand-ink` và `ring` được pha từ màu thương hiệu với nền/mực chung. Chữ trên nền hồng nhạt, trắng hoặc nút viền dùng `foreground` hoặc `brand-ink`; nút hồng đặc dùng `primary-foreground` màu trắng cho chữ và biểu tượng.

`card`, `background`, `muted`, `panel-border` và `input` điều khiển nền/khung; `success-*`, `warning-*`, `danger-*`, `info-*` và `status-neutral-*` chỉ dùng theo ý nghĩa. Không đổi màu “Đã tới máy” hay trạng thái cảnh báo theo màu thương hiệu. Màu đường dẫn OA là nhận diện nhà cung cấp riêng. Logo, QR và ảnh mẫu Zalo không phải màu giao diện được thay bằng CSS.

## Thành phần dùng lại
- **Button**: `default` (hồng đặc, chữ và icon trắng, không đổ bóng), `outline`, `secondary`, `ghost`, `destructive` (nền cảnh báo nhẹ). Các kích thước `xs` / `sm` / mặc định tương ứng thang 36 / 40 / 48 px. Có vòng focus thấy được và trạng thái disabled chung.
- **Card / Input / VietnameseDateInput / Label**: dùng nền, viền, bán kính và thang kích thước chung. **MessageListCard / MessageStatusBadge** dùng cùng ngôn ngữ cho Tin gửi hôm nay, Nhắc lịch và Thống kê trong Quản lý. Thẻ mẫu Zalo giữ thứ tự và nội dung đã duyệt.
- **MoneyAmount**: số dư và khoản phí bình thường dùng hồng đậm từ biến thương hiệu để dễ đọc; số dư thấp vẫn dùng màu cảnh báo. Không đổi cách định dạng hoặc tính tiền.
- **Tabs**: menu **Gửi tin | Nhắc lịch** là nhóm nổi dưới logo; **Đã gửi hôm nay | Chờ gửi** là chữ/gạch chân, không phải hai nút pill nữa. Hành động tạo lịch đứng cạnh nhóm tab; màn rất hẹp xuống dòng.
- Bốn lựa chọn gửi nhanh là **Quy định**, **Xét nghiệm**, **Hướng dẫn**, **Quy định + XN**. Chỉ rút gọn nhãn chọn; tiêu đề, chi tiết mẫu và dữ liệu gửi không đổi.

Khi sửa, rà 1440 px, 405 px và 320 px, thật sự bấm các lựa chọn, kiểm tra Tab/Enter/Space và các trạng thái dự kiến. Dùng dữ liệu giả. Giữ nguyên hoạt động gửi tin, lịch giờ Việt Nam và quyền dữ liệu khi thay đổi giao diện.
