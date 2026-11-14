# Tích hợp lịch sử Zalo vào app B

Đưa file này cho AI/lập trình viên ở app B và yêu cầu: “Hãy tích hợp theo tài liệu này, thêm lịch sử Zalo trong hồ sơ khách theo số điện thoại”.

## Chuẩn bị app A (app gửi Zalo)

API đã được thêm trong mã nguồn: `GET /api/integration/messages`.
Chủ app cần tạo một khóa ngẫu nhiên dài (ít nhất 32 ký tự), đặt biến môi trường `ZALO_HISTORY_API_KEY` trên server app A và triển khai lại app A. Khi chạy local, đặt vào `.env` rồi khởi động lại.
Không gửi khóa thật vào git hoặc tài liệu này.

## Cấu hình server app B

```env
ZALO_APP_URL=https://domain-app-a.com
ZALO_HISTORY_API_KEY=diền-cùng-khóa-đã-đặt-ở-app-a
```

Không thêm tiền tố NEXT_PUBLIC_ hoặc VITE_ vào khóa. Backend app B gọi app A; trình duyệt chỉ gọi backend app B. Backend app B phải kiểm tra đăng nhập và quyền xem hồ sơ khách trước khi lấy lịch sử. Không cho người dùng chưa có quyền tra cứu tùy ý SĐT.

## Gọi API từ backend app B

```ts
async function getZaloHistory(phone: string, offset = 0) {
  const url = new URL('/api/integration/messages', process.env.ZALO_APP_URL!);
  url.searchParams.set('phone', phone);
  url.searchParams.set('limit', '20');
  url.searchParams.set('offset', String(offset));
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${process.env.ZALO_HISTORY_API_KEY}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error ?? 'Không tải được lịch sử Zalo');
  return data;
}
```

SĐT nhận dạng `0901234567`, `84901234567`, `+84901234567`; API chuẩn hóa về `84...`. Dùng URLSearchParams để giữ đúng dấu `+`.

## Kết quả thành công

```json
{
  "ok": true,
  "phone": "84901234567",
  "messages": [{
    "id": "uuid",
    "phone": "84901234567",
    "templateId": "663420",
    "templateTitle": "Tên mẫu tin",
    "sentAt": "2026-11-14T07:35:00.000Z",
    "status": "sent",
    "msgId": "id-zalo",
    "errorMessage": null,
    "noticeDate": "14/11/2026",
    "storedContent": "Xét nghiệm NIPT",
    "customer": { "name": "Nguyễn Văn A", "customerCode": "KH00126" },
    "preview": { "consultationType": "Tích Xét Nghiệm", "labLines": ["Xét nghiệm NIPT"] }
  }],
  "pagination": { "limit": 20, "offset": 0, "hasMore": false, "nextOffset": null }
}
```

`preview` tùy mẫu: có thể có `consultationType`, `labLines` hoặc `guidanceTopic`. Trường không áp dụng có thể bị bỏ khỏi JSON. `storedContent`, `noticeDate`, `customer`, `msgId`, `errorMessage` có thể null. Nội dung trả về là mẫu và các biến đã lưu; DB chưa lưu nguyên văn toàn bộ tin hay bản chụp tên khách tại thời điểm gửi. Tên khách lấy từ hồ sơ hiện tại.

## Yêu cầu hiển thị ở app B

- Thêm mục “Lịch sử Zalo” trong hồ sơ khách, dùng SĐT hồ sơ để tải.
- Hiển thị `templateTitle`, `preview.labLines` hoặc `preview.guidanceTopic` (nếu có), thời điểm `sentAt` và trạng thái.
- Định dạng `sentAt` bằng `Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' })`. Đây là thời điểm ghi log gửi, không phải ngày `noticeDate` trong nội dung.
- `sent`: “Zalo đã nhận yêu cầu”; `failed`: “Gửi thất bại”, hiển thị `errorMessage` nếu có. Không gọi `sent` là “đã tới máy khách”: API này chỉ đọc DB, không kiểm tra giao nhận trực tiếp trên Zalo.
- Danh sách mới nhất trước; nút “Xem thêm” dùng `pagination.nextOffset` khi `hasMore=true`. Nếu có tin mới trong lúc phân trang, tải lại từ đầu để cập nhật danh sách.
- Mảng rỗng: “Chưa có lịch sử gửi Zalo cho số này”. Có trạng thái đang tải và nút thử lại khi lỗi; render nội dung dạng text an toàn.
- Đổi khách thì xóa lịch sử khách trước và bỏ qua kết quả request cũ nếu nó trả về muộn.
- Chỉ tải khi mở mục lịch sử; không tự gọi liên tục. Dữ liệu phản hồi chứa thông tin khách, không cache công khai.

## Lỗi API

- 400: SĐT hoặc phân trang không hợp lệ. `limit` mặc định 20, tối đa 100; `offset` mặc định 0.
- 401: thiếu/sai Bearer key.
- 503: server app A chưa đặt `ZALO_HISTORY_API_KEY`.
- 502: không đọc được DB (kiểm tra schema Supabase có `notice_date`, `consultation_type`).
- 500: lỗi server/cấu hình khác.

Không cần chia sẻ thông tin đăng nhập DB, mã PIN app A hoặc token Zalo cho app B. Không cần CORS khi gọi giữa hai backend.

## Kiểm tra sau tích hợp

Thử một SĐT có lịch sử, một SĐT chưa có lịch sử, số sai định dạng, khóa sai và nút Xem thêm. Đối chiếu thời gian và loại tin với màn hình tra cứu ở app A. App A phải được triển khai và cấu hình khóa trước khi kiểm tra kết nối thật.
