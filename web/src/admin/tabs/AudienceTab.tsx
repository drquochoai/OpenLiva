// Khán giả & QR — điện thoại khán giả vào nghe/xem qua mạng nội bộ.
//   Mã QR:        bật cổng cho điện thoại → CHỌN MẠNG (máy có Wi-Fi, LAN, Tailscale, VPN…) → QR mở trang nào
//   Tờ in:        tiêu đề + QR vào Wi-Fi + QR nghe dịch, in bằng Ctrl+P ở bất kỳ trang Admin nào
//   Trên màn chiếu: hiện QR ở góc Overlay (OBS / phụ đề nổi)
//   Sức chứa:     codec tiết kiệm băng thông, số người đang nghe, ước tính băng thông Wi-Fi

import type { QrCorner } from '../../../../src/shared/events.ts';
import { languageName } from '../../../../src/shared/languages.ts';
import { CaptionStage } from '../../components/CaptionView.tsx';
import { Flag } from '../../components/LanguageSelect.tsx';
import { L, useUiLang } from '../../i18n.tsx';
import { Segmented, SliderField, SubTabs, Toggle, useSubTab } from '../controls.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { MockSlide } from '../studio/StageEditor.tsx';
import type { AdminController, NetKind, NetworkInfo } from '../useAdminController.ts';
import { LinksContent } from './tabs.tsx';

const SUBS = ['qr', 'print', 'overlay', 'capacity', 'links'] as const;
type Sub = (typeof SUBS)[number];

export const qrSrc = (text: string) => `/api/qr?text=${encodeURIComponent(text)}`;

/** Đường dẫn khán giả theo mạng đã chọn (khớp audienceUrl ở server). */
export function audienceUrl(c: AdminController, page = c.audience.page, lang = c.audience.lang): string | null {
  const st = c.status;
  if (!st?.lan.enabled || !st.lan.address) return null;
  const l = lang && c.translation.targets.includes(lang) ? lang : c.translation.targets[0]!;
  return `http://${st.lan.address}:${st.lan.port}/${page}/main?token=${encodeURIComponent(st.viewerToken)}&lang=${encodeURIComponent(l)}`;
}

/** Chuỗi QR "vào Wi-Fi" chuẩn (camera iPhone/Android quét là vào mạng). */
export function wifiQrText(ssid: string, password: string, security: 'WPA' | 'WEP' | 'nopass'): string {
  const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
  return `WIFI:T:${security};S:${esc(ssid)};${security === 'nopass' ? '' : `P:${esc(password)};`};`;
}

const KIND: Record<NetKind, { icon: IconName; vi: string; en: string }> = {
  wifi: { icon: 'wifi', vi: 'Wi-Fi', en: 'Wi-Fi' },
  ethernet: { icon: 'link', vi: 'Dây mạng (LAN)', en: 'Wired LAN' },
  tailscale: { icon: 'key', vi: 'Tailscale', en: 'Tailscale' },
  vpn: { icon: 'key', vi: 'VPN', en: 'VPN' },
  virtual: { icon: 'layers', vi: 'Mạng ảo (máy ảo/WSL)', en: 'Virtual (VM/WSL)' },
  linklocal: { icon: 'alert', vi: 'Chưa có địa chỉ (169.254)', en: 'No address (169.254)' },
  other: { icon: 'link', vi: 'Mạng khác', en: 'Other network' },
};

function netNote(n: NetworkInfo): string {
  switch (n.kind) {
    case 'tailscale':
      return L('Chỉ máy đã cài Tailscale cùng tài khoản mới vào được. Dùng cho người xem từ xa, KHÔNG dùng cho khán giả hội trường.', 'Only devices on the same Tailscale account can connect. For remote viewers, NOT for the hall audience.');
    case 'vpn':
      return L('Mạng VPN: điện thoại khán giả không vào được.', 'VPN: audience phones cannot connect.');
    case 'virtual':
      return L('Mạng ảo trong máy, điện thoại không thấy.', 'Virtual network inside this PC; phones cannot see it.');
    case 'linklocal':
      return L('Card mạng chưa nhận được địa chỉ từ router.', 'This adapter has no address from the router.');
    default:
      return L('Điện thoại cùng mạng này quét là vào.', 'Phones on this network can scan and join.');
  }
}

