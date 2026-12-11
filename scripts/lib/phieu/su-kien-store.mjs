// su-kien-store.mjs — the register of events (su-kien.json in the Phiếu Bé Ngoan data folder). Only this server writes it.
// Read once into memory, rewritten atomically on every change, every change through one queue (like the tickets).
//   - an id is made from the name when the event is created and never changes; events are never deleted (only switched off), so no ticket or
//     picture is left without its event
//   - the first time the file is missing it is seeded: Phiếu Bé Ngoan (on) and Quà chia sẻ (off, with the settings of the first version's
//     chia-se-cai-dat.json when that file exists)
import { mkdir } from 'node:fs/promises';
import { readJson, writeJsonAtomic, siteNowSeconds } from '../news/news-files.mjs';
import { DATA_DIR } from './phieu-config.mjs';
import { EVENT_FILE, LEGACY_SETTINGS_FILE, KINDS, TICKET_EVENT, SHARE_EVENT, EVENT_ID_RE, ORDER_MAX, eventDefaults, checkEvent, slugOf } from './su-kien-config.mjs';

const FIELDS = ['ten', 'loiDan', 'tenQua', 'bat', 'moLuc', 'dongLuc', 'thuTu', 'gioiHan', 'code'];
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

// One event in the order the file keeps its fields
function shape(e) {
  return {
    id: e.id, loai: e.loai, ten: e.ten, loiDan: e.loiDan, tenQua: e.tenQua, bat: e.bat, moLuc: e.moLuc, dongLuc: e.dongLuc, thuTu: e.thuTu, gioiHan: e.gioiHan, code: e.code,
    taoLuc: e.taoLuc, taoBoi: e.taoBoi,
  };
}

// An event read from the file: a field that is missing or no good (a file edited by hand) falls back to its starting value instead of
// stopping the page. → the event, or null when it has no usable id or kind.
function lenient(raw) {
  if (!raw || typeof raw !== 'object' || !EVENT_ID_RE.test(String(raw.id)) || !Object.hasOwn(KINDS, raw.loai)) return null;
  let ev = { id: raw.id, loai: raw.loai, ...eventDefaults(raw.loai), taoLuc: text(raw.taoLuc, 40), taoBoi: text(raw.taoBoi, 80) };
  for (const k of FIELDS) {
    if (!(k in raw)) continue;
    const r = checkEvent({ [k]: raw[k] }, ev);
    if (r.event) ev = r.event;
  }
  if (!ev.ten) ev.ten = raw.id;
  return shape(ev);
}

async function seed() {
  const legacy = await readJson(LEGACY_SETTINGS_FILE, null);
  const old = legacy && typeof legacy === 'object' && !Array.isArray(legacy) ? ('bat' in legacy ? legacy : legacy[SHARE_EVENT]) : null;
  const carried = {};
  for (const k of ['bat', 'moLuc', 'dongLuc', 'tenQua', 'loiDan']) if (old && typeof old === 'object' && k in old) carried[k] = old[k];
  const at = siteNowSeconds();
  const items = [
    lenient({ id: TICKET_EVENT, loai: 'phieu', ten: 'Phiếu Bé Ngoan', bat: true, thuTu: 1, taoLuc: at, taoBoi: 'he-thong' }),
    lenient({ id: SHARE_EVENT, loai: 'anh', ten: 'Quà chia sẻ', thuTu: 2, ...carried, taoLuc: at, taoBoi: 'he-thong' }),
  ];
  await mkdir(DATA_DIR, { recursive: true });
  await writeJsonAtomic(EVENT_FILE, { items });
  return items;
}

let loading = null; // Promise of the event array
function load() {
  if (!loading) {
    loading = (async () => {
      const saved = await readJson(EVENT_FILE, null);
      if (!saved) return seed();
      const seen = new Set();
      const items = [];
      for (const raw of Array.isArray(saved.items) ? saved.items : []) {
        const e = lenient(raw);
        if (e && !seen.has(e.id)) { seen.add(e.id); items.push(e); }
      }
      // a file edited by hand may lack the first event: put it back (in memory; the next change writes it), never drop the others
      if (!seen.has(TICKET_EVENT)) items.push(lenient({ id: TICKET_EVENT, loai: 'phieu', ten: 'Phiếu Bé Ngoan', bat: true, thuTu: 1, taoLuc: siteNowSeconds(), taoBoi: 'he-thong' }));
      return items;
    })();
    loading.catch(() => { loading = null; }); // a failed read is tried again on the next request
  }
  return loading;
}

