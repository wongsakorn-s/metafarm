// วัดคะแนน Lighthouse (มือถือ) ของหน้าสาธารณะหลัก
//   bun run build && bunx astro preview --port 4500     (วัดกับตัว build จริง ไม่ใช่ dev server ที่ไม่ย่อไฟล์)
//   bun run check:lighthouse                            ต้องมี Chrome ติดตั้ง ใช้ bunx lighthouse ไม่เพิ่มแพ็กเกจในโปรเจกต์
// เกณฑ์ตาม docs/00-roadmap.md: Performance ≥ 90 บนมือถือ · งบ (budget) ของตัวเลขจริง: LCP, CLS, TBT, น้ำหนักหน้า — ล้มเมื่อเกิน
//   ปรับได้ด้วย env: MIN_SCORE (0–1, ค่าเริ่มต้น 0.9) · BUDGET_LCP_MS · BUDGET_CLS · BUDGET_TBT_MS · BUDGET_KB (น้ำหนักรวมของหน้า) · PAGES
//   ใน CI (.github/workflows/ci.yml job lighthouse) ตั้ง CHROME_PATH เป็น Chrome ของเครื่อง และลดเกณฑ์คะแนนเล็กน้อยเพราะเครื่อง CI วัดแกว่งกว่า
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { existsSync } from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:4500';
const OUT = 'private/lighthouse';
mkdirSync(OUT, { recursive: true });
const chrome =
  process.env.CHROME_PATH ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(existsSync);
if (!chrome) throw new Error('ไม่พบ Chrome/Edge — ตั้ง CHROME_PATH');

const PAGES = (process.env.PAGES ?? '/,/passport/A25,/passport,/products,/stingless-bee,/contact').split(',');
const min = Number(process.env.MIN_SCORE ?? 0.9);
const MIN = { performance: min, accessibility: min, 'best-practices': min, seo: min };
// งบของตัวเลขจริง (วัดหน้าหลักได้ LCP 2.4–2.9 วินาที, CLS < 0.04, TBT 0 ms ในเครื่อง — เผื่อไว้พอให้เครื่อง CI แกว่งได้)
const BUDGET = {
  lcpMs: Number(process.env.BUDGET_LCP_MS ?? 4000),
  cls: Number(process.env.BUDGET_CLS ?? 0.1),
  tbtMs: Number(process.env.BUDGET_TBT_MS ?? 300),
  kb: Number(process.env.BUDGET_KB ?? 1200),
};
let failed = 0;

for (const path of PAGES) {
  const file = `${OUT}/${path.replace(/\W+/g, '_') || 'home'}.json`;
  execFileSync(
    'bunx',
    [
      'lighthouse@12',
      BASE + path,
      '--output=json',
      `--output-path=${file}`,
      '--quiet',
      '--chrome-flags=--headless=new --no-sandbox',
      '--only-categories=performance,accessibility,best-practices,seo',
    ],
    {
      env: { ...process.env, CHROME_PATH: chrome },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const r = JSON.parse(readFileSync(file, 'utf8'));
  const sc = Object.fromEntries(Object.entries(r.categories).map(([k, v]) => [k, v.score]));
  const a = r.audits;
  const bad = Object.entries(MIN)
    .filter(([k, m]) => (sc[k] ?? 0) < m)
    .map(([k]) => k);
  const over = [];
  const lcp = a['largest-contentful-paint'].numericValue;
  const cls = a['cumulative-layout-shift'].numericValue;
  const tbt = a['total-blocking-time'].numericValue;
  const kb = (a['total-byte-weight']?.numericValue ?? 0) / 1024;
  if (lcp > BUDGET.lcpMs) over.push(`LCP ${(lcp / 1000).toFixed(1)}s > ${BUDGET.lcpMs / 1000}s`);
  if (cls > BUDGET.cls) over.push(`CLS ${cls.toFixed(3)} > ${BUDGET.cls}`);
  if (tbt > BUDGET.tbtMs) over.push(`TBT ${Math.round(tbt)}ms > ${BUDGET.tbtMs}ms`);
  if (kb > BUDGET.kb) over.push(`น้ำหนักหน้า ${Math.round(kb)} KB > ${BUDGET.kb} KB`);
  if (bad.length || over.length) failed++;
  console.log(
    `${bad.length || over.length ? 'FAIL' : 'PASS'} ${path.padEnd(18)} perf ${Math.round(sc.performance * 100)} · a11y ${Math.round(sc.accessibility * 100)} · best ${Math.round(sc['best-practices'] * 100)} · seo ${Math.round(sc.seo * 100)}  | LCP ${(a['largest-contentful-paint'].numericValue / 1000).toFixed(1)}s · CLS ${a['cumulative-layout-shift'].numericValue.toFixed(3)} · TBT ${Math.round(a['total-blocking-time'].numericValue)}ms · ${Math.round(kb)} KB`,
  );
  for (const o of over) console.log(`   ✗ เกินงบ: ${o}`);
  for (const k of bad) console.log(`   ✗ คะแนน ${k} ${Math.round((sc[k] ?? 0) * 100)} < ${Math.round(MIN[k] * 100)}`);
  for (const [id, au] of Object.entries(a))
    if (
      au.score !== null &&
      au.score < 0.9 &&
      au.scoreDisplayMode !== 'notApplicable' &&
      !['largest-contentful-paint', 'first-contentful-paint', 'speed-index', 'interactive', 'max-potential-fid'].includes(id) &&
      !au.id?.startsWith('metric')
    )
      if ((au.details?.type !== 'debugdata' && au.weight !== 0) || au.scoreDisplayMode === 'binary') console.log(`      · ${id}: ${au.title}`);
}
process.exit(failed ? 1 : 0);
