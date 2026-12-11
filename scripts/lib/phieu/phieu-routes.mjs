// phieu-routes.mjs — everything served under the ticket page's own host name (phieubengoan.3qdc.wanmeivn.com):
//   /                         the page
//   /api/phieu/toi            who is signed in, today's ticket and the history
//   /api/phieu/dang-nhap      POST {credential}: Google ID token → session cookie
//   /api/phieu/dang-xuat      POST: end the session
//   /api/phieu/gui            POST {acc, server, qua[], ghiChu}: send today's ticket
//   /api/phieu/dang-nhap-thu  POST {email}: test sign-in, only when PHIEU_DEV_LOGIN=1 (draft server)
//   /api/phieu/su-kien        GET: the events this player may see, each with the player's own tickets / pictures
//   /api/phieu/chia-se        GET ?su-kien=: a picture event and my pictures · POST ?su-kien=&acc=&server= + the picture as the raw body: send one
// The site's artwork (/3qdc-vi/...) is left to server.mjs; every other address on this host is a 404, so the editor
// pages and the main site are never reachable through it.
import { clientIp } from '../news/admin-auth.mjs';
import { siteNow } from '../news/news-files.mjs';
import { isPhieuHost, ORIGINS, GOOGLE_CLIENT_ID, DEV_LOGIN, SERVERS, cleanAcc, ACC_MAX, GIFTS_MAX, GIFT_MAX, NOTE_MAX } from './phieu-config.mjs';
import { addPhieu, myPhieu, allMyPhieu, playerView, dayOf, eventOf as ticketEvent } from './phieu-store.mjs';
import { myShares, isBlocked, mayShare, addShare, newShareId, playerShare, shareStanding, eventOf as eventOfShare } from './chia-se-store.mjs';
import { listEvents, getEvent, resolveEvent } from './su-kien-store.mjs';
import { publicEvent, refusalText, eventOpen, TICKET_EVENT } from './su-kien-config.mjs';
import { siteNowSeconds } from '../news/news-files.mjs';
import { receivePhoto, photoKind, drainBody, PHOTO_MAX } from './chia-se-photo.mjs';
import { publicSettings } from './chia-se-config.mjs';
import { verifyIdToken } from './google-token.mjs';
import { startSession, endSession, currentPlayer } from './phieu-session.mjs';
import { allowAttempt } from './phieu-limit.mjs';
import { renderPhieuPage } from './phieu-page.mjs';

const BODY_MAX = 8 * 1024;
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' };

function sendJson(req, res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY, ...headers });
  res.end(req.method === 'HEAD' ? undefined : JSON.stringify(data));
}

// the body as text, or null when it is larger than BODY_MAX (the rest is not read)
function readSmallBody(req) {
  if (Number(req.headers['content-length']) > BODY_MAX) return Promise.resolve(null);
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    req.on('data', (c) => {
      size += c.length;
      if (size > BODY_MAX) { chunks.length = 0; finish(null); return; }
      chunks.push(c);
    });
    req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => finish(null));
  });
}

// Common checks for every POST; → the parsed body, or null after an error answer has been sent.
async function postBody(req, res) {
  const origin = String(req.headers.origin || '').replace(/\/+$/, '');
  if (!origin || !ORIGINS.includes(origin)) { sendJson(req, res, 403, { error: 'Yêu cầu không đến từ trang Phiếu Bé Ngoan.' }); return null; }
  if (!/^application\/json(\s*;|$)/i.test(String(req.headers['content-type'] || ''))) { sendJson(req, res, 415, { error: 'Chỉ nhận dữ liệu JSON.' }); return null; }
  if (!allowAttempt(clientIp(req))) { sendJson(req, res, 429, { error: 'Bạn thao tác quá nhanh. Chờ vài phút rồi thử lại.' }, { 'Retry-After': '600' }); return null; }
  const text = await readSmallBody(req);
  if (text === null) { sendJson(req, res, 413, { error: 'Dữ liệu gửi lên quá lớn.' }, { Connection: 'close' }); return null; }
  let body;
  try { body = JSON.parse(text || '{}'); } catch { body = null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) { sendJson(req, res, 400, { error: 'Dữ liệu gửi lên không đọc được.' }); return null; }
  return body;
}