export function AudienceTab({ c }: { c: AdminController }) {
  useUiLang();
  const [sub, setSub] = useSubTab<Sub>('audience', SUBS);
  const lanOn = !!c.status?.lan.enabled;
  return (
    <>
      <SubTabs<Sub>
        ariaLabel={L('Khán giả & đường dẫn', 'Audience & links')}
        value={sub}
        onChange={setSub}
        tabs={[
          { id: 'qr', label: L('Mã QR', 'QR code'), icon: 'qr', badge: lanOn ? 'ok' : null },
          { id: 'print', label: L('Tờ in (Ctrl+P)', 'Printout (Ctrl+P)'), icon: 'printer' },
          { id: 'overlay', label: L('QR trên màn chiếu', 'QR on screen'), icon: 'layers', badge: c.audience.overlay ? (lanOn ? 'ok' : 'warn') : null },
          { id: 'capacity', label: L('Sức chứa & âm thanh', 'Capacity & audio'), icon: 'users' },
          { id: 'links', label: L('Đường dẫn OBS & màn chiếu', 'OBS & screen links'), icon: 'link' },
        ]}
      />
      {sub === 'qr' && <QrPage c={c} />}
      {sub === 'print' && <PrintPage c={c} />}
      {sub === 'overlay' && <OverlayQrPage c={c} />}
      {sub === 'capacity' && <CapacityPage c={c} />}
      {sub === 'links' && <LinksContent c={c} />}
    </>
  );
}

function Num({ n }: { n: number }) {
  return <span className="qs-num small-num">{n}</span>;
}

function LanSwitch({ c }: { c: AdminController }) {
  const lan = c.status?.lan;
  if (lan?.controllable === false) return <p className="muted">{L('Bật/tắt bằng LAN_VIEWER_ENABLED trong .env.', 'Toggle with LAN_VIEWER_ENABLED in .env.')}</p>;
  return (
    <div className="aud-lan">
      <Toggle label={L('Cho điện thoại trong cùng mạng vào xem/nghe', 'Let phones on the same network watch/listen')} checked={!!lan?.enabled} onChange={(v) => void c.setLan(v).then((e) => e && c.setError(e))} />
      <span className="muted small">
        {lan?.enabled
          ? L(`Đang mở cổng ${lan.port} (chỉ xem/nghe, không vào được trang điều khiển).`, `Port ${lan.port} is open (view/listen only; the control page stays private).`)
          : L('Đang tắt: chỉ máy này xem được.', 'Off: only this computer can view.')}
      </span>
    </div>
  );
}

