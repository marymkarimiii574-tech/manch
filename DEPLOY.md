# راهنمای میزبانی دائمی منچ روی Render (رایگان)

ریپوی GitHub بازی از قبل ساخته شده: https://github.com/marymkarimiii574-tech/manch

## فقط این چند قدم را در Render انجام بده

1. به این آدرس برو: https://render.com/deploy?repo=https://github.com/marymkarimiii574-tech/manch
   (یا: وارد render.com شو با **Sign in with GitHub** → New + → Blueprint → ریپوی `manch` → Connect)
2. اگر ازت خواست به GitHub دسترسی بده، **Authorize / Install** را بزن (برای ریپوی عمومی لازم نیست).
3. Render فایل `render.yaml` را می‌خواند؛ فقط روی **Apply** بزن.
4. ۲ تا ۴ دقیقه صبر کن تا وضعیت سرویس **Live** شود.
5. آدرس دائمی‌ات را بردار (چیزی شبیه `https://manch-xxxx.onrender.com`) و روی گوشی باز کن.

## نکته‌ها

- بازی آنلاین (WebSocket) روی همین آدرس کار می‌کند: «بازی آنلاین» → «ساخت اتاق» → لینک دعوت `https://manch-xxxx.onrender.com/?room=1234`.
- نصب روی گوشی: اندروید از Chrome → Install app / Add to Home screen؛ آیفون از Safari → Share → Add to Home screen (iOS 16.4+).
- سرویس رایگان Render بعد از ۱۵ دقیقه بی‌کاری خواب می‌رود؛ اولین بازدید بعدی ۳۰ تا ۶۰ ثانیه طول می‌کشد تا بیدار شود (یک بار رفرش کن).
- سهمیه رایگان: ۷۵۰ ساعت در ماه. پورت (`PORT`) را خود Render تنظیم می‌کند.
- لاگ‌ها: صفحه سرویس در Render → تب Logs.

## فایل‌های این ریپو

- `online.html` — صفحه‌ی بارگذاری بازی (نسخه‌ی وب چندفایلی، سبک‌تر از تک‌فایل)
- `server/web/` — موتور بازی (index.js + قطعه‌های gzip شده‌ی wasm و pck + workletها)
- `server/server.mjs` — سرور بازی آنلاین (HTTP + WebSocket بدون وابستگی خارجی)
- `server/sw.js` — سرویس‌ورکر برای نصب و کار آفلاین
- `icons/` — آیکون‌های نصب
- `package.json` و `render.yaml` — تنظیمات اجرا روی Render
