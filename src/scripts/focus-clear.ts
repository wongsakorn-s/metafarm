// โฟกัสด้วยคีย์บอร์ดต้องไม่ไปอยู่ใต้แถบที่ติดจอ (WCAG 2.4.11 focus not obscured)
// เบราว์เซอร์เลื่อนตาม scroll-padding เฉพาะตอนช่องอยู่นอกจอ — ช่องที่อยู่ในจอแต่ใต้แถบเมนูล่างจึงถูกบังมิด ต้องเลื่อนให้เอง
// แถบที่ติดจอบอกด้วย data-chrome-top / data-chrome-bottom (ซ่อนอยู่ เช่นบนคอม = ไม่นับ)
const GAP = 12;

export function keepFocusClear(): void {
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || !el.matches(':focus-visible')) return;
    const top = document.querySelector<HTMLElement>('[data-chrome-top]');
    const bottom = document.querySelector<HTMLElement>('[data-chrome-bottom]');
    const limitTop = top && top.offsetHeight > 0 ? top.getBoundingClientRect().bottom : 0;
    const limitBottom = bottom && bottom.offsetHeight > 0 ? bottom.getBoundingClientRect().top : window.innerHeight;
    const r = el.getBoundingClientRect();
    // ช่องสูงเกินพื้นที่ว่าง: ชิดบนไว้ (เห็นส่วนหัวของช่อง)
    if (r.bottom > limitBottom - GAP && r.top > limitTop + GAP) {
      window.scrollBy({ top: Math.min(r.bottom - limitBottom + GAP, r.top - limitTop - GAP) });
    } else if (r.top < limitTop + GAP) {
      window.scrollBy({ top: r.top - limitTop - GAP });
    }
  });
}
