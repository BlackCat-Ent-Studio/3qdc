// check-qua-chia-se.mjs — "Quà chia sẻ": players send one picture for a gift, reviewers judge it in /quan-tri. Covers sending (formats, size,
// session, Origin, event off / not open / closed), the one-per-Gmail and one-per-character rules and their release by "Không đạt", blocked
// Gmail, who can see the pictures (and that no public address can), no email for "duyệt phiếu" accounts, the CSV, the bulk approval of
// ticked pictures (ids required), a stale review click (409), one upload at a time per Gmail with the idle cut (takes ~30 s), approving a blocked Gmail, Claude's tools and the record of work. The day-by-day limit (gioiHan) is in check-qua-chia-se-ngay.mjs.
//   NEWS_INSECURE_COOKIE=1 DATA_ROOT=/srv/_nhap-x-data node verify/quan-tri/check-qua-chia-se.mjs --port 13399     (run from the project folder)
// Needs the DRAFT server (PHIEU_DEV_LOGIN=1, PHIEU_EXTRA_HOSTS=localhost:<port>) with the test accounts of make-test-accounts.mjs, and write access
// to DATA_ROOT (it looks at the pictures kept there). Run it as the user that owns the data.
// It leaves its own pictures behind as "Không đạt" (names start with "KT"); settings and blocklist are put back.
// Each run signs in about 25 players: the draft's per-address limit (120 attempts / 10 min) is dodged by a made-up X-Forwarded-For
// (the draft trusts it from 127.0.0.1 like Caddy's), so runs can follow each other.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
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
const FWD = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
const TAG = Date.now().toString(36);
const STARTED = new Date(Date.now() + 7 * 3600e3).toISOString();
let n = 0;
const ok = (name) => { n++; console.log(`ok   ${name}`); };

// ---------- HTTP ----------
function request({ host = HOST_ADMIN, method = 'GET', path, headers = {}, body, chunked = false }) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { Host: host, 'X-Forwarded-For': FWD, ...headers };
    if (data && !chunked) h['Content-Length'] = data.length;
    if (chunked) h['Transfer-Encoding'] = 'chunked';
    let got = null;
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { got = { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }; resolve(got); });
      res.on('error', () => got && resolve(got));
    });
    r.setTimeout(30000, () => r.destroy(new Error(`timeout ${method} ${path}`)));
    // a refused oversize upload may close the connection while the body is still going out: the answer already read is what counts
    r.on('error', (e) => (got ? resolve(got) : reject(e)));
    if (data && chunked) { for (let i = 0; i < data.length; i += 1 << 20) r.write(data.subarray(i, i + (1 << 20))); r.end(); } else r.end(data);
  });
}
const text = (r) => r.body.toString('utf8');
const json = (r) => JSON.parse(text(r));
const expect = (r, status, what) => assert.equal(r.status, status, `${what}: ${r.status} ${text(r).slice(0, 200)}`);
const cookieOf = (r) => r.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');

