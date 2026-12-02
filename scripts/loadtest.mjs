// Thử tải OpenLiva: mở hàng nghìn kết nối khán giả cùng lúc tới MỘT server và đo độ trễ / số khung nhận.
//
//   1) Chạy server riêng để thử (KHÔNG dùng server đang phục vụ hội nghị):
//        MOCK_AUDIO=true MAX_LISTENERS=3000 MAX_VIEWERS=3000 OPERATOR_PORT=8899 DATA_DIR=./data-loadtest npm start
//   2) node scripts/loadtest.mjs --port 8899 --listeners 1200 --viewers 1000 --codec adpcm16 --seconds 30
//
// Script tự bấm "Chạy thử" (MOCK: phụ đề mẫu 3,5 s/câu + tiếng giả 40 ms/khung), đo rồi tự dừng.
// Lưu ý: chạy trên CÙNG máy với server nên đo được giới hạn CPU/bộ nhớ của server, KHÔNG đo được Wi-Fi.

import WebSocket from 'ws';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const PORT = Number(arg('port', 8899));
const LISTENERS = Number(arg('listeners', 1000));
const VIEWERS = Number(arg('viewers', 1000));
const CODEC = arg('codec', 'adpcm16');
const SECONDS = Number(arg('seconds', 30));
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const status = await (await fetch(`${BASE}/api/status`)).json();
const token = encodeURIComponent(status.viewerToken);
const lang = status.room.translation.targets[0];
console.log(`Server ${BASE} · ngôn ngữ ${lang} · ${LISTENERS} người nghe (${CODEC}) + ${VIEWERS} người xem · ${SECONDS} s`);

const stats = { audioFrames: 0, audioBytes: 0, captions: 0, refused: 0, errors: 0, open: 0, closedEarly: 0 };
const captionLag = [];
const sockets = [];
let measuring = false;

function open(url, onMsg) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'nodebuffer';
    ws.on('open', () => {
      stats.open++;
      resolve(ws);
    });
    ws.on('message', onMsg);
    ws.on('close', (code) => {
      if (code === 4429) stats.refused++;
      else if (measuring) stats.closedEarly++;
      resolve(null);
    });
    ws.on('error', () => {
      stats.errors++;
      resolve(null);
    });
    sockets.push(ws);
  });
}

// Mở dần theo đợt 100 (như khán giả quét QR rải rác), đo thời gian mở.
const t0 = Date.now();
for (let i = 0; i < LISTENERS; i += 100) {
  await Promise.all(
    Array.from({ length: Math.min(100, LISTENERS - i) }, () =>
      open(`ws://127.0.0.1:${PORT}/ws/audio/main/${lang}?token=${token}&codec=${CODEC}`, (d) => {
        if (!measuring) return;
        stats.audioFrames++;
        stats.audioBytes += d.length;
      }),
    ),
  );
}
for (let i = 0; i < VIEWERS; i += 100) {
  await Promise.all(
    Array.from({ length: Math.min(100, VIEWERS - i) }, () =>
      open(`ws://127.0.0.1:${PORT}/ws/caption/main?token=${token}`, (d) => {
        if (!measuring) return;
        const e = JSON.parse(d.toString());
        if (e.event_type === 'translation.final') {
          stats.captions++;
          // Độ lệch giữa người xem nhận sớm nhất và muộn nhất cùng một câu.
          const k = e.utterance_id + e.target_lang;
          const now = performance.now();
          const rec = (captionLag[k] ??= { first: now, last: now, n: 0 });
          rec.last = now;
          rec.n++;
        }
      }),
    ),
  );
}
console.log(`Đã mở ${stats.open} kết nối trong ${((Date.now() - t0) / 1000).toFixed(1)} s · bị từ chối ${stats.refused} · lỗi ${stats.errors}`);

await fetch(`${BASE}/api/rooms/main/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...status.room.translation, mode: 'MOCK' }) });
await sleep(1000);
measuring = true;
const healths = [];
const m0 = Date.now();
while (Date.now() - m0 < SECONDS * 1000) {
  await sleep(3000);
  const h = (await (await fetch(`${BASE}/api/status`)).json()).health;
  healths.push(h);
  process.stdout.write(`  t=${Math.round((Date.now() - m0) / 1000)}s trễ xử lý ${h.loopLagMs} ms · RAM ${h.rssMb} MB · tiếng ra ${h.audioOutMbps} Mbit/s · bỏ ${h.audioDropPct}%\n`);
}
measuring = false;
const elapsed = (Date.now() - m0) / 1000;
await fetch(`${BASE}/api/rooms/main/stop`, { method: 'POST' });

const expectedFrames = (LISTENERS - stats.refused) * (elapsed / 0.04);
const spreads = Object.values(captionLag).map((r) => r.last - r.first).sort((a, b) => a - b);
const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
console.log('\nKẾT QUẢ');
console.log(`  Khung tiếng nhận: ${stats.audioFrames} / ~${Math.round(expectedFrames)} dự kiến (${((stats.audioFrames / expectedFrames) * 100).toFixed(1)}%)`);
console.log(`  Băng thông tiếng thực nhận: ${((stats.audioBytes * 8) / elapsed / 1e6).toFixed(1)} Mbit/s`);
console.log(`  Phụ đề nhận: ${stats.captions} (${spreads.length} câu × ~${VIEWERS} người xem)`);
console.log(`  Chênh lệch giữa người xem nhanh nhất và chậm nhất: trung vị ${pct(spreads, 0.5).toFixed(0)} ms · p95 ${pct(spreads, 0.95).toFixed(0)} ms`);
console.log(`  Trễ xử lý server lớn nhất: ${Math.max(...healths.map((h) => h.loopLagMs))} ms · RAM lớn nhất ${Math.max(...healths.map((h) => h.rssMb))} MB`);
console.log(`  Kết nối rớt giữa chừng: ${stats.closedEarly}`);
for (const ws of sockets) ws.terminate();
process.exit(0);
