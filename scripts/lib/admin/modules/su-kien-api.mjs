// su-kien-api.mjs — the events of the ticket page in the editor, under /quan-tri/api/g/3qdc/su-kien  (a part of Phiếu Bé Ngoan, its permissions)
//   duyet     GET the list (name, kind, switch, times, limit, state, how many entries) — the review screens pick their event from it
//   quan-ly   POST to add an event, POST /<id> to change one (switch on / off is { bat: true | false })
// An id is made from the name and never changes; there is no delete. Every change is written to the record of work (audit-log.mjs).
import { siteNow } from '../../news/news-files.mjs';
import { send, oops } from '../api-http.mjs';
import { appendAudit } from '../audit-log.mjs';
import { listEvents, createEvent, updateEvent, getEvent } from '../../phieu/su-kien-store.mjs';
import { adminEvent, KINDS, EVENT_ID_RE } from '../../phieu/su-kien-config.mjs';
import { phieuCounts, applyCodeToday as applyTicketCode } from '../../phieu/phieu-store.mjs';
import { allShares, eventOf, applyCodeToday as applyShareCode } from '../../phieu/chia-se-store.mjs';

const BASE = '/su-kien';
const audit = (ctx, viec, doiTuong, chiTiet) => appendAudit({ ai: ctx.user.username, qua: 'web', viec, doiTuong, game: ctx.game.id, phan: 'phieu-be-ngoan', chiTiet });

async function counts() {
  const out = new Map(await phieuCounts());
  for (const t of await allShares()) {
    const c = out.get(eventOf(t)) || { tong: 0, cho: 0 };
    c.tong++;
    if (t.st === 'cho') c.cho++;
    out.set(eventOf(t), c);
  }
  return out;
}

const view = (ev, dem) => ({ ...adminEvent(ev), dem: dem.get(ev.id) || { tong: 0, cho: 0 } });
const label = (ev) => `${ev.ten} (${ev.id})`;

// → true when it answered, false for an address it does not know. The caller has already checked `duyet`.
export async function api(ctx, req, res, path, body) {
  const { user, method } = ctx;
  const manager = ctx.can('quan-ly');
  const sub = path.slice(BASE.length);

  if (method === 'GET' && sub === '') {
    const dem = await counts();
    send(res, 200, {
      items: (await listEvents()).map((e) => view(e, dem)),
      loai: Object.entries(KINDS).map(([id, ten]) => ({ id, ten })),
      bayGio: siteNow().slice(0, 19) + '+07:00',
    });
    return true;
  }
  if (method !== 'POST' && !(method === 'GET' && /\/ap-code-hom-nay$/.test(sub))) return false;
  if (!manager) { oops(res, 403, 'Chỉ Quản lý mới thêm hoặc sửa được sự kiện.'); return true; }

  if (sub === '') {
    const r = await createEvent(body, user.username);
    if (r.error) { send(res, 400, { error: r.error, field: r.field }); return true; }
    console.log(`[news] ${siteNow()} ${user.username} added event ${r.event.id}`);
    await audit(ctx, 'su-kien-them', label(r.event), `loại ${r.event.loai}`);
    send(res, 201, { item: view(r.event, new Map()) });
    return true;
  }
  // writes the event's current code on the entries of this event that were approved today; the count only goes to the record, never the code
  const apply = sub.match(/^\/([a-z0-9-]+)\/ap-code-hom-nay$/);
  if (apply && EVENT_ID_RE.test(apply[1])) {
    const ev = await getEvent(apply[1]);
    if (!ev) { oops(res, 404, 'Không có sự kiện này.'); return true; }
    if (!ev.code) { oops(res, 400, 'Sự kiện này chưa có code để áp.'); return true; }
    const dry = method === 'GET';
    const soLuong = await (ev.loai === 'anh' ? applyShareCode : applyTicketCode)(ev.id, ev.code, Date.now(), dry);
    if (dry) { send(res, 200, { soLuong }); return true; }
    console.log(`[news] ${siteNow()} ${user.username} applied the code of event ${ev.id} to ${soLuong} approved today`);
    await audit(ctx, 'su-kien-ap-code', label(ev), `${soLuong} phiếu duyệt hôm nay`);
    send(res, 200, { soLuong });
    return true;
  }
  const one = sub.match(/^\/([a-z0-9-]+)$/);
  if (!one || !EVENT_ID_RE.test(one[1])) return false;
  const r = await updateEvent(one[1], body);
  if (r.notFound) { oops(res, 404, 'Không có sự kiện này.'); return true; }
  if (r.error) { send(res, 400, { error: r.error, field: r.field }); return true; }
  const changed = Object.keys(r.event).filter((k) => JSON.stringify(r.event[k]) !== JSON.stringify(r.before[k]));
  console.log(`[news] ${siteNow()} ${user.username} changed event ${r.event.id} (${changed.join(', ') || 'nothing'})`);
  if (changed.includes('bat')) await audit(ctx, r.event.bat ? 'su-kien-bat' : 'su-kien-tat', label(r.event));
  const others = changed.filter((k) => k !== 'bat');
  if (others.length) await audit(ctx, 'su-kien-sua', label(r.event), others.join(', '));
  send(res, 200, { item: view(r.event, await counts()) });
  return true;
}
