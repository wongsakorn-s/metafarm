// อัปโหลดวิดีโอจากหลังบ้าน: ตรวจไฟล์ในเครื่องก่อน (ชนิด/H.264/ขนาด) → ลบพิกัด GPS → ส่งด้วย PUT เป็น body ตรง ๆ พร้อมแถบความคืบหน้า
// ไม่มีคิวรอส่ง (ไฟล์ใหญ่เกินจะเก็บในเครื่อง) — สัญญาณหลุดให้กดส่งใหม่ · เซิร์ฟเวอร์ตรวจซ้ำทุกอย่าง (src/server/video.ts)
import { checkVideo, MAX_VIDEO_BYTES, scrubLocation, VIDEO_MIME } from '../lib/video';

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const fileReader = (f: File) => async (o: number, l: number) => new Uint8Array(await f.slice(o, o + l).arrayBuffer());

/** เตรียมไฟล์ที่จะส่ง: ลบพิกัดใน moov ที่ตำแหน่งเดิม (ขนาดไฟล์ไม่เปลี่ยน) */
async function prepare(file: File, moov: { offset: number; size: number }): Promise<Blob> {
  const patched = new Uint8Array(await file.slice(moov.offset, moov.offset + moov.size).arrayBuffer());
  if (scrubLocation(patched) === 0) return file;
  return new Blob([file.slice(0, moov.offset), patched, file.slice(moov.offset + moov.size)], { type: VIDEO_MIME });
}

const POSTER_MAX = 600 * 1024;

/** ดึงเฟรมที่ ~1 วินาทีจากไฟล์ · ลดคุณภาพจนไม่เกิน POSTER_MAX · ถ้าไม่ได้จะโยน Error ที่มีข้อความบอกสาเหตุ */
async function captureFrame(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    await new Promise<void>((ok, bad) => {
      v.onloadeddata = () => ok();
      v.onerror = () => bad(new Error('เบราว์เซอร์นี้เปิดภาพของวิดีโอไม่ได้ (รูปแบบวิดีโออาจไม่รองรับ)'));
      setTimeout(() => bad(new Error('วิดีโอโหลดช้าเกินไป ลองใหม่อีกครั้ง')), 15000);
    });
    if (!v.videoWidth) throw new Error('เบราว์เซอร์นี้ไม่มีภาพของวิดีโอนี้ (มีแต่เสียง) — ทำภาพปกจากเครื่องนี้ไม่ได้');
    v.currentTime = Math.min(1, (v.duration || 2) / 2);
    await new Promise<void>((ok, bad) => {
      v.onseeked = () => ok();
      setTimeout(() => bad(new Error('ย้ายไปที่เฟรมไม่ได้ ลองใหม่อีกครั้ง')), 15000);
    });
    const scale = Math.min(1, 1280 / Math.max(v.videoWidth, 1));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    for (const q of [0.8, 0.65, 0.5]) {
      const jpg = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', q));
      if (jpg && jpg.size <= POSTER_MAX) return jpg;
    }
    throw new Error('ภาพปกใหญ่เกิน 600 KB แม้ลดคุณภาพแล้ว');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** ภาพปกตอนอัปโหลด: พลาดก็ข้าม ไม่กระทบการอัปโหลดวิดีโอ */
const posterOf = (file: Blob) => captureFrame(file).catch(() => null);

function put(
  url: string,
  body: Blob,
  onProgress: (done: number, total: number) => void,
): Promise<{ status: number; json: { ok?: boolean; message?: string; redirect?: string; key?: string } | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', body.type || VIDEO_MIME);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
    xhr.onerror = () => reject(new Error('network'));
    xhr.ontimeout = () => reject(new Error('network'));
    xhr.onload = () => {
      let json = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        /* ไม่ใช่ JSON */
      }
      resolve({ status: xhr.status, json });
    };
    xhr.send(body);
  });
}

