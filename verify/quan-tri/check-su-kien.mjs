// check-su-kien.mjs — the events of the ticket page (the register su-kien.json): Phiếu Bé Ngoan unchanged for players and reviewers,
// switching an event off / not yet open, a second ticket event with its own one-a-day rule, a picture event chosen by ?su-kien=, the
// editor's checks on every field, who may manage events, Claude's ds_su_kien and su_kien parameters, and the record of work.
//   NEWS_INSECURE_COOKIE=1 DATA_ROOT=/srv/_nhap-x-data node verify/quan-tri/check-su-kien.mjs --port 13399     (run from the project folder)
// Needs the DRAFT server (PHIEU_DEV_LOGIN=1, PHIEU_EXTRA_HOSTS=localhost:<port>), the test accounts of make-test-accounts.mjs and read access to
// DATA_ROOT. Events are never deleted, so each run leaves two or three switched-off events named "KT <tag>"; everything else is put back
// (the tickets and pictures it sent stay as test data: pictures refused, so no place stays taken).
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_PASSWORD, TEST_MCP_CODE } from './make-test-accounts.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(opt('--port', '13399'));
if (PORT === 3399) { console.error('port 3399 is the live server: this check writes data, use the draft'); process.exit(2); }
if (process.env.NEWS_INSECURE_COOKIE !== '1' || !process.env.DATA_ROOT) { console.error('need NEWS_INSECURE_COOKIE=1 and DATA_ROOT (the draft data folder)'); process.exit(2); }
const DIR = join(process.env.DATA_ROOT, 'games', '3qdc', 'phieu-be-ngoan');
const AUDIT = join(process.env.DATA_ROOT, 'he-thong', 'nhat-ky-quyen.jsonl');
const HOST_ADMIN = `127.0.0.1:${PORT}`;
const HOST_PLAYER = `localhost:${PORT}`;
const FWD = `203.0.113.${1 + Math.floor(Math.random() * 250)}`;
const TAG = Date.now().toString(36);
const STARTED = new Date(Date.now() + 7 * 3600e3).toISOString();
let n = 0;
const ok = (name) => { n++; console.log(`ok   ${name}`); };

function request({ host = HOST_ADMIN, method = 'GET', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { Host: host, 'X-Forwarded-For': FWD, ...headers };
    if (data) h['Content-Length'] = data.length;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.setTimeout(30000, () => r.destroy(new Error(`timeout ${method} ${path}`)));
    r.on('error', reject);
    r.end(data);
  });
}
const text = (r) => r.body.toString('utf8');
const json = (r) => JSON.parse(text(r));
const expect = (r, status, what) => assert.equal(r.status, status, `${what}: ${r.status} ${text(r).slice(0, 200)}`);
const cookieOf = (r) => r.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');

