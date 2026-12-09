// check-link-tai-anh.mjs — one-time picture upload links (MCP link_tai_anh + /tai-anh/<code>) on the DRAFT server only.
//   cd /srv/_nhap-<x> && NEWS_INSECURE_COOKIE=1 DATA_ROOT=/srv/_nhap-<x>-data node verify/quan-tri/check-link-tai-anh.mjs
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE = 'http://127.0.0.1:13399';
const dir = process.env.DATA_ROOT;
if (process.env.NEWS_INSECURE_COOKIE !== '1' || !dir || resolve(dir).startsWith('/srv/3qdc-unified')) throw new Error('chỉ chạy trên nháp');
const abs = resolve(dir);
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const CODE = { tmvg: '3qp_TaiAnhTmvg'.padEnd(47, 'x'), q3: '3qp_TaiAnhChi3q'.padEnd(47, 'x') };
const { hashPassword } = await import(pathToFileURL(resolve('scripts/lib/news/admin-auth.mjs')).href);
const now = new Date().toISOString();
const usersFile = join(abs, 'he-thong', 'users.json');
const users = JSON.parse(await readFile(usersFile, 'utf8')).filter((u) => !['ta-tmvg', 'ta-3q'].includes(u.username));
for (const [u, g] of [['ta-tmvg', { hoanmythegioi: { 'tin-tuc': ['viet'] } }], ['ta-3q', { '3qdc': { 'tin-tuc': ['viet'] } }]]) {
  users.push({ username: u, name: u, role: 'member', grants: g, ...(await hashPassword('Thu-nghiem-khong-dung-that-0123')), disabled: false, createdAt: now, passwordSetAt: now, testFixture: true });
}
await writeFile(usersFile, JSON.stringify(users, null, 2));
const tokFile = join(abs, 'he-thong', 'mcp-tokens.json');
let toks = []; try { toks = JSON.parse(await readFile(tokFile, 'utf8')); } catch { /* chưa có */ }
toks = toks.filter((t) => t.label !== 'tai-anh-thu');
toks.push({ id: 'd00000000001', username: 'ta-tmvg', label: 'tai-anh-thu', hint: 'xxxx', hash: sha256(CODE.tmvg), createdBy: 'thu-chu', createdAt: now.slice(0, 19) });
toks.push({ id: 'd00000000002', username: 'ta-3q', label: 'tai-anh-thu', hint: 'xxxx', hash: sha256(CODE.q3), createdBy: 'thu-chu', createdAt: now.slice(0, 19) });
await writeFile(tokFile, JSON.stringify(toks, null, 2));

async function rpc(code, method, params = {}) {
  const r = await fetch(`${BASE}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${code}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return JSON.parse(await r.text());
}
let n = 0; const ok = (dk, msg) => { assert.ok(dk, msg); n++; console.log('ok  ', msg); };

// PNG thật 2×2 (đủ chữ ký 89 50 4E 47 …)
function png() {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 0, 255]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const t3 = (await rpc(CODE.q3, 'tools/list')).result.tools.map((t) => t.name);
const tt = (await rpc(CODE.tmvg, 'tools/list')).result.tools.map((t) => t.name);
ok(tt.includes('link_tai_anh'), 'tài khoản viết bài TMVG thấy công cụ link_tai_anh');
const r = await rpc(CODE.tmvg, 'tools/call', { name: 'link_tai_anh', arguments: { game: 'hoanmythegioi' } });
const sc = r.result.structuredContent; ok(sc && /\/tai-anh\/[A-Za-z0-9_-]{32}$/.test(sc.link) && sc.toiDaAnh === 20, `nhận link ${sc && sc.link.replace(/[A-Za-z0-9_-]{24}$/, '…')}`);
const path = new URL(sc.link).pathname;
const g = await fetch(BASE + path); const html = await g.text();
ok(g.status === 200 && /Chọn ảnh từ máy/.test(html) && /Tiên Ma Vô Giới/.test(html) && g.headers.get('x-robots-tag'), 'mở link: trang chọn ảnh (noindex)');
const p1 = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png() }); const j1 = await p1.json();
ok(p1.status === 200 && /^\/tin-tuc-anh\/hoanmythegioi\/\d{4}\/\d{2}\/[a-f0-9]{16}\.png$/.test(j1.url) && j1.left === 19, `gửi PNG thật → ${j1.url}, còn ${j1.left}`);
const img = await fetch(BASE + j1.url, { headers: { Host: 'tienmavogioi.com' } });
ok(img.status === 200 && img.headers.get('content-type') === 'image/png', 'ảnh vừa tải xem được qua /tin-tuc-anh');
const ds = await rpc(CODE.tmvg, 'tools/call', { name: 'ds_anh', arguments: { game: 'hoanmythegioi' } });
ok(JSON.stringify(ds.result.structuredContent).includes(j1.url), 'ds_anh liệt kê ảnh vừa tải');
const p2 = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: '<html>gia</html>' }); const j2 = await p2.json();
ok(p2.status === 415 && /không phải ảnh/i.test(j2.error), `file giả đổi đuôi bị từ chối: ${j2.error.slice(0, 40)}…`);
const p3 = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'text/html' }, body: 'x' });
ok(p3.status === 415, 'kiểu không phải ảnh bị từ chối');
for (let i = 0; i < 20; i++) await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png() }).then((x) => x.text());
const het = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png() });
ok(het.status === 410, 'quá 20 ảnh → link hết hiệu lực (410)');
ok((await fetch(BASE + '/tai-anh/' + 'A'.repeat(32))).status === 410, 'mã lạ → 410');
ok((await fetch(BASE + '/tai-anh/ngan')).status !== 200, 'đường sai dạng không phải trang tải ảnh');
const r3 = await rpc(CODE.q3, 'tools/call', { name: 'link_tai_anh', arguments: { game: 'hoanmythegioi' } });
ok(!t3.includes('link_tai_anh') ? true : (r3.result && r3.result.isError) || !!r3.error, 'tài khoản chỉ có quyền 3Q không xin được link cho TMVG');
const log = (await readFile(join(abs, 'he-thong', 'nhat-ky-quyen.jsonl'), 'utf8').catch(() => '')) + (await readFile(join(abs, 'he-thong', 'nhat-ky.jsonl'), 'utf8').catch(() => ''));
console.log(`${n} checks passed`);