// The same checks as postBody for a POST whose body is a picture; → true to go on, false after an error answer has been sent.
function guardPicturePost(req, res) {
  const origin = String(req.headers.origin || '').replace(/\/+$/, '');
  if (!origin || !ORIGINS.includes(origin)) { sendJson(req, res, 403, { error: 'Yêu cầu không đến từ trang Phiếu Bé Ngoan.' }); return false; }
  if (!photoKind(req)) { sendJson(req, res, 415, { error: 'Chỉ nhận ảnh JPG, PNG hoặc WEBP.' }); return false; }
  if (!allowAttempt(clientIp(req))) { sendJson(req, res, 429, { error: 'Bạn thao tác quá nhanh. Chờ vài phút rồi thử lại.' }, { 'Retry-After': '600' }); return false; }
  return true;
}

// GET /api/phieu/chia-se: the event as the player may know it, and (signed in) the player's own pictures
async function shareInfo(req, res) {
  const r = await resolveEvent('anh', new URL(req.url, 'http://x').searchParams.get('su-kien'));
  if (!r.event) return sendJson(req, res, r.status, { error: r.error });
  const caiDat = publicSettings(r.event);
  const me = currentPlayer(req);
  if (!me) return sendJson(req, res, 200, { caiDat, dangNhap: false });
  const mine = await myShares(me.email, r.event.id);
  const biChan = await isBlocked(me.email);
  // phieu = the picture that holds the player's place (today's with 'moi-ngay'), else the newest (the page shows its reply and offers to send again)
  return sendJson(req, res, 200, { caiDat, dangNhap: true, email: me.email, biChan, ...shareStanding(mine, r.event, caiDat.dangMo, biChan) });
}

const uploading = new Set(); // Gmail addresses with a picture being received

// POST /api/phieu/chia-se?acc=&server=: one picture for the signed-in Gmail. Everything that can be refused is checked before
// the picture is read from the connection, so a refused request costs no disk.
async function shareSend(req, res) {
  if (!guardPicturePost(req, res)) return;
  const me = currentPlayer(req);
  if (!me) return sendJson(req, res, 401, { error: 'Phiên đăng nhập đã hết. Đăng nhập lại để gửi ảnh.' });
  if (Number(req.headers['content-length']) > PHOTO_MAX) {
    const all = await drainBody(req); // read it so the phone can read the answer; a huge body is cut instead
    return sendJson(req, res, 413, { error: 'Ảnh lớn hơn 5 MB. Hãy chụp lại hoặc giảm kích thước rồi gửi lại.' }, all ? {} : { Connection: 'close' });
  }
  const q = new URL(req.url, 'http://x').searchParams;
  const found = await resolveEvent('anh', q.get('su-kien'));
  if (!found.event) return sendJson(req, res, found.status, { error: found.error });
  const ev = found.event;
  if (!String(q.get('acc') ?? '').trim()) return sendJson(req, res, 400, { error: 'Ghi tên nhân vật.', field: 'acc' });
  const acc = cleanAcc(q.get('acc'));
  if (!acc) return sendJson(req, res, 400, { error: `Tên nhân vật tối đa ${ACC_MAX} ký tự và không chứa ký tự ẩn.`, field: 'acc' });
  const server = String(q.get('server') ?? '');
  if (!SERVERS.some((s) => s.id === server && !s.an)) return sendJson(req, res, 400, { error: 'Chọn server.', field: 'server' });
  const text = (c) => {
    const daily = c.gioiHan === 'moi-ngay';
    if (c.by === 'email') {
      return { status: 409, body: { error: daily ? 'Hôm nay Gmail này đã gửi ảnh chia sẻ rồi. Quay lại vào ngày mai nhé.' : 'Gmail này đã gửi ảnh chia sẻ rồi, mỗi Gmail chỉ nhận một gói quà.', item: playerShare(c.item) } };
    }
    return { status: 409, body: { error: daily ? 'Hôm nay nhân vật này ở server này đã được gửi ảnh rồi. Quay lại vào ngày mai nhé.' : 'Nhân vật này ở server này đã gửi ảnh chia sẻ rồi, mỗi nhân vật chỉ nhận một gói quà.', field: 'acc' } };
  };
  const answer = async (r) => {
    if (r.refused) return sendJson(req, res, 403, { error: refusalText(r.refused, await getEvent(ev.id)) });
    const t = text(r.clash);
    return sendJson(req, res, t.status, t.body);
  };
  const early = await mayShare(me.email, acc, server, Date.now(), ev.id);
  if (early) return answer(early);
  // one picture in flight per Gmail: nothing is committed until the body has arrived, so parallel posts would all pass mayShare
  const who = me.email.toLowerCase();
  if (uploading.has(who)) return sendJson(req, res, 429, { error: 'Đang tải một ảnh khác, chờ xong rồi gửi tiếp.' }, { 'Retry-After': '5' });
  uploading.add(who);
  let r;
  const id = newShareId();
  try {
    const photo = await receivePhoto(req, id);
    if (photo.error) return sendJson(req, res, photo.status, { error: photo.error }, photo.status === 413 || photo.status === 408 ? { Connection: 'close' } : {});
    r = await addShare({ id, email: me.email, ten: me.ten, acc, server, photo, suKien: ev.id });
  } finally {
    uploading.delete(who);
  }
  if (!r.item) return answer(r);
  console.log(`[phieu] ${siteNow()} share ${r.item.id} sent (${r.item.bytes} bytes)`);
  return sendJson(req, res, 201, { ok: true, item: playerShare(r.item) });
}

