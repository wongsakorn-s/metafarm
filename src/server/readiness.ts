import { getReadinessData } from './readiness-data.ts';
import { buildChecklist } from '../lib/readiness.ts';
import { effectiveCourse, type SiteSettings } from '../lib/settings.ts';
import { listTraining } from '../lib/content.ts';
import type { Db } from './db.ts';

/** นับสิ่งที่ยังค้างจากฐานข้อมูล แล้วสร้างรายการความพร้อมก่อนเปิดเว็บ */
export async function getReadiness(db: Db, settings: SiteSettings) {
  const { heroStatus, ...counts } = await getReadinessData(db, settings.heroHive);
  const unconfirmedCourses = listTraining().filter((c) => effectiveCourse(c, settings.courses[c.slug]).priceIsSample).length;
  return buildChecklist({
    contactConfirmed: settings.contact.confirmed,
    heroChosen: heroStatus === 'photo',
    unconfirmedCourses,
    ...counts,
  });
}