function QrPage({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const lan = c.status?.lan;
  const nets = lan?.networks ?? [];
  const a = c.audience;
  const url = audienceUrl(c);
  const chosen = nets.find((n) => n.address === lan?.address);
  return (
    <div className="aud">
      <div className="aud-steps">
        <section className="aud-step">
          <h3><Num n={1} /> {L('Bật cho điện thoại vào', 'Allow phones in')}</h3>
          <LanSwitch c={c} />
        </section>

        <section className="aud-step">
          <h3><Num n={2} /> {L('Chọn mạng in lên mã QR', 'Pick the network for the QR')}</h3>
          <p className="muted small">{L('Máy này đang có các mạng dưới đây. Chọn mạng mà điện thoại khán giả đang dùng (thường là Wi-Fi hội trường).', 'This computer has the networks below. Pick the one audience phones use (usually the hall Wi-Fi).')}</p>
          {nets.length === 0 && <p className="key-msg bad">{L('Máy chưa nối mạng nào. Cắm dây LAN hoặc vào Wi-Fi rồi đợi vài giây.', 'Not connected to any network. Plug in LAN or join Wi-Fi, then wait a few seconds.')}</p>}
          <div className="net-grid" role="radiogroup" aria-label={L('Mạng', 'Network')}>
            {nets.map((n, i) => {
              const on = n.address === lan?.address;
              const k = KIND[n.kind];
              return (
                <button key={n.address} type="button" role="radio" aria-checked={on} className={`net-card ${on ? 'on' : ''} ${n.audienceFriendly ? '' : 'meh'}`} onClick={() => c.updateAudience({ address: n.address })}>
                  <span className="net-icon"><Icon name={k.icon} size={22} /></span>
                  <span className="net-text">
                    <b>{n.name}</b>
                    <span className="mono">{n.address}</span>
                    <span className="small">{ui === 'vi' ? k.vi : k.en} · {netNote(n)}</span>
                    {i === 0 && n.audienceFriendly && <span className="qs-badge">{L('Khuyên dùng', 'Recommended')}</span>}
                  </span>
                  {on && <span className="qs-check"><Icon name="check" size={14} /></span>}
                </button>
              );
            })}
          </div>
          {a.address && !nets.some((n) => n.address === a.address) && (
            <p className="hint">{L(`Mạng đã chọn trước đây (${a.address}) không còn; đang tạm dùng mạng khuyên dùng.`, `The previously chosen network (${a.address}) is gone; using the recommended one.`)}</p>
          )}
        </section>

        <section className="aud-step">
          <h3><Num n={3} /> {L('Quét mã thì mở sẵn tab nào?', 'Which tab opens first?')}</h3>
          <p className="muted small">{L('Một mã QR là đủ: trang khán giả có cả tab Nghe và tab Đọc phụ đề, người xem tự chuyển.', 'One QR is enough: the audience page has both Listen and Read tabs; people switch themselves.')}</p>
          <Segmented<'listen' | 'watch'>
            value={a.page}
            onChange={(page) => c.updateAudience({ page, overlayLabel: page === 'listen' ? L('Quét để nghe dịch', 'Scan to listen') : L('Quét để xem phụ đề', 'Scan for captions') })}
            wide
            options={[
              { value: 'listen', label: L('Tab Nghe (tai nghe)', 'Listen tab (earphones)'), icon: 'headphones' },
              { value: 'watch', label: L('Tab Đọc phụ đề', 'Read captions tab'), icon: 'layers' },
            ]}
          />
          {c.translation.targets.length > 1 && (
            <div className="row-tight lang-pick">
              <span className="muted small">{L('Mở sẵn ngôn ngữ:', 'Open in:')}</span>
              {c.translation.targets.map((t, i) => {
                const on = (a.lang ?? c.translation.targets[0]) === t;
                return (
                  <button key={t} type="button" className={`chip ${on ? 'on' : ''}`} onClick={() => c.updateAudience({ lang: i === 0 ? null : t })}>
                    <Flag lang={t} size={14} /> {languageName(t, ui)}
                  </button>
                );
              })}
            </div>
          )}
          {a.page === 'listen' && c.translation.mode !== 'VOICE' && (
            <p className="hint">{L('Chế độ “chỉ chữ” không có giọng đọc: trang Nghe sẽ chỉ hiện chữ. Nên chọn “Xem phụ đề”.', 'Text-only mode has no voice: the Listen page shows text only. Prefer “Read captions”.')}</p>
          )}
        </section>
      </div>

      <section className="aud-qr">
        {url ? (
          <>
            <img src={qrSrc(url)} alt={L('Mã QR cho khán giả', 'QR code for the audience')} />
            <div className="aud-qr-meta">
              <span className="muted small">{chosen ? `${chosen.name} · ${chosen.address}` : ''}</span>
              <code className="link-url" title={url}>{url}</code>
              <div className="row-tight">
                <button type="button" className="ghost" onClick={() => void c.copy(url, 'QR')}><Icon name="copy" size={15} /> {L('Chép link', 'Copy link')}</button>
                <a className="btn ghost" href={url} target="_blank" rel="noreferrer"><Icon name="external" size={15} /> {L('Mở thử', 'Try it')}</a>
                <a className="btn ghost" href={qrSrc(url)} download="openliva-qr.svg"><Icon name="download" size={15} /> {L('Tải QR', 'Download QR')}</a>
                <button type="button" onClick={() => window.print()}><Icon name="printer" size={15} /> {L('In (Ctrl+P)', 'Print (Ctrl+P)')}</button>
              </div>
              <p className="hint">
                {L(
                  'Khán giả: vào đúng Wi-Fi → quét mã → bấm “Bắt đầu nghe” → đeo tai nghe, GIỮ MÀN HÌNH SÁNG. Lần đầu Windows có thể hỏi tường lửa: chọn “Cho phép”.',
                  'Audience: join the right Wi-Fi → scan → tap “Start listening” → earphones on, KEEP THE SCREEN ON. Windows may ask about the firewall the first time: choose “Allow”.',
                )}
              </p>
            </div>
          </>
        ) : (
          <div className="aud-qr-empty">
            <Icon name="qr" size={48} />
            <b>{lan?.enabled ? L('Chưa có mạng để tạo mã', 'No network for a QR yet') : L('Bật bước ① để có mã QR', 'Turn on step ① to get a QR')}</b>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------- Tờ in ----------------

function PrintPage({ c }: { c: AdminController }) {
  const a = c.audience;
  return (
    <div className="aud aud-print">
      <div className="aud-steps">
        <section className="aud-step">
          <h3><Icon name="printer" size={18} /> {L('Nội dung tờ in', 'Printout content')}</h3>
          <label className="field">
            <span className="field-label">{L('Tiêu đề (tên hội nghị)', 'Title (event name)')}</span>
            <input value={a.title} maxLength={120} onChange={(e) => c.updateAudience({ title: e.target.value })} placeholder={L('vd. Hội nghị Tim mạch 2026', 'e.g. Cardiology Congress 2026')} />
          </label>
          <h3 className="mt"><Icon name="wifi" size={18} /> {L('Wi-Fi cho khán giả (không bắt buộc)', 'Audience Wi-Fi (optional)')}</h3>
          <p className="muted small">{L('Điền vào thì tờ in có thêm mã QR “vào Wi-Fi”: quét là điện thoại tự vào mạng, khỏi gõ mật khẩu. Chỉ lưu trên máy này.', 'Fill in to add a “join Wi-Fi” QR: scanning joins the network, no typing. Stored on this computer only.')}</p>
          <label className="field">
            <span className="field-label">{L('Tên Wi-Fi', 'Wi-Fi name')}</span>
            <input value={a.wifiSsid} maxLength={64} onChange={(e) => c.updateAudience({ wifiSsid: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">{L('Mật khẩu', 'Password')}</span>
            <input value={a.wifiPassword} maxLength={128} onChange={(e) => c.updateAudience({ wifiPassword: e.target.value })} disabled={a.wifiSecurity === 'nopass'} />
          </label>
          <Segmented<'WPA' | 'WEP' | 'nopass'>
            value={a.wifiSecurity}
            onChange={(wifiSecurity) => c.updateAudience({ wifiSecurity })}
            options={[
              { value: 'WPA', label: 'WPA/WPA2/WPA3' },
              { value: 'WEP', label: 'WEP' },
              { value: 'nopass', label: L('Không mật khẩu', 'Open') },
            ]}
          />
          <button type="button" className="primary-xl mt" onClick={() => window.print()}><Icon name="printer" size={18} /> {L('In ngay (Ctrl+P)', 'Print now (Ctrl+P)')}</button>
          <p className="muted small">{L('Mẹo: Ctrl+P ở BẤT KỲ trang Admin nào cũng in tờ này. Chọn “Lưu dưới dạng PDF” để gửi cho ban tổ chức.', 'Tip: Ctrl+P on ANY Admin page prints this sheet. Choose “Save as PDF” to send it to the organisers.')}</p>
        </section>
      </div>
      <section className="print-preview" aria-label={L('Xem trước tờ in', 'Printout preview')}>
        <QrSheet c={c} />
      </section>
    </div>
  );
}

/** Nội dung tờ A4: dùng cho xem trước và cho bản in thật. */
function QrSheet({ c }: { c: AdminController }) {
  const a = c.audience;
  const url = audienceUrl(c);
  const listen = a.page === 'listen';
  const wifi = a.wifiSsid.trim() ? wifiQrText(a.wifiSsid.trim(), a.wifiPassword, a.wifiSecurity) : null;
  const lang = (a.lang && c.translation.targets.includes(a.lang) ? a.lang : c.translation.targets[0])!;
  let n = 0;
  return (
    <div className="sheet">
      {a.title && <h1 className="sheet-title">{a.title}</h1>}
      <h2 className="sheet-head">
        {listen ? 'Nghe phiên dịch trực tiếp trên điện thoại' : 'Xem phụ đề dịch trực tiếp trên điện thoại'}
        <small>{listen ? 'Listen to live interpretation on your phone' : 'Read live translated captions on your phone'} · {languageName(lang, 'vi')} / {languageName(lang, 'en')}</small>
      </h2>
      <div className={`sheet-codes ${wifi ? 'two' : ''}`}>
        {wifi && (
          <div className="sheet-code">
            <div className="sheet-step"><span>{++n}</span> Vào Wi-Fi · Join Wi-Fi</div>
            <img src={qrSrc(wifi)} alt="Wi-Fi QR" />
            <p><b>{a.wifiSsid}</b>{a.wifiSecurity !== 'nopass' && a.wifiPassword ? <><br />Mật khẩu / Password: <b>{a.wifiPassword}</b></> : null}</p>
          </div>
        )}
        <div className="sheet-code">
          <div className="sheet-step"><span>{++n}</span> {listen ? 'Quét để nghe · Scan to listen' : 'Quét để xem · Scan to read'}</div>
          {url ? <img src={qrSrc(url)} alt="QR" /> : <div className="sheet-missing">{L('Chưa bật cho điện thoại vào (Khán giả & QR → Mã QR)', 'Phone access is off (Audience & QR → QR code)')}</div>}
          {url && <p className="sheet-url">{url}</p>}
        </div>
      </div>
      <ol className="sheet-tips" start={n + 1}>
        {listen ? (
          <>
            <li>Bấm <b>“Bắt đầu nghe”</b>, đeo tai nghe. · Tap <b>“Start listening”</b>, use earphones.</li>
            <li>Giữ màn hình sáng — khóa máy có thể mất tiếng. · Keep the screen on — locking may stop audio.</li>
          </>
        ) : (
          <li>Phụ đề tự chạy, đổi ngôn ngữ ở đầu trang. · Captions run by themselves; change language at the top.</li>
        )}
        {!wifi && <li>Điện thoại phải dùng cùng Wi-Fi với hội trường. · Your phone must be on the venue Wi-Fi.</li>}
      </ol>
      <p className="sheet-foot">OpenLiva · by bsquochoainew</p>
    </div>
  );
}

/** Bản in thật: luôn có trong trang Admin (ẩn trên màn hình) → Ctrl+P ở bất kỳ đâu cũng in tờ QR. */
export function PrintSheet({ c }: { c: AdminController }) {
  return (
    <div className="print-sheet" aria-hidden="true">
      <QrSheet c={c} />
    </div>
  );
}

// ---------------- QR trên màn chiếu ----------------

const CORNERS: { id: QrCorner; icon: string; vi: string; en: string }[] = [
  { id: 'tl', icon: '↖', vi: 'Trên trái', en: 'Top left' },
  { id: 'tr', icon: '↗', vi: 'Trên phải', en: 'Top right' },
  { id: 'bl', icon: '↙', vi: 'Dưới trái', en: 'Bottom left' },
  { id: 'br', icon: '↘', vi: 'Dưới phải', en: 'Bottom right' },
];

/** Vẽ QR ở góc khung 1920×1080 (dùng cho Overlay thật và cho xem trước). */
export function QrCornerBox({ src, svg, label, position, sizePct, scale }: { src?: string; svg?: string; label: string; position: QrCorner; sizePct: number; scale: number }) {
  const side = (1080 * sizePct) / 100;
  const pad = 36;
  const pos: React.CSSProperties = {
    position: 'absolute',
    [position[0] === 't' ? 'top' : 'bottom']: pad * scale,
    [position[1] === 'l' ? 'left' : 'right']: pad * scale,
    width: side * scale,
    padding: 10 * scale,
    borderRadius: 14 * scale,
    background: '#fff',
    color: '#111',
    textAlign: 'center',
    fontWeight: 700,
    fontSize: Math.max(9, 22 * scale),
    lineHeight: 1.2,
    boxShadow: '0 4px 18px rgba(0,0,0,.35)',
    boxSizing: 'border-box',
  };
  return (
    <div className="ol-qr" style={pos}>
      {svg ? <div className="ol-qr-svg" dangerouslySetInnerHTML={{ __html: svg }} /> : <img src={src} alt="" style={{ width: '100%', display: 'block' }} />}
      {label && <div style={{ marginTop: 6 * scale }}>{label}</div>}
    </div>
  );
}

function OverlayQrPage({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const a = c.audience;
  const url = audienceUrl(c);
  return (
    <div className="aud">
      <div className="aud-steps">
        <section className="aud-step">
          <Toggle label={L('Hiện mã QR trên màn chiếu (Overlay OBS + phụ đề nổi)', 'Show the QR on screen (OBS overlay + desktop captions)')} checked={a.overlay} onChange={(overlay) => c.updateAudience({ overlay })} />
          {a.overlay && !url && <p className="key-msg bad">{L('Chưa hiện được: hãy bật “Cho điện thoại vào” ở thẻ Mã QR.', 'Not shown yet: turn on “Allow phones in” on the QR tab.')}</p>}
          <div className="field">
            <span className="field-label">{L('Góc màn hình', 'Corner')}</span>
            <div className="corner-grid">
              {CORNERS.map((k) => (
                <button key={k.id} type="button" className={`chip ${a.overlayPosition === k.id ? 'on' : ''}`} onClick={() => c.updateAudience({ overlayPosition: k.id })}>
                  <span aria-hidden="true">{k.icon}</span> {ui === 'vi' ? k.vi : k.en}
                </button>
              ))}
            </div>
          </div>
          {a.overlayPosition[0] === (c.style.vAlign === 'top' ? 't' : c.style.vAlign === 'bottom' ? 'b' : '-') && (
            <p className="hint">{L('Phụ đề cũng đang nằm ở cạnh này: mã QR có thể che chữ. Nên chọn góc phía bên kia.', 'Captions sit on this edge too: the QR may cover them. Prefer a corner on the other edge.')}</p>
          )}
          <SliderField label={L('Cỡ mã QR (% chiều cao màn)', 'QR size (% of screen height)')} value={a.overlaySizePct} onChange={(overlaySizePct) => c.updateAudience({ overlaySizePct })} min={8} max={45} unit="%" />
          <label className="field">
            <span className="field-label">{L('Dòng chữ dưới mã', 'Caption under the code')}</span>
            <input value={a.overlayLabel} maxLength={60} onChange={(e) => c.updateAudience({ overlayLabel: e.target.value })} />
          </label>
          <p className="hint">{L('Mẹo: hiện QR lúc khai mạc và giờ nghỉ, tắt khi đang trình bày cho đỡ che slide. Nút “QR lên màn chiếu” cũng có ở bảng Điều khiển trực tiếp.', 'Tip: show the QR at the opening and during breaks; hide it during talks. A “QR on screen” button is also on the Live control board.')}</p>
        </section>
      </div>
      <section className="aud-qr">
        <CaptionStage className="stage backdrop-slide-dark">
          {(scale) => (
            <>
              <MockSlide scale={scale} />
              {url && <QrCornerBox src={qrSrc(url)} label={a.overlayLabel} position={a.overlayPosition} sizePct={a.overlaySizePct} scale={scale} />}
            </>
          )}
        </CaptionStage>
        <p className="muted small">{a.overlay ? L('Đang hiện trên màn chiếu thật.', 'Live on the real screen.') : L('Xem trước — chưa hiện trên màn chiếu thật.', 'Preview — not on the real screen yet.')}</p>
      </section>
    </div>
  );
}

// ---------------- Sức chứa ----------------

function CapacityPage({ c }: { c: AdminController }) {
  const h = c.status?.health;
  const a = c.audience;
  const people = [100, 300, 500, 1000, 2000];
  const mbps = (n: number, kbps: number) => Math.round((n * kbps) / 100) / 10;
  return (
    <div className="aud">
      <div className="aud-steps">
        <section className="aud-step">
          <h3><Icon name="headphones" size={18} /> {L('Âm thanh gửi tới điện thoại', 'Audio sent to phones')}</h3>
          <div className="qs-grid-2">
            <button type="button" className={`qs-choice ${a.codec === 'ulaw16' ? 'on' : ''}`} onClick={() => c.updateAudience({ codec: 'ulaw16' })}>
              <span className="qs-choice-icon"><Icon name="headphones" size={26} /></span>
              <span className="qs-choice-text">
                <b>{L('Tiêu chuẩn — 128 kbit/s', 'Standard — 128 kbit/s')}</b>
                <span>{L('Rõ nhất. Hợp với dưới ~200 người nghe trên một Wi-Fi tốt.', 'Clearest. Good for up to ~200 listeners on decent Wi-Fi.')}</span>
              </span>
              {a.codec === 'ulaw16' && <span className="qs-check"><Icon name="check" size={14} /></span>}
            </button>
            <button type="button" className={`qs-choice ${a.codec === 'adpcm16' ? 'on' : ''}`} onClick={() => c.updateAudience({ codec: 'adpcm16' })}>
              <span className="qs-choice-icon"><Icon name="zap" size={26} /></span>
              <span className="qs-choice-text">
                <b>{L('Tiết kiệm — 64 kbit/s', 'Saver — 64 kbit/s')}</b>
                <span>{L('Bằng NỬA băng thông, giọng vẫn rõ (16 kHz). Nên bật khi trên ~200 người nghe.', 'HALF the bandwidth, voice still clear (16 kHz). Turn on above ~200 listeners.')}</span>
                <span className="qs-badge">{L('Hội trường đông', 'Large audience')}</span>
              </span>
              {a.codec === 'adpcm16' && <span className="qs-check"><Icon name="check" size={14} /></span>}
            </button>
          </div>
          <p className="muted small">{L('Đổi giữa chừng: người đang nghe tự chuyển trong vài giây, không cần quét lại.', 'Switching mid-event: current listeners follow within seconds, no rescan.')}</p>
        </section>
        <section className="aud-step">
          <h3><Icon name="wifi" size={18} /> {L('Wi-Fi cần chịu được bao nhiêu?', 'How much Wi-Fi do you need?')}</h3>
          <table className="table">
            <thead>
              <tr><th>{L('Người nghe', 'Listeners')}</th><th>{L('Tiêu chuẩn', 'Standard')}</th><th>{L('Tiết kiệm', 'Saver')}</th><th>{L('Điểm phát Wi-Fi tối thiểu', 'Min. Wi-Fi access points')}</th></tr>
            </thead>
            <tbody>
              {people.map((n) => (
                <tr key={n}>
                  <td>{n}</td>
                  <td>{mbps(n, 140)} Mbit/s</td>
                  <td>{mbps(n, 72)} Mbit/s</td>
                  <td>{Math.max(1, Math.ceil(n / 60))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            {L(
              'Tính cả phần đầu gói tin. Mỗi điểm phát Wi-Fi chỉ phục vụ ổn ~50–60 điện thoại. Trên 1000 người: xem docs/SCALING_1000.md (kế hoạch, dự phòng, kiểm tra trước giờ G).',
              'Includes packet overhead. Each access point serves ~50–60 phones well. Over 1000 people: see docs/SCALING_1000.md (plan, fallbacks, pre-event checks).',
            )}
          </p>
        </section>
      </div>
      <section className="aud-qr cap-live">
        <h3>{L('Ngay lúc này', 'Right now')}</h3>
        {h ? (
          <dl className="kv">
            <dt>{L('Đang nghe', 'Listening')}</dt><dd><b>{h.listeners}</b> / {h.maxListeners}</dd>
            <dt>{L('Đang xem phụ đề / Overlay', 'Watching captions / overlay')}</dt><dd><b>{h.viewers}</b> / {h.maxViewers}</dd>
            <dt>{L('Băng thông tiếng ra', 'Audio bandwidth out')}</dt><dd>{h.audioOutMbps} Mbit/s</dd>
            <dt>{L('Khung tiếng bị bỏ (Wi-Fi nghẽn)', 'Audio frames dropped (congestion)')}</dt><dd className={h.audioDropPct >= 5 ? 'cost-warn' : ''}>{h.audioDropPct}%</dd>
            <dt>{L('Độ trễ xử lý server', 'Server processing lag')}</dt><dd>{h.loopLagMs} ms</dd>
          </dl>
        ) : (
          <p className="muted">—</p>
        )}
        <p className="muted small">{L('Giới hạn số người: MAX_LISTENERS và MAX_VIEWERS trong file .env.', 'Limits: MAX_LISTENERS and MAX_VIEWERS in the .env file.')}</p>
      </section>
    </div>
  );
}