// GET /api/phieu/su-kien: the events people may see: the ones that are switched on and open or about to open, for everyone (signed out too).
// A closed or switched-off event is never listed; the player's own entries in such events come in `lichSuDaDong` (history only).
async function eventsInfo(req, res) {
  const now = Date.now();
  const me = currentPlayer(req);
  const tickets = me ? await allMyPhieu(me.email) : [];
  const pictures = me ? await myShares(me.email, null) : [];
  const blockedNow = me ? await isBlocked(me.email) : false;
  const out = [];
  const closed = [];
  for (const ev of await listEvents()) {
    const pub = publicEvent(ev, now);
    const mineT = ev.loai === 'phieu' ? tickets.filter((t) => ticketEvent(t) === ev.id) : [];
    const mineS = ev.loai === 'anh' ? pictures.filter((t) => eventOfShare(t) === ev.id) : [];
    if (!ev.bat || pub.trangThai === 'da-dong') {
      if (mineT.length + mineS.length) {
        closed.push({ suKien: { id: ev.id, ten: ev.ten, loai: ev.loai }, items: ev.loai === 'phieu' ? mineT.map((t) => playerView(t)) : mineS.map((t) => playerShare(t)) });
      }
      continue;
    }
    if (ev.loai === 'phieu') {
      const today = mineT.find((t) => t.ngay === dayOf(now));
      const used = ev.gioiHan === 'mot-lan' ? mineT.length > 0 : Boolean(today);
      out.push({ ...pub, ...(me ? { homNay: today ? playerView(today) : null, lichSu: mineT.map((t) => playerView(t)), coTheGui: pub.open && !used } : {}) });
    } else {
      out.push({ ...pub, ...(me ? shareStanding(mineS, ev, pub.open, blockedNow, now) : {}) });
    }
  }
  return sendJson(req, res, 200, { dangNhap: Boolean(me), ...(me ? { email: me.email, biChan: blockedNow, lichSuDaDong: closed } : {}), bayGio: siteNowSeconds(now), servers: SERVERS, suKien: out });
}

