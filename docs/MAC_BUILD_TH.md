# KOKO Studio บน Mac: build และลงชื่อแอป

## ตอนนี้ทำอะไรได้แล้ว
- โค้ดรองรับ macOS: การพิมพ์ใบเสร็จผ่านระบบพิมพ์ของ Mac (CUPS: `lp`, `lpstat`), พอร์ตซีเรียล `/dev/cu.*`, รหัสเครื่องจาก IOPlatformUUID, ข้อความขอสิทธิ์กล้องและไมค์
- GitHub Actions (`.github/workflows/ci.yml` งาน `mac`) build แอป Mac แบบ **ยังไม่ลงชื่อ** ให้ทุกครั้งที่ push ไฟล์ zip อยู่ในหน้า Actions ของรอบนั้น (เก็บ 7 วัน) รองรับทั้ง Apple silicon และ Intel (universal)
- แอปที่ยังไม่ลงชื่อ เปิดบนเครื่องทดสอบได้โดยคลิกขวา > Open (macOS จะเตือน) ใช้ทดสอบเท่านั้น ห้ามส่งลูกค้า
- แจ้งอัปเดต: แอป Mac ถามเว็บด้วย `platform=mac` จึงได้เฉพาะรุ่น Mac (Windows ไม่ส่งค่านี้ ได้รุ่น Windows เหมือนเดิม)
- เผยแพร่รุ่น Mac: หน้าแอดมิน Releases เลือก **Mac (.zip)** แล้วทำ 4 ขั้นเหมือน Windows อัปโหลดไฟล์ zip จาก `out/make/zip/darwin/universal/` ปุ่ม "ดาวน์โหลดสำหรับ Mac" ในหน้าบัญชีลูกค้าจะขึ้นเองเมื่อมีรุ่น Mac ที่เผยแพร่แล้ว
- สำรองข้อมูลบน Mac (ใช้ Terminal):
  ```
  bash scripts/backup-booth-data.sh /Volumes/KOKO-backup          # สำรองครั้งเดียว
  bash scripts/install-backup-task.sh /Volumes/KOKO-backup 03:00  # สำรองทุกวันตี 3 (ยกเลิก: --remove)
  bash scripts/restore-booth-data.sh /Volumes/KOKO-backup         # ดูก่อนว่าจะกู้อะไร แล้วเติม --apply เพื่อกู้จริง
  ```
  ทำงานแบบเดียวกับสคริปต์ Windows: ไม่ลบรูปในที่สำรอง ไม่สำรองไลเซนส์และ PIN ออกจากโหมดแขก

- กล้อง DSLR/มิเรอร์เลสผ่านสาย USB ใช้ **gphoto2** (ฟรี รองรับ Canon, Nikon, Sony, Fujifilm ฯลฯ รายชื่อรุ่นที่ gphoto.org/proj/libgphoto2/support.php)
  1. ติดตั้งครั้งเดียวบนเครื่อง Mac: ติดตั้ง Homebrew จาก brew.sh แล้วเปิด Terminal พิมพ์ `brew install gphoto2`
  2. ในโปรแกรม: ตั้งค่า > "ดึงภาพจากกล้องผ่าน USB" > เริ่ม รอจนขึ้น "พบกล้อง: <รุ่น>"
  3. ถ้าต้องการให้โปรแกรมนับถอยหลังแล้วกดชัตเตอร์ให้: เปิด "กดชัตเตอร์กล้องจริงอัตโนมัติ" (บน Mac ไม่ต้องใช้ digiCamControl) แล้วกด "ทดสอบถ่าย 1 รูป"
  - กดชัตเตอร์ที่ตัวกล้องเองก็ได้ รูปเข้ามาเหมือนกัน ภาพที่อยู่ในการ์ดก่อนเริ่มจะไม่ถูกดึง และรูปยังเก็บไว้ในการ์ดด้วย ไฟล์ RAW ไม่ถูกดึง (อยู่ในการ์ด)
  - ถ้าขึ้น "พบกล้องแต่ยังเปิดไม่ได้": ปิด Image Capture / Photos / EOS Utility / EOS Webcam Utility แล้วถอดสายเสียบใหม่ (โปรแกรมจะปิดตัวจับกล้องของ macOS (PTPCamera) ให้เองหนึ่งครั้ง)
  - ใช้กล้องเดียวกันเป็นภาพสด (EOS Webcam Utility) พร้อมกับ gphoto2 ไม่ได้ เพราะกล้องรับการเชื่อมต่อได้ทีละโปรแกรม

## ยังใช้บน Mac ไม่ได้
- ระบบอัปเดตอัตโนมัติแบบ Windows (Squirrel) → บน Mac โปรแกรมแจ้งว่ามีรุ่นใหม่ แล้วลูกค้าดาวน์โหลด zip มาลากทับในโฟลเดอร์ Applications เอง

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
- กล้อง (เว็บแคม, EOS Webcam Utility for Mac, DSLR ผ่าน gphoto2: ดึงรูป + กดชัตเตอร์ + ถอดสายระหว่างใช้), เครื่องพิมพ์รูป (ไดรเวอร์ DNP/Selphy บน Mac), เครื่องพิมพ์ใบเสร็จ USB ผ่าน CUPS แบบ raw
- จอที่สองสำหรับแขก, จอสัมผัส, การสำรองข้อมูล
