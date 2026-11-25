# ลงนามดิจิทัลตัวติดตั้ง Windows (Code Signing)

ทำไมต้องทำ: ไฟล์ที่ไม่ได้ลงนามจะโดน Edge/Chrome เตือน "isn't commonly downloaded" และ Windows SmartScreen เตือน
ทุกครั้งที่ออกเวอร์ชันใหม่ เมื่อลงนามแล้ว ชื่อเสียง (reputation) จะสะสมกับผู้ลงนาม ไม่ต้องเริ่มใหม่ทุกเวอร์ชัน
ช่วงแรกหลังลงนามอาจยังเตือนอยู่จนมีคนดาวน์โหลดมากพอ

## เลือกใบรับรอง (ข้อมูล ณ พ.ย. 2569 — ตรวจราคาที่ร้านของผู้ออกใบรับรองอีกครั้งก่อนซื้อ)

| ตัวเลือก | ใครซื้อได้ | ราคาโดยประมาณ | หมายเหตุ |
|---|---|---|---|
| Certum OV แบบบุคคล (cloud, SimplySign) | บุคคลธรรมดา | ~$99–115/ปี | ถูกสุด ไม่ต้องมี USB token ใช้แอป SimplySign บนมือถือ |
| SSL.com OV | บุคคล/บริษัท | $129/ปี + token $379 หรือ cloud (eSigner) ~$180/ปี | |
| Sectigo OV | บุคคล/บริษัท | ~$219–536/ปี ตามร้าน | ราคาต่างกันมากตามตัวแทน |
| Azure Artifact Signing (Trusted Signing) | บุคคล: เฉพาะสหรัฐ/แคนาดา; บริษัท: บางประเทศ | $9.99/เดือน | **ไทยยังไม่อยู่ในรายชื่อ** ใช้ไม่ได้ตอนนี้ |

คำแนะนำ: ถ้ายังไม่จดบริษัท ใช้ Certum OV แบบบุคคล (ชื่อผู้ลงนามจะเป็นชื่อบุคคล) ถ้าจดบริษัทแล้ว ซื้อแบบบริษัทเพื่อให้ขึ้นชื่อบริษัท
การยืนยันตัวตนใช้เวลาหลายวัน และต้องใช้เอกสารประจำตัว/หนังสือรับรองบริษัท

## เปิดการลงนามใน build (ทำบนเครื่องที่ใช้ build เท่านั้น)

การลงนามปิดอยู่จนกว่าจะตั้งค่าตัวแปร `KOKO_WINDOWS_SIGN_PARAMS` ใน PowerShell ก่อน `npm run make`
(ตั้งใน PowerShell ไม่ใช่ Git Bash: Git Bash แปลง `/a` เป็น path ทำให้คำสั่งผิด)

```powershell
# ตัวอย่าง: ใบรับรองที่ติดตั้งอยู่ใน Windows certificate store (Certum SimplySign เชื่อมต่อแล้ว / USB token เสียบอยู่)
$env:KOKO_WINDOWS_SIGN_PARAMS = '/n "ชื่อบนใบรับรอง" /fd sha256 /tr http://time.certum.pl /td sha256'
# ถ้า signtool ไม่อยู่ใน PATH
$env:KOKO_SIGNTOOL_PATH = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe'
# ถ้าใช้ผู้ออกใบรับรองอื่น เปลี่ยน timestamp server ให้ตรง (ค่าเริ่มต้นคือของ Certum)
$env:KOKO_SIGN_TIMESTAMP_URL = 'http://time.certum.pl'
$env:KOKO_BUILD_CHANNEL = 'staging'
npm run make
```

ตั้งค่าแล้ว build จะลงนามทั้งตัวโปรแกรม (.exe ใน app) และตัวติดตั้ง Setup.exe
ไม่ตั้งค่า = build เหมือนเดิมทุกอย่าง (ไม่ลงนาม)

## ตรวจว่าลงนามแล้ว

```powershell
Get-AuthenticodeSignature "out\make\squirrel.windows\x64\KOKO Studio Staging-0.1.30 Setup.exe" | Format-List Status, SignerCertificate
```
`Status` ต้องเป็น `Valid` และ `SignerCertificate` ต้องเป็นชื่อของเรา

## ระหว่างยังไม่มีใบรับรอง

- หน้า `/account/koko-studio/download` บอกลูกค้าวิธีกด Keep / Keep anyway และ More info / Run anyway แล้ว
- ถ้า Windows Defender ลบไฟล์ว่าเป็นมัลแวร์ (คนละเรื่องกับคำเตือน "not commonly downloaded")
  ส่งไฟล์ตรวจที่ https://www.microsoft.com/wdsi/filesubmission เลือก Software developer > Incorrectly detected

ยังไม่ได้ทดสอบลงนามจริง (ยังไม่มีใบรับรอง) ทดสอบแล้วเฉพาะว่า config ไม่เปลี่ยนเมื่อไม่ตั้งค่า และส่งค่าไปถึง maker เมื่อตั้งค่า
