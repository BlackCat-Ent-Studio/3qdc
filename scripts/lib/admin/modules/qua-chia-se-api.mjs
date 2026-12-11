// qua-chia-se-admin.mjs — "Quà chia sẻ" in the editor, under /quan-tri/api/g/3qdc/qua-chia-se/…  (a part of Phiếu Bé Ngoan, its permissions)
//   duyet      list (no email), the picture, Đạt / Không đạt, approve the ticked pictures, read the settings
//   quan-ly    also the Gmail and the blocklist, block / unblock, the CSV
// The pictures, the bulk approval and the CSV are of one event: `?su-kien=<id>` (default: the first switched-on picture event). The event settings
// are changed in su-kien-api.mjs. The blocklist is shared by every event.
// Every change is written to the record of work (audit-log.mjs). Deleting a picture into the trash is not offered: the shared trash is
// built per part for tickets, and a refused picture already frees the player's place.
import { siteNow } from '../../news/news-files.mjs';
import { send, oops } from '../api-http.mjs';
import { appendAudit } from '../audit-log.mjs';
import { SHARE_STATES, SHARE_ID_RE, REPLY_MAX, BLOCK_REASON_MAX, APPROVE_MAX, publicSettings, maskEmail } from '../../phieu/chia-se-config.mjs';
import { resolveEvent } from '../../phieu/su-kien-store.mjs';
import { listBlocks, blockEmail, unblockEmail, setShareState, sharesCsv, allShares, approveIds } from '../../phieu/chia-se-store.mjs';
import { listReview, isShareState } from '../../phieu/chia-se-review.mjs';
import { sendPhoto } from '../../phieu/chia-se-photo.mjs';
import { serverName } from '../../phieu/phieu-config.mjs';

const BASE = '/qua-chia-se';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const audit = (ctx, user, viec, doiTuong, chiTiet) => appendAudit({ ai: user.username, qua: 'web', viec, doiTuong, game: ctx.game.id, phan: 'phieu-be-ngoan', chiTiet });