let queue = Promise.resolve();
function exclusive(fn) {
  const job = queue.then(async () => {
    const items = await load();
    try {
      return await fn(items, async () => {
        await mkdir(DATA_DIR, { recursive: true });
        await writeJsonAtomic(EVENT_FILE, { items });
      });
    } catch (e) {
      loading = null; // the change may be half made in memory: read the file again
      throw e;
    }
  });
  queue = job.catch(() => {});
  return job;
}

const byOrder = (a, b) => a.thuTu - b.thuTu || a.taoLuc.localeCompare(b.taoLuc) || a.id.localeCompare(b.id);
const copy = (e) => ({ ...e });

/** Every event in display order (copies). */
export async function listEvents() { return (await load()).slice().sort(byOrder).map(copy); }

/** One event (a copy), or null. */
export async function getEvent(id) {
  const e = (await load()).find((x) => x.id === id);
  return e ? copy(e) : null;
}

/** The event used when a request names none: the first switched-on event of the kind, else the first of the kind, else null. */
export async function defaultEvent(loai) {
  const all = (await listEvents()).filter((e) => e.loai === loai);
  return all.find((e) => e.bat) || all[0] || null;
}

/** The event a request is about: `id` empty → the default of the kind. → { event } | { error, status } */
export async function resolveEvent(loai, id) {
  const want = String(id ?? '').trim();
  if (!want) {
    const e = await defaultEvent(loai);
    return e ? { event: e } : { status: 404, error: 'Chưa có sự kiện nào thuộc loại này.' };
  }
  const e = EVENT_ID_RE.test(want) ? await getEvent(want) : null;
  if (!e) return { status: 404, error: 'Không có sự kiện này.' };
  if (e.loai !== loai) return { status: 400, error: `Sự kiện này không thuộc loại ${KINDS[loai].toLowerCase()}.` };
  return { event: e };
}

/** Adds an event. `input` = { loai, ten, … }; the order number defaults to after the last one. → { event } | { error, field } */
export function createEvent(input, by) {
  return exclusive(async (items, save) => {
    const p = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    if (!Object.hasOwn(KINDS, p.loai)) return { field: 'loai', error: `Chọn loại sự kiện: ${Object.keys(KINDS).join(' hoặc ')}.` };
    if (!String(p.ten ?? '').trim()) return { field: 'ten', error: 'Ghi tên sự kiện.' };
    const { loai, id: _id, taoLuc: _l, taoBoi: _b, ...rest } = p;
    if (!('thuTu' in rest)) rest.thuTu = Math.min(ORDER_MAX, items.reduce((m, e) => Math.max(m, e.thuTu), 0) + 1);
    const r = checkEvent(rest, { loai, ...eventDefaults(loai) });
    if (r.error) return r;
    const root = slugOf(r.event.ten);
    let id = root;
    for (let n = 2; items.some((e) => e.id === id); n++) id = `${root.slice(0, 40 - String(n).length - 1)}-${n}`;
    const event = shape({ ...r.event, id, loai, taoLuc: siteNowSeconds(), taoBoi: by });
    items.push(event);
    await save();
    return { event: copy(event) };
  });
}

/** Changes some fields of an event (not its id or kind). → { event, before } | { notFound: true } | { error, field } */
export function updateEvent(id, patch) {
  return exclusive(async (items, save) => {
    const at = items.findIndex((e) => e.id === id);
    if (at < 0) return { notFound: true };
    const before = copy(items[at]);
    const r = checkEvent(patch, items[at]);
    if (r.error) return r;
    items[at] = shape(r.event);
    await save();
    return { event: copy(items[at]), before };
  });
}

// for tests: forget the in-memory copy so the next call reads the file again
export function _reset() { loading = null; queue = Promise.resolve(); }
