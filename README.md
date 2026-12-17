# Gửi thông báo Zalo — Phòng khám Màu Hồng

Ứng dụng cho lễ tân gửi tin ZBS đã tạo trên OA **Phòng khám sản phụ khoa Màu Hồng**. Giao diện một cột cho điện thoại. Mỗi tin qua số điện thoại tính **330₫**, đã gồm thuế.

Tài liệu phát triển giao diện: [Quy tắc trong repo](AGENTS.md) và [bảng tra token/thành phần](docs/ui-design-system.md).

## Luồng lễ tân

Nhập PIN 4 số khi mở app. Trên desktop, app mở thẳng ô nhập SĐT và đặt ô **Tra cứu** dưới ví. Trên điện thoại, trang chủ có **Gửi tin**, **Xem các tin trong ngày** và **Tra cứu**. Khi đóng tab, nhập lại PIN ở lần mở tiếp theo.

Gửi tin:

1. Nhập số điện thoại.
2. Server đổi số về dạng `84` + 9 số, rồi tìm trong Supabase.
3. **Đã có khách:** hiện tên, mã KH và số điện thoại đang lưu. Không tạo mã mới. Icon bút ở góc thẻ dùng để sửa tên nếu nhập nhầm. Mã KH và số điện thoại giữ nguyên.
4. **Chưa có khách:** nhập tên (1–30 ký tự). Supabase lưu hồ sơ và tự cấp mã KH, rồi mới cho đi tiếp.
5. Chọn tin cần gửi: xác nhận quy định, xác nhận tư vấn xét nghiệm hoặc xác nhận hướng dẫn khách hàng.
6. Với nội dung tư vấn, tích một hoặc nhiều xét nghiệm. Mỗi loại đứng một dòng: Xét nghiệm NIPT, Xét nghiệm Tiền sản giật, Xét nghiệm Thai kỳ mẹ, Xét nghiệm Nhiễm trùng. Trường `consultation_type` luôn gửi «Tích Xét Nghiệm». Tích 1 loại gửi mẫu `663420`, 2 loại gửi `664608`, 3 loại gửi `664606`, 4 loại gửi `664601`. Nút **Đã tích XN** gửi mẫu `665045`, chỉ có «Tích Xét Nghiệm», không có dòng xét nghiệm. Rồi chọn ngày.
7. Xem trước đúng câu chữ của mẫu, rồi bấm gửi.
8. Server đọc lại tên và mã KH từ Supabase, gọi Zalo, lưu kết quả vào bảng `messages` kèm ngày và loại tư vấn để tra cứu xem trước lại.

Tra cứu: nhập số điện thoại. App liệt kê tin đã gửi của số đó, mỗi tin là một thẻ xem trước giống lúc gửi, kèm trạng thái đã tới máy khách hay chưa.

Trang chủ hiện số tiền còn lại. Mỗi tin Zalo nhận trừ 330₫, đã gồm thuế. Khi còn dưới 10.000₫, app nhắc lễ tân báo nạp. Khi còn dưới 330₫, nút gửi bị khóa và báo nạp tiền trước. Số này là sổ phòng khám tự ghi, không phải số dư Zalo trả về.

`/quan-ly` là trang riêng để nhập số đang có lúc kiểm tra tài khoản ZBS lần cuối. App lễ tân không có nút dẫn sang trang này. Các tin gửi sau trừ tiếp vào số đó và hiện ở thanh dưới cùng. Lần sau mở ZBS thấy lệch thì gõ lại số mới.

Mã KH và tên trên tin không lấy từ trình duyệt. Cùng một số điện thoại luôn dùng cùng một mã.

Các mẫu đặt Ztime **7200 giây (2 giờ)**. Gửi sát lúc khách đăng ký hoặc vừa tư vấn xong.

## Mã KH

Mã có dạng `KH` + 5 chữ số: `KH00126`, `KH00127`.

Postgres tăng một sequence mỗi lần lưu khách mới. Hai máy lễ tân bấm cùng lúc vẫn nhận hai mã khác nhau. Mã đã cấp không dùng lại. Nếu một lần lưu lỗi giữa chừng, sequence có thể bỏ trống một số.

