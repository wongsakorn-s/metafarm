// ESLint (flat config) — จับบั๊กและปัญหา accessibility ใน .astro/.ts ตั้งแต่ตอนเขียน
// จัดรูปแบบโค้ดเป็นหน้าที่ของ Prettier (bun run format) ไม่ใช่ ESLint
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';
import astro from 'eslint-plugin-astro';
import globals from 'globals';

export default defineConfig(
  { ignores: ['dist/', '.astro/', '.wrangler/', 'node_modules/', 'private/', 'drizzle/', 'public/', 'worker-configuration.d.ts', '.claude/', '.agents/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...astro.configs['flat/recommended'],
  ...astro.configs['flat/jsx-a11y-recommended'],
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      // TypeScript ตรวจชื่อที่ไม่มีอยู่ให้แล้ว (และ no-undef ไม่รู้จัก type ของ Cloudflare เช่น D1Database)
      'no-undef': 'off',
      // `ok && fn()` / `a ? b() : c()` เป็นรูปแบบที่โค้ดนี้ใช้อยู่ทั่วไป
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // ตัวแปรที่ขึ้นต้นด้วย _ ตั้งใจไม่ใช้
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    // วิดีโอในเว็บเป็นคลิปที่เจ้าของถ่ายเองและไม่มีเสียงพูด (ระบบยังไม่มีที่ใส่ไฟล์คำบรรยาย) — ถ้าเพิ่ม <track> ภายหลังให้เปิดกฎนี้กลับ
    files: ['**/*.astro'],
    rules: {
      'astro/jsx-a11y/media-has-caption': 'off',
      // หน้าที่ตั้งใจให้เคอร์เซอร์อยู่ที่ช่องแรก: ล็อกอิน, จดบันทึกด่วน, และฟอร์มของรังที่เปิดจากลิงก์ ?do=… (ดู focusOn ใน hives/[code].astro)
      'astro/jsx-a11y/no-autofocus': 'off',
      // onerror ของรูปโปสเตอร์วิดีโอ (ซ่อนรูปที่หาไม่เจอ) ไม่ใช่การโต้ตอบของผู้ใช้
      'astro/jsx-a11y/no-noninteractive-element-interactions': [
        'error',
        { handlers: ['onClick', 'onMouseDown', 'onMouseUp', 'onKeyPress', 'onKeyDown', 'onKeyUp'] },
      ],
      // <label> ครอบ <input> + <span>ข้อความ</span> (ข้อความอยู่ลึกกว่า 2 ชั้นที่กฎดูตามค่าเริ่มต้น)
      'astro/jsx-a11y/label-has-associated-control': ['error', { depth: 4 }],
    },
  },
  {
    // สคริปต์ตรวจ/ดูแล (Node) ใช้ createRequire ได้
    files: ['scripts/**'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
