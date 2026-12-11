// check-qua-chia-se.mjs — "Quà chia sẻ": players send one picture for a gift, reviewers judge it in /quan-tri. Covers sending (formats, size,
// session, Origin, event off / not open / closed), the one-per-Gmail and one-per-character rules and their release by "Không đạt", blocked
// Gmail, who can see the pictures (and that no public address can), no email for "duyệt phiếu" accounts, the CSV, the scanner's groups and
// the bulk approval of the clean group, Claude's tools and the record of work.
//   NEWS_INSECURE_COOKIE=1 DATA_ROOT=/srv/_nhap-x-data node verify/quan-tri/check-qua-chia-se.mjs --port 13399     (run from the project folder)
// Needs the DRAFT server (PHIEU_DEV_LOGIN=1, PHIEU_EXTRA_HOSTS=localhost:<port>) with the test accounts of make-test-accounts.mjs, and write access
// to DATA_ROOT: the scanner's results are simulated by writing chia-se-quet/<id>.json there. Run it as the user that owns the data.
// It leaves its own pictures behind as "Không đạt" (names start with "KT"); settings, blocklist and simulated scans are put back.
// Each run signs in about 25 players: the draft's per-address limit (120 attempts / 10 min) is dodged by a made-up X-Forwarded-For
// (the draft trusts it from 127.0.0.1 like Caddy's), so runs can follow each other.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, readdirSync, statSync, chownSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_PASSWORD, TEST_MCP_CODE } from './make-test-accounts.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(opt('--port', '13399'));
if (PORT === 3399) { console.error('port 3399 is the live server: this check writes data, use the draft'); process.exit(2); }
if (process.env.NEWS_INSECURE_COOKIE !== '1' || !process.env.DATA_ROOT) { console.error('need NEWS_INSECURE_COOKIE=1 and DATA_ROOT (the draft data folder)'); process.exit(2); }
const DIR = join(process.env.DATA_ROOT, 'games', '3qdc', 'phieu-be-ngoan');
const SCANS = join(DIR, 'chia-se-quet');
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

