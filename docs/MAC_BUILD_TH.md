# KOKO Studio บน Mac: build และลงชื่อแอป

## ตอนนี้ทำอะไรได้แล้ว
- โค้ดรองรับ macOS: การพิมพ์ใบเสร็จผ่านระบบพิมพ์ของ Mac (CUPS: `lp`, `lpstat`), พอร์ตซีเรียล `/dev/cu.*`, รหัสเครื่องจาก IOPlatformUUID, ข้อความขอสิทธิ์กล้องและไมค์
- GitHub Actions (`.github/workflows/ci.yml` งาน `mac`) build แอป Mac แบบ **ยังไม่ลงชื่อ** ให้ทุกครั้งที่ push ไฟล์ zip อยู่ในหน้า Actions ของรอบนั้น (เก็บ 7 วัน) รองรับทั้ง Apple silicon และ Intel (universal)
- แอปที่ยังไม่ลงชื่อ เปิดบนเครื่องทดสอบได้โดยคลิกขวา > Open (macOS จะเตือน) ใช้ทดสอบเท่านั้น ห้ามส่งลูกค้า

## ยังใช้บน Mac ไม่ได้
- ดึงรูปจากกล้องผ่าน USB (ใช้ Windows Shell) → บน Mac ใช้โฟลเดอร์กล้อง/FTP/มือถือแทน
- สคริปต์สำรองข้อมูล `scripts/*.ps1` (PowerShell)
- ระบบอัปเดตอัตโนมัติแบบ Windows (Squirrel) → Mac ต้องดาวน์โหลดเวอร์ชันใหม่เองจนกว่าจะทำระบบอัปเดตของ Mac

## ขายจริงต้องลงชื่อและส่ง Apple ตรวจ (notarize)
1. สมัคร Apple Developer Program (99 USD/ปี) ในนามบริษัทหรือบุคคล
2. สร้างใบรับรอง **Developer ID Application** แล้วติดตั้งใน Keychain ของ Mac ที่ใช้ build
3. สร้าง app-specific password ที่ appleid.apple.com
4. บน Mac เครื่องนั้น ตั้งค่าตัวแปรแล้ว build:
   ```
   export KOKO_MAC_SIGN_IDENTITY="Developer ID Application: <ชื่อ> (<TEAMID>)"
   export APPLE_ID="<อีเมล Apple ID>"
   export APPLE_APP_PASSWORD="<app-specific password>"
   export APPLE_TEAM_ID="<TEAMID>"
   npx electron-forge make --platform darwin --arch universal
   ```
   ถ้าไม่ตั้ง `KOKO_MAC_SIGN_IDENTITY` จะได้แอปแบบไม่ลงชื่อเหมือนบน GitHub
5. สิทธิ์ของแอป (กล้อง ไมค์ USB ซีเรียล เครือข่าย) อยู่ใน `build/entitlements.mac.plist`

## ต้องทดสอบบน Mac จริงก่อนขาย
- กล้อง (เว็บแคม, EOS Webcam Utility for Mac), เครื่องพิมพ์รูป (ไดรเวอร์ DNP/Selphy บน Mac), เครื่องพิมพ์ใบเสร็จ USB ผ่าน CUPS แบบ raw
- จอที่สองสำหรับแขก, จอสัมผัส, การสำรองข้อมูล
