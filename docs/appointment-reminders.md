# Nhắc lịch tái khám (mẫu Zalo 681359)

Mẫu 681359 dùng tham số `Doctor_Name` chính xác là **trên Fanpage**, giống nhau ở xem trước và lúc gửi.

Thay đổi này thêm một bảng và các API mới; không thay logic Gửi tin hoặc cron làm mới token đang dùng. Nhắc lịch chỉ giữ ngày ghi trong tin, không chỉnh lịch khám tại hệ thống phòng khám.

- Hẹn sau **1 ngày** → nhắc trước **1 ngày**; sau **2–4 ngày** → trước **2 ngày**; sau **5–6 ngày** → trước **3 ngày**; từ **7 ngày** → trước **4 ngày**. Mặc định nhắc lúc **09:00, Asia/Ho_Chi_Minh**; chỉ dùng 20:00 khi chủ vận hành chọn chế độ cũ. Với hẹn sau 1–2 ngày, giờ nhắc rơi vào 09:00 hôm nay ở chế độ mặc định. Chặn giờ gửi đã qua (kể cả đúng giờ dự kiến), không tự gửi ngay. Lịch đã lưu giữ nguyên; chỉ tính lại theo ngày thao tác khi đổi ngày tái khám và lưu.
- Tạo lịch/chỉnh sửa chỉ lưu, không gửi. Hủy giữ bản ghi kiểm tra, không xóa khách. Sửa/hủy yêu cầu phiên bản hiện tại và trạng thái chờ gửi. Một khách chỉ có một nhắc lịch chưa bị hủy cho một ngày tái khám.
- Các cột thời gian được tách: visit_date, send_at, sent_at. “Đã gửi hôm nay” mặc định lấy hôm nay; có thể chọn ngày trước đó. API đọc sent_at từ 00:00 đến trước 00:00 ngày kế tiếp theo giờ Việt Nam; không dùng ngày tái khám hoặc giờ dự kiến. Mục Tin cần kiểm tra chỉ hiện khi xem ngày hiện tại. “Zalo đã tiếp nhận” là có mã tin; chỉ đổi thành “Khách đã nhận” khi truy vấn Zalo xác nhận.
- Job xử lý đến hạn khóa từng hàng bằng SKIP LOCKED, chỉ gửi một lần cho một lần claim. Không tự gửi lại khi không rõ kết quả, đã hết lease hoặc DB mất kết nối sau lúc Zalo trả lời. Soát trạng thái với mã tracking_id, msg_id và giờ thực tế nếu phát sinh. Không tự đặt lại pending. Nếu không gửi kịp trước ngày hẹn, lịch được chuyển lỗi thay vì gửi muộn vào/sau ngày hẹn.
- Kiểm tra số dư trước khi gửi. Kết quả tiếp nhận và ghi trừ phí hạch toán trong một giao dịch; cạnh tranh với luồng gửi tay vẫn có thể làm số dư thiếu sau khi Zalo tiếp nhận, trường hợp đó đánh dấu fee_pending để đối soát, không gửi lại. Mẫu Zalo và phí phải được kiểm tra trước khi bật thật. Lịch nhắc có lịch sử riêng, không ghi sang bảng messages của luồng gửi tay.
- Hàm RPC chỉ service_role. Các API thao tác dùng PIN hiện tại. Giữ URL và khóa máy chủ ngoài mã nguồn, tránh dùng môi trường preview trỏ DB/phòng khám thật.

## Thành phần giao diện dùng chung

- `CustomerCard`: cùng tên, mã KH, số điện thoại và cách trình bày ở Gửi tin và Nhắc lịch. Sửa tên chỉ hiện ở luồng có quyền thay đổi hồ sơ.
- `ZaloMessageCard`: khung xem trước dùng chung; nội dung và nút OA vẫn tùy đúng mẫu tin.
- `VietnameseDateInput`: lịch chọn ngày dùng cho lọc ngày gửi và ngày tái khám, luôn hiện ngày/tháng/năm trên trang.

## Chế độ 20:00 cũ (chỉ dùng nếu chủ vận hành chủ động quay lại)

Đã gỡ khóa cố định trong mã, nhưng worker **vẫn tắt mặc định**. Cần đồng thời `REMINDER_ZALO_RELEASE_ENABLED=true` (cờ mới), `REMINDER_ZALO_SEND_ENABLED=true`, mốc kích hoạt hợp lệ và đúng cửa sổ giờ Việt Nam. Cờ cũ có sẵn không tự bật bản mới. Bản Vercel Preview/Development không gửi.