// editor
const API = '/quan-tri/api';
const G = `${API}/g/3qdc`;
const admins = {};
async function adminLogin(u) {
  const r = await request({ method: 'POST', path: `${API}/dang-nhap`, headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json' }, body: { username: u, password: TEST_PASSWORD } });
  expect(r, 200, `sign in ${u}`);
  admins[u] = cookieOf(r);
}
const aget = (who, sub) => request({ path: G + sub, headers: who ? { Cookie: admins[who] } : {} });
const apost = (who, sub, body = {}) => request({ method: 'POST', path: G + sub, headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', ...(who ? { Cookie: admins[who] } : {}) }, body });
const QL = 'thu-quanly', DUYET = 'thu-duyetphieu';

// players
const emailOf = (k) => `sk-${TAG}-${k}@example.com`;
const players = {};
async function player(k) {
  if (players[k]) return players[k];
  const r = await request({ host: HOST_PLAYER, method: 'POST', path: '/api/phieu/dang-nhap-thu', headers: { Origin: `http://${HOST_PLAYER}`, 'Content-Type': 'application/json' }, body: { email: emailOf(k) } });
  expect(r, 200, `player sign in ${k}`);
  return (players[k] = cookieOf(r));
}
const pget = async (k, path) => request({ host: HOST_PLAYER, path, headers: k ? { Cookie: await player(k) } : {} });
const sendTicket = async (k, extra = {}) => request({
  host: HOST_PLAYER, method: 'POST', path: '/api/phieu/gui',
  headers: { Origin: `http://${HOST_PLAYER}`, 'Content-Type': 'application/json', Cookie: await player(k) },
  body: { acc: `KT ${TAG} ${k}`, server: 'S1', qua: ['Kiếm gỗ', 'Bình máu'], ghiChu: 'thử', ...extra },
});
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sendPicture = async (k, acc, query = '') => request({
  host: HOST_PLAYER, method: 'POST', path: `/api/phieu/chia-se?${query ? `${query}&` : ''}acc=${encodeURIComponent(acc)}&server=S1`,
  headers: { Origin: `http://${HOST_PLAYER}`, 'Content-Type': 'image/png', Cookie: await player(k) },
  body: Buffer.concat([PNG_HEAD, Buffer.alloc(64, Math.floor(Math.random() * 200) + 20)]),
});
const now = () => new Date(Date.now() + 7 * 3600e3);
const at = (offsetMs) => new Date(now().getTime() + offsetMs).toISOString().slice(0, 16);
const events = async (who = QL) => json(await aget(who, '/su-kien')).items;
const eventPost = (id, patch, who = QL) => apost(who, `/su-kien/${id}`, patch);
const mine = async (k) => json(await pget(k, '/api/phieu/su-kien')).suKien;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/;

const created = [];
let ticketEventBefore = null;
try {
  for (const u of [QL, DUYET, 'thu-bientap']) await adminLogin(u);
  const all0 = await events();
  const old = all0.find((e) => e.id === 'phieu-be-ngoan');
  assert.ok(old && old.loai === 'phieu' && old.bat, 'Phiếu Bé Ngoan is in the register and on');
  ticketEventBefore = old;
  const shareBefore = all0.find((e) => e.id === 'qua-chia-se');
  assert.ok(shareBefore && shareBefore.loai === 'anh' && shareBefore.gioiHan === 'moi-ngay', 'Quà chia sẻ is in the register, daily by default');
  assert.equal(old.gioiHan, 'moi-ngay', 'Phiếu Bé Ngoan is daily (the old rule)');
  assert.ok(all0.every((e) => !('chuKhoa' in e)), 'no event carries scan keywords');

  // ---------- Phiếu Bé Ngoan as it always was ----------
  assert.deepEqual(json(await pget(null, '/api/phieu/toi')).dangNhap, false);
  const toi0 = json(await pget('p1', '/api/phieu/toi'));
  assert.deepEqual(Object.keys(toi0).sort(), ['dangNhap', 'email', 'homNay', 'lichSu', 'servers', 'ten']);
  assert.equal(toi0.homNay, null);
  let r = await sendTicket('p1');
  expect(r, 201, 'a ticket without an event goes to Phiếu Bé Ngoan');
  const t1 = json(r).item;
  assert.deepEqual(Object.keys(t1).sort(), ['acc', 'ghiChu', 'id', 'luc', 'ngay', 'phanHoi', 'qua', 'server', 'st']);
  assert.equal((json(await pget('p1', '/api/phieu/toi'))).homNay.id, t1.id);
  r = await sendTicket('p1');
  expect(r, 409, 'a second ticket today'); assert.match(json(r).error, /Hôm nay bạn đã gửi phiếu/);
  r = await sendTicket('p1', { suKien: 'phieu-be-ngoan' });
  expect(r, 409, 'naming the event changes nothing');
  let list = json(await aget(DUYET, '/phieu-be-ngoan'));
  const listed = list.items.find((t) => t.id === t1.id);
  assert.ok(listed && listed.suKien === 'phieu-be-ngoan' && !('email' in listed), 'new ticket carries its event; a reviewer sees no email');
  list = json(await aget(QL, '/phieu-be-ngoan?ngay=tat-ca'));
  const stored = JSON.parse(readFileSync(join(DIR, 'phieu.json'), 'utf8')).items;
  const withoutEvent = stored.filter((t) => !('suKien' in t));
  assert.equal(list.items.length, stored.filter((t) => !t.suKien || t.suKien === 'phieu-be-ngoan').length, 'the default list holds every Phiếu Bé Ngoan ticket, old ones included');
  if (withoutEvent.length) assert.ok(list.items.some((t) => !('suKien' in t)), 'tickets sent before events had ids are listed under Phiếu Bé Ngoan');
  expect(await apost(DUYET, `/phieu-be-ngoan/${t1.id}`, { st: 'tra', phanHoi: 'Đã gửi quà' }), 200, 'review');
  const after = JSON.parse(readFileSync(join(DIR, 'phieu.json'), 'utf8')).items;
  assert.equal(after.filter((t) => !('suKien' in t)).length, withoutEvent.length, 'old tickets are never rewritten with an event id');
  assert.equal(json(await pget('p1', '/api/phieu/toi')).homNay.st, 'tra');
  r = await aget(QL, '/phieu-be-ngoan/csv?ngay=tat-ca');
  expect(r, 200, 'csv'); assert.match(r.headers['content-disposition'], /filename="phieu-be-ngoan-\d{8}-\d{4}\.csv"/);
  assert.ok(text(r).startsWith('\ufeffThời gian,Gmail,'));
  expect(await aget(DUYET, '/phieu-be-ngoan/csv'), 403, 'a reviewer has no CSV');
  ok('Phiếu Bé Ngoan as before: /toi, /gui (with or without the event id), one a day, history, review, CSV (same name), no email for a reviewer; old tickets stay as they are');

  // ---------- what the player sees ----------
  const open = json(await pget(null, '/api/phieu/su-kien'));
  assert.equal(open.dangNhap, false); assert.match(open.bayGio, ISO);
  const first = open.suKien.find((e) => e.id === 'phieu-be-ngoan');
  assert.deepEqual(Object.keys(first).sort(), ['dongLuc', 'gioiHan', 'id', 'loai', 'loiDan', 'moLuc', 'open', 'reason', 'ten', 'tenQua', 'thuTu', 'trangThai']);
  assert.equal(first.open, true); assert.equal(first.trangThai, 'dang-mo'); assert.equal(first.reason, null);
  assert.ok(!open.suKien.some((e) => e.id === 'qua-chia-se') || shareBefore.bat, 'a switched-off event is not offered');
  const p1 = (await mine('p1')).find((e) => e.id === 'phieu-be-ngoan');
  assert.equal(p1.homNay.id, t1.id); assert.equal(p1.lichSu.length, 1); assert.equal(p1.coTheGui, false);
  assert.equal((await mine('p2')).find((e) => e.id === 'phieu-be-ngoan').coTheGui, true);
  ok('GET /api/phieu/su-kien: shape (times, trangThai, reason), the open event for everyone, the player’s own ticket and whether he may send');

  // ---------- switch Phiếu Bé Ngoan off ----------
  expect(await eventPost('phieu-be-ngoan', { bat: false }), 200, 'off');
  try {
    r = await sendTicket('p2');
    expect(r, 403, 'off'); assert.match(json(r).error, /chưa bật/);
    assert.equal((await mine('p3')).some((e) => e.id === 'phieu-be-ngoan'), false, 'a new player does not see it');
    assert.equal((await mine(null)).some((e) => e.id === 'phieu-be-ngoan'), false, 'a signed-out visitor does not see it');
    assert.equal((await mine('p1')).some((e) => e.id === 'phieu-be-ngoan'), false, 'a closed event is hidden even from a player who has tickets in it');
    const gone = json(await pget('p1', '/api/phieu/su-kien')).lichSuDaDong.find((g) => g.suKien.id === 'phieu-be-ngoan');
    assert.ok(gone, 'but his tickets stay in lichSuDaDong'); assert.deepEqual(gone.suKien, { id: 'phieu-be-ngoan', ten: ticketEventBefore.ten, loai: 'phieu' });
    assert.ok(gone.items.length >= 1 && gone.items.some((t) => t.id === t1.id), 'with the same per-ticket fields as before');
    assert.deepEqual(Object.keys(gone.items.find((t) => t.id === t1.id)).sort(), ['acc', 'ghiChu', 'id', 'luc', 'ngay', 'phanHoi', 'qua', 'server', 'st']);
    assert.deepEqual(json(await pget('p3', '/api/phieu/su-kien')).lichSuDaDong, [], 'a player without entries has no closed history');
    assert.ok(!('lichSuDaDong' in json(await pget(null, '/api/phieu/su-kien'))), 'a visitor has none');
    expect(await pget('p1', '/api/phieu/toi'), 200, '/toi keeps working');
    expect(await sendTicket('p2', { suKien: 'khong-co-gi' }), 404, 'unknown event');
  } finally {
    expect(await eventPost('phieu-be-ngoan', { bat: true }), 200, 'on again');
  }
  assert.equal((await sendTicket('p2')).status, 201, 'sends again once it is back on');
  ok('switched off: sending → 403 with the reason, hidden from everyone, his tickets in lichSuDaDong, /toi still works');

  // ---------- adding events: names, ids, validation ----------
  const tName = `KT ${TAG} Quà Tết Đặc Biệt`;
  r = await apost(QL, '/su-kien', { loai: 'phieu', ten: tName, loiDan: 'Xin quà Tết', thuTu: 3 });
  expect(r, 201, 'add a ticket event');
  const ev2 = json(r).item;
  created.push(ev2.id);
  assert.match(ev2.id, /^kt-[a-z0-9]+-qua-tet-dac-biet$/); assert.equal(ev2.bat, false, 'a new event starts off'); assert.equal(ev2.taoBoi, QL); assert.equal(ev2.loai, 'phieu');
  assert.equal(ev2.gioiHan, 'moi-ngay', 'a new event is daily by default'); assert.ok(!('chuKhoa' in ev2));
  assert.equal(ev2.trangThai, 'tat'); assert.deepEqual(ev2.dem, { tong: 0, cho: 0 });
  r = await apost(QL, '/su-kien', { loai: 'phieu', ten: tName });
  expect(r, 201, 'the same name again'); created.push(json(r).item.id);
  assert.equal(json(r).item.id, `${ev2.id}-2`, 'a name that is taken gets a number');
  r = await eventPost(ev2.id, { id: 'khac', loai: 'anh', ten: `KT ${TAG} Quà Tết` });
  expect(r, 200, 'rename'); assert.equal(json(r).item.id, ev2.id, 'the id never changes'); assert.equal(json(r).item.loai, 'phieu', 'the kind never changes');
  const bad = [
    [{ loai: 'khac', ten: 'x' }, 'loai'], [{ loai: 'phieu' }, 'ten'], [{ loai: 'phieu', ten: '   ' }, 'ten'], [{ loai: 'phieu', ten: 'x'.repeat(61) }, 'ten'],
    [{ loai: 'phieu', ten: 'x', loiDan: 'y'.repeat(601) }, 'loiDan'], [{ loai: 'anh', ten: 'x', tenQua: 'y'.repeat(61) }, 'tenQua'], [{ loai: 'anh', ten: 'x', tenQua: ' ' }, 'tenQua'],
    [{ loai: 'phieu', ten: 'x', moLuc: '31/12/2026' }, 'moLuc'], [{ loai: 'phieu', ten: 'x', moLuc: '2026-02-30T10:00' }, 'moLuc'],
    [{ loai: 'phieu', ten: 'x', moLuc: at(3600e3), dongLuc: at(60e3) }, 'dongLuc'], [{ loai: 'phieu', ten: 'x', moLuc: at(3600e3), dongLuc: at(3600e3) }, 'dongLuc'],
    [{ loai: 'anh', ten: 'x', gioiHan: 'hang-tuan' }, 'gioiHan'], [{ loai: 'phieu', ten: 'x', code: 'y'.repeat(65) }, 'code'], [{ loai: 'anh', ten: 'x', code: 'a\nb' }, 'code'], [{ loai: 'phieu', ten: 'x', gioiHan: '' }, 'gioiHan'], [{ loai: 'phieu', ten: 'x', gioiHan: 1 }, 'gioiHan'], [{ loai: 'anh', ten: 'x', gioiHan: null }, 'gioiHan'],
    [{ loai: 'phieu', ten: 'x', thuTu: 0 }, 'thuTu'], [{ loai: 'phieu', ten: 'x', thuTu: 1.5 }, 'thuTu'], [{ loai: 'phieu', ten: 'x', thuTu: 1000 }, 'thuTu'], [{ loai: 'phieu', ten: 'x', thuTu: 'abc' }, 'thuTu'],
    [{ loai: 'phieu', ten: 'x', bat: 'yes' }, 'bat'], [{ loai: 'phieu', ten: 'x\u200by' }, 'ten'],
  ];
  const countBefore = (await events()).length;
  for (const [body, field] of bad) { r = await apost(QL, '/su-kien', body); expect(r, 400, JSON.stringify(body).slice(0, 80)); assert.equal(json(r).field, field, JSON.stringify(body).slice(0, 80)); }
  assert.equal((await events()).length, countBefore, 'a refused event is not added');
  expect(await eventPost(ev2.id, { moLuc: at(3600e3), dongLuc: at(60e3) }), 400, 'update: close before open');
  expect(await eventPost('khong-co', { ten: 'x' }), 404, 'update: unknown id');
  assert.equal(ev2.code, '', 'a new event has no code');
  expect(await eventPost(ev2.id, { code: 'y'.repeat(65) }), 400, 'update: code too long');
  r = await eventPost(ev2.id, { code: ` Q-${TAG} ` }); expect(r, 200, 'update: code'); assert.equal(json(r).item.code, `Q-${TAG}`);
  r = await eventPost(ev2.id, { code: '' }); expect(r, 200, 'update: code removed'); assert.equal(json(r).item.code, '');
  expect(await eventPost(ev2.id, { gioiHan: 'mai-mai' }), 400, 'update: unknown limit');
  r = await eventPost(ev2.id, { gioiHan: 'mot-lan' }); expect(r, 200, 'update: once only'); assert.equal(json(r).item.gioiHan, 'mot-lan');
  r = await eventPost(ev2.id, { gioiHan: 'moi-ngay' }); expect(r, 200, 'update: daily again'); assert.equal(json(r).item.gioiHan, 'moi-ngay');
  assert.equal(json(await eventPost(ev2.id, { thuTu: '4' })).item.thuTu, 4, 'thuTu may come as digits');
  ok('add / rename: id from the name (no marks, đ → d), numbered when taken, never changes, kind never changes, new event starts off; every field is checked (name, guide, gift, times, order of times, keywords, order number, switch)');

  // ---------- who manages events ----------
  expect(await apost(DUYET, '/su-kien', { loai: 'phieu', ten: 'Nope' }), 403, 'a reviewer cannot add');
  expect(await eventPost(ev2.id, { bat: true }, DUYET), 403, 'a reviewer cannot switch');
  expect(await apost('thu-bientap', '/su-kien/x', {}), 403, 'a news editor has nothing here');
  expect(await aget('thu-bientap', '/su-kien'), 403, 'a news editor cannot read the list');
  expect(await aget(null, '/su-kien'), 401, 'signed out');
  r = await aget(DUYET, '/su-kien');
  expect(r, 200, 'a reviewer reads the list'); assert.ok(!text(r).includes('chuKhoa'));
  assert.ok(json(r).items.every((e) => typeof e.trangThai === 'string' && e.dem && typeof e.dem.cho === 'number'));
  assert.ok(json(await aget(QL, '/su-kien')).items.every((e) => ['moi-ngay', 'mot-lan'].includes(e.gioiHan)), 'every event shows its limit');
  assert.deepEqual(json(r).loai.map((k) => k.id), ['phieu', 'anh']);
  ok('rights: a manager adds and changes events, a reviewer only reads the list, a news editor and a visitor get nothing');

  // ---------- an event that is on but not open yet ----------
  expect(await eventPost(ev2.id, { bat: true, moLuc: at(2 * 86400e3 + 5 * 3600e3), dongLuc: at(9 * 86400e3) }), 200, 'on, opens in two days');
  const soon = (await mine(null)).find((e) => e.id === ev2.id);
  assert.ok(soon, 'listed for a visitor'); assert.equal(soon.trangThai, 'sap-mo'); assert.equal(soon.open, false); assert.equal(soon.reason, 'chua-mo');
  assert.match(soon.moLuc, ISO); assert.match(soon.dongLuc, ISO); assert.equal(soon.loiDan, 'Xin quà Tết');
  assert.ok(!('lichSu' in soon), 'a visitor has no history');
  assert.equal((await mine('p2')).find((e) => e.id === ev2.id).coTheGui, false);
  r = await sendTicket('p2', { suKien: ev2.id });
  expect(r, 403, 'not open'); assert.match(json(r).error, /chưa mở, mở lúc \d\d:\d\d ngày \d\d\/\d\d\/\d{4}/);
  expect(await eventPost(ev2.id, { moLuc: '', dongLuc: at(-3600e3) }), 200, 'closed an hour ago');
  assert.equal((await mine('p2')).some((e) => e.id === ev2.id), false, 'a closed event is hidden from a player without tickets');
  assert.equal((await mine(null)).some((e) => e.id === ev2.id), false, 'and from a visitor');
  r = await sendTicket('p2', { suKien: ev2.id });
  expect(r, 403, 'closed'); assert.match(json(r).error, /đã đóng/);
  ok('on but not open: listed to everyone as sap-mo with ISO +07:00 times, form refused with "mở lúc …"; closed: hidden from everyone, refused with the reason');

  // ---------- a second ticket event: its own one-a-day ----------
  expect(await eventPost(ev2.id, { moLuc: at(-3600e3), dongLuc: at(86400e3) }), 200, 'open now');
  const two = (await mine('p1')).filter((e) => e.loai === 'phieu').map((e) => e.id);
  assert.deepEqual(two.slice(0, 2), ['phieu-be-ngoan', ev2.id], 'two tabs in the order of thuTu');
  const s1 = (await mine('p1')).find((e) => e.id === ev2.id);
  assert.equal(s1.trangThai, 'dang-mo'); assert.equal(s1.coTheGui, true); assert.equal(s1.homNay, null);
  r = await sendTicket('p1', { suKien: ev2.id });
  expect(r, 201, 'p1 already sent today to Phiếu Bé Ngoan, may send to the other event'); const t2 = json(r).item;
  expect(await sendTicket('p1', { suKien: ev2.id }), 409, 'one a day in this event too');
  assert.equal(json(await pget('p1', '/api/phieu/toi')).homNay.id, t1.id, '/toi stays on Phiếu Bé Ngoan');
  assert.equal(json(await pget('p1', '/api/phieu/toi')).lichSu.length, 1);
  const q1 = (await mine('p1')).find((e) => e.id === ev2.id);
  assert.equal(q1.homNay.id, t2.id); assert.equal(q1.lichSu.length, 1); assert.equal(q1.coTheGui, false);
  list = json(await aget(QL, `/phieu-be-ngoan?ngay=tat-ca&su-kien=${ev2.id}`));
  assert.deepEqual(list.items.map((t) => t.id), [t2.id]); assert.equal(list.items[0].suKien, ev2.id);
  assert.ok(!json(await aget(QL, '/phieu-be-ngoan?ngay=tat-ca')).items.some((t) => t.id === t2.id), 'the default list is Phiếu Bé Ngoan only');
  expect(await aget(QL, '/phieu-be-ngoan?su-kien=nope'), 404, 'unknown event in the list');
  expect(await aget(QL, '/phieu-be-ngoan?su-kien=qua-chia-se'), 400, 'a picture event is not a ticket list');
  r = await aget(QL, `/phieu-be-ngoan/csv?ngay=tat-ca&su-kien=${ev2.id}`);
  expect(r, 200, 'csv of the event'); assert.ok(r.headers['content-disposition'].includes(`filename="${ev2.id}-`)); assert.ok(text(r).includes(emailOf('p1')) && !text(r).includes(emailOf('p2')));
  assert.equal((json(await aget(QL, '/su-kien')).items.find((e) => e.id === ev2.id)).dem.cho, 1);
  expect(await apost(DUYET, `/phieu-be-ngoan/${t2.id}`, { st: 'tu', phanHoi: 'Thử' }), 200, 'review in the second event');
  r = await apost(DUYET, `/phieu-be-ngoan/${t2.id}`, { st: 'tra', phanHoi: 'x', truoc: 'cho' });
  expect(r, 409, 'a ticket card that is out of date'); assert.match(json(r).error, /người khác xử lý/);
  expect(await apost(DUYET, `/phieu-be-ngoan/${t2.id}`, { st: 'tra', phanHoi: 'x', truoc: 'zz' }), 400, 'unknown previous state');
  expect(await apost(DUYET, `/phieu-be-ngoan/${t2.id}`, { st: 'tra', phanHoi: 'Đã gửi', truoc: 'tu' }), 200, 'the right previous state');
  // once-per-event ticket event: the server's coTheGui is what the page follows
  expect(await eventPost(ev2.id, { gioiHan: 'mot-lan' }), 200, 'ev2 once only');
  assert.equal((await mine('p1')).find((e) => e.id === ev2.id).gioiHan, 'mot-lan');
  assert.equal((await mine('p1')).find((e) => e.id === ev2.id).coTheGui, false);
  assert.equal((await mine('p2')).find((e) => e.id === ev2.id).coTheGui, true);
  r = await sendTicket('p1', { suKien: ev2.id }); expect(r, 409, 'once only'); assert.match(json(r).error, /đã gửi phiếu cho sự kiện này/);
  expect(await eventPost(ev2.id, { gioiHan: 'moi-ngay' }), 200, 'ev2 daily again');
  // ---------- the last 3 hours, closed events in the history, the code only on his own given ticket ----------
  expect(await eventPost(ev2.id, { dongLuc: at(2 * 3600e3 + 30 * 60e3), code: `Q-${TAG}` }), 200, 'closes in 2.5 hours, no opening time needed');
  const last3 = (await mine('p3')).find((e) => e.id === ev2.id);
  assert.ok(last3 && last3.trangThai === 'dang-mo' && last3.open === true, 'still open inside the last 3 hours');
  const leftMs = Date.parse(last3.dongLuc) - Date.parse(json(await pget('p3', '/api/phieu/su-kien')).bayGio);
  assert.ok(leftMs > 2 * 3600e3 && leftMs < 3 * 3600e3, 'dongLuc is the data the banner counts down to');
  assert.equal((await mine(null)).find((e) => e.id === ev2.id).dongLuc, last3.dongLuc, 'a visitor gets it too (the sign-in list)');
  r = await sendTicket('p3', { suKien: ev2.id }); expect(r, 201, 'p3 sends inside the last 3 hours'); const t3 = json(r).item;
  expect(await apost(DUYET, `/phieu-be-ngoan/${t3.id}`, { st: 'tra', phanHoi: 'Đã gửi' }), 200, 'given');
  expect(await eventPost(ev2.id, { dongLuc: at(-60e3) }), 200, 'closed a minute ago');
  assert.equal((await mine('p3')).some((e) => e.id === ev2.id), false, 'closed: not listed even though p3 has a ticket');
  const hist3 = json(await pget('p3', '/api/phieu/su-kien')).lichSuDaDong;
  assert.equal(hist3.length, 1); assert.deepEqual(hist3[0].suKien, { id: ev2.id, ten: `KT ${TAG} Quà Tết`, loai: 'phieu' });
  assert.equal(hist3[0].items.length, 1); assert.equal(hist3[0].items[0].id, t3.id); assert.equal(hist3[0].items[0].code, `Q-${TAG}`, 'the code on his own given ticket is shown');
  assert.ok(!text(await pget('p2', '/api/phieu/su-kien')).includes(`Q-${TAG}`) && !text(await pget('p1', '/api/phieu/su-kien')).includes(t3.id), 'nobody else sees his ticket or code');
  assert.ok(!JSON.stringify(json(await pget('p3', '/api/phieu/su-kien')).suKien).includes(`Q-${TAG}`), 'the code is never in the public event');
  expect(await sendTicket('p3', { suKien: ev2.id }), 403, 'closed: still refused');
  expect(await eventPost(ev2.id, { dongLuc: at(86400e3), code: '' }), 200, 'open again');
  assert.equal((await mine('p3')).some((e) => e.id === ev2.id), true); assert.deepEqual(json(await pget('p3', '/api/phieu/su-kien')).lichSuDaDong, []);
  ok('last 3 hours: still dang-mo with dongLuc (no opening time needed); closed event hidden even with tickets, its items in lichSuDaDong (code only on his own given ticket), sending still 403');

  ok('second ticket event: its own tab and one-a-day, /toi stays on Phiếu Bé Ngoan, lists / CSV (named after the event) split by ?su-kien=, counts per event');

  // ---------- a picture event chosen with ?su-kien= ----------
  r = await apost(QL, '/su-kien', { loai: 'anh', ten: `KT ${TAG} Ảnh`, tenQua: 'Quà thử', bat: true, thuTu: 5, chuKhoa: ['bo-qua'] });
  expect(r, 201, 'add a picture event'); const ev3 = json(r).item; created.push(ev3.id);
  assert.ok(!('chuKhoa' in ev3), 'a leftover keywords field is ignored, never stored'); assert.equal(ev3.bat, true); assert.equal(ev3.gioiHan, 'moi-ngay');
  if (shareBefore.bat) expect(await eventPost('qua-chia-se', { bat: false }), 200, 'Quà chia sẻ off for the default test');
  try {
    r = await sendPicture('s1', `KT ${TAG} S1`);
    expect(r, 201, 'no su-kien → the first switched-on picture event'); const p1pic = json(r).item;
    let l = json(await aget(QL, `/qua-chia-se?su-kien=${ev3.id}&st=all`));
    assert.ok(l.items.some((t) => t.id === p1pic.id), 'it went to the new event'); assert.equal(l.suKien.id, ev3.id);
    assert.ok(!json(await aget(QL, '/qua-chia-se?su-kien=qua-chia-se&st=all')).items.some((t) => t.id === p1pic.id), 'and not to Quà chia sẻ');
    r = await sendPicture('s1', `KT ${TAG} S1b`, `su-kien=${ev3.id}`);
    expect(r, 409, 'one per Gmail in the event');
    r = await sendPicture('s2', `KT ${TAG} S1`, `su-kien=${ev3.id}`);
    expect(r, 409, 'one per character in the event'); assert.equal(json(r).field, 'acc');
    r = await sendPicture('s1', `KT ${TAG} S1`, 'su-kien=qua-chia-se');
    expect(r, 403, 'Quà chia sẻ is off'); assert.match(json(r).error, /chưa bật/);
    expect(await eventPost('qua-chia-se', { bat: true }), 200, 'switch Quà chia sẻ on');
    r = await sendPicture('s1', `KT ${TAG} S1`, 'su-kien=qua-chia-se');
    expect(r, 201, 'the same Gmail and the same character may send to the other event'); const p1other = json(r).item;
    expect(await sendPicture('s1', `KT ${TAG} S1x`, 'su-kien=qua-chia-se'), 409, 'but once in it');
    assert.equal((await mine('s1')).filter((e) => e.loai === 'anh').every((e) => e.phieu && e.lichSu.length === 1 && e.coTheGui === false), true);
    expect(await sendPicture('s1', 'KT x', 'su-kien=nope'), 404, 'unknown event');
    expect(await sendPicture('s1', 'KT x', `su-kien=${ev2.id}`), 400, 'a ticket event takes no picture');
    expect(await sendPicture('s1', 'KT x', 'su-kien=BAD%20ID'), 404, 'bad id');
    const info = json(await pget('s1', `/api/phieu/chia-se?su-kien=${ev3.id}`));
    assert.equal(info.phieu.id, p1pic.id); assert.ok(!('chuKhoa' in info.caiDat)); assert.equal(info.caiDat.gioiHan, 'moi-ngay');
    // per-event review: list, bulk approval and CSV see one event only
    l = json(await aget(QL, '/qua-chia-se?st=all'));
    assert.equal(l.suKien.id, 'qua-chia-se', 'the default list is the first switched-on event (Quà chia sẻ again, lower order number)');
    assert.ok(l.items.some((t) => t.id === p1other.id) && !l.items.some((t) => t.id === p1pic.id));
    expect(await apost(DUYET, '/qua-chia-se/duyet-nhom', { suKien: ev3.id }), 400, 'bulk needs ids');
    r = await apost(DUYET, '/qua-chia-se/duyet-nhom', { suKien: ev3.id, ids: [p1other.id] });
    expect(r, 200, 'bulk in one event');
    assert.deepEqual(json(r).ids, [], 'the bulk approval never leaves its event');
    expect(await apost(QL, `/qua-chia-se/${p1pic.id}`, { st: 'dat' }), 200, 'accept');
    expect(await eventPost(ev3.id, { code: `P-${TAG}` }), 200, 'code on the picture event');
    // a closed picture event: hidden, his pictures in lichSuDaDong (no code on a picture accepted before the code existed)
    expect(await eventPost(ev3.id, { dongLuc: at(-60e3) }), 200, 'picture event closed');
    assert.equal((await mine('s1')).some((e) => e.id === ev3.id), false, 'closed picture event not listed');
    const gp = json(await pget('s1', '/api/phieu/su-kien')).lichSuDaDong.find((g) => g.suKien.id === ev3.id);
    assert.ok(gp && gp.suKien.loai === 'anh' && gp.items.length === 1 && gp.items[0].id === p1pic.id && gp.items[0].st === 'dat', 'his picture is in lichSuDaDong');
    assert.ok(!('email' in gp.items[0]) && !('code' in gp.items[0]));
    expect(await eventPost(ev3.id, { dongLuc: '', code: '' }), 200, 'picture event open again');
    r = await aget(QL, `/qua-chia-se/csv?su-kien=${ev3.id}`);
    expect(r, 200, 'csv'); assert.ok(r.headers['content-disposition'].includes(`filename="${ev3.id}-`));
    assert.ok(text(r).includes(emailOf('s1')) && text(r).includes('Quà thử') && !text(r).includes('Gói quà chia sẻ'), 'the gift name is the event’s');
    expect(await aget(QL, '/qua-chia-se?su-kien=nope'), 404, 'unknown event in the review list');
    expect(await aget(QL, `/qua-chia-se?su-kien=${ev2.id}`), 400, 'a ticket event in the picture list');
    // Claude
    let rpcId = 0;
    const rpc = (method, params) => request({ method: 'POST', path: '/mcp', headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_MCP_CODE}` }, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
    const mcp = async (name, args) => { const x = await rpc('tools/call', { name, arguments: args }); expect(x, 200, `mcp ${name}`); return json(x).result; };
    const say = (res) => res.content.map((c) => c.text).join('\n');
    const tools = json(await rpc('tools/list')).result.tools;
    assert.ok(tools.some((t) => t.name === 'ds_su_kien'));
    assert.deepEqual(tools.map((t) => t.name).filter((x) => /su_kien|bat_|tat_su/.test(x)), ['ds_su_kien'], 'no tool switches or changes an event');
    for (const name of ['xem_phieu', 'xem_qua_chia_se']) assert.ok(tools.find((t) => t.name === name).inputSchema.properties.su_kien, `${name} takes su_kien`);
    const ds = await mcp('ds_su_kien', {});
    assert.ok(!ds.isError); assert.ok(say(ds).includes('phieu-be-ngoan') && say(ds).includes(ev2.id) && say(ds).includes(ev3.id));
    assert.ok(ds.structuredContent.items.every((e) => !('chuKhoa' in e) && !('email' in e) && ['moi-ngay', 'mot-lan'].includes(e.gioiHan)));
    const only2 = await mcp('xem_phieu', { su_kien: ev2.id, ngay: 'tat-ca', trang_thai: 'tat-ca' });
    assert.match(say(only2), new RegExp(`Sự kiện: ${ev2.id}`)); assert.ok(say(only2).includes(`KT ${TAG} p1`) && !say(only2).includes(t1.id), 'only that event');
    const dflt = await mcp('xem_phieu', { ngay: 'tat-ca', trang_thai: 'tat-ca' });
    assert.match(say(dflt), /Sự kiện: phieu-be-ngoan/); assert.ok(say(dflt).includes(t1.id) && !say(dflt).includes(t2.id));
    assert.equal((await mcp('xem_phieu', { su_kien: 'nope' })).isError, true);
    assert.equal((await mcp('xem_phieu', { su_kien: 'qua-chia-se' })).isError, true, 'a picture event is not a ticket list');
    assert.match(say(await mcp('xem_qua_chia_se', { su_kien: ev3.id, trang_thai: 'tat-ca' })), new RegExp(`Sự kiện: ${ev3.id}`));
    assert.equal((await mcp('xem_qua_chia_se', { su_kien: ev2.id })).isError, true);
    expect(await apost(QL, `/qua-chia-se/${p1other.id}`, { st: 'khong', phanHoi: 'kiểm thử' }), 200, 'tidy');
    expect(await apost(QL, `/qua-chia-se/${p1pic.id}`, { st: 'khong', phanHoi: 'kiểm thử' }), 200, 'tidy');
  } finally {
    await eventPost('qua-chia-se', { bat: shareBefore.bat });
    await eventPost(ev3.id, { bat: false });
  }
  ok('picture event: default = first switched-on one, ?su-kien= picks another, 1/Gmail and 1/character per event, 403 when off, 404 / 400 for a bad event, review list / bulk approval / CSV are per event');
  ok('Claude: ds_su_kien (no keywords), su_kien on xem_phieu and xem_qua_chia_se with the right defaults, bad events refused, no tool switches an event');

  // ---------- record of work ----------
  await eventPost(ev2.id, { bat: false });
  await new Promise((s) => setTimeout(s, 300));
  const lines = readFileSync(AUDIT, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.luc >= STARTED);
  const viecs = new Set(lines.map((l) => l.viec));
  for (const v of ['su-kien-them', 'su-kien-sua', 'su-kien-bat', 'su-kien-tat']) assert.ok(viecs.has(v), `record has ${v}`);
  assert.ok(lines.some((l) => l.viec === 'su-kien-them' && l.ai === QL && l.phan === 'phieu-be-ngoan' && l.doiTuong.includes(ev2.id)));
  assert.ok(!JSON.stringify(lines).includes(`sk-${TAG}`), 'no email address of the test players in the record');
  ok('record: add, change, switch on and off each have their line');
} finally {
  // the test events stay (events are never deleted) but off; Phiếu Bé Ngoan is put back as found
  try {
    for (const id of created) await eventPost(id, { bat: false });
    if (ticketEventBefore) await eventPost('phieu-be-ngoan', { bat: ticketEventBefore.bat });
  } catch (e) { console.error('cleanup:', e.message); }
}
console.log(`\n${n} checks passed`);
