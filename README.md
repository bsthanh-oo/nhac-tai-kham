# Nhắc tái khám mắt

Webapp cho phòng khám mắt: chụp phiếu khám, AI tự điền họ tên, ngày sinh, PID, chẩn đoán và ngày hẹn; danh sách bệnh nhân cần nhắc (quá hẹn, hôm nay, 7 ngày tới) với nút gọi điện và nhắn Zalo.

## Cấu trúc

- `index.html`, `app.js`, `style.css`: giao diện (trang tĩnh, chạy trên GitHub Pages).
- `config.js`: địa chỉ Supabase và khóa công khai (publishable key, được phép để công khai).
- `vendor/`: thư viện supabase-js (bản UMD 2.119.2).
- `supabase/migrations/`: bảng `clinics`, `clinic_members`, `patients` và quy tắc phân quyền (RLS): chỉ thành viên phòng khám mới đọc/ghi được bệnh nhân của phòng khám đó.
- `supabase/functions/read-form/`: hàm máy chủ gửi ảnh phiếu cho Claude để đọc. Cần secret `ANTHROPIC_API_KEY` (tùy chọn `AI_MODEL`).

## Dữ liệu và bảo mật

Mã nguồn này không chứa dữ liệu bệnh nhân hay mật khẩu. Dữ liệu nằm trong Supabase, mỗi phòng khám chỉ thấy bệnh nhân của mình. Ảnh phiếu chỉ được gửi cho AI để đọc, không được lưu lại.
