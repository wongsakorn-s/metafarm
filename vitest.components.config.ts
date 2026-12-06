// เทสต์คอมโพเนนต์ .astro ด้วย Astro Container API (render เป็น HTML string ไม่ต้องเปิดเซิร์ฟเวอร์/เบราว์เซอร์)
//   bun run test:components   (npm test รันทั้งสองชุด: vitest.config.ts = logic/server, ไฟล์นี้ = คอมโพเนนต์)
import { getViteConfig } from 'astro/config';

export default getViteConfig({
  test: {
    include: ['src/components/**/*.test.ts'],
  },
});
