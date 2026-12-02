// Đọc trang tính ĐẦU TIÊN của file .xlsx thành bảng chữ — không thêm thư viện (đặc tả: hạn chế dependency).
// .xlsx là file ZIP chứa XML: đọc mục lục ZIP, giải nén (DecompressionStream 'deflate-raw' có sẵn trong trình duyệt),
// lấy xl/sharedStrings.xml + trang tính đầu tiên rồi dựng lại các hàng.

interface ZipEntry {
  name: string;
  method: number;
  size: number;
  offset: number;
}

function entries(buf: DataView): ZipEntry[] {
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65_557); i--) {
    if (buf.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Không phải file .xlsx hợp lệ (không đọc được ZIP).');
  const count = buf.getUint16(eocd + 10, true);
  let p = buf.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.getUint32(p, true) !== 0x02014b50) break;
    const method = buf.getUint16(p + 10, true);
    const size = buf.getUint32(p + 20, true);
    const nameLen = buf.getUint16(p + 28, true);
    const extraLen = buf.getUint16(p + 30, true);
    const commentLen = buf.getUint16(p + 32, true);
    const offset = buf.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf.buffer, buf.byteOffset + p + 46, nameLen));
    out.push({ name: name.replace(/\\/g, '/'), method, size, offset }); // vài công cụ Windows ghi dấu "\"
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function readEntry(buf: DataView, e: ZipEntry): Promise<string> {
  const nameLen = buf.getUint16(e.offset + 26, true);
  const extraLen = buf.getUint16(e.offset + 28, true);
  const start = e.offset + 30 + nameLen + extraLen;
  const data = new Uint8Array(buf.buffer as ArrayBuffer, buf.byteOffset + start, e.size);
  if (e.method === 0) return new TextDecoder().decode(data);
  if (e.method !== 8) throw new Error(`Kiểu nén ZIP ${e.method} chưa hỗ trợ.`);
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return await new Response(stream).text();
}

const colIndex = (ref: string) => {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export async function readXlsx(file: Blob): Promise<string[][]> {
  const buf = new DataView(await file.arrayBuffer());
  const list = entries(buf);
  const find = (n: string) => list.find((e) => e.name === n);
  const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');

  const shared: string[] = [];
  const ss = find('xl/sharedStrings.xml');
  if (ss) {
    for (const si of Array.from(parse(await readEntry(buf, ss)).getElementsByTagName('si'))) {
      shared.push(Array.from(si.getElementsByTagName('t')).map((t) => t.textContent ?? '').join(''));
    }
  }
  const sheets = list.filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name)).sort((a, b) => Number(/\d+/.exec(a.name.slice(14))?.[0]) - Number(/\d+/.exec(b.name.slice(14))?.[0]));
  const sheet = sheets[0];
  if (!sheet) throw new Error('File .xlsx không có trang tính nào.');
  const doc = parse(await readEntry(buf, sheet));
  const rows: string[][] = [];
  for (const row of Array.from(doc.getElementsByTagName('row'))) {
    const r: string[] = [];
    for (const c of Array.from(row.getElementsByTagName('c'))) {
      const t = c.getAttribute('t');
      const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      const text =
        t === 's' ? (shared[Number(v)] ?? '') : t === 'inlineStr' ? Array.from(c.getElementsByTagName('t')).map((x) => x.textContent ?? '').join('') : v;
      const ref = c.getAttribute('r');
      r[ref ? colIndex(ref) : r.length] = text.trim();
    }
    rows.push(Array.from(r, (x) => x ?? ''));
  }
  return rows.filter((r) => r.some(Boolean));
}