// admin accounts
const API = '/quan-tri/api';
const GP = `${API}/g/3qdc/qua-chia-se`;
const admins = {};
async function adminLogin(u) {
  const r = await request({ method: 'POST', path: `${API}/dang-nhap`, headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json' }, body: { username: u, password: TEST_PASSWORD } });
  expect(r, 200, `sign in ${u}`);
  admins[u] = cookieOf(r);
}
const aget = (who, sub) => request({ path: GP + sub, headers: who ? { Cookie: admins[who] } : {} });
const apost = (who, sub, body = {}) => request({ method: 'POST', path: GP + sub, headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', ...(who ? { Cookie: admins[who] } : {}) }, body });
const QL = 'thu-quanly', DUYET = 'thu-duyetphieu';

// players
const emailOf = (k) => `kt-${TAG}-${k}@example.com`;
const players = {};
async function player(k) {
  if (players[k]) return players[k];
  const r = await request({ host: HOST_PLAYER, method: 'POST', path: '/api/phieu/dang-nhap-thu', headers: { Origin: `http://${HOST_PLAYER}`, 'Content-Type': 'application/json' }, body: { email: emailOf(k) } });
  expect(r, 200, `player sign in ${k}`);
  return (players[k] = cookieOf(r));
}
const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const picture = (kind = 'png', extra = 64) => {
  const pad = Buffer.alloc(extra, Math.floor(Math.random() * 200) + 20);
  if (kind === 'jpg') return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), pad]);
  if (kind === 'webp') return Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBPVP8 '), pad]);
  return Buffer.concat([PNG_HEAD, pad]);
};
const MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
async function send(k, acc, { server = 'S1', kind = 'png', body = picture(kind), type = MIME[kind], origin = `http://${HOST_PLAYER}`, anon = false, chunked = false, query } = {}) {
  const qs = query ?? `acc=${encodeURIComponent(acc)}&server=${server}`;
  return request({ host: HOST_PLAYER, method: 'POST', path: `/api/phieu/chia-se?${qs}`, chunked, body, headers: { ...(origin ? { Origin: origin } : {}), 'Content-Type': type, ...(anon ? {} : { Cookie: await player(k) }) } });
}
const info = async (k) => json(await request({ host: HOST_PLAYER, path: '/api/phieu/chia-se', headers: k ? { Cookie: await player(k) } : {} }));

const send201 = async (k, acc, opts) => { const r = await send(k, acc, opts); expect(r, 201, `send ${k} ${acc}`); return json(r).item; };
const now = () => new Date(Date.now() + 7 * 3600e3);
const at = (offsetMs) => new Date(now().getTime() + offsetMs).toISOString().slice(0, 16);
// the event's settings live in the register of events: /su-kien (the id of the first version's one event)
const EV = `${API}/g/3qdc/su-kien`;
const eget = (who) => request({ path: EV, headers: who ? { Cookie: admins[who] } : {} });
const epost = (who, sub, body = {}) => request({ method: 'POST', path: EV + sub, headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', ...(who ? { Cookie: admins[who] } : {}) }, body });
const settingsPut = async (patch) => { const r = await epost(QL, '/qua-chia-se', patch); return r.status === 200 ? { ...r, body: Buffer.from(JSON.stringify({ caiDat: json(r).item })) } : r; };

let before; // the event settings as found
try {
  for (const u of [QL, DUYET, 'thu-bientap', 'thu-chu']) await adminLogin(u);
  before = json(await eget(QL)).items.find((e) => e.id === 'qua-chia-se');

  // ---------- the event: off, not open, closed, open ----------
  assert.deepEqual(Object.keys((await info()).caiDat).sort(), ['bat', 'dangMo', 'dongLuc', 'gioiHan', 'loiDan', 'moLuc', 'tenQua', 'trangThai'], 'the public event settings carry no scan or keyword fields');
  assert.equal((await info()).dangNhap, false);
  expect(await settingsPut({ bat: false }), 200, 'switch off');
  let r = await send('a1', `KT ${TAG} Alpha`);
  expect(r, 403, 'off'); assert.match(json(r).error, /chưa bật/);
  expect(await settingsPut({ bat: true, moLuc: at(86400e3), dongLuc: '' }), 200, 'opens tomorrow');
  r = await send('a1', `KT ${TAG} Alpha`);
  expect(r, 403, 'not open'); assert.match(json(r).error, /chưa mở, mở lúc/);
  assert.equal((await info('a1')).caiDat.trangThai, 'chua-mo');
  expect(await settingsPut({ moLuc: '', dongLuc: at(-86400e3) }), 200, 'closed yesterday');
  r = await send('a1', `KT ${TAG} Alpha`);
  expect(r, 403, 'closed'); assert.match(json(r).error, /đã đóng/);
  assert.equal((await info('a1')).caiDat.trangThai, 'da-dong');
  expect(await settingsPut({ bat: true, moLuc: at(-3600e3), dongLuc: at(86400e3) }), 200, 'open now');
  assert.equal((await info()).caiDat.trangThai, 'mo');
  assert.equal(json(await settingsPut({ tenQua: 'Gói thử', loiDan: 'Dòng 1\nDòng 2' })).caiDat.tenQua, 'Gói thử');
  for (const [patch, field] of [[{ moLuc: '31/12/2026' }, 'moLuc'], [{ moLuc: '2026-02-30T10:00' }, 'moLuc'], [{ moLuc: at(3600e3), dongLuc: at(60e3) }, 'dongLuc'], [{ tenQua: '  ' }, 'tenQua'], [{ bat: 'yes' }, 'bat'], [{ gioiHan: 'hang-tuan' }, 'gioiHan'], [{ loiDan: 'x'.repeat(601) }, 'loiDan']]) {
    r = await settingsPut(patch);
    expect(r, 400, JSON.stringify(patch)); assert.equal(json(r).field, field);
  }
  expect(await epost(DUYET, '/qua-chia-se', { bat: false }), 403, 'a reviewer cannot change the settings');
  expect(await epost(DUYET, '', { loai: 'anh', ten: 'x' }), 403, 'a reviewer cannot add an event');
  r = await eget(DUYET);
  expect(r, 200, 'a reviewer reads the list'); assert.ok(!text(r).includes('chuKhoa'));
  expect(await settingsPut({ moLuc: at(-3600e3), dongLuc: at(86400e3), tenQua: 'Gói thử' }), 200, 'back to open');
  ok('event: off / not yet open / closed refuse a picture with the reason; settings are checked (dates, order, name, limit, length); only a manager changes them');

  // ---------- sending: formats, size, session, Origin ----------
  const alpha = `KT ${TAG} Alpha`;
  const a1 = await send201('a1', alpha);
  assert.equal(a1.st, 'cho'); assert.ok(!('email' in a1) && !('anh' in a1), 'the player gets no email or file name back');
  assert.ok(existsSync(join(DIR, 'chia-se-anh', `${a1.id}.png`)), 'the picture is kept in chia-se-anh as <id>.png');
  const a2 = await send201('a2', `KT ${TAG} Beta`, { kind: 'jpg' });
  const a3 = await send201('a3', `KT ${TAG} Gamma`, { kind: 'webp' });
  assert.ok(existsSync(join(DIR, 'chia-se-anh', `${a2.id}.jpg`)) && existsSync(join(DIR, 'chia-se-anh', `${a3.id}.webp`)));
  const edge = await send201('edge', `KT ${TAG} Edge`, { body: Buffer.concat([PNG_HEAD, Buffer.alloc(5 * 1024 * 1024 - 8, 7)]) });
  assert.equal(statSync(join(DIR, 'chia-se-anh', `${edge.id}.png`)).size, 5 * 1024 * 1024, 'exactly 5 MB is accepted');
  const refuse = async (what, status, re, k, acc, opts) => { const x = await send(k, acc, opts); expect(x, status, what); if (re) assert.match(json(x).error, re, what); return x; };
  const BAD = `KT ${TAG} Bad`;
  await refuse('text is not a picture type', 415, /JPG, PNG hoặc WEBP/, 'bad', BAD, { body: Buffer.from('hello'), type: 'text/plain' });
  await refuse('html renamed png', 415, /không phải ảnh PNG thật/, 'bad', BAD, { body: Buffer.from('<html><script>alert(1)</script></html>'), type: 'image/png' });
  await refuse('svg as png', 415, /không phải ảnh/, 'bad', BAD, { body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/png' });
  await refuse('jpeg bytes declared png', 415, /không phải ảnh PNG/, 'bad', BAD, { body: picture('jpg'), type: 'image/png' });
  await refuse('empty', 400, /rỗng/, 'bad', BAD, { body: Buffer.alloc(0) });
  const big = Buffer.concat([PNG_HEAD, Buffer.alloc(5 * 1024 * 1024, 1)]);
  await refuse('over 5 MB (declared)', 413, /5 MB/, 'bad', BAD, { body: big });
  r = await refuse('over 5 MB (streamed, no length)', 413, /5 MB/, 'bad', BAD, { body: big, chunked: true });
  assert.equal(r.headers.connection, 'close', 'the streamed 413 closes the connection');
  await refuse('no Origin', 403, /không đến từ trang/, 'bad', BAD, { origin: '' });
  await refuse('foreign Origin', 403, null, 'bad', BAD, { origin: 'https://evil.example' });
  await refuse('no session', 401, /Đăng nhập lại/, 'bad', BAD, { anon: true });
  r = await refuse('no character name', 400, /tên nhân vật/i, 'bad', '', { query: 'server=S1' }); assert.equal(json(r).field, 'acc');
  r = await refuse('hidden characters in the name', 400, null, 'bad', 'a​b'); assert.equal(json(r).field, 'acc');
  r = await refuse('name too long', 400, null, 'bad', 'x'.repeat(40)); assert.equal(json(r).field, 'acc');
  r = await refuse('unknown server', 400, /Chọn server/, 'bad', BAD, { server: 'S9' }); assert.equal(json(r).field, 'server');
  assert.deepEqual((await info('bad')).lichSu, [], 'nothing was kept for the refused sends');
  assert.ok(!readdirSync(join(DIR, 'chia-se-anh')).some((f) => f.endsWith('.part')), 'a refused picture leaves no half-written file behind');
  ok('sending: JPG / PNG / WEBP and exactly 5 MB accepted; text, HTML or SVG renamed .png, JPEG as PNG, empty, over 5 MB (declared and streamed), no Origin, foreign Origin, no session, bad name, bad server all refused with a Vietnamese reason');

  // ---------- one per Gmail, one per character ----------
  r = await send('a1', `KT ${TAG} Other`);
  expect(r, 409, 'same Gmail'); assert.match(json(r).error, /Gmail này đã gửi/); assert.equal(json(r).item.id, a1.id);
  r = await send('b1', alpha);
  expect(r, 409, 'same character and server, another Gmail'); assert.equal(json(r).field, 'acc');
  expect(await send('b1', `KT  ${TAG}   ALPHA`), 409, 'capitals and spaces do not make another character');
  const b1 = await send201('b1', alpha, { server: 'S2' });
  assert.equal(b1.server, 'S2', 'the same name on another server is another character');
  assert.equal((await info('a1')).coTheGui, false);
  // the daily limit as the player's page gets it (days are moved in check-qua-chia-se-ngay.mjs)
  const ev = async (k) => json(await request({ host: HOST_PLAYER, path: '/api/phieu/su-kien', headers: { Cookie: await player(k) } })).suKien.find((e) => e.id === 'qua-chia-se');
  let mineEv = await ev('a1');
  assert.equal(mineEv.gioiHan, 'moi-ngay'); assert.equal(mineEv.coTheGui, false); assert.equal(mineEv.lichSu.length, 1);
  assert.deepEqual(Object.keys(mineEv.lichSu[0]).sort(), ['acc', 'id', 'luc', 'ngay', 'phanHoi', 'server', 'serverTen', 'st']);
  assert.equal(mineEv.lichSu[0].ngay, mineEv.lichSu[0].luc.slice(0, 10));
  r = await send('a1', `KT ${TAG} Other`); assert.match(json(r).error, /Hôm nay Gmail này đã gửi/);
  r = await send('b3', alpha); assert.match(json(r).error, /Hôm nay nhân vật này/); assert.equal(json(r).field, 'acc');
  expect(await settingsPut({ gioiHan: 'mot-lan' }), 200, 'once only');
  assert.equal((await ev('a1')).gioiHan, 'mot-lan'); assert.equal((await info()).caiDat.gioiHan, 'mot-lan');
  r = await send('a1', `KT ${TAG} Other`); assert.match(json(r).error, /mỗi Gmail chỉ nhận một gói quà/);
  expect(await settingsPut({ gioiHan: 'moi-ngay' }), 200, 'daily again');
  ok('rules: daily limit in the player data, the sentences of both limits; one picture per Gmail; one per character and server (case and spaces ignored); the same name on the other server is allowed');

  // ---------- Không đạt frees the place ----------
  expect(await apost(DUYET, `/${a1.id}`, { st: 'khong', phanHoi: 'x'.repeat(161) }), 400, 'reply too long');
  r = await apost(DUYET, `/${a1.id}`, { st: 'khong', phanHoi: 'Ảnh bị mờ, không thấy lời chia sẻ' });
  expect(r, 200, 'refuse'); assert.ok(!('email' in json(r).item), 'a reviewer is not given the email back');
  const me = await info('a1');
  assert.equal(me.phieu.st, 'khong'); assert.match(me.phieu.phanHoi, /bị mờ/); assert.equal(me.coTheGui, true); assert.ok(!('email' in me.phieu));
  const a1b = await send201('a1', `KT ${TAG} Other`);
  await send201('b2', alpha); // the character's place is free again
  assert.equal((await info('a1')).phieu.id, a1b.id, 'the picture holding the place is the one shown');
  assert.equal((await info('a1')).lichSu.length, 2);
  expect(await apost(DUYET, `/${a1.id}`, { st: 'cho' }), 409, 'bringing the refused picture back while the player holds the place with another one');
  expect(await apost(DUYET, `/${a1.id}`, { st: 'sai' }), 400, 'unknown state');
  expect(await apost(DUYET, '/zzzzzz99', { st: 'dat' }), 404, 'unknown picture');
  ok('Không đạt: the reply reaches the player, both the Gmail and the character are free again, the old picture cannot be put back over the new one');

  // ---------- blocked Gmail ----------
  expect(await apost(DUYET, '/chan', { email: emailOf('a4') }), 403, 'a reviewer cannot block');
  expect(await aget(DUYET, '/chan'), 403, 'a reviewer cannot read the blocklist');
  expect(await apost(QL, '/chan', { email: 'khong-phai-email' }), 400, 'not an address');
  r = await apost(QL, '/chan', { email: emailOf('a4').toUpperCase(), lyDo: 'Gửi ảnh bậy' });
  expect(r, 200, 'block'); assert.ok(json(r).items.some((b) => b.email === emailOf('a4') && b.boi === QL && b.lyDo === 'Gửi ảnh bậy'));
  expect(await apost(QL, '/chan', { email: emailOf('a4') }), 409, 'blocked twice');
  r = await send('a4', `KT ${TAG} Delta`);
  expect(r, 403, 'blocked'); assert.match(json(r).error, /không nhận quà chia sẻ/);
  assert.equal((await info('a4')).biChan, true);
  assert.equal((await info('a4')).coTheGui, false);
  // a refused picture does not bring a blocked Gmail back in
  const a5 = await send201('a5', `KT ${TAG} Echo`);
  expect(await apost(DUYET, `/${a5.id}`, { st: 'khong', phanHoi: 'Không đúng ảnh' }), 200, 'refuse a5');
  expect(await apost(QL, '/chan', { id: a5.id, lyDo: '' }), 200, 'block by picture id');
  expect(await send('a5', `KT ${TAG} Echo2`), 403, 'blocked after a refusal');
  expect(await apost(QL, '/bo-chan', { email: emailOf('a4') }), 200, 'unblock');
  expect(await apost(QL, '/bo-chan', { email: emailOf('a4') }), 404, 'unblock twice');
  await send201('a4', `KT ${TAG} Delta`);
  assert.equal((await info('a4')).biChan, false);
  expect(await apost(QL, '/bo-chan', { email: emailOf('a5') }), 200, 'unblock a5');
  await send201('a5', `KT ${TAG} Echo2`);
  ok('blocked Gmail: refused with a reason, also after its picture was refused; a reviewer cannot block or read the list; unblocking lets it send');

  // ---------- who sees the pictures ----------
  expect(await aget(null, `/anh/${a2.id}`), 401, 'signed out');
  expect(await aget('thu-bientap', `/anh/${a2.id}`), 403, 'an editor of news');
  let pic = await aget(DUYET, `/anh/${a2.id}`);
  expect(pic, 200, 'a reviewer');
  assert.equal(pic.headers['content-type'], 'image/jpeg'); assert.match(pic.headers['cache-control'], /private/); assert.match(pic.headers['cache-control'], /no-store/);
  assert.equal(pic.headers['x-content-type-options'], 'nosniff');
  assert.equal(readFileSync(join(DIR, 'chia-se-anh', `${a2.id}.jpg`)).equals(pic.body), true, 'the original picture is what is given');
  for (const bad of ['zzzzzz99', '..%2f..%2fhe-thong%2fusers', 'a%2Fb']) assert.equal((await aget(QL, `/anh/${bad}`)).status, 404, bad);
  const cookies = `${admins[QL]}; ${await player('a2')}`;
  for (const host of [HOST_PLAYER, '3qdc.wanmeivn.com', '3qdaichien.wanmeivn.com', 'phieubengoan.3qdc.wanmeivn.com', HOST_ADMIN]) {
    for (const f of [`${a2.id}.jpg`]) {
      for (const p of [`/chia-se-anh/${f}`, `/games/3qdc/phieu-be-ngoan/chia-se-anh/${f}`, `/data/games/3qdc/phieu-be-ngoan/chia-se-anh/${f}`, `/api/phieu/chia-se-anh/${f}`, `/api/phieu/anh/${a2.id}`, `/api/phieu/chia-se/anh/${a2.id}`, `/tin-tuc-anh/${f}`]) {
        const x = await request({ host, path: p, headers: { Cookie: cookies } });
        assert.ok(!/^image\//.test(String(x.headers['content-type'] || '')), `${host}${p} served an image`);
        assert.ok(!x.body.equals(readFileSync(join(DIR, 'chia-se-anh', `${a2.id}.jpg`))), `${host}${p} served the picture`);
      }
    }
  }
  ok('pictures: signed out 401, news editor 403, reviewer / manager get them (the original; private, no-store, nosniff); no public or player-host address serves one');

  // ---------- email, CSV ----------
  const formula = await send201('f1', `=KT${TAG}`);
  expect(await apost(DUYET, `/${formula.id}`, { st: 'dat', phanHoi: '' }), 200, 'accept formula-named');
  expect(await apost(QL, `/${a3.id}`, { st: 'dat' }), 200, 'accept a3');
  assert.ok(!/@|"email"/.test(text(await aget(DUYET, '?st=all'))), "a reviewer's list has no email");
  assert.ok(json(await aget(DUYET, '?st=all')).items.every((t) => t.biChan === false || t.biChan === true), 'a reviewer is told whether a Gmail is blocked');
  const qa3 = json(await aget(QL, '?st=all')).items.find((t) => t.id === a3.id);
  assert.equal(qa3.email, emailOf('a3')); assert.equal(qa3.biChan, false);
  expect(await aget(DUYET, '/csv'), 403, 'a reviewer has no CSV');
  expect(await aget('thu-bientap', '/csv'), 403, 'an editor has no CSV');
  r = await aget(QL, '/csv');
  expect(r, 200, 'csv'); assert.match(r.headers['content-type'], /text\/csv/); assert.match(r.headers['content-disposition'], /attachment; filename="qua-chia-se-\d{8}-\d{4}\.csv"/);
  const csv = text(r);
  assert.ok(csv.startsWith('\ufeffNhân vật trong game,'), 'UTF-8 with a byte-order mark');
  assert.ok(csv.includes(`"'=KT${TAG}"`), 'a name that starts like a formula is shown, never run');
  assert.ok(csv.includes(emailOf('a3')) && csv.includes('Gói thử') && csv.includes('S1 Trương Liêu'));
  assert.ok(!csv.includes(emailOf('a2')), 'by default only accepted pictures are listed');
  assert.ok(text(await aget(QL, '/csv?st=all')).includes(emailOf('a2')), 'st=all lists every picture');
  ok('email and CSV: a reviewer sees no email anywhere and has no CSV; a manager sees email and block state, CSV (BOM, formula guard, accepted only by default)');

  // ---------- the gift code of the event: written on the picture when it is accepted ----------
  const CODE = `KT-${TAG}-ABC`;
  const evOf = async (k) => (json(await request({ host: HOST_PLAYER, path: '/api/phieu/su-kien', headers: k ? { Cookie: await player(k) } : {} })).suKien || []).find((e) => e.id === 'qua-chia-se');
  const noCode = (o) => assert.ok(!JSON.stringify(o).includes('KT-' + TAG + '-'), 'the code is not in this answer');
  const applyPath = '/qua-chia-se/ap-code-hom-nay';
  for (const bad of ['x'.repeat(65), 'a\nb', 'a\u200bb', 123]) { r = await settingsPut({ code: bad }); expect(r, 400, `bad code ${JSON.stringify(bad).slice(0, 20)}`); assert.equal(json(r).field, 'code'); }
  expect(await epost(DUYET, '/qua-chia-se', { code: 'x' }), 403, 'a reviewer cannot set the code');
  r = await settingsPut({ code: `  ${CODE}  ` }); expect(r, 200, 'set the code'); assert.equal(json(r).caiDat.code, CODE, 'the code is trimmed');
  assert.ok(json(await eget(DUYET)).items.find((e) => e.id === 'qua-chia-se').code === CODE, 'the editor sees the code');
  noCode(await evOf(null)); noCode(await evOf('b2')); noCode(await info());
  // a3 was accepted before the event had a code: nothing was written on it, and the event's code is never lent to it
  const mineA3 = await evOf('a3');
  assert.equal(mineA3.code, undefined, 'the event itself carries no code');
  assert.equal(mineA3.phieu.st, 'dat'); assert.ok(!('code' in mineA3.phieu) && !('code' in mineA3.lichSu[0]), 'accepted before the code existed: no code on it');
  assert.ok(!('code' in (await info('a3')).phieu), 'also in the single-event answer');
  const waiting = await evOf('a2'); assert.equal(waiting.phieu.st, 'cho'); noCode(waiting);
  const refused = await evOf('a1'); assert.equal(refused.lichSu.find((t) => t.st === 'khong').code, undefined);
  noCode(refused.lichSu.filter((t) => t.st !== 'dat'));
  // accepted now: the code of this moment is written on the picture
  const c1 = await send201('c1', `KT ${TAG} Cee1`);
  noCode(await evOf('c1')); noCode(await info('c1'));
  expect(await apost(QL, `/${c1.id}`, { st: 'dat' }), 200, 'accept c1 with code A');
  assert.equal((await evOf('c1')).phieu.code, CODE, 'accepted: the player sees the code of that moment'); assert.equal((await evOf('c1')).lichSu[0].code, CODE);
  assert.equal((await info('c1')).phieu.code, CODE, 'also in the single-event answer');
  assert.equal(json(await aget(QL, '?st=all')).items.find((t) => t.id === c1.id).code, CODE, 'the review card shows the stored code');
  assert.equal(json(await aget(DUYET, '?st=all')).items.find((t) => t.id === c1.id).code, CODE, 'a reviewer sees it too');
  assert.ok(text(await aget(QL, '/csv?st=all')).includes(CODE), 'the CSV has the stored code');
  // the event's code changes: the earlier player keeps A, the next one gets B
  r = await settingsPut({ code: `${CODE}-2` }); expect(r, 200, 'change the code to B');
  assert.equal((await evOf('c1')).phieu.code, CODE, 'a changed event code does not reach a picture accepted earlier');
  assert.ok(!('code' in (await evOf('a3')).phieu), 'nor one accepted without a code');
  const c2 = await send201('c2', `KT ${TAG} Cee2`);
  expect(await apost(QL, `/${c2.id}`, { st: 'dat' }), 200, 'accept c2 with code B');
  assert.equal((await evOf('c2')).phieu.code, `${CODE}-2`, 'a new acceptance gets the new code');
  // back to waiting clears the code; accepting again writes the code of that moment
  expect(await apost(QL, `/${c2.id}`, { st: 'cho' }), 200, 'c2 back to waiting');
  assert.ok(!('code' in (await evOf('c2')).phieu) && json(await aget(QL, '?st=all')).items.find((t) => t.id === c2.id).code === undefined, 'waiting again: no code');
  r = await settingsPut({ code: `${CODE}-3` }); expect(r, 200, 'change the code to C');
  expect(await apost(QL, `/${c2.id}`, { st: 'dat' }), 200, 'accept c2 again');
  assert.equal((await evOf('c2')).phieu.code, `${CODE}-3`, 'accepted again: the code of the second moment');
  expect(await apost(QL, `/${c2.id}`, { st: 'khong', phanHoi: 'Ảnh khác' }), 200, 'refuse c2');
  assert.ok(!('code' in (await evOf('c2')).lichSu[0]), 'refused: no code');
  expect(await apost(QL, `/${c2.id}`, { st: 'dat' }), 200, 'accept c2 a third time');
  // today's accepted pictures take the current code on request (manager only; the answer is the count)
  expect(await epost(DUYET, `/qua-chia-se/ap-code-hom-nay`), 403, 'a reviewer cannot apply the code');
  expect(await request({ path: EV + '/qua-chia-se/ap-code-hom-nay', headers: { Cookie: admins[DUYET] } }), 403, 'nor count it');
  expect(await epost('thu-bientap', `/qua-chia-se/ap-code-hom-nay`), 403, 'an editor of news cannot');
  expect(await epost(QL, `/khong-co-su-kien/ap-code-hom-nay`), 404, 'unknown event');
  const today = (await eget(QL)) && json(await eget(QL)).bayGio.slice(0, 10);
  const acceptedToday = json(await aget(QL, '?st=dat')).items.filter((t) => String(t.xuLyLuc).slice(0, 10) === today).length;
  assert.ok(acceptedToday >= 3, 'a3, c1 and c2 were accepted today');
  r = await request({ path: EV + '/qua-chia-se/ap-code-hom-nay', headers: { Cookie: admins[QL] } });
  expect(r, 200, 'count first'); assert.equal(json(r).soLuong, acceptedToday); assert.equal((await evOf('c1')).phieu.code, CODE, 'counting changes nothing');
  r = await epost(QL, `/qua-chia-se/ap-code-hom-nay`);
  expect(r, 200, 'apply'); assert.deepEqual(Object.keys(json(r)), ['soLuong']); assert.equal(json(r).soLuong, acceptedToday);
  assert.equal((await evOf('c1')).phieu.code, `${CODE}-3`, 'applied to c1'); assert.equal((await evOf('a3')).phieu.code, `${CODE}-3`, 'and to a3, accepted today without a code');
  assert.ok(!('code' in (await evOf('a2')).phieu), 'a waiting picture gets nothing');
  const audit = JSON.stringify(json(await request({ path: `${API}/nhat-ky`, headers: { Cookie: admins['thu-chu'] } })));
  assert.ok(!audit.includes(`${CODE}-3`), 'the record of work never holds the code');
  // an event without a code: nothing to apply, and a picture accepted then carries no code
  r = await settingsPut({ code: '' }); expect(r, 200, 'no code');
  expect(await epost(QL, `/qua-chia-se/ap-code-hom-nay`), 400, 'nothing to apply when the event has no code');
  assert.equal((await evOf('c1')).phieu.code, `${CODE}-3`, 'taking the code off the event leaves the written ones');
  const c3 = await send201('c3', `KT ${TAG} Cee3`);
  expect(await apost(QL, `/${c3.id}`, { st: 'dat' }), 200, 'accept c3 with no code');
  assert.ok(!('code' in (await evOf('c3')).phieu), 'an event without a code writes none');
  ok('gift code: validated, manager-only; written on the picture when it is accepted (a changed event code does not reach earlier ones), cleared when it goes back, applied to today\'s accepted ones on request (count, 403 for a reviewer), never public');

  // ---------- bulk approval of the ticked pictures ----------
  const g = {};
  for (const k of ['g1', 'g2', 'g3', 'g4']) g[k] = (await send201(k, `KT ${TAG} ${k}`)).id;
  const listed = json(await aget(DUYET, '?st=cho'));
  assert.ok(listed.items.length >= 4 && listed.counts.st.cho >= 4);
  assert.ok(listed.items.every((t) => !('nhom' in t) && !('quet' in t) && !('trungVoi' in t)), 'no scan field on a picture');
  assert.ok(!('nhom' in listed.counts) && !('choSach' in listed), 'no group counts');
  expect(await apost('thu-bientap', '/duyet-nhom', { ids: [g.g1] }), 403, 'an editor of news cannot');
  expect(await apost(DUYET, '/duyet-nhom', {}), 400, 'no ids');
  expect(await apost(DUYET, '/duyet-nhom', { ids: [] }), 400, 'empty ids');
  expect(await apost(DUYET, '/duyet-nhom', { ids: 'abc' }), 400, 'ids not a list');
  expect(await apost(DUYET, '/duyet-nhom', { ids: ['bad id'] }), 400, 'bad ids');
  expect(await apost(DUYET, '/duyet-nhom', { ids: [5] }), 400, 'ids not text');
  expect(await apost(DUYET, '/duyet-nhom', { ids: Array.from({ length: 201 }, (_, i) => `zz${String(i).padStart(6, '0')}`) }), 400, 'more than 200 ids');
  assert.equal((await info('g2')).phieu.st, 'cho', 'nothing was approved by the refused calls');
  r = await apost(DUYET, '/duyet-nhom', { ids: [g.g1, g.g2, g.g1, 'zzzzzz99'] });
  expect(r, 200, 'bulk'); assert.deepEqual(json(r).ids, [g.g1, g.g2]); assert.equal(json(r).soLuong, 2);
  const after = json(await aget(QL, '?st=all')).items;
  const stOf = (k) => after.find((t) => t.id === g[k]).st;
  assert.equal(stOf('g1'), 'dat'); assert.equal(stOf('g2'), 'dat'); assert.equal(after.find((t) => t.id === g.g1).xuLyBoi, DUYET);
  for (const k of ['g3', 'g4']) assert.equal(stOf(k), 'cho', `${k} was not named, so it is untouched`);
  assert.deepEqual(json(await apost(DUYET, '/duyet-nhom', { ids: [g.g1, g.g3] })).ids, [g.g3], 'an already accepted picture is not counted again');
  expect(await apost(DUYET, `/${g.g4}`, { st: 'dat' }), 200, 'a reviewer judges one by hand');
  ok('bulk approval: ids are required (1 to 200, valid codes); only the named pictures that are still waiting are accepted, with counts; nothing else changes');


  let rpcId0 = 0;
  const mcp0 = async (name, args) => {
    const x = await request({ method: 'POST', path: '/mcp', headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_MCP_CODE}` }, body: { jsonrpc: '2.0', id: ++rpcId0, method: 'tools/call', params: { name, arguments: args } } });
    expect(x, 200, `mcp ${name}`); return json(x).result;
  };

  // ---------- two reviewers: the second one sees a stale card ----------
  const s1p = await send201('s1', `KT ${TAG} Stale`);
  expect(await apost(DUYET, `/${s1p.id}`, { st: 'dat', truoc: 'sai' }), 400, 'unknown previous state');
  expect(await apost(DUYET, `/${s1p.id}`, { st: 'dat', truoc: 'khong' }), 409, 'the card showed another state');
  assert.equal((await info('s1')).phieu.st, 'cho', 'a refused change leaves the picture alone');
  expect(await apost(DUYET, `/${s1p.id}`, { st: 'dat', truoc: 'cho' }), 200, 'first reviewer: Đạt');
  r = await apost(QL, `/${s1p.id}`, { st: 'khong', phanHoi: 'Muộn rồi', truoc: 'cho' });
  expect(r, 409, 'second reviewer with a stale card'); assert.match(json(r).error, /người khác xử lý/);
  const s1after = await info('s1');
  assert.equal(s1after.phieu.st, 'dat'); assert.equal(s1after.coTheGui, false, 'the place was not freed by the stale click');
  expect(await apost(QL, `/${s1p.id}`, { st: 'khong', phanHoi: 'Đổi ý', truoc: 'dat' }), 200, 'with the right previous state it goes through');
  expect(await apost(QL, `/${s1p.id}`, { st: 'cho' }), 200, 'no previous state sent: still accepted');
  ok('two reviewers: the editor sends the state its card showed, a different state now → 409 and nothing changes; the right one (or none) goes through');

  // ---------- one upload at a time per Gmail, idle upload cut ----------
  const stalled = (cookie, acc) => new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: `/api/phieu/chia-se?acc=${encodeURIComponent(acc)}&server=S1`,
      headers: { Host: HOST_PLAYER, 'X-Forwarded-For': FWD, Origin: `http://${HOST_PLAYER}`, 'Content-Type': 'image/png', 'Content-Length': 5000, Cookie: cookie } });
    const out = { closed: new Promise((res) => { q.on('close', res); }), answer: null, req: q };
    q.on('response', (res) => { out.answer = res.statusCode; res.resume(); });
    q.on('error', () => {});
    q.write(Buffer.concat([PNG_HEAD, Buffer.alloc(100, 9)]));
    setTimeout(() => resolve(out), 300); // the server has the first bytes
  });
  const slow = await stalled(await player('u1'), `KT ${TAG} Slow`);
  r = await send('u1', `KT ${TAG} Slow2`);
  expect(r, 429, 'a second upload from the same Gmail'); assert.match(json(r).error, /Đang tải một ảnh khác/);
  const other = await send201('u2', `KT ${TAG} Other upload`); assert.equal(other.st, 'cho'); // another Gmail is not held up
  const t0 = Date.now();
  await Promise.race([slow.closed, new Promise((_, rej) => setTimeout(() => rej(new Error('the stalled upload was never cut')), 45000))]);
  const waited = Date.now() - t0;
  assert.ok(waited > 20000 && waited < 40000, `the idle upload is cut after about 30 s (${waited} ms)`);
  await new Promise((s) => setTimeout(s, 700)); // the server removes the half file just after it closes the connection
  assert.ok(!readdirSync(join(DIR, 'chia-se-anh')).some((f) => f.endsWith('.part')), 'the cut upload leaves no half-written file');
  assert.equal((await info('u1')).phieu, null, 'nothing was kept');
  await send201('u1', `KT ${TAG} Slow3`); // the place in flight is free again
  ok('upload: a second one in flight from the same Gmail → 429 (others are not held up); an upload silent for 30 s is cut, the half file removed and the Gmail can send again');

  // ---------- a blocked Gmail's waiting pictures cannot be approved ----------
  const x1 = await send201('x1', `KT ${TAG} Blocked1`);
  const x2 = await send201('x2', `KT ${TAG} Free1`);
  expect(await apost(QL, '/chan', { id: x1.id, lyDo: 'Kiểm thử' }), 200, 'block x1 (its picture stays waiting)');
  assert.equal((await info('x1')).phieu.st, 'cho', 'blocking does not reject the waiting picture');
  let dl = json(await aget(DUYET, '?st=cho'));
  const dx1 = dl.items.find((t) => t.id === x1.id);
  assert.equal(dx1.biChan, true); assert.ok(!('email' in dx1), 'a reviewer sees the block but no email');
  assert.equal(dl.items.find((t) => t.id === x2.id).biChan, false);
  r = await apost(DUYET, `/${x1.id}`, { st: 'dat' });
  expect(r, 409, 'approve a blocked Gmail'); assert.match(json(r).error, /đã bị chặn/);
  r = await apost(DUYET, '/duyet-nhom', { ids: [x1.id, x2.id] });
  expect(r, 200, 'bulk with a blocked one'); assert.deepEqual(json(r).ids, [x2.id]); assert.equal(json(r).boQua, 1, 'the blocked one is counted as skipped');
  assert.equal((await info('x1')).phieu.st, 'cho');
  assert.equal((await mcp0('dat_qua_chia_se', { id: x1.id })).isError, true, 'Claude cannot approve it either');
  expect(await apost(DUYET, `/${x1.id}`, { st: 'khong', phanHoi: 'Không hợp lệ' }), 200, 'refusing it is allowed');
  expect(await apost(QL, '/bo-chan', { email: emailOf('x1') }), 200, 'unblock x1');
  ok('blocked Gmail: a reviewer sees biChan (no email), cannot approve it one by one, in bulk (counted as skipped) or through Claude; blocking leaves it waiting; refusing still works');

  // ---------- Claude's tools ----------
  let rpcId = 0;
  const rpc = (method, params) => request({ method: 'POST', path: '/mcp', headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_MCP_CODE}` }, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
  const mcp = async (name, args) => { const x = await rpc('tools/call', { name, arguments: args }); expect(x, 200, `mcp ${name}`); return json(x).result; };
  const say = (res) => res.content.map((c) => c.text).join('\n');
  const tools = json(await rpc('tools/list')).result.tools.map((t) => t.name);
  for (const t of ['xem_qua_chia_se', 'dat_qua_chia_se', 'khong_dat_qua_chia_se']) assert.ok(tools.includes(t), t);
  const seen = await mcp('xem_qua_chia_se', {});
  assert.ok(!/@|email/i.test(say(seen) + JSON.stringify(seen.structuredContent)), 'no email for a reviewer');
  assert.ok(!/máy quét|nhóm|18\+|nsfw|chuKhoa/i.test(say(seen) + JSON.stringify(seen.structuredContent)), 'no scan label in the tool answer');
  const g9 = await send201('g9', `KT ${TAG} g9`);
  assert.ok(say(await mcp('xem_qua_chia_se', {})).includes(g9.id), 'a waiting picture is listed');
  assert.equal((await mcp('khong_dat_qua_chia_se', { id: g9.id })).isError, true, 'a reason is required');
  assert.match(say(await mcp('dat_qua_chia_se', { id: g9.id })), /Đạt/);
  assert.equal((await mcp('dat_qua_chia_se', { id: g9.id })).isError, true, 'only a waiting picture is judged');
  assert.equal((await mcp('dat_qua_chia_se', { id: g.g1 })).isError, true, 'an accepted picture is not judged again');
  ok('Claude: 3 tools for a reviewer, no email, a reason needed for Không đạt, a handled picture is never overwritten');

  // ---------- record of work ----------
  await new Promise((s) => setTimeout(s, 300));
  const lines = readFileSync(AUDIT, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.luc >= STARTED);
  const viecs = new Set(lines.map((l) => l.viec));
  for (const v of ['qua-chia-se-dat', 'qua-chia-se-khong-dat', 'qua-chia-se-duyet-nhom', 'qua-chia-se-chan', 'qua-chia-se-bo-chan', 'su-kien-sua', 'su-kien-bat', 'xuat-csv-qua-chia-se']) assert.ok(viecs.has(v), `record has ${v}`);
  assert.ok(lines.some((l) => l.viec === 'qua-chia-se-dat' && l.qua === 'claude' && /Claude/.test(l.ai)));
  const rawLines = JSON.stringify(lines);
  assert.ok(!rawLines.includes(`-${TAG}-`), 'no full email address in the record');
  assert.ok(lines.some((l) => l.viec === 'qua-chia-se-chan' && /^kt\*\*\*@example\.com$/.test(l.doiTuong)), 'a blocked Gmail is written masked');
  ok('record: every write has its line (accept, refuse, bulk, block, unblock, settings, CSV, Claude), no full email address in it');
} finally {
  // put everything back: leftover pictures become "Không đạt" (frees their places), blocklist and settings as found
  try {
    if (admins[QL]) {
      const items = json(await aget(QL, '?st=all')).items;
      for (const t of items.filter((x) => x.acc.includes(TAG) && x.st !== 'khong')) await apost(QL, `/${t.id}`, { st: 'khong', phanHoi: 'kiểm thử' });
      for (const k of ['a4', 'a5', 'x1']) await apost(QL, '/bo-chan', { email: emailOf(k) });
      if (before) await settingsPut({ bat: before.bat, moLuc: before.moLuc, dongLuc: before.dongLuc, tenQua: before.tenQua, loiDan: before.loiDan, code: before.code });
    }
  } catch (e) { console.error('cleanup:', e.message); }
}
console.log(`\n${n} checks passed`);
