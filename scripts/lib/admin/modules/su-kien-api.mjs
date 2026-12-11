// su-kien-api.mjs — the events of the ticket page in the editor, under /quan-tri/api/g/3qdc/su-kien  (a part of Phiếu Bé Ngoan, its permissions)
//   duyet     GET the list (name, kind, switch, times, state, how many entries; no keywords) — the review screens pick their event from it
//   quan-ly   also the keywords, POST to add an event, POST /<id> to change one (switch on / off is { bat: true | false })
// An id is made from the name and never changes; there is no delete. Every change is written to the record of work (audit-log.mjs).
import { siteNow } from '../../news/news-files.mjs';
import { send, oops } from '../api-http.mjs';
import { appendAudit } from '../audit-log.mjs';
import { listEvents, createEvent, updateEvent } from '../../phieu/su-kien-store.mjs';
import { adminEvent, KINDS, EVENT_ID_RE } from '../../phieu/su-kien-config.mjs';
import { phieuCounts } from '../../phieu/phieu-store.mjs';
import { allShares, eventOf } from '../../phieu/chia-se-store.mjs';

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

const view = (ev, withKeywords, dem) => ({ ...adminEvent(ev, Date.now(), withKeywords), dem: dem.get(ev.id) || { tong: 0, cho: 0 } });
const label = (ev) => `${ev.ten} (${ev.id})`;

// → true when it answered, false for an address it does not know. The caller has already checked `duyet`.
export async function api(ctx, req, res, path, body) {
  const { user, method } = ctx;
  const manager = ctx.can('quan-ly');
  const sub = path.slice(BASE.length);

  if (method === 'GET' && sub === '') {
    const dem = await counts();
    send(res, 200, {
      items: (await listEvents()).map((e) => view(e, manager, dem)),
      loai: Object.entries(KINDS).map(([id, ten]) => ({ id, ten })),
      bayGio: siteNow().slice(0, 19) + '+07:00',
    });
    return true;
  }
  if (method !== 'POST') return false;
  if (!manager) { oops(res, 403, 'Chỉ Quản lý mới thêm hoặc sửa được sự kiện.'); return true; }

  if (sub === '') {
    const r = await createEvent(body, user.username);
    if (r.error) { send(res, 400, { error: r.error, field: r.field }); return true; }
    console.log(`[news] ${siteNow()} ${user.username} added event ${r.event.id}`);
    await audit(ctx, 'su-kien-them', label(r.event), `loại ${r.event.loai}`);
    send(res, 201, { item: view(r.event, true, new Map()) });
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
  send(res, 200, { item: view(r.event, true, await counts()) });
  return true;
}
