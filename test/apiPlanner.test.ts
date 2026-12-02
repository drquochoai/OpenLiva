import { describe, expect, it } from 'vitest';
import { computePlan, quotaResetHourVN } from '../web/src/admin/tabs/ApiPlanner.tsx';

describe('Dự trù API key (flash-lite miễn phí)', () => {
  const base = { halls: 1, hours: 8, days: 1, start: 8, langs: 1, spm: 14, models: 2, margin: 0 };

  it('1 hội trường 8h–16h, 1 ngày: 7 giờ trước 15h là ngày hạn mức lớn nhất', () => {
    const r = computePlan(base, 15);
    expect(r.windowHours).toBe(7);
    expect(r.reqPerWindow).toBe(14 * 60 * 7); // 5 880 lượt
    expect(r.keysByDay).toBe(Math.ceil(5880 / 1000)); // 6
    expect(r.keysByMinute).toBe(1); // 14/phút < 30/phút của một key (2 model)
    expect(r.keysPerHall).toBe(7); // + 1 dự phòng
  });

  it('nhiều ngày: chiều hôm nay + sáng mai chung một ngày hạn mức → tính trọn số giờ/ngày', () => {
    expect(computePlan({ ...base, days: 2 }, 15).windowHours).toBe(8);
  });

  it('nhiều hội trường × nhiều ngôn ngữ nhân đúng', () => {
    const r = computePlan({ ...base, halls: 3, langs: 2, days: 2 }, 15);
    expect(r.keysByMinute).toBe(1); // 28/phút
    expect(r.keysPerHall).toBe(Math.ceil((28 * 60 * 8) / 1000) + 1); // 14 + 1
    expect(r.totalKeys).toBe(r.keysPerHall * 3);
  });

  it('giờ đặt lại hạn mức theo giờ VN: 15h mùa đông, 14h mùa hè bên Mỹ', () => {
    expect(quotaResetHourVN(new Date('2026-12-01T00:00:00Z'))).toBe(15);
    expect(quotaResetHourVN(new Date('2026-07-01T00:00:00Z'))).toBe(14);
  });
});