`KH00125` trên mẫu Zalo chỉ là dữ liệu ví dụ, nên khách đầu tiên của app là `KH00126`. Nếu phòng khám đã phát mã cao hơn, chạy trong SQL Editor trước khi lưu khách thật:

```sql
select setval('customer_code_seq', 200, true);
```

Đổi `200` thành mã lớn nhất đang có. Lần lưu sau sẽ là `KH00201`. Hết `KH99999` thì app ngừng cấp mã mới.

Giờ và phút không dùng làm mã. Hai khách tạo trong cùng một phút sẽ bị trùng.

## Mẫu đang gửi

| Mẫu | ID | Tham số gửi Zalo |
|---|---|---|
| Xác nhận quy định | `662162` | `customer_name`, `customer_code`, `notice_date` |
| Xác nhận 01 xét nghiệm | `663420` | `consultation_type` = `Tích Xét Nghiệm` và `xn_1` |
| Xác nhận 02 xét nghiệm | `664608` | thêm `xn_2` |
| Xác nhận 03 xét nghiệm | `664606` | thêm `xn_3` |
| Xác nhận 04 xét nghiệm | `664601` | thêm `xn_4` |
| Đã tích XN | `665045` | chỉ `consultation_type` = `Tích Xét Nghiệm`, không có `xn` |

Màn hình chỉ có một thẻ xét nghiệm. Server chọn mã ở bảng trên theo số loại lễ tân đã tích. Nút **Đã tích XN** gửi `665045`.

Tin đã gửi bằng mẫu cũ `662160` và `662159` vẫn xem lại được ở tra cứu. Hai mẫu đó không còn hiện để gửi.

Mẫu **Xác nhận hướng dẫn khách hàng** (`665926`) đã được Zalo duyệt và mở gửi (`GUIDANCE_SEND_LOCKED = false`). Thẻ mẫu cho chọn một trong hai nội dung **Đếm cử động thai tại nhà** hoặc **Tìm hiểu xét nghiệm liên cầu B**, hoặc mở mục **Các Hướng dẫn khác** để nhập một nội dung tối đa 30 ký tự rồi xem trước. Nhập nội dung khác thì bỏ chọn nội dung có sẵn; chọn lại nội dung có sẵn thì xóa ô nhập và đóng mục xổ, giống mục **XN khác**. Nội dung được gửi vào `guidance_topic`; `consultation_type` tự động là `Hướng Dẫn` ở phía sau, không có ô nhập trên giao diện. Đặt `GUIDANCE_SEND_LOCKED` thành `true` nếu cần tạm khóa lại ở cả giao diện và API.

Mẫu hướng dẫn gửi đúng năm tham số: `customer_name`, `consultation_type` mặc định cố định là `Hướng Dẫn`, `guidance_topic` (1–30 ký tự), `customer_code` và `notice_date` (`DD/MM/YYYY`). Tên và mã khách vẫn đọc từ hồ sơ đã lưu; `TV00125` chỉ là mã ví dụ, app giữ nguyên cách cấp mã KH. Nội dung hướng dẫn được lưu trong cột `messages.consultation_type` để tra cứu xem lại, tương tự cách các mẫu xét nghiệm lưu các dòng xét nghiệm; không cần đổi cấu trúc cơ sở dữ liệu. Câu chữ xem trước mẫu hướng dẫn dùng phong cách các mẫu hiện có và cần đối chiếu nội dung chính thức trên ZBS khi mẫu được duyệt.

Ngày gửi lên Zalo có dạng `05/11/2026`. Câu chữ xem trước nằm ở `lib/templates.ts`. Trước khi gửi mẫu `662162`, kiểm tra trên ZBS trạng thái vẫn là **Đã duyệt**.

API gửi tin:

`POST https://business.openapi.zalo.me/message/template`

Số điện thoại phải gắn với tài khoản Zalo. `error = 0` nghĩa là Zalo đã nhận lệnh gửi.

## Token Zalo

Access token dùng khoảng 25 giờ. Refresh token dùng một lần, hiệu lực khoảng 3 tháng, và mỗi lần làm mới Zalo cấp refresh token khác.