// The fields of a ticket, cleaned; → { fields } or { error, field }
function readTicket(body) {
  if (!String(body.acc ?? '').trim()) return { field: 'acc', error: 'Đây là câu hỏi bắt buộc.' };
  const acc = cleanAcc(body.acc);
  if (!acc) return { field: 'acc', error: `Tên nhân vật tối đa ${ACC_MAX} ký tự và không chứa ký tự ẩn.` };
  const server = String(body.server ?? '');
  if (!SERVERS.some((s) => s.id === server && !s.an)) return { field: 'server', error: 'Chọn server.' };
  if (!Array.isArray(body.qua)) return { field: 'qua', error: 'Ghi ít nhất một món quà.' };
  const qua = body.qua.map((g) => String(g ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!qua.length) return { field: 'qua', error: 'Ghi ít nhất một món quà.' };
  if (qua.length > GIFTS_MAX) return { field: 'qua', error: `Tối đa ${GIFTS_MAX} món mỗi phiếu.` };
  if (qua.some((g) => g.length > GIFT_MAX)) return { field: 'qua', error: `Mỗi món quà tối đa ${GIFT_MAX} ký tự.` };
  const ghiChu = String(body.ghiChu ?? '').trim();
  if (ghiChu.length > NOTE_MAX) return { field: 'ghiChu', error: `Ghi chú tối đa ${NOTE_MAX} ký tự.` };
  return { fields: { acc, server, qua, ghiChu } };
}

async function api(req, res, path) {
  const get = req.method === 'GET' || req.method === 'HEAD';
  if (path === '/toi') {
    if (!get) return sendJson(req, res, 405, { error: 'Phương thức không hỗ trợ.' }, { Allow: 'GET, HEAD' });
    const me = currentPlayer(req);
    if (!me) return sendJson(req, res, 200, { dangNhap: false, clientId: GOOGLE_CLIENT_ID, thu: DEV_LOGIN });
    const { homNay, lichSu } = await myPhieu(me.email);
    return sendJson(req, res, 200, { dangNhap: true, email: me.email, ten: me.ten, homNay: homNay && playerView(homNay), lichSu: lichSu.map((t) => playerView(t)), servers: SERVERS });
  }
  if (path === '/su-kien') {
    if (!get) return sendJson(req, res, 405, { error: 'Phương thức không hỗ trợ.' }, { Allow: 'GET, HEAD' });
    return eventsInfo(req, res);
  }
  if (path === '/chia-se') {
    if (get) return shareInfo(req, res);
    if (req.method === 'POST') return shareSend(req, res);
    return sendJson(req, res, 405, { error: 'Phương thức không hỗ trợ.' }, { Allow: 'GET, HEAD, POST' });
  }
  if (req.method !== 'POST') return sendJson(req, res, 405, { error: 'Phương thức không hỗ trợ.' }, { Allow: 'POST' });

  if (path === '/dang-nhap') {
    const body = await postBody(req, res);
    if (!body) return;
    let who;
    try {
      who = await verifyIdToken(body.credential, GOOGLE_CLIENT_ID);
    } catch (e) {
      return sendJson(req, res, 401, { error: e.expose ? e.message : 'Đăng nhập Google không thành công.' });
    }
    return sendJson(req, res, 200, { ok: true }, { 'Set-Cookie': startSession(who.email, who.name) });
  }
  if (path === '/dang-nhap-thu' && DEV_LOGIN) {
    const body = await postBody(req, res);
    if (!body) return;
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return sendJson(req, res, 400, { error: 'Nhập một email.' });
    return sendJson(req, res, 200, { ok: true }, { 'Set-Cookie': startSession(email, '') });
  }
  if (path === '/dang-xuat') {
    const body = await postBody(req, res);
    if (!body) return;
    return sendJson(req, res, 200, { ok: true }, { 'Set-Cookie': endSession(req) });
  }
  if (path === '/gui') {
    const body = await postBody(req, res);
    if (!body) return;
    const me = currentPlayer(req);
    if (!me) return sendJson(req, res, 401, { error: 'Phiên đăng nhập đã hết. Đăng nhập lại để gửi phiếu.' });
    const found = await resolveEvent('phieu', body.suKien || TICKET_EVENT);
    if (!found.event) return sendJson(req, res, found.status, { error: found.error });
    const gate = eventOpen(found.event);
    if (!gate.open) return sendJson(req, res, 403, { error: refusalText(gate.reason, found.event) });
    const t = readTicket(body);
    if (t.error) return sendJson(req, res, 400, { error: t.error, field: t.field });
    const r = await addPhieu({ email: me.email, ten: me.ten, ...t.fields, suKien: found.event.id, gioiHan: found.event.gioiHan });
    if (r.already) return sendJson(req, res, 409, { error: found.event.gioiHan === 'mot-lan' ? 'Bạn đã gửi phiếu cho sự kiện này rồi.' : 'Hôm nay bạn đã gửi phiếu. Phiếu mới mở lại lúc 00:00.', item: playerView(r.item) });
    console.log(`[phieu] ${siteNow()} ticket ${r.item.id} sent (${r.item.qua.length} gift line(s))`);
    return sendJson(req, res, 201, { ok: true, item: playerView(r.item) });
  }
  return sendJson(req, res, 404, { error: 'Không có địa chỉ này.' });
}

// pathname = decoded path. Returns false when the request is not for the ticket host (or is its artwork).
export async function handlePhieu(req, res, pathname) {
  if (!isPhieuHost(req.headers.host)) return false;
  if (pathname.startsWith('/3qdc-vi/')) return false; // logo, font: served by server.mjs as on the main site
  try {
    if (pathname === '/' || pathname === '') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(req, res, 405, { error: 'Phương thức không hỗ trợ.' }, { Allow: 'GET, HEAD' });
      } else {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...SECURITY,
          // the Google sign-in popup needs to talk back to this page
          'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        });
        res.end(req.method === 'HEAD' ? undefined : renderPhieuPage());
      }
    } else if (pathname === '/api/phieu' || pathname.startsWith('/api/phieu/')) {
      await api(req, res, pathname.slice('/api/phieu'.length).replace(/\/$/, '') || '/');
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY });
      res.end('404');
    }
  } catch (e) {
    console.error('[phieu] error', pathname, e && e.stack ? e.stack : e);
    if (!res.headersSent) sendJson(req, res, 500, { error: 'Máy chủ gặp lỗi. Thử lại sau ít phút.' });
    else res.destroy();
  }
  return true;
}