// the scanner's result, written by hand (a folder made by a root-run check is handed to the data's owner, so the scanner can still write there)
const simulated = [];
function handOver(...paths) {
  if (process.getuid && process.getuid() === 0) { const o = statSync(DIR); for (const p of paths) chownSync(p, o.uid, o.gid); }
}
function scan(id, result) {
  mkdirSync(SCANS, { recursive: true });
  const f = join(SCANS, `${id}.json`);
  writeFileSync(f, JSON.stringify({ phash: 'x', luc: STARTED, ...result }));
  simulated.push(f);
  handOver(SCANS, f);
}
const CLEAN = { nsfw: 0.02, chuKhoa: ['chia se'], trungVoi: [], xem: 'x.xem.webp' };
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
  assert.deepEqual(Object.keys((await info()).caiDat).sort(), ['bat', 'dangMo', 'dongLuc', 'loiDan', 'moLuc', 'tenQua', 'trangThai'], 'the public event settings carry no keywords');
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
  assert.equal(json(await settingsPut({ tenQua: 'Gói thử', loiDan: 'Dòng 1\nDòng 2', chuKhoa: ['Chia Sẻ', 'chia sẻ', '3QDC', 'chia sẻ'] })).caiDat.chuKhoa.length, 2, 'keywords: repeats (any capitals) merge');
  for (const [patch, field] of [[{ moLuc: '31/12/2026' }, 'moLuc'], [{ moLuc: '2026-02-30T10:00' }, 'moLuc'], [{ moLuc: at(3600e3), dongLuc: at(60e3) }, 'dongLuc'], [{ tenQua: '  ' }, 'tenQua'], [{ bat: 'yes' }, 'bat'], [{ chuKhoa: 'a' }, 'chuKhoa'], [{ loiDan: 'x'.repeat(601) }, 'loiDan']]) {
    r = await settingsPut(patch);
    expect(r, 400, JSON.stringify(patch)); assert.equal(json(r).field, field);
  }
  expect(await epost(DUYET, '/qua-chia-se', { bat: false }), 403, 'a reviewer cannot change the settings');
  expect(await epost(DUYET, '', { loai: 'anh', ten: 'x' }), 403, 'a reviewer cannot add an event');
  r = await eget(DUYET);
  expect(r, 200, 'a reviewer reads the list'); assert.ok(!text(r).includes('chuKhoa'), 'a reviewer does not get the keywords');
  expect(await settingsPut({ moLuc: at(-3600e3), dongLuc: at(86400e3), tenQua: 'Gói thử' }), 200, 'back to open');
  ok('event: off / not yet open / closed refuse a picture with the reason; settings are checked (dates, order, name, keywords, length); only a manager changes them');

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
  await refuse('over 5 MB (streamed, no length)', 413, /5 MB/, 'bad', BAD, { body: big, chunked: true });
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
  ok('rules: one picture per Gmail; one per character and server (case and spaces ignored); the same name on the other server is allowed');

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
  assert.equal(readFileSync(join(DIR, 'chia-se-anh', `${a2.id}.jpg`)).equals(pic.body), true, 'the original is given while there is no small copy');
  mkdirSync(SCANS, { recursive: true });
  const xem = join(SCANS, `${a2.id}.xem.webp`);
  writeFileSync(xem, picture('webp')); simulated.push(xem); handOver(SCANS, xem);
  pic = await aget(QL, `/anh/${a2.id}`);
  assert.equal(pic.headers['content-type'], 'image/webp', 'the small copy of the scanner is preferred'); assert.equal(pic.body.equals(readFileSync(xem)), true);
  for (const bad of ['zzzzzz99', '..%2f..%2fhe-thong%2fusers', 'a%2Fb']) assert.equal((await aget(QL, `/anh/${bad}`)).status, 404, bad);
  const cookies = `${admins[QL]}; ${await player('a2')}`;
  for (const host of [HOST_PLAYER, '3qdc.wanmeivn.com', '3qdaichien.wanmeivn.com', 'phieubengoan.3qdc.wanmeivn.com', HOST_ADMIN]) {
    for (const f of [`${a2.id}.jpg`, `${a2.id}.xem.webp`]) {
      for (const p of [`/chia-se-anh/${f}`, `/chia-se-quet/${f}`, `/games/3qdc/phieu-be-ngoan/chia-se-anh/${f}`, `/data/games/3qdc/phieu-be-ngoan/chia-se-anh/${f}`, `/api/phieu/chia-se-anh/${f}`, `/api/phieu/anh/${a2.id}`, `/api/phieu/chia-se/anh/${a2.id}`, `/tin-tuc-anh/${f}`]) {
        const x = await request({ host, path: p, headers: { Cookie: cookies } });
        assert.ok(!/^image\//.test(String(x.headers['content-type'] || '')), `${host}${p} served an image`);
        assert.ok(!x.body.equals(readFileSync(join(DIR, 'chia-se-anh', `${a2.id}.jpg`))), `${host}${p} served the picture`);
      }
    }
  }
  ok('pictures: signed out 401, news editor 403, reviewer / manager get them (private, no-store, nosniff; small copy preferred); no public or player-host address serves one');

  // ---------- email, CSV ----------
  const formula = await send201('f1', `=KT${TAG}`);
  expect(await apost(DUYET, `/${formula.id}`, { st: 'dat', phanHoi: '' }), 200, 'accept formula-named');
  expect(await apost(QL, `/${a3.id}`, { st: 'dat' }), 200, 'accept a3');
  assert.ok(!/@|"email"|biChan/.test(text(await aget(DUYET, '?st=all'))), "a reviewer's list has no email");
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

  // ---------- the scanner's groups and the bulk approval ----------
  const g = {};
  for (const k of ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8']) g[k] = (await send201(k, `KT ${TAG} ${k}`)).id;
  scan(g.g1, CLEAN);                                  // clean
  /* g2: never scanned */
  scan(g.g3, { ...CLEAN, chuKhoa: [] });             // no keyword read
  scan(g.g4, { ...CLEAN, trungVoi: [g.g1] });        // copy of g1
  scan(g.g5, { ...CLEAN, nsfw: 0.8 });               // 18+
  scan(g.g6, { loi: 'ảnh hỏng' });                   // scan failed
  scan(g.g7, { ...CLEAN, nsfw: 0.5 });               // exactly at the limit counts as 18+
  scan(g.g8, CLEAN);                                  // clean, another one
  const want = { g1: 'sach', g2: 'xem-ky', g3: 'xem-ky', g4: 'trung', g5: 'nhay-cam', g6: 'xem-ky', g7: 'nhay-cam', g8: 'sach' };
  const listed = json(await aget(DUYET, '?st=cho'));
  for (const [k, group] of Object.entries(want)) assert.equal(listed.items.find((t) => t.id === g[k]).nhom, group, `${k} is in ${group}`);
  const l4 = listed.items.find((t) => t.id === g.g4);
  assert.deepEqual(l4.trungVoi.map((o) => o.id), [g.g1]); assert.equal(l4.trungVoi[0].acc, `KT ${TAG} g1`);
  assert.equal(listed.items.find((t) => t.id === g.g2).quet.trangThai, 'chua');
  assert.equal(listed.items.find((t) => t.id === g.g6).quet.trangThai, 'loi');
  assert.equal(listed.items.find((t) => t.id === g.g5).quet.nsfw, 0.8);
  const order = listed.items.map((t) => ['sach', 'xem-ky', 'trung', 'nhay-cam'].indexOf(t.nhom));
  assert.deepEqual(order, [...order].sort((x, y) => x - y), 'the clean group comes first, then the rest');
  for (const group of ['sach', 'xem-ky', 'trung', 'nhay-cam']) {
    const part = json(await aget(DUYET, `?st=cho&nhom=${group}`));
    assert.ok(part.items.every((t) => t.nhom === group && t.st === 'cho'));
    assert.ok(Object.entries(want).filter(([, v]) => v === group).every(([k]) => part.items.some((t) => t.id === g[k])), `${group} filter`);
  }
  assert.ok(listed.choSach >= 2 && listed.counts.nhom.sach >= 2 && listed.counts.st.cho >= 8);
  // bulk: only pictures that are waiting AND clean now AND among the ones the reviewer was shown
  expect(await apost('thu-bientap', '/duyet-nhom', {}), 403, 'an editor of news cannot');
  expect(await apost(DUYET, '/duyet-nhom', { ids: ['bad id'] }), 400, 'bad ids');
  r = await apost(DUYET, '/duyet-nhom', { ids: [g.g1, g.g2, g.g3, g.g4, g.g5, g.g6, g.g7] });
  expect(r, 200, 'bulk'); assert.deepEqual(json(r).ids, [g.g1]); assert.equal(json(r).soLuong, 1);
  const after = json(await aget(QL, '?st=all')).items;
  const stOf = (k) => after.find((t) => t.id === g[k]).st;
  assert.equal(stOf('g1'), 'dat'); assert.equal(after.find((t) => t.id === g.g1).xuLyBoi, DUYET);
  for (const k of ['g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8']) assert.equal(stOf(k), 'cho', `${k} is untouched (not in the clean group, or not shown to the reviewer)`);
  assert.deepEqual(json(await apost(DUYET, '/duyet-nhom', { ids: [g.g1, g.g8] })).ids, [g.g8], 'an already accepted picture is not counted again');
  assert.equal(json(await apost(DUYET, '/duyet-nhom', { ids: [] })).soLuong, 0);
  // a picture changes group when its scan changes (the scan is read again at the moment of the click)
  scan(g.g2, CLEAN);
  assert.equal(json(await aget(DUYET, '?st=cho&nhom=sach')).items.some((t) => t.id === g.g2), true);
  assert.deepEqual(json(await apost(DUYET, '/duyet-nhom', { ids: [g.g2, g.g5] })).ids, [g.g2]);
  expect(await apost(DUYET, `/${g.g5}`, { st: 'dat' }), 200, 'a reviewer can still judge an 18+ picture by hand');
  ok('scanner groups: sach / xem-ky (no keyword, unscanned, failed) / trung (with the copied picture) / nhay-cam (18+ from 0.5); clean first; bulk approval takes only waiting + clean + shown pictures');

  // ---------- Claude's tools ----------
  let rpcId = 0;
  const rpc = (method, params) => request({ method: 'POST', path: '/mcp', headers: { Origin: `http://${HOST_ADMIN}`, 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_MCP_CODE}` }, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
  const mcp = async (name, args) => { const x = await rpc('tools/call', { name, arguments: args }); expect(x, 200, `mcp ${name}`); return json(x).result; };
  const say = (res) => res.content.map((c) => c.text).join('\n');
  const tools = json(await rpc('tools/list')).result.tools.map((t) => t.name);
  for (const t of ['xem_qua_chia_se', 'dat_qua_chia_se', 'khong_dat_qua_chia_se']) assert.ok(tools.includes(t), t);
  const seen = await mcp('xem_qua_chia_se', { nhom: 'nhay-cam' });
  assert.ok(!/@|email/i.test(say(seen) + JSON.stringify(seen.structuredContent)), 'no email for a reviewer');
  assert.match(say(seen), /Nhạy cảm/);
  const g9 = await send201('g9', `KT ${TAG} g9`);
  assert.equal((await mcp('khong_dat_qua_chia_se', { id: g9.id })).isError, true, 'a reason is required');
  assert.match(say(await mcp('dat_qua_chia_se', { id: g9.id })), /Đạt/);
  assert.equal((await mcp('dat_qua_chia_se', { id: g9.id })).isError, true, 'only a waiting picture is judged');
  assert.equal((await mcp('dat_qua_chia_se', { id: g.g1 })).isError, true);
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
  // put everything back: leftover pictures become "Không đạt" (frees their places), blocklist and settings as found, simulated scans removed
  try {
    if (admins[QL]) {
      const items = json(await aget(QL, '?st=all')).items;
      for (const t of items.filter((x) => x.acc.includes(TAG) && x.st !== 'khong')) await apost(QL, `/${t.id}`, { st: 'khong', phanHoi: 'kiểm thử' });
      for (const k of ['a4', 'a5']) await apost(QL, '/bo-chan', { email: emailOf(k) });
      if (before) await settingsPut({ bat: before.bat, moLuc: before.moLuc, dongLuc: before.dongLuc, tenQua: before.tenQua, loiDan: before.loiDan, chuKhoa: before.chuKhoa });
    }
  } catch (e) { console.error('cleanup:', e.message); }
  for (const f of simulated) rmSync(f, { force: true });
}
console.log(`\n${n} checks passed`);