// → true when it answered, false for an address it does not know. The caller has already checked `duyet`.
export async function api(ctx, req, res, path, body) {
  const { user, method } = ctx;
  const seesEmail = ctx.can('quan-ly');
  const onlyManager = (what) => { oops(res, 403, `Chỉ Quản lý mới ${what}.`); return true; };
  const q = new URL(req.url, 'http://x').searchParams;
  const sub = path.slice(BASE.length); // '' | '/<id>' | '/anh/<id>' | …

  // the event of the list, the bulk approval and the CSV (the picture and the blocklist do not need one)
  const needsEvent = (method === 'GET' && (sub === '' || sub === '/csv')) || (method === 'POST' && sub === '/duyet-nhom');
  let ev = null;
  if (needsEvent) {
    const found = await resolveEvent('anh', q.get('su-kien') ?? (body && body.suKien));
    if (!found.event) { oops(res, found.status, found.error); return true; }
    ev = found.event;
  }

  if (method === 'GET' && sub === '') {
    const st = isShareState(q.get('st')) ? q.get('st') : 'all';
    send(res, 200, { ...(await listReview({ st, withEmail: seesEmail, suKien: ev.id })), suKien: { id: ev.id, ten: ev.ten }, caiDat: publicSettings(ev) });
    return true;
  }

  // the original picture; only for accounts that may review
  const pic = sub.match(/^\/anh\/([a-z0-9]{6,20})$/);
  if (method === 'GET' && pic) {
    const t = (await allShares()).find((x) => x.id === pic[1]);
    const ext = t ? t.anh.slice(t.anh.lastIndexOf('.') + 1) : '';
    if (!t || !await sendPhoto(req, res, t.id, ext)) oops(res, 404, 'Không tìm thấy ảnh này.', { 'Cache-Control': 'private, no-store' });
    return true;
  }

  if (method === 'GET' && sub === '/csv') {
    if (!seesEmail) return onlyManager('tải được danh sách');
    const st = q.get('st') === 'all' || isShareState(q.get('st')) ? q.get('st') : 'dat'; // the list to hand gifts from: accepted pictures unless asked otherwise
    const csv = await sharesCsv(st, ev.id);
    const stamp = siteNow().slice(0, 16).replace(/-/g, '').replace('T', '-').replace(':', '');
    await audit(ctx, user, 'xuat-csv-qua-chia-se', `${csv.rows} ảnh`, `${ev.id}, trạng thái ${SHARE_STATES[st] || 'mọi trạng thái'}`);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${ev.id}-${stamp}.csv"`,
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow',
    });
    res.end(csv.text);
    return true;
  }

  if (method === 'GET' && sub === '/chan') {
    if (!seesEmail) return onlyManager('xem được danh sách Gmail bị chặn');
    send(res, 200, { items: await listBlocks() });
    return true;
  }
  if (method === 'POST' && (sub === '/chan' || sub === '/bo-chan')) {
    if (!seesEmail) return onlyManager('chặn hoặc bỏ chặn được Gmail');
    // by the address, or by the picture it came with (the list shows the address to managers, but a button needs only the id)
    let email = String(body.email || '').trim().toLowerCase();
    if (!email && SHARE_ID_RE.test(String(body.id || ''))) email = ((await allShares()).find((t) => t.id === body.id) || {}).email || '';
    if (!EMAIL_RE.test(email) || email.length > 254) { oops(res, 400, 'Cần một địa chỉ Gmail hợp lệ (hoặc mã ảnh của người đó).'); return true; }
    if (sub === '/chan') {
      const lyDo = String(body.lyDo || '').replace(/\s+/g, ' ').trim();
      if (lyDo.length > BLOCK_REASON_MAX) { oops(res, 400, `Lý do tối đa ${BLOCK_REASON_MAX} ký tự.`); return true; }
      const r = await blockEmail(email, user.username, lyDo);
      if (r.already) { oops(res, 409, 'Gmail này đã bị chặn rồi.'); return true; }
      await audit(ctx, user, 'qua-chia-se-chan', maskEmail(email), lyDo);
    } else {
      if (!await unblockEmail(email)) { oops(res, 404, 'Gmail này không có trong danh sách chặn.'); return true; }
      await audit(ctx, user, 'qua-chia-se-bo-chan', maskEmail(email));
    }
    send(res, 200, { items: await listBlocks() });
    return true;
  }

  // Đạt for the waiting pictures in body.ids (the ones the reviewer ticked / was looking at): 1 to APPROVE_MAX ids, others in the event are left alone
  if (method === 'POST' && sub === '/duyet-nhom') {
    const ids = body.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > APPROVE_MAX || ids.some((x) => typeof x !== 'string' || !SHARE_ID_RE.test(x))) {
      oops(res, 400, `Cần danh sách từ 1 đến ${APPROVE_MAX} mã ảnh để duyệt.`);
      return true;
    }
    const done = await approveIds([...new Set(ids)], user.username, ev.id);
    console.log(`[news] ${siteNow()} ${user.username} approved ${done.length} share picture(s) in a batch`);
    if (done.length) await audit(ctx, user, 'qua-chia-se-duyet-nhom', `${done.length} ảnh`, `${ev.id}: ${done.slice(0, 10).join(',')}`);
    send(res, 200, { soLuong: done.length, ids: done, boQua: new Set(ids).size - done.length });
    return true;
  }

  const one = sub.match(/^\/([a-z0-9]{6,20})$/);
  if (method === 'POST' && one) {
    const st = String(body.st || '');
    if (!isShareState(st)) { oops(res, 400, 'Trạng thái không hợp lệ.'); return true; }
    const phanHoi = String(body.phanHoi || '').trim();
    if (phanHoi.length > REPLY_MAX) { oops(res, 400, `Phản hồi tối đa ${REPLY_MAX} ký tự.`); return true; }
    const truoc = body.truoc == null || body.truoc === '' ? '' : String(body.truoc);
    if (truoc && !isShareState(truoc)) { oops(res, 400, 'Trạng thái cũ không hợp lệ.'); return true; }
    const r = await setShareState(one[1], st, phanHoi, user.username, { truoc });
    if (r.notFound) { oops(res, 404, 'Không tìm thấy ảnh này.'); return true; }
    if (r.stale) { oops(res, 409, 'Phiếu đã được người khác xử lý, tải lại để xem.'); return true; }
    if (r.blocked) { oops(res, 409, 'Gmail này đã bị chặn, không duyệt Đạt được.'); return true; }
    if (r.conflict) { oops(res, 409, r.conflict); return true; }
    console.log(`[news] ${siteNow()} ${user.username} set share ${r.item.id} to ${st}`);
    await audit(ctx, user, st === 'dat' ? 'qua-chia-se-dat' : st === 'khong' ? 'qua-chia-se-khong-dat' : 'qua-chia-se-ve-cho', `ảnh ${r.item.id}`, `${r.item.acc} (${serverName(r.item.server)})`);
    const { email, ...rest } = r.item;
    send(res, 200, { item: { id: rest.id, luc: rest.luc, acc: rest.acc, server: rest.server, serverTen: serverName(rest.server), st: rest.st, phanHoi: rest.phanHoi, xuLyBoi: rest.xuLyBoi, xuLyLuc: rest.xuLyLuc, ...(rest.st === 'dat' && rest.code ? { code: rest.code } : {}), ...(seesEmail ? { email } : {}) } });
    return true;
  }
  return false;
}