for (const root of document.querySelectorAll<HTMLElement>('[data-video-upload]')) {
  const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
  const btn = root.querySelector<HTMLButtonElement>('[data-start]')!;
  const bar = root.querySelector<HTMLProgressElement>('[data-progress]')!;
  const note = root.querySelector<HTMLElement>('[data-status]')!;
  let ready: { file: File; moov: { offset: number; size: number } } | null = null;

  const say = (msg: string, bad = false) => {
    note.textContent = msg;
    note.hidden = !msg;
    note.className = `rounded-xl p-3 text-sm font-medium ${bad ? 'bg-red-50 text-danger' : 'bg-honey-50 text-honey-700'}`;
  };

  input.addEventListener('change', async () => {
    ready = null;
    btn.disabled = true;
    bar.hidden = true;
    const file = input.files?.[0];
    if (!file) return say('');
    if (file.size > MAX_VIDEO_BYTES) return say(`ไฟล์ใหญ่ ${mb(file.size)} เกิน ${mb(MAX_VIDEO_BYTES)} — ตัดคลิปให้สั้นลงหรือลดคุณภาพวิดีโอก่อน`, true);
    say('กำลังตรวจไฟล์…');
    try {
      const r = await checkVideo(file.size, fileReader(file));
      if (!r.ok) return say(r.error, true);
      ready = { file, moov: r.moov };
      say(`พร้อมอัปโหลด: ${mb(file.size)}${r.durationSec ? ` · ยาว ${Math.round(r.durationSec)} วินาที` : ''}`);
      btn.disabled = false;
    } catch {
      say('อ่านไฟล์ไม่ได้ — เลือกไฟล์ใหม่', true);
    }
  });

  btn.addEventListener('click', async () => {
    if (!ready) return;
    btn.disabled = true;
    input.disabled = true;
    bar.hidden = false;
    bar.value = 0;
    say('กำลังเตรียมไฟล์ (ลบตำแหน่งที่ถ่าย)…');
    try {
      const body = await prepare(ready.file, ready.moov);
      let actionUrl = root.dataset.action!;
      const form = root.closest('form') || root;
      const cat = (form.querySelector('[name=category]:checked, select[name=category]') as HTMLInputElement | HTMLSelectElement | null)?.value;
      const cap = form.querySelector<HTMLInputElement>('[name=caption]')?.value;
      const params = new URLSearchParams();
      if (cat) params.set('category', cat);
      if (cap) params.set('caption', cap);
      if (params.toString()) {
        actionUrl += (actionUrl.includes('?') ? '&' : '?') + params.toString();
      }
      say('กำลังอัปโหลด 0% — อย่าปิดหน้านี้');
      const res = await put(actionUrl, body, (done, total) => {
        bar.value = Math.round((done / total) * 100);
        say(`กำลังอัปโหลด ${bar.value}% (${mb(done)} / ${mb(total)}) — อย่าปิดหน้านี้`);
      });
      if (res.json?.ok && res.json.redirect) {
        // ภาพปกส่งตามหลัง (พลาดก็ไม่เป็นไร วิดีโอบันทึกแล้ว)
        const poster = res.json.key ? await posterOf(ready.file) : null;
        if (poster) {
          say('กำลังบันทึกภาพปก…');
          const sep = actionUrl.includes('?') ? '&' : '?';
          await put(`${actionUrl}${sep}poster=${encodeURIComponent(res.json.key!)}`, poster, () => {}).catch(() => {});
        }
        location.href = res.json.redirect;
        return;
      }
      say(res.json?.message ?? (res.status === 413 ? `ไฟล์ใหญ่เกิน ${mb(MAX_VIDEO_BYTES)}` : `อัปโหลดไม่สำเร็จ (${res.status})`), true);
    } catch {
      say('สัญญาณหลุดระหว่างอัปโหลด — ไม่ได้บันทึก ลองกดอัปโหลดอีกครั้ง (ที่ที่มีสัญญาณดีกว่า/ใช้ Wi-Fi)', true);
    }
    input.disabled = false;
    btn.disabled = false;
    bar.hidden = true;
  });
}

// ทำภาพปกใหม่ให้วิดีโอที่มีอยู่แล้ว (วิดีโอเก่าที่ยังไม่มีภาพปก) — ดึงเฟรมจากวิดีโอที่เล่นบนเว็บ แล้วส่งเป็นภาพปกเท่านั้น
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-poster-make]')) {
  const note = btn.parentElement!.querySelector<HTMLElement>('[data-poster-status]')!;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    note.hidden = false;
    note.textContent = 'กำลังทำภาพปก… (ใช้เวลาสักครู่)';
    try {
      const video = await fetch(btn.dataset.src!);
      if (!video.ok) throw new Error(`ดึงวิดีโอไม่ได้ (${video.status})`);
      const poster = await captureFrame(await video.blob());
      const res = await put(`${btn.dataset.action}?poster=${encodeURIComponent(btn.dataset.key!)}`, poster, () => {});
      if (!res.json?.ok) throw new Error(res.json?.message ?? `บันทึกภาพปกไม่ได้ (${res.status})`);
      location.reload();
    } catch (e) {
      note.textContent = `ทำภาพปกไม่สำเร็จ: ${e instanceof Error ? e.message : 'ไม่ทราบสาเหตุ'}`;
      btn.disabled = false;
    }
  });
}
