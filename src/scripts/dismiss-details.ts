// <details> ที่ปิดเองเมื่อแตะนอกกล่องหรือกด Esc (Esc คืนโฟกัสให้ปุ่มเปิด) — เปิด/ปิดด้วยปุ่มได้เองโดยไม่ต้องมีสคริปต์นี้
// ใช้กับเมนูมือถือและปุ่มลอย "ติดต่อเรา" ใน PublicLayout
export function dismissOnOutsideOrEsc(el: HTMLDetailsElement | null): void {
  if (!el) return;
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
