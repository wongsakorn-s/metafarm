/** ข้อผิดพลาดที่หน้าอัปโหลดจับได้โดยตรง ส่วนผลจากเซิร์ฟเวอร์จัดการใน outbox-core */
export function describeUploadError(err: unknown): string {
  if (err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return 'ส่งรูปนานเกินไป (สัญญาณอ่อน) — ลองใหม่เมื่อสัญญาณดีขึ้น (ส่งซ้ำได้ ระบบไม่บันทึกรูปซ้ำ)';
  }
  if (err instanceof TypeError || (err instanceof Error && /failed to fetch|load failed|networkerror|network request failed/i.test(err.message))) {
    return 'สัญญาณอินเทอร์เน็ตไม่พอ รูปยังไม่ได้ถูกส่ง — ลองใหม่เมื่อสัญญาณดีขึ้น (ส่งซ้ำได้ ระบบไม่บันทึกรูปซ้ำ)';
  }
  return 'ส่งรูปไม่สำเร็จ ไม่ทราบสาเหตุ — ลองใหม่อีกครั้ง';
}

/** รหัสชุดอัปโหลด: ใช้ซ้ำเมื่อกดส่งใหม่ เซิร์ฟเวอร์จะไม่บันทึกรูปเดิมซ้ำ */
export const newBatchId = () => crypto.randomUUID();
