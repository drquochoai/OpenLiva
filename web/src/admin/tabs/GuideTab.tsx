// Trang Giới thiệu & Hướng dẫn trong ứng dụng.
//  - Admin: #/guide (5 mục: Giới thiệu · Vận hành · Hội nghị lớn · Sự cố & tự xử lý · Tác giả).
//  - Khán giả: /about (Giới thiệu + hướng dẫn người nghe + Tác giả), mở được qua mạng LAN.
// Số liệu sức chứa đo ngày 2026-11-08 trên một laptop Windows 11 bằng scripts/loadtest.mjs.

import type { ReactNode } from 'react';
import { L, LangSwitch, useUiLang } from '../../i18n.tsx';
import { SubTabs, useSubTab } from '../controls.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { ApiPlanner } from './ApiPlanner.tsx';

const SUBS = ['about', 'run', 'large', 'plan', 'faults', 'author'] as const;
type Sub = (typeof SUBS)[number];

export function GuideTab() {
  const [sub, setSub] = useSubTab<Sub>('guide', SUBS);
  return (
    <div className="guide">
      <SubTabs<Sub>
        ariaLabel={L('Mục hướng dẫn', 'Guide sections')}
        value={sub}
        onChange={setSub}
        tabs={[
          { id: 'about', label: L('Giới thiệu', 'About'), icon: 'info' },
          { id: 'run', label: L('Vận hành từng bước', 'Step-by-step operation'), icon: 'play' },
          { id: 'large', label: L('Hội nghị lớn (4 000+)', 'Large events (4,000+)'), icon: 'users' },
          { id: 'plan', label: L('Dự trù API', 'API planner'), icon: 'chart' },
          { id: 'faults', label: L('Sự cố & tự xử lý', 'Incidents & self-healing'), icon: 'shield' },
          { id: 'author', label: L('Tác giả', 'Author'), icon: 'book' },
        ]}
      />
      {sub === 'about' && <About />}
      {sub === 'run' && <Operate />}
      {sub === 'large' && <Large />}
      {sub === 'plan' && <ApiPlanner />}
      {sub === 'faults' && <Faults />}
      {sub === 'author' && <Author />}
    </div>
  );
}

/** /about — trang công khai cho khán giả (không có phần vận hành). */
export function AboutPage() {
  useUiLang();
  return (
    <main className="guide guide-public">
      <div className="g-topbar"><LangSwitch /></div>
      <About audience />
      <ListenerHelp />
      <Author />
    </main>
  );
}

// ---------------- Khối dùng chung ----------------

function Card({ icon, title, children }: { icon?: IconName; title: ReactNode; children: ReactNode }) {
  return (
    <section className="g-card">
      <h3>{icon && <Icon name={icon} size={18} />} {title}</h3>
      {children}
    </section>
  );
}