Chỉ bật gửi thật trên môi trường đã xác nhận được phép phục vụ vận hành phòng khám. Nếu dùng Vercel, [Hobby](https://vercel.com/docs/plans/hobby) chỉ dành cho sử dụng cá nhân, phi thương mại. Không dùng dữ liệu khách thật hoặc khóa thật trong lượt thử demo.

1. Chạy migration mới `supabase/migrations/202612160001_appointment_reminders.sql` trong dự án Supabase **thử riêng**, trên nền `supabase/schema.sql` đã áp dụng. Không chạy lại toàn bộ schema nền trên DB đang sử dụng.
2. Chạy `node --test tests/reminder-date.test.mts`, `npm run build`, rồi thử luồng tại staging với số giả và worker tắt.
3. Tạo bí mật riêng độ dài ít nhất 32 ký tự cho **REMINDER_CRON_SECRET** trên máy chủ. Giữ **REMINDER_ZALO_RELEASE_ENABLED=false** và **REMINDER_ZALO_SEND_ENABLED=false** (mặc định nếu không có biến). Không đưa khóa này vào client hay dùng lại PIN/khóa Supabase.
4. Khi được duyệt cho môi trường thật: áp dụng migration bổ sung trước khi deploy app. Xác nhận quyền PIN, kiểm tra các lịch quá hạn/chờ gửi, cấu hình mẫu 681359 được OA cho phép, phí và số dư. Bật thử cron ở trạng thái gửi tắt. Đối chiếu kết quả HTTP đúng 200 với `{"ok":true,"enabled":false,"claimed":0}`. Không dùng môi trường hoặc OA thật để chạy thử hàng loạt.
5. Chỉ sau khi được phép mới đặt **REMINDER_DISPATCH_NOT_BEFORE** thành mốc bật gửi ISO 8601 có múi giờ (ví dụ `2026-12-20T19:55:00+07:00`) rồi bật cả **REMINDER_ZALO_RELEASE_ENABLED=true** và **REMINDER_ZALO_SEND_ENABLED=true** cho đúng production deployment. Thiếu mốc, sai hoặc mốc còn ở tương lai: cron không nhận việc. Lịch có giờ gửi trước mốc, sai 20:00 Việt Nam hoặc đến 20:10 trở đi sẽ thất bại, không gọi Zalo, không trừ phí. Worker cũng chỉ đọc access token đang còn hạn trên 5 phút; nó không đọc refresh token, không tạo token từ biến môi trường, và không làm mới OAuth ngay cả khi kiểm tra giao tin. Luồng gửi tay và cron token hiện tại không đổi. Giám sát mục Tin chưa xác nhận, `cron.job_run_details` và mã HTTP trong pg_net/nhật ký máy chủ. Chỉ chạy cron mỗi phút từ 20:00 đến 20:09 giờ Việt Nam. Tối đa hai lượt lấy tin mỗi lần chạy, tức tối đa 20 lượt trong 10 phút nếu mọi tick chạy đầy đủ; tin lỗi/cũ có thể dùng hết lượt, nên 20 không phải số tin giao được đảm bảo. `dueRemaining` là số tin đúng khung giờ còn chờ; `null` nghĩa chưa đếm được. Còn tin ở tick cuối hoặc cron lỗi: đối soát, không gửi bù. Ngoài cửa sổ không lấy việc. Kiểm tra trạng thái giao cũng theo cửa sổ này nên có thể cập nhật ở lần chạy hôm sau. Emoji hoặc dữ liệu ngoài giới hạn 30 ký tự nên được rà soát trong môi trường thử. Các lịch quá cửa sổ gửi không được tự bù sau downtime.
6. Cần dừng: tắt gửi (deploy lại với biến false), tắt lịch cron, kiểm tra các hàng processing/unknown trước khi bật lại. Không xóa bảng để rollback giao diện.

## Supabase Cron 20:00 cũ (chỉ dùng cho chế độ cũ)

Bật `pg_cron` và `pg_net` bằng Dashboard trên đúng dự án, dùng Vault lưu hai tên `clinic_reminder_worker_origin` (HTTPS, không có dấu slash cuối) và `clinic_reminder_worker_bearer` (cùng secret máy chủ). Không đặt giá trị bí mật trong migration hoặc ô SQL ghi lịch sử. Giới hạn quyền truy cập Vault/pg_net, vì hàng gửi tạm có thể chứa auth header. Bảo vệ staging để chỉ worker thử được gọi.

```sql
select cron.schedule(
  'clinic-appointment-reminders',
  '0-9 13 * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets
              where name = 'clinic_reminder_worker_origin') || '/api/cron/reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets
                                        where name = 'clinic_reminder_worker_bearer')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);
```

`0-9 13 * * *` áp dụng khi Cron dùng UTC (kiểm tra múi giờ trước): tương đương 20:00–20:09 Việt Nam. Nếu dùng `0 13 * * *` chỉ gọi đúng một lần, xử lý tối đa hai lượt và không có tick dự phòng. Không thay cron riêng của nút thử 15 phút.

Không dùng truy vấn có auth header để báo cáo kết quả. Mã HTTP 401 hoặc 502 cần kiểm tra qua nhật ký máy chủ; cron chạy thành công chỉ cho biết đã xếp yêu cầu HTTP, không chứng tỏ Zalo giao tin. Có thể tắt job bằng Dashboard. Tài liệu gốc: [Supabase Cron](https://supabase.com/docs/guides/cron), [pg_net](https://supabase.com/docs/guides/database/extensions/pg_net).

## Kiểm tra migration ngoại tuyến

Test SQL chạy PostgreSQL trong bộ nhớ qua PGlite, không gọi Supabase hay đọc .env. Cài phụ thuộc test tại một thư mục tạm, không thêm vào ứng dụng:

```sh
test_dir="$(mktemp -d)"
npm --prefix "$test_dir" install --ignore-scripts --no-audit --no-fund @electric-sql/pglite
PGLITE_MODULE="$test_dir/node_modules/@electric-sql/pglite/dist/index.js" node tests/reminder-db.test.mjs
```

Môi trường WASM kiểm tra các trạng thái và thứ tự claim trong một kết nối PostgreSQL; không thay thế diễn tập đa kết nối trên staging. Bản này không có thao tác tự thử lại, không có nút quyết toán phí chưa ghi, và theo dõi giao tin tối đa ba ngày; trường hợp cần can thiệp phải được người vận hành đối soát trước.

## Gửi ngay một lịch nhắc

- Mở Nhắc lịch ở **Đã gửi hôm nay**. **Chờ gửi** giữ mặc định **Tất cả ngày**; có thể chọn ngày dự kiến **gửi** (không phải ngày tái khám), kể cả ngày tương lai, theo giờ Việt Nam và kết hợp tìm theo khách.
- Chỉ có **Gửi ngay** đối với hàng đang chờ và ngày tái khám còn ở tương lai. Bản xem trước đúng mẫu 681359, khóa theo hồ sơ, số, phiên bản và nội dung; hết hạn sau 4 phút. Chỉ bước xác nhận mới yêu cầu gửi. Đây là tin thật có thể phát sinh phí. Tin được nhận việc sẽ không tự gửi lại ở lịch 09:00, kể cả khi kết quả chưa rõ.
- Dùng khóa chung của worker và CAS theo đúng hàng/phiên bản. Chỉ gửi một lần; kết quả không rõ không đẩy lại về hàng chờ. Kiểm tra hạn mức Zalo, số dư và token trước gửi. Khi Zalo đã tiếp nhận, màn hình không khẳng định điện thoại đã nhận. Kết quả được lưu cùng lịch sử của Nhắc lịch theo giờ tiếp nhận thực tế.
- Migration bổ sung `supabase/migrations/202612170005_reminder_send_now.sql` sau 0004, không đổi schema nền hay sửa khách/lịch hiện tại. Không bật gửi thật chỉ để thử UI. Sau khi triển khai trên máy chủ thực sự được phép sử dụng, nếu người chịu trách nhiệm đã duyệt gửi thật thì đặt `REMINDER_ZALO_SEND_NOW_ENABLED=true` và `REMINDER_SEND_NOW_CONFIRMATION_SECRET` là khóa ngẫu nhiên riêng tối thiểu 32 ký tự ở Production, rồi deploy lại. Không bắt buộc bật cron, cờ tự gửi hoặc cutoff 09:00. Không đưa khóa lên client hoặc Git.
- Thiếu cờ, khóa, migration, quyền PIN hoặc điều kiện Zalo thì app không phát tin. Nếu SQL 0005 chưa được áp dụng, những phần phụ thuộc trả thông báo; vẫn xem được **Tất cả ngày** hoặc **Đã gửi hôm nay**.

## Dừng thử 15 phút

Nút và luồng thử 15 phút đã dừng. API đã khóa cứng và worker không đọc hàng đợi/không gọi Zalo dù ENV cũ còn bật. Giữ nguyên các bảng và lịch sử đã có. Nếu còn Supabase Cron `clinic-reminder-test`, người vận hành có thể tắt **riêng job này** sau khi deploy thành công. Không thay job gửi thường hay cron token.

## Lập lịch mặc định 09:00; gửi tự động vẫn tắt mặc định

Luồng thử 15 phút đã dừng và không liên quan tới khung sáng. Bản trên Git **đổi giờ của lịch tạo mới sang 09:00**, không đổi giờ hàng đã lưu, không tự chạy SQL hay gửi tin.

1. Chuẩn bị trên staging với dữ liệu giả. Áp dụng riêng migration bổ sung `supabase/migrations/202612170004_morning_reminder_dispatch.sql` sau schema nhắc lịch 0001; không chạy lại schema nền. Bản này thêm khóa nhận việc và theo dõi khung sáng, không thay dòng lịch 20:00.
2. Màn tạo/chỉnh/xem trước và API mặc định tính cùng 09:00 giờ Việt Nam, **không cần thêm ENV cho giao diện**. Nếu Production còn lưu biến **`NEXT_PUBLIC_REMINDER_MORNING_PLANNING_ENABLED=false`** từ trước, xóa biến đó rồi Redeploy để dùng mặc định 09:00. Chỉ giữ `false` khi chủ vận hành chủ động quay lại 20:00; giữ gửi tự động tắt khi đối soát lịch đã đặt. Đây chỉ là cờ giờ đặt lịch, không phải khóa gửi. Worker tối cũ trả trạng thái không hoạt động ở chế độ 09:00 mặc định để không lấy nhầm lịch sáng. Các mốc nhắc ở mục đầu chỉ áp dụng khi tạo mới hoặc đổi ngày tái khám và lưu; nếu đã qua 09:00 của ngày phải nhắc thì app báo rõ, không tự đổi ngày.
3. Xem số lịch 20:00 và các lịch quá khung còn chờ. Bỏ qua hàng 20:00 cũ, giữ nguyên giờ và trạng thái; bản phát hành không tự hủy, chuyển, gửi hay gửi bù các hàng đó. Không sửa thời điểm trực tiếp bằng SQL.
4. Khi có máy chủ đúng quyền dùng, migration đã được xác minh và chủ cho phép gửi thật, dùng secret thường **`REMINDER_CRON_SECRET`** (≥32 ký tự) và bật **`REMINDER_ZALO_MORNING_RELEASE_ENABLED=true`** cùng **`REMINDER_ZALO_SEND_ENABLED=true`**. Đặt **`REMINDER_MORNING_DISPATCH_NOT_BEFORE`** thành mốc ISO có múi giờ **không muộn hơn 09:00 của ngày đầu muốn chạy**. Cờ 20:00 hoặc cutoff cũ không tự kích hoạt luồng sáng. Giữ số dư nội bộ đã cấu hình và access token Zalo đủ thời hạn; worker không đọc khóa refresh, không làm mới hoặc tự đổi khóa. Không bật trên Vercel Preview/Development.
5. Với Supabase Cron dùng múi giờ UTC, sao chép cấu hình xác thực của hướng dẫn bên trên cho job mới **`clinic-appointment-reminders-morning`**, đổi giờ thành **`0-29 2 * * *`** và đường dẫn **`/api/cron/reminders/morning`**. Tương ứng gọi mỗi phút 09:00 đến 09:29 giờ Việt Nam. Không dùng cùng lúc hai phiên triển khai được phép gửi khác khung. Sau khi kiểm chứng lần chuyển, dừng job 20:00 cũ; không sửa job thử 15 phút. Không ghi auth header vào log, SQL chia sẻ hoặc ảnh chụp.
6. Worker nhận đúng hàng có giờ lưu 09:00 của hôm nay và không trước cutoff; chỉ một tin đang được xử lý, tối đa 5 lượt mỗi 60 giây trên DB, mỗi lượt chạy có ngân sách thời gian riêng. Khung 30 phút chuyển được 100+ trong kiểm thử dữ liệu giả; trần lý thuyết khoảng 150 lượt, không phải số tin đã giao được bảo đảm. Tốc độ Zalo, sự cố, giới hạn của OA/mẫu và số dư có thể giảm số thực tế. Worker dừng khi hết khung, không bắt đầu tin mới khi không còn thời gian. Cần nhìn số `dueRemaining`, `legacyPending` và `pastPending`; nếu còn hàng sau 09:29 thì đối soát, không tự gửi bù.
7. Từng lượt kiểm tra số dư nội bộ; đầu tick đọc quota OA qua API, khi không xác nhận được quota thì không gửi. Tôn trọng [quota thực tế của OA](https://docs.zaloplatforms.com/docs/ZBS/gui-tin-template-qua-sdt/api-truy-xuat-thong-tin-gui-tin-qua-sdt/api-lay-thong-tin-quota-gui-tin-qua-sdt) và [mã lỗi Zalo](https://docs.zaloplatforms.com/docs/ZBS/bang-ma-loi) về số dư, ngưỡng gửi và quyền. Hết quota hoặc Zalo báo hạn chế thì dừng phần còn lại của buổi; timeout ghi **chưa rõ** và không gửi lại tin đó. Một lượt đang xử lý mà tiến trình mất kết nối được đánh dấu **chưa rõ** khi máy chủ quét lại các khóa hết hạn trong khung sáng sau; không chuyển lại trạng thái chờ. Chỉ gọi lần tiếp theo cho tin khác nếu còn đủ thời gian và không bị khóa. **Zalo đã tiếp nhận** không phải **khách đã nhận**; kiểm tra giao tin vẫn tách riêng.

### Kiểm tra giao tin từ lịch sử

Kiểm tra giao tin độc lập với công tắc gửi. Xem [Xác nhận giao tin trong lịch sử nhắc](#xác-nhận-giao-tin-trong-lịch-sử-nhắc) bên dưới và [tài liệu trạng thái gửi Zalo](https://docs.zaloplatforms.com/docs/ZBS/gui-tin-template-qua-sdt/api-truy-xuat-thong-tin-gui-tin-qua-sdt/api-lay-thong-tin-trang-thai-gui-tin-qua-sdt).

## Báo cáo theo tháng trong Quản lý
- Sau migration bổ sung `202612170006_monthly_message_counts.sql`, xem **Thống kê tin gửi** trong Quản lý. Không sửa cấu hình/Zalo, không thêm lịch gửi.
- Báo cáo tổng số tin Zalo đã tiếp nhận theo loại tin và tháng Việt Nam. Lịch nhắc dùng `appointment_reminders.sent_at`. Tin thường dùng `messages.created_at` tại lúc hệ thống ghi lịch sử sau khi Zalo chấp nhận; hệ thống cũ không lưu một timestamp gửi riêng cho lượt này. Nếu lượt cũ không có mã tin xác nhận thì không tính.
- Chỉ dùng dữ liệu đếm theo loại. Không trả hồ sơ, SĐT hay mã tin; loại trừ tin thử, lỗi, chưa xác định và các log đã trùng mã tin. Định nghĩa loại tin giống tên trên giao diện; các phiên bản mẫu cùng tên được gộp lại.

### Xác nhận giao tin trong lịch sử nhắc
- Giờ **Cập nhật** là lần tải danh sách. **Đã gửi hôm nay** kiểm tra các tin đủ điều kiện ngay khi mở, quay lại tab, hoặc bấm **Làm mới**. Khi còn tin chưa xác nhận, bảng đang hiển thị tải lại mỗi 15 giây; không đi hỏi Zalo nếu không có tin đủ điều kiện. Tab ẩn, Chờ gửi và xem ngày cũ không tự đối soát.
- **Làm mới** có thể tra Zalo cho ngày đã chọn, tối đa sáu tin đủ điều kiện mỗi lượt trong ba ngày gần đây. Trên bảng gửi đã mở, có thể đọc trạng thái lần đầu sau vài giây mà không chờ đủ năm phút của lịch nền. Máy chủ dùng khóa ngắn theo tin và giãn lần hỏi lại; bấm nhiều lần không bỏ qua khóa.
- Trạng thái Zalo `1` chỉ hiện **Đã tới máy** khi xác nhận đã được lưu đúng mã tin; `0` là **Đang gửi**; `-1` hoặc lỗi tra là **Chưa kiểm được**, không phải gửi lỗi. Luôn giữ mã tiếp nhận. Không gọi lại API gửi, không tự làm mới token, không đụng tin đang chờ hoặc đổi giờ gửi/số dư.
- Hỏi trạng thái qua Zalo dùng cùng hạn 10 giây như Tin gửi hôm nay. Nhật ký Vercel `reminder.delivery_check` chỉ ghi mã băm nội bộ, mã HTTP/Zalo/trạng thái dạng số, thời gian tra và kết quả lưu. Nếu lần bấm **Làm mới** chưa qua bước kiểm tra điều kiện, sự kiện `reminder.delivery_preflight` ghi bước dừng và mã lỗi kỹ thuật. Không ghi mã tin, số điện thoại, tên khách, nội dung hay mã truy cập.