App lưu một dòng trong bảng `zalo_tokens`. Lần gửi đầu lấy token trong biến môi trường rồi ghi vào bảng đó. Lần sau dùng bản trong bảng. Khi token sắp hết hạn, server gọi `https://oauth.zaloapp.com/v4/oa/access_token`, khóa dòng trong 30 giây để hai request không đốt cùng một refresh token.

Trên Vercel, cron `0 17 * * *` gọi `/api/cron/refresh-token` một lần mỗi ngày, trong khoảng 0 giờ đến 0 giờ 59 phút theo giờ Việt Nam. Cần biến `CRON_SECRET`. Gửi tin vẫn tự làm mới nếu cron trễ hoặc lỗi. Mỗi lần làm mới thành công, hạn refresh token 3 tháng được tính lại.

`/quan-ly` hiện hạn access token, lần làm mới cuối và số ngày refresh còn lại. Nút **Làm mới ngay** dùng khi refresh token còn sống. Ô **Dán token mới** chỉ dùng khi Zalo báo refresh token đã chết.

Token chỉ nằm trên server. Trang quản lý không hiện nguyên token. Trình duyệt lễ tân chỉ gửi PIN, số điện thoại và nội dung mẫu.

## Bảo mật

- `SUPABASE_SERVICE_ROLE_KEY` và token Zalo chỉ khai báo trên Vercel hoặc `.env.local`.
- Ba bảng bật RLS và không có policy cho khóa công khai. Chỉ server dùng service role mới đọc ghi được.
- Mọi tra cứu, lưu khách và gửi tin đều kiểm tra `APP_PIN`.
- App gắn `noindex` để công cụ tìm kiếm không lập chỉ mục.

## Chạy local

Cần Node.js 20 trở lên.

```bash
npm install
```

Tạo project Supabase, mở SQL Editor, chạy toàn bộ `supabase/schema.sql`.

Sao chép `.env.example` thành `.env.local` và điền:

- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `ZALO_APP_ID`, `ZALO_APP_SECRET`
- `ZALO_ACCESS_TOKEN`, `ZALO_REFRESH_TOKEN` vừa lấy sau khi OA ủy quyền cho ứng dụng
- `APP_PIN` đúng 4 số
- `CRON_SECRET` một chuỗi dài, để lịch 0 giờ làm mới token

Nếu database đã chạy schema cũ, mở SQL Editor và chạy lại toàn bộ `supabase/schema.sql`. Phần số dư thêm bảng `clinic_balance` và hàm `spend_message_fee`. Chạy lại không đổi mã KH đã cấp và không xóa số dư đã nhập.

```bash
npm run dev
```

Mở địa chỉ hiện trên terminal bằng điện thoại hoặc thu hẹp cửa sổ trình duyệt.

## Đưa lên Vercel

1. Đưa repo lên Git và import project trên Vercel.
2. Khai báo đủ biến trong `.env.example`.
3. Deploy. File `vercel.json` đã khai báo lịch làm mới token. Gói miễn phí chạy lịch đó một lần mỗi ngày, trong khoảng 0 giờ đến 0 giờ 59.

Sau khi đổi refresh token trên Zalo, xóa dòng trong `zalo_tokens` rồi cập nhật hai biến token trên Vercel để lần gửi sau ghi lại bản mới.

## File giữ logic

| File | Việc |
|---|---|
| `lib/templates.ts` | Mẫu tin, tham số và câu xem trước |
| `lib/phone.ts` | Chuẩn hóa số điện thoại |
| `lib/zalo.ts` | Gửi tin và làm mới token |
| `lib/money.ts` | Giá 330₫ đã gồm thuế và mốc nhắc 10.000₫ |
| `supabase/schema.sql` | Bảng khách, mã KH, token, nhật ký, số dư |
| `.cursor/rules/clinic-flow.mdc` | Rule luôn áp dụng để code sau không lệch luồng này |
| `components/ui` | Button, Input, Label, Card. Chỉ thêm component shadcn khi một màn cần |

## Nhắc lịch tái khám

Xem [hướng dẫn migration, kiểm thử và cấu hình worker](docs/appointment-reminders.md). Worker mặc định không gửi Zalo.