function Rows({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="g-table-wrap">
      <table className="g-table">
        <thead>
          <tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------- Giới thiệu ----------------

function About({ audience = false }: { audience?: boolean }) {
  return (
    <>
      <header className="g-hero">
        <span className="brand-mark" aria-hidden="true">OL</span>
        <div>
          <h1>OpenLiva</h1>
          <p className="brand-by g-by">by bsquochoainew</p>
          <p className="g-lead">
            {L(
              'Phiên dịch hội nghị thời gian thực bằng AI — phụ đề trên màn chiếu, giọng dịch và phụ đề trên điện thoại của từng đại biểu, chạy ngay trên laptop của ban tổ chức.',
              'Real-time AI conference interpretation — captions on the projector, translated voice and captions on every delegate’s phone, running on the organiser’s own laptop.',
            )}
          </p>
        </div>
      </header>

      <div className="g-grid">
        <Card icon="users" title={L('Vai trò', 'Purpose')}>
          <p>
            {L(
              'Hội nghị quốc tế cần mọi đại biểu hiểu được mọi diễn giả. Phiên dịch cabin truyền thống đắt, cần thiết bị thuê và không đủ cho nhiều ngôn ngữ. OpenLiva đưa lời diễn giả tới mọi người bằng ngôn ngữ của họ, chỉ với một laptop, mạng Wi-Fi và điện thoại sẵn có của khán giả.',
              'International conferences need every delegate to understand every speaker. Booth interpretation is expensive, needs rented equipment and rarely covers many languages. OpenLiva brings each speaker to everyone in their own language with one laptop, the venue Wi-Fi and the audience’s own phones.',
            )}
          </p>
          <p>
            {L('Được xây dựng để hỗ trợ ', 'Built to support the ')}
            <a href="https://vnvda.com" target="_blank" rel="noreferrer">{L('Hội Bệnh mạch máu Việt Nam (VNVDA)', 'Vietnam Vascular Disease Association (VNVDA)')}</a>
            {L(' trong việc tổ chức các hội nghị khoa học quốc tế.', ' in running its international scientific meetings.')}
          </p>
        </Card>

        <Card icon="zap" title={L('Dịch một lần — phát cho tất cả', 'Translate once — deliver to everyone')}>
          <ol className="g-flow">
            <li><b>{L('Âm thanh hội trường', 'Hall audio')}</b> — {L('từ mixer, micro hoặc tab Zoom/Meet/YouTube', 'from the mixer, a microphone or a Zoom/Meet/YouTube tab')}</li>
            <li><b>{L('Laptop OpenLiva', 'OpenLiva laptop')}</b> — {L('gửi tới Google Gemini MỘT lần cho mỗi câu', 'sends each sentence to Google Gemini ONCE')}</li>
            <li>
              <b>{L('Phát qua mạng nội bộ', 'Delivered over the local network')}</b> — {L('màn chiếu (Overlay/OBS), máy diễn giả (phụ đề nổi), điện thoại (Nghe + Đọc trong một mã QR)', 'projector (Overlay/OBS), presenter laptop (floating captions), phones (Listen + Read in one QR)')}
            </li>
          </ol>
          <p className="muted small">{L('Chi phí Google không tăng theo số người: 40 hay 4 000 người đều chỉ một lần gọi mỗi câu.', 'Google cost does not grow with the audience: 40 or 4,000 people, still one call per sentence.')}</p>
        </Card>

        <Card icon="translate" title={L('Ba chế độ dịch', 'Three translation modes')}>
          <Rows
            head={[L('Chế độ', 'Mode'), L('Khán giả nhận', 'Audience gets'), L('Tốc độ (đo 2026-11-08)', 'Speed (measured 2026-11-08)'), L('Nên dùng khi', 'Use when')]}
            rows={[
              [<b key="v">VOICE</b>, L('Giọng dịch + phụ đề', 'Translated voice + captions'), L('chạy song song lời nói, xong câu ~1 s', 'streams with speech, sentence done ~1 s'), L('Cần nghe bằng tai nghe', 'People need to listen')],
              [<b key="c">{L('Chỉ chữ — dịch thẳng', 'Text only — direct')}</b>, L('Phụ đề (màn chiếu, điện thoại)', 'Captions (screen, phones)'), L('như VOICE: chữ đầu ~3 s, xong câu ~1 s', 'like VOICE: first words ~3 s, sentence ~1 s'), L('Chỉ cần phụ đề — lựa chọn mặc định cho màn chiếu', 'Captions only — default choice for screens')],
              [<b key="t">{L('AI 1 chép lời + Sau đó AI 2 dịch', 'AI 1 transcribes, then AI 2 translates')}</b>, L('Phụ đề (màn chiếu, điện thoại)', 'Captions (screen, phones)'), L('sau khi dứt câu ~2–3 s', '~2–3 s after each sentence'), L('Dự phòng cuối, khi các cách dịch thẳng đều không chạy được', 'Last resort, when no direct translation can run')],
            ]}
          />
          <p className="muted small">{L('Thứ tự ưu tiên: VOICE = Google Live Translate → OpenAI gpt-realtime-translate. Chỉ chữ = Soniox (dịch thẳng, có bảng thuật ngữ) → Google Live Translate → OpenAI gpt-realtime-translate. Chép lời + dịch (Soniox/Google chép lời rồi model chữ dịch từng câu) để cuối cùng: hai lần gọi API, hạn mức lượt/phút, cắt câu sai, trễ hơn. Đổi thứ tự ở Dịch → Phiên dịch → Nhà cung cấp.', 'Priority: VOICE = Google Live Translate → OpenAI gpt-realtime-translate. Text only = Soniox (direct, with glossary) → Google Live Translate → OpenAI gpt-realtime-translate. Transcribe + translate (Soniox/Google transcription, then a text model per sentence) comes last: two API calls, per-minute limits, wrong sentence cuts, more delay. Change the order in Translate → Session → Providers.')}</p>
        </Card>

        {!audience && (
          <Card icon="shield" title={L('Phần mềm tự làm gì khi có sự cố', 'What the software fixes by itself')}>
            <ul className="g-list">
              <li>{L('Rớt Internet tới 5 phút: tự nối lại, gửi bù 5 giây lời nói cuối.', 'Internet drops up to 5 minutes: reconnects and replays the last 5 s of speech.')}</li>
              <li>{L('Key lỗi / hết hạn mức: tự đổi key; dịch chữ tự đổi model (flash-lite 3.5 ↔ 3.1) và key.', 'Bad key / quota: switches keys; text translation switches model (flash-lite 3.5 ↔ 3.1) and key.')}</li>
              <li>{L('Một ngôn ngữ hỏng: chỉ ngôn ngữ đó tạm dừng, các ngôn ngữ khác chạy tiếp.', 'One language fails: only that language pauses, the others continue.')}</li>
              <li>{L('Câu lặp: tự bỏ; nghi vọng âm chỉ tạm tắt giọng trong Admin 20 giây rồi tự bật lại.', 'Repeated lines are dropped; suspected echo only mutes Admin voice for 20 s, then resumes.')}</li>
              <li>{L('Hội trường đông: tự gộp gói âm thanh, bỏ phần trễ của máy mạng yếu để không ai làm chậm ai.', 'Large audience: batches audio packets and skips stale audio for slow phones so nobody slows anyone down.')}</li>
              <li>{L('Điện thoại mất mạng: tự nối lại theo nhịp ngẫu nhiên để hàng nghìn máy không vào cùng lúc.', 'Phone loses network: reconnects with random back-off so thousands do not rush in at once.')}</li>
              <li>{L('Laptop không ngủ khi đang dịch (app desktop); có trần chi phí tự dừng.', 'The laptop will not sleep while translating (desktop app); a cost cap stops the session.')}</li>
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

function ListenerHelp() {
  return (
    <Card icon="headphones" title={L('Dành cho người nghe', 'For listeners')}>
      <ol className="g-list">
        <li>{L('Vào Wi-Fi của hội nghị (xem tờ hướng dẫn hoặc màn chiếu).', 'Join the conference Wi-Fi (see the handout or the screen).')}</li>
        <li>{L('Quét mã QR → chọn ngôn ngữ → tab “Nghe” bấm “Bắt đầu nghe”, hoặc tab “Đọc phụ đề”.', 'Scan the QR → pick your language → “Listen” tab and tap “Start listening”, or the “Read captions” tab.')}</li>
        <li>{L('Đeo tai nghe. Không khóa màn hình (một số điện thoại sẽ ngắt tiếng); có thể giảm độ sáng.', 'Use earphones. Do not lock the screen (some phones stop audio); you may dim it.')}</li>
        <li>{L('Tiếng bị vấp → chọn “Chắc (Wi-Fi yếu)”. Mất kết nối → trang tự nối lại, không cần quét lại.', 'Choppy audio → choose “Steady (weak Wi-Fi)”. Disconnected → the page reconnects by itself, no rescan.')}</li>
      </ol>
      <p className="muted small">{L('Bản dịch do AI thực hiện, có thể chưa chính xác tuyệt đối với tên riêng và số liệu — khi cần, đối chiếu với slide của diễn giả.', 'Translation is done by AI and may not be perfect for names and figures — check the speaker’s slides when it matters.')}</p>
    </Card>
  );
}

// ---------------- Vận hành ----------------

function Operate() {
  const phase = (t: string, items: string[]) => (
    <Card title={t}>
      <ol className="g-list">{items.map((x) => <li key={x}>{x}</li>)}</ol>
    </Card>
  );
  return (
    <div className="g-grid">
      {phase(L('Một ngày trước (tại hội trường)', 'The day before (at the venue)'), [
        L('Nạp 3–5 API key, mỗi key một Google Cloud project (hạn mức tính theo project). Cài đặt → API key → Kiểm tra.', 'Add 3–5 API keys, one Google Cloud project each (quota is per project). Settings → API keys → Test.'),
        L('Nối laptop vào switch bằng dây LAN 1 Gbit; Internet riêng + một đường 4G/5G dự phòng.', 'Wire the laptop to the switch (1 Gbit LAN); a dedicated Internet line plus a 4G/5G backup.'),
        L('Khán giả & QR → bật cho điện thoại vào → chọn card Ethernet → in tờ QR (Ctrl+P).', 'Audience & QR → allow phones → pick the Ethernet adapter → print the QR sheet (Ctrl+P).'),
        L('Dịch → chọn chế độ, ngôn ngữ đích; kiểu AI 1 chép lời + AI 2 dịch: nhập bảng thuật ngữ (CSV/XLSX).', 'Translation → pick the mode and languages; Economy: import the glossary (CSV/XLSX).'),
        L('Overlay Studio → chọn mẫu phụ đề; OBS: thêm Browser Source 1920×1080 bằng link Overlay.', 'Overlay Studio → choose a caption style; OBS: add a 1920×1080 Browser Source with the Overlay link.'),
        L('Diễn tập 15 phút với tiếng thật, 2 điện thoại thật (iPhone + Android), máy chiếu thật.', 'Rehearse 15 minutes with real audio, two real phones (iPhone + Android) and the real projector.'),
        L('Tắt TEST_MODE (Cài đặt), đặt trần chi phí, sao lưu data/settings.json sang laptop dự phòng.', 'Turn TEST_MODE off (Settings), set the cost cap, copy data/settings.json to the backup laptop.'),
      ])}
      {phase(L('30 phút trước giờ khai mạc', '30 minutes before opening'), [
        L('Cắm sạc, chế độ hiệu năng cao, tạm hoãn Windows Update, tắt thông báo.', 'Plug in power, high-performance mode, pause Windows Update, silence notifications.'),
        L('Tổng quan → Điều khiển trực tiếp: bật tiếng bíp + thông báo Windows; chạy thử 1 phút, mọi ô xanh.', 'Dashboard → Live control: enable beeps + Windows notifications; 1-minute test run, all tiles green.'),
        L('Quét QR bằng 2 điện thoại, nghe thử; kiểm tra phụ đề trên máy chiếu và máy diễn giả (nếu dùng).', 'Scan the QR with 2 phones and listen; check captions on the projector and presenter laptop (if used).'),
        L('Trên 200 người nghe: Khán giả & QR → Sức chứa → “Tiết kiệm 64 kbit/s”.', 'Over 200 listeners: Audience & QR → Capacity → “Saver 64 kbit/s”.'),
      ])}
      {phase(L('Trong phiên', 'During the session'), [
        L('Chỉ một người điều khiển. Để mắt tới ô sự cố (góc dưới); mỗi sự cố có nút sửa một chạm.', 'One operator only. Watch the incident dock (bottom); each incident has a one-click fix.'),
        L('Đổi diễn giả / nghỉ giải lao: “Tắt tiếng” (phiên Google vẫn mở, không tốn tiền âm thanh im).', 'Speaker change / break: “Mute” (Google session stays open; silence costs nothing).'),
        L('Phụ đề sai/không phù hợp: “Xóa phụ đề”. Không bao giờ chiếu trang Admin lên màn hình.', 'Wrong/inappropriate caption: “Clear”. Never project the Admin page.'),
      ])}
      {phase(L('Sau phiên', 'After the session'), [
        L('Bấm Dừng (đóng Google, ngừng tính phí). Bản ghi WAV + SRT ở mục Bản ghi.', 'Press Stop (closes Google, stops billing). WAV + SRT recordings are under Recordings.'),
        L('Thống kê: đối chiếu chi phí; xuất thuật ngữ đã chỉnh để dùng cho hội nghị sau.', 'Usage: reconcile cost; export the refined glossary for the next event.'),
      ])}
    </div>
  );
}

// ---------------- Hội nghị lớn ----------------

function Large() {
  return (
    <div className="g-grid">
      <Card icon="activity" title={L('Một laptop chịu được bao nhiêu? (đã đo)', 'How much can one laptop take? (measured)')}>
        <Rows
          head={[L('Chỉ số', 'Metric'), L('4 000 nghe + 4 000 xem cùng lúc', '4,000 listening + 4,000 reading at once')]}
          rows={[
            [L('Mở 8 000 kết nối', 'Opening 8,000 connections'), L('1,9 s · 0 bị từ chối · 0 lỗi', '1.9 s · 0 refused · 0 errors')],
            [L('Trễ xử lý server', 'Server processing lag'), L('~90–108 ms (có gộp gói tiếng)', '~90–108 ms (with audio batching)')],
            ['RAM', '~265 MB'],
            [L('Kết nối rớt giữa chừng', 'Connections dropped'), '0'],
            [L('Chênh lệch phụ đề giữa người nhanh nhất và chậm nhất', 'Caption spread fastest → slowest'), '~65 ms'],
          ]}
        />
        <p className="muted small">
          {L(
            'Đo ngày 2026-11-08, client giả chạy cùng máy với server (nên kết quả thật còn tốt hơn). Kết luận: server không phải điểm nghẽn — Wi-Fi hội trường mới là điểm nghẽn.',
            'Measured 2026-11-08 with simulated clients on the same machine (real results are better). Conclusion: the server is not the bottleneck — the venue Wi-Fi is.',
          )}
        </p>
      </Card>

      <Card icon="wifi" title={L('Mạng cho 4 000 đại biểu', 'Network for 4,000 delegates')}>
        <Rows
          head={[L('Người nghe giọng', 'Voice listeners'), L('Tiết kiệm 64 kbit/s', 'Saver 64 kbit/s'), L('Tiêu chuẩn 128 kbit/s', 'Standard 128 kbit/s'), L('Điểm phát Wi-Fi tối thiểu', 'Min. access points')]}
          rows={[500, 1000, 2000, 4000].map((n) => [String(n), `${Math.round((n * 72) / 1000)} Mbit/s`, `${Math.round((n * 140) / 1000)} Mbit/s`, String(Math.ceil(n / 60))])}
        />
        <ul className="g-list">
          <li>{L('Đã tính phần đầu gói; Wi-Fi thực tế cần gấp khoảng 2 lần. Hội trường lớn: LUÔN dùng “Tiết kiệm”.', 'Includes packet overhead; real Wi-Fi needs about 2×. Large halls: ALWAYS use “Saver”.')}</li>
          <li>{L('Wi-Fi 6 doanh nghiệp, ~50–60 điện thoại mỗi điểm phát, nối dây, chia kênh 5 GHz không trùng.', 'Enterprise Wi-Fi 6, ~50–60 phones per access point, wired back-haul, non-overlapping 5 GHz channels.')}</li>
          <li>{L('DHCP đủ địa chỉ: 4 000 người cần dải /20 (4 094 địa chỉ), thời gian thuê 1–2 giờ.', 'Enough DHCP addresses: 4,000 people need a /20 (4,094 addresses), 1–2 h lease.')}</li>
          <li>{L('Wi-Fi khán giả KHÔNG bật cách ly thiết bị (client isolation) — nếu bật, mã QR sẽ không mở được.', 'Audience Wi-Fi must NOT use client isolation — otherwise the QR will not open.')}</li>
          <li>{L('Không phải ai cũng cần nghe: phần lớn đọc phụ đề trên màn chiếu/điện thoại (gần như không tốn băng thông).', 'Not everyone needs to listen: most read captions on screens/phones (almost no bandwidth).')}</li>
        </ul>
      </Card>

      <Card icon="layers" title={L('Nhiều hội trường, nhiều máy chiếu', 'Several halls and projectors')}>
        <ul className="g-list">
          <li>{L('Mỗi hội trường song song = một laptop OpenLiva riêng (một nguồn âm thanh), mã QR riêng.', 'Each parallel hall = its own OpenLiva laptop (one audio source) and its own QR.')}</li>
          <li>{L('Máy Admin xuất máy chiếu: OBS + Overlay (ghép slide qua capture card/NDI).', 'Admin laptop feeds the projector: OBS + Overlay (slides via capture card/NDI).')}</li>
          <li>{L('Máy diễn giả nối máy chiếu: Liên kết → “Máy trình chiếu của diễn giả” (phụ đề nổi hoặc app desktop).', 'Presenter laptop feeds the projector: Links → “Presenter screen” (floating captions or desktop app).')}</li>
          <li>{L('An toàn nhất: màn hình phụ đề riêng (TV/LED cạnh sân khấu) — đổi laptop diễn giả không ảnh hưởng.', 'Safest: a separate caption screen (TV/LED beside the stage) — swapping presenter laptops changes nothing.')}</li>
        </ul>
      </Card>

      <Card icon="users" title={L('Nhân sự và dự phòng', 'People and redundancy')}>
        <ul className="g-list">
          <li>{L('Mỗi hội trường: 1 người điều khiển OpenLiva + 1 kỹ thuật âm thanh; cả sự kiện: 1 kỹ thuật mạng.', 'Per hall: 1 OpenLiva operator + 1 audio tech; whole event: 1 network engineer.')}</li>
          <li>{L('Laptop dự phòng cài sẵn, cùng key, cùng settings.json, cùng địa chỉ IP (giữ chỗ DHCP) → khán giả chỉ cần tải lại trang.', 'Backup laptop pre-installed, same keys, same settings.json, same IP (DHCP reservation) → the audience just reloads.')}</li>
          <li>{L('Phiên VIP/khai mạc: nên có phiên dịch viên dự phòng; phụ đề AI vẫn chạy song song.', 'VIP/opening sessions: keep a human interpreter on standby; AI captions run alongside.')}</li>
          <li>{L('Nội dung nhạy cảm: dùng gói Google trả phí (gói miễn phí có thể dùng dữ liệu để cải thiện model).', 'Sensitive content: use paid Google tier (free tier data may be used to improve models).')}</li>
        </ul>
      </Card>
    </div>
  );
}

// ---------------- Sự cố & tự xử lý ----------------

function Faults() {
  const A = L('Tự động', 'Automatic');
  const groups: { title: string; icon: IconName; rows: [string, string, string][] }[] = [
    {
      title: L('Mạng & Google', 'Network & Google'),
      icon: 'wifi',
      rows: [
        [L('Rớt Internet vài giây – 5 phút', 'Internet drop, seconds to 5 min'), `${A}: ${L('nối lại lùi dần 0,5→8 s, gửi bù 5 s lời nói', 'reconnect with 0.5→8 s back-off, replay 5 s of speech')}`, L('Bật 4G/5G dự phòng nếu quá 1 phút', 'Switch to 4G/5G backup if over 1 min')],
        [L('Mất mạng quá 5 phút', 'Outage over 5 min'), L('Dừng phiên, ghi rõ lý do', 'Stops the session with a clear reason'), L('Có mạng lại → bấm Bắt đầu', 'When back online → Start')],
        [L('Key sai / hết hạn mức', 'Bad key / quota exceeded'), `${A}: ${L('đổi key trong ~1 s', 'switch key in ~1 s')}`, L('Thêm key ở Cài đặt nếu “mọi key lỗi”', 'Add keys in Settings if “all keys failing”')],
        [L('Dịch chữ hết lượt miễn phí', 'Text model out of free quota'), `${A}: ${L('đổi model → đổi key (theo lượt/ngày, lượt/phút, token/phút)', 'switch model → key (by req/day, req/min, tokens/min)')}`, L('Xem bảng hạn mức ở Dịch → Kiểu dịch', 'Check the quota table in Translation')],
        [L('Một ngôn ngữ hỏng', 'One language fails'), `${A}: ${L('chỉ dừng ngôn ngữ đó', 'only that language stops')}`, L('“Mở lại phiên” khi rảnh', '“Reopen session” at a pause')],
        [L('Tường lửa chặn Google', 'Firewall blocks Google'), L('Báo lỗi mạng khi Bắt đầu', 'Network error on Start'), L('Thử trước 1 ngày; dùng 4G/5G', 'Test the day before; use 4G/5G')],
      ],
    },
    {
      title: L('Âm thanh nguồn', 'Source audio'),
      icon: 'mic',
      rows: [
        [L('Lỡ dừng chia sẻ tab / đóng tab', 'Tab sharing stopped / tab closed'), `${A}: ${L('báo “Mất nguồn”, Google dịch nốt câu dở', '“Source lost”, Google finishes the sentence')}`, L('Bấm “Chọn lại nguồn” — không cần Dừng/Bắt đầu', '“Pick source again” — no Stop/Start needed')],
        [L('Im lặng lâu (fader mixer kéo xuống)', 'Long silence (mixer fader down)'), L('Báo sau 15 s; không tốn tiền khi im', 'Alert after 15 s; silence costs nothing'), L('Kiểm tra mixer / đổi nguồn', 'Check the mixer / change source')],
        [L('Có tiếng mà không ra phụ đề', 'Sound but no captions'), L('Báo sau 40 s', 'Alert after 40 s'), L('“Mở lại phiên Google”', '“Reopen Google session”')],
        [L('Câu bị lặp / nghi vọng', 'Repeated lines / suspected echo'), `${A}: ${L('bỏ câu lặp; chỉ tạm tắt giọng Admin 20 s rồi tự bật', 'drop repeats; Admin voice muted 20 s then resumes')}`, L('Chia sẻ đúng 1 tab; không phát giọng dịch ra loa hội trường', 'Share one tab; never play the translation on the hall PA')],
        [L('Micro laptop thu cả tiếng loa', 'Laptop mic picks up the PA'), L('Dịch kém', 'Poor accuracy'), L('Lấy tín hiệu AUX/REC từ mixer qua sound card USB', 'Take AUX/REC from the mixer via a USB sound card')],
      ],
    },
    {
      title: L('Laptop & phần mềm', 'Laptop & software'),
      icon: 'activity',
      rows: [
        [L('Laptop sắp ngủ / tắt màn hình', 'Laptop about to sleep'), `${A}: ${L('app desktop chặn ngủ khi đang dịch', 'desktop app blocks sleep while translating')}`, L('Cắm sạc, hoãn Windows Update', 'Plug in, pause Windows Update')],
        [L('Lỗi lập trình bất ngờ', 'Unexpected software error'), `${A}: ${L('ghi nhật ký, server chạy tiếp', 'logged, server keeps running')}`, L('Gửi nhật ký (Chẩn đoán) cho kỹ thuật', 'Send the log (Diagnostics) to support')],
        [L('settings.json hỏng', 'settings.json corrupted'), `${A}: ${L('chạy mặc định, giữ bản hỏng để cứu', 'runs on defaults, keeps the broken copy')}`, L('Chép settings.json dự phòng vào', 'Restore the backup settings.json')],
        [L('Server chậm (trễ > 120 ms)', 'Server slow (lag > 120 ms)'), L('Báo trên bảng điều khiển', 'Shown on the dashboard'), L('Đóng phần mềm nặng, chế độ hiệu năng cao', 'Close heavy apps, high-performance mode')],
        [L('Máy chính hỏng hẳn', 'Main laptop dies'), '—', L('Máy dự phòng cùng IP + settings.json → Bắt đầu; khán giả tải lại trang', 'Backup with same IP + settings.json → Start; audience reloads')],
        [L('Chạm trần chi phí', 'Cost cap reached'), `${A}: ${L('báo ở 80 %, tự dừng ở 100 %', 'warns at 80 %, stops at 100 %')}`, L('“Nâng trần thêm $20”', '“Raise cap by $20”')],
      ],
    },
    {
      title: L('Khán giả', 'Audience'),
      icon: 'users',
      rows: [
        [L('Wi-Fi nghẽn, tiếng vấp', 'Congested Wi-Fi, choppy audio'), `${A}: ${L('bỏ phần trễ của máy chậm, gộp gói khi đông', 'skip stale audio for slow phones, batch packets')}`, L('“Bật tiết kiệm băng thông”; mời bớt người sang tab Đọc', '“Enable bandwidth saver”; move some people to the Read tab')],
        [L('Quét QR không mở được', 'QR does not open'), L('Không thấy được từ phần mềm', 'Not visible to the software'), L('Kiểm tra cách ly thiết bị, đúng mạng, đúng card mạng trên QR', 'Check client isolation, network, adapter on the QR')],
        [L('Hết địa chỉ IP', 'Out of IP addresses'), L('Không thấy được từ phần mềm', 'Not visible to the software'), L('Kỹ thuật mạng mở rộng DHCP (/20)', 'Network engineer widens DHCP (/20)')],
        [L('Điện thoại khóa màn hình → mất tiếng', 'Phone locks → audio stops'), `${A}: ${L('giữ màn hình sáng khi trình duyệt cho phép (HTTPS)', 'keeps the screen awake where the browser allows (HTTPS)')}`, L('Nhắc khán giả không khóa màn hình (có trên tờ in)', 'Remind people not to lock (printed on the sheet)')],
        [L('Mất mạng rồi có lại hàng loạt', 'Mass reconnect after an outage'), `${A}: ${L('nối lại ngẫu nhiên 0,25–15 s', 'random 0.25–15 s reconnect')}`, '—'],
        [L('Lộ đường dẫn', 'Link leaked'), '—', L('Liên kết → Bảo mật → Đổi token, in lại QR', 'Links → Security → Rotate token, reprint QR')],
        [L('Đầy chỗ (vượt giới hạn)', 'Capacity limit reached'), L('Báo “sắp đầy” ở 90 %', '“Nearly full” at 90 %'), L('Tăng MAX_LISTENERS / MAX_VIEWERS (mặc định 5 000 / 8 000)', 'Raise MAX_LISTENERS / MAX_VIEWERS (defaults 5,000 / 8,000)')],
      ],
    },
  ];
  return (
    <div className="g-grid g-one">
      <p className="muted">
        {L(
          'Bảng Tổng quan → Điều khiển trực tiếp kiểm tra các sự cố dưới đây mỗi giây, phát tiếng bíp và hiện nút sửa một chạm. Cột giữa là việc phần mềm tự làm; cột phải là việc người vận hành cần làm (nếu có).',
          'Dashboard → Live control checks these every second, beeps and offers one-click fixes. The middle column is what the software does by itself; the right column is what the operator does (if anything).',
        )}
      </p>
      {groups.map((g) => (
        <Card key={g.title} icon={g.icon} title={g.title}>
          <Rows head={[L('Sự cố', 'Incident'), L('Phần mềm', 'Software'), L('Người vận hành', 'Operator')]} rows={g.rows} />
        </Card>
      ))}
    </div>
  );
}

// ---------------- Tác giả ----------------

function Author() {
  return (
    <Card icon="book" title={L('Tác giả', 'Author')}>
      <div className="g-author">
        <span className="g-avatar" aria-hidden="true">TQH</span>
        <div>
          <h2>{L('BS.CKI Trần Quốc Hoài', 'Dr. Tran Quoc Hoai, MD')}</h2>
          <p className="muted">{L('Bác sĩ Ngoại Lồng ngực – Mạch máu · Bệnh viện Đa khoa Tâm Anh TP.HCM', 'Thoracic & Vascular Surgeon · Tam Anh General Hospital, Ho Chi Minh City')}</p>
          <p>
            {L(
              'Bác sĩ tốt nghiệp Đại học Y Dược TP.HCM, chuyên khoa I Ngoại Tim mạch – Lồng ngực, có niềm đam mê với trí tuệ nhân tạo và công nghệ. OpenLiva được anh xây dựng để hỗ trợ Hội Bệnh mạch máu Việt Nam (VNVDA) trong việc tổ chức các hội nghị khoa học quốc tế — để mọi đại biểu, dù nói ngôn ngữ nào, đều theo kịp mọi bài báo cáo.',
              'A graduate of the University of Medicine and Pharmacy at Ho Chi Minh City with a specialist degree in cardiothoracic surgery, and a passion for artificial intelligence and technology. He built OpenLiva to help the Vietnam Vascular Disease Association (VNVDA) run international scientific meetings — so every delegate, whatever their language, can follow every talk.',
            )}
          </p>
          <p className="g-links">
            <a href="https://vnvda.com" target="_blank" rel="noreferrer">vnvda.com</a>
            <a href="https://tamanhhospital.vn/chuyen-gia/tran-quoc-hoai/" target="_blank" rel="noreferrer">{L('Hồ sơ tại Tâm Anh', 'Profile at Tam Anh')}</a>
          </p>
        </div>
      </div>
    </Card>
  );
}
