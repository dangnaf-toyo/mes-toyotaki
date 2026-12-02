# NCP nhiều vấn đề trên STAGING

`ncp_m_case` lưu thông tin chung, nguồn phát sinh và phân công chung. `ncp_m_issue` lưu từng vấn đề, sản phẩm tự nhập, bộ phận, số lượng tùy chọn, phân công và các nhóm đối sách. Phân công của phiếu bổ sung cho phân công riêng từng vấn đề. Mỗi vấn đề có phiên bản độc lập để kiểm soát ghi đồng thời.

Mở, cập nhật, phản hồi, duyệt, trả lại, xử lý, hoàn thành, hủy và mở lại đi qua RPC với quyền kiểm tra ở máy chủ. Admin và QC Manager duyệt theo vai trò hiện có. Vấn đề có cách ly thực tế liên kết với phiếu cách ly hiện hành. Điều kiện hoàn thành kiểm tra cả việc xử lý phiếu cách ly liên kết.

`ncp_m_event` lưu trạng thái và dữ liệu ở thời điểm thao tác. Tồn cuối kỳ của vấn đề bằng tồn đầu kỳ cộng phát sinh và mở lại, trừ hoàn thành và hủy. Thời điểm dùng giờ Việt Nam. Phiếu cũ vẫn tra cứu và xử lý theo dữ liệu gốc. Báo cáo lịch sử của phiếu cũ chưa thể tái dựng đầy đủ do thiếu mốc đóng/mở lại có cấu trúc.

`ncp_m_notice` lưu khóa gửi theo mỗi người nhận. Chuông vẫn đọc `cv_thong_bao`. Job `ncp_m_nhac_han` chạy mỗi 10 phút và gửi trong giờ nhắc cấu hình, mặc định 08:00 giờ Việt Nam. Mốc trả lời là 3 ngày, 1 ngày, ngày đến hạn và mỗi ngày quá hạn. Đọc chuông chỉ thay đổi trạng thái đọc, còn RPC nghiệp vụ cập nhật trạng thái xử lý.

## Triển khai và hoàn tác STAGING

1. Xác minh project `jcjbleugnclzsghfpmvk`, sao lưu các bảng NCP hiện có và kiểm tra đủ số dòng. Bucket cũ và tất cả bản ghi phiếu cũ được giữ nguyên.
2. Áp dụng `supabase/migration_phase_ncp_multi_issue_staging.sql` trong một giao dịch và kiểm tra bốn RPC nghiệp vụ, quyền RLS, bucket riêng tư và job cron. Triển khai các tài nguyên tĩnh của commit lên Worker STAGING chính.
3. Khi cần hoàn tác, tắt lịch nhắc bằng cấu hình hoặc `select cron.unschedule('ncp_m_nhac_han');` trên STAGING đã xác minh. Chuyển Worker về phiên bản trước. Giữ các bảng mới và bucket để bảo toàn phiếu, đối sách và tệp người dùng đã tạo. Nếu cần tắt các nhiệm vụ NCP mới còn hiện trong chuông, cập nhật riêng các thông báo mang tiền tố `ncp-m:` sau khi sao lưu.

## Bàn giao PRODUCTION sau khi được phê duyệt

1. Xác nhận lại phiên bản đang phục vụ trên MES chính, quyền chạy migration, các chức năng chuông hiện hành và `pg_cron`. Lấy snapshot dữ liệu NCP, lịch sử, thông báo NCP và xác nhận có phương án khôi phục đối tượng Storage. Nghiệm thu STAGING bằng tài khoản được cấp quyền trước khi bật phát hành.
2. Áp dụng duy nhất `supabase/migration_phase_ncp_multi_issue_staging.sql`. Tệp có hậu tố `_staging` để giữ nguyên tên bản đã nghiệm thu trên STAGING. Kiểm tra bảng, chính sách, RPC, bucket, lịch cron và quyền trước khi phát hành trang QC Manager. Giữ các migration NCP cũ đã áp dụng trong baseline.
3. Sau khi phát hành, xác nhận mở được phiếu cũ và phiếu mới, deeplink từ chuông, nhật ký duyệt và lịch nhắc. Nếu cần rollback, tắt job mới, revert commit giao diện rồi kiểm tra lại bản đang phục vụ. Giữ dữ liệu NCP mới, minh chứng, nhật ký và các bảng cần đọc lại theo kế hoạch khôi phục.

## Kiểm thử cục bộ

- `node tests/ncp-quality-postgres.cjs` dùng PGlite với các dependency MES được mô phỏng, kiểm thử giao dịch, quyền và thông báo.
- `node tests/ncp-quality-metrics.cjs` kiểm thử báo cáo tháng, mốc giờ Việt Nam, đóng, hủy và mở lại.
- `node tests/ncp-quality-staging-browser.cjs` dựng giao diện Chrome với PostgreSQL cục bộ. Khi đã có bộ phiên cho tài khoản QA được cấp quyền ở STAGING, đặt `MES_NCP_QA_PROFILE` trỏ đến tệp phiên riêng nằm ngoài Git để kịch bản dùng trực tiếp Worker và database STAGING. Cần ba tài khoản dùng cho vai trò QC Manager, người trả lời và người xử lý.
