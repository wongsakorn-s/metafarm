// <details> ที่ปิดเองเมื่อแตะนอกกล่อง กด Esc (Esc คืนโฟกัสให้ปุ่มเปิด) หรือกด Tab ออกนอกกล่อง — เปิด/ปิดด้วยปุ่มได้เองโดยไม่ต้องมีสคริปต์นี้
// ใช้กับเมนูมือถือและปุ่มลอย "ติดต่อเรา" ใน PublicLayout
// Tab ออกนอกกล่องต้องปิด: แผงเมนูมือถือคลุมเนื้อหาด้านล่าง ถ้าไม่ปิด โฟกัสจะไปอยู่หลังแผงที่มองไม่เห็น (WCAG 2.4.11)
export function dismissOnOutsideOrEsc(el: HTMLDetailsElement | null): void {
  if (!el) return;
  el.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null;
    if (el.open && next && !el.contains(next)) el.open = false;
  });
  document.addEventListener('click', (e) => {
    if (el.open && !el.contains(e.target as Node)) el.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.open) {
      el.open = false;
      el.querySelector('summary')?.focus();
    }
  });
}
