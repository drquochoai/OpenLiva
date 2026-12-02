// Quy đổi chi phí ước tính USD → VNĐ theo tỉ giá người dùng nhập (nhớ theo trình duyệt).
// Chỉ để tham khảo: hóa đơn thật tính theo USD và tỉ giá của ngân hàng/thẻ lúc thanh toán.

import { useEffect, useState } from 'react';

const KEY = 'openliva.vndRate';
const EVENT = 'openliva:vnd-rate';
export const DEFAULT_VND_RATE = 26_000;

export function readVndRate(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return Number.isFinite(v) && v >= 1000 && v <= 100_000 ? v : DEFAULT_VND_RATE;
  } catch {
    return DEFAULT_VND_RATE;
  }
}

/** Tỉ giá ₫/USD dùng chung mọi chỗ trong Admin; đổi ở một nơi là các nơi khác cập nhật theo. */
export function useVndRate(): [number, (rate: number) => void] {
  const [rate, setRate] = useState(readVndRate);
  useEffect(() => {
    const on = () => setRate(readVndRate());
    window.addEventListener(EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, []);
  const set = (r: number) => {
    if (!Number.isFinite(r) || r < 1000 || r > 100_000) return;
    try {
      localStorage.setItem(KEY, String(Math.round(r)));
    } catch {
      /* localStorage bị chặn: vẫn đổi trong phiên này */
    }
    setRate(Math.round(r));
    window.dispatchEvent(new Event(EVENT));
  };
  return [rate, set];
}

const NF = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });

/** 1234.5 USD × tỉ giá → "32.097.000 ₫". Dưới 1 ₫ (nhưng > 0) → "< 1 ₫". */
export function formatVnd(usd: number, rate: number): string {
  const v = usd * rate;
  if (v > 0 && v < 1) return '< 1 ₫';
  return `${NF.format(Math.round(v))} ₫`;
}
