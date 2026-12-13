# Artist Profile (ไฟล์แยก) — Google login + Claude

ไฟล์ในโฟลเดอร์นี้
- `Artist_Profile_Standalone.html` หน้าเว็บหลัก (โฮสต์ที่ไหนก็ได้ เช่น GitHub Pages, Netlify, Firebase Hosting)
- `claude-proxy.js` ตัวกลางเรียก Claude (Cloudflare Worker) เก็บ API key ฝั่งเซิร์ฟเวอร์
- `firestore.rules`, `storage.rules` กฎความปลอดภัยฐานข้อมูลและที่เก็บรูป

## ตั้งค่า (ทำครั้งเดียว)
1. **Firebase**: สร้างโปรเจกต์ที่ console.firebase.google.com → เปิด Authentication (เปิด provider Google), Firestore, Storage
   → Project settings → เพิ่ม Web app → คัดลอกค่า config ไปใส่ `firebase:{...}` ใน `APP_CONFIG` ของไฟล์ HTML
   → Authentication → Settings → Authorized domains: เพิ่มโดเมนที่โฮสต์เว็บ
2. **Google Client ID**: Firebase Console → Authentication → Sign-in method → Google → Web SDK configuration → "Web client ID"
   (หรือสร้างที่ Google Cloud Console > Credentials > OAuth client ID แบบ Web แล้วใส่ Authorized JavaScript origins เป็นโดเมนของเว็บ)
   ใส่ใน `googleClientId`
3. **กฎความปลอดภัย**: วางเนื้อหา `firestore.rules` และ `storage.rules` ในแท็บ Rules ของ Firestore / Storage แล้ว Publish
4. **Claude proxy**: `npm i -g wrangler` → `wrangler deploy claude-proxy.js --name claude-proxy`
   ตั้งค่า: `wrangler secret put ANTHROPIC_API_KEY` และตัวแปร `OWNER_EMAIL`, `FIREBASE_PROJECT_ID`, `ALLOWED_ORIGIN`
   แล้วนำ URL ที่ได้ใส่ `claudeProxy` ใน `APP_CONFIG`
5. แก้อีเมลเจ้าของให้ตรงกันทั้ง 3 ที่: `ownerEmail` ในไฟล์ HTML, `firestore.rules`, `storage.rules`

## หมายเหตุ
- API key ของ Claude ห้ามใส่ในไฟล์ HTML เด็ดขาด ใช้ผ่าน proxy เท่านั้น
- เฉพาะอีเมลเจ้าของเว็บที่แก้ไขโปรไฟล์ อนุมัติติ๊กถูก จัดการ Ticket และสั่ง AI ได้
- สมาชิกทั่วไป: ล็อกอินด้วย Google แล้วแก้โปรไฟล์ตัวเองและส่งคำขอยืนยันได้
- ทีมงานหลังบ้านที่ล็อกอินด้วยรหัสผ่านในหน้า (ไม่ใช่เจ้าของ) จะเขียนฐานข้อมูลไม่ได้ในเวอร์ชันนี้ ต้องล็อกอิน Google ด้วยอีเมลเจ้าของ
