# Treo AFK `fbID=56172` (Chiêu Tài Tiến Bảo - `招财进宝`) 24/24

Thư mục này chạy nhân vật headless qua Playwright Node.js (không cần mở trình duyệt hiển thị), tự đăng nhập server, tự vào `fbID=56172` (`SoloBossSys.ins().sendChallenge(7, 1)`), bật tự đánh, tự phân giải túi đồ nếu đầy và tự động vào lại nếu bị rớt kết nối.

---

## ⚠️ Lưu ý cực quan trọng về **Vercel vs GitHub Actions**

- **Vercel:** **Không treo AFK 24/24 được.** Gói Vercel Free (Hobby) cắt mọi hàm serverless sau **10–60 giây** và Cron chỉ chạy 1 lần/ngày, không giữ được phiên WebSocket liên tục.
- **GitHub Actions (cloud runner `ubuntu-latest`):** Đã test thực tế — máy chủ game `202.189.18.106:81` chặn/timeout kết nối từ dải IP Azure US của GitHub (`Preflight ... failed (10001ms): TimeoutError`), nên runner cloud mặc định không vào được game. Nếu muốn dùng GitHub Actions, cần trỏ `runs-on: self-hosted` (máy cá nhân hoặc VPS VN/Châu Á) rồi bật lại `schedule` trong `.github/workflows/afk_56172.yml`.
- **Không bao giờ** ghi thẳng mật khẩu vào code — luôn dùng **Repository Secrets**.

---

## Cách 1: Treo trên GitHub Actions (không cần VPS)

1. Tạo một repository mới trên GitHub và push **toàn bộ nội dung trong thư mục `afk-56172/`** lên gốc repository đó (đảm bảo `.github/workflows/afk_56172.yml` nằm ở gốc repo).
2. Vào **Settings → Secrets and variables → Actions → New repository secret**, thêm 3 biến:
   - `LT_USER`: tên tài khoản game của bạn
   - `LT_PASS`: mật khẩu game
   - `LT_SERVER`: tên server (vd: `S2` hoặc `S6`)
3. Vào tab **Actions → AFK fbID 56172 (ZhaoCai) → Run workflow** để chạy ngay (sau đó `cron` sẽ tự chạy theo lịch).

---

## Cách 2: Treo 24/24 qua Terminal trên máy Mac/Linux/VPS/Termux (ổn định nhất, 0 giới hạn)

Đặt `LT_DURATION_MIN=0` để chạy vô hạn đến khi tự bấm `Ctrl+C`:

```bash
cd afk-56172
npm install
npx playwright install chromium

LT_USER="<tai_khoan>" LT_PASS="<mat_khau>" LT_SERVER="S2" LT_DURATION_MIN=0 npm start
```
