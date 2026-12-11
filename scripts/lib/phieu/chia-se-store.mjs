// chia-se-store.mjs — the pictures players send for "Quà chia sẻ", the event settings and the blocked Gmail addresses.
// Like the tickets (phieu-store.mjs) each file is read once into memory and rewritten atomically on every change, and every change
// goes through ONE queue, so two requests at the same moment can never give one Gmail (or one character) two pictures.
// Rules kept here, whoever calls:
//   - one picture per Gmail and one per (character, server) in each event (`suKien`) while it is waiting or accepted; a refused picture frees both.
//     The event's `gioiHan` says for how long: 'mot-lan' = the whole event, 'moi-ngay' = each day (Vietnam time, by the time the picture was sent)
//   - the blocklist is for every event
//   - a blocked Gmail sends nothing; nothing is sent while the event is off, not yet open or closed
import { mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { readJson, writeJsonAtomic, siteNowSeconds } from '../news/news-files.mjs';
import { DATA_DIR, serverName } from './phieu-config.mjs';
import { csvCell, csvTime, dayOf } from './phieu-store.mjs';
import { SHARE_FILE, BLOCK_FILE, SHARE_STATES, DEFAULT_EVENT, accKey } from './chia-se-config.mjs';
import { eventOpen } from './su-kien-config.mjs';
import { getEvent } from './su-kien-store.mjs';
import { finishPhoto, dropPhoto } from './chia-se-photo.mjs';

// A file kept in memory: load() reads it once (a failed read is tried again), save() writes it, forget() drops the copy.
function box(file, empty) {
  let loading = null;
  return {
    load() {
      if (!loading) {
        loading = readJson(file, null).then((saved) => empty(saved));
        loading.catch(() => { loading = null; });
      }
      return loading;
    },
    async save() {
      const v = await loading;
      await mkdir(DATA_DIR, { recursive: true });
      await writeJsonAtomic(file, v);
    },
    forget() { loading = null; },
  };
}
const shares = box(SHARE_FILE, (s) => ({ items: Array.isArray(s && s.items) ? s.items : [] }));
const blocks = box(BLOCK_FILE, (s) => ({ items: Array.isArray(s && s.items) ? s.items : [] }));
let queue = Promise.resolve();
// Runs fn alone. fn calls `commit(box)` after changing the data; a failed save makes that box forget its copy, so the next request reads the file again.
function exclusive(fn) {
  const commit = async (b) => {
    try { await b.save(); } catch (e) { b.forget(); throw e; }
  };
  const job = queue.then(() => fn(commit));
  queue = job.catch(() => {});
  return job;
}

export const newShareId = () => Date.now().toString(36) + randomBytes(3).toString('hex');
const sameEmail = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const holdsSlot = (t) => t.st !== 'khong';
const dayOfShare = (t) => String(t.luc).slice(0, 10);
/** The event a stored picture belongs to (pictures sent before events had ids belong to the first share event). */
export const eventOf = (t) => t.suKien || DEFAULT_EVENT;

// What the player sees of their own picture (no email, no file name).
// `code` = the code written on the picture when it was accepted; never the event's current code.
export const playerShare = (t) => ({ id: t.id, ngay: dayOfShare(t), luc: t.luc, acc: t.acc, server: t.server, serverTen: serverName(t.server), st: t.st, phanHoi: t.phanHoi, ...(t.st === 'dat' && t.code ? { code: t.code } : {}) });

// ---------- blocked Gmail ----------
export async function listBlocks() { return (await blocks.load()).items.slice().reverse(); }
const emailBlocked = async (email) => (await blocks.load()).items.some((b) => sameEmail(b.email, email));
export const isBlocked = emailBlocked;

/** → { item } | { already: item } */
export function blockEmail(email, by, lyDo) {
  return exclusive(async (commit) => {
    const list = await blocks.load();
    const mine = list.items.find((b) => sameEmail(b.email, email));
    if (mine) return { already: mine };
    const item = { email: email.toLowerCase(), luc: siteNowSeconds(), boi: by, lyDo };
    list.items.push(item);
    await commit(blocks);
    return { item };
  });
}

/** → the entry taken off, or null when the address was not blocked */
export function unblockEmail(email) {
  return exclusive(async (commit) => {
    const list = await blocks.load();
    const i = list.items.findIndex((b) => sameEmail(b.email, email));
    if (i < 0) return null;
    const [gone] = list.items.splice(i, 1);
    await commit(blocks);
    return gone;
  });
}

// ---------- pictures ----------
/** The pictures, oldest first (the stored objects: callers must not change them); only those of one event when `suKien` is given. */
export async function allShares(suKien = null) {
  const items = (await shares.load()).items;
  return suKien ? items.filter((t) => eventOf(t) === suKien) : items.slice();
}

/** One player's pictures in one event (every event when `suKien` is null), newest first. */
export async function myShares(email, suKien = DEFAULT_EVENT) {
  return (await shares.load()).items.filter((t) => (suKien === null || eventOf(t) === suKien) && sameEmail(t.email, email)).reverse();
}

// The picture that already holds the Gmail's or the character's place, if any. `limit` = the event's gioiHan; with 'moi-ngay' only
// pictures sent on `day` count. → { by: 'email' | 'acc', item, gioiHan } | null
function clash(items, suKien, limit, day, email, key, server, exceptId = '') {
  for (const t of items) {
    if (t.id === exceptId || !holdsSlot(t) || eventOf(t) !== suKien) continue;
    if (limit === 'moi-ngay' && dayOfShare(t) !== day) continue;
    if (sameEmail(t.email, email)) return { by: 'email', item: t, gioiHan: limit };
    if (t.accKey === key && t.server === server) return { by: 'acc', item: t, gioiHan: limit };
  }
  return null;
}

/**
 * What the player's page needs of one player in one picture event (`mine` = their pictures there, newest first).
 * → { phieu, lichSu, coTheGui }: phieu = the picture that holds the place now (today's with 'moi-ngay'), else the newest;
 *   coTheGui = may send today (the event is open, not blocked, and the Gmail holds no place).
 */
export function shareStanding(mine, ev, open, blocked, now = Date.now()) {
  const today = dayOf(now);
  const holding = mine.find((t) => holdsSlot(t) && (ev.gioiHan !== 'moi-ngay' || dayOfShare(t) === today));
  const current = holding || mine[0];
  return { phieu: current ? playerShare(current) : null, lichSu: mine.map((t) => playerShare(t)), coTheGui: Boolean(open && !blocked && !holding) };
}

// Why this Gmail cannot send now: 'tat' | 'chua-mo' | 'da-dong' | 'chan', or null; and the event's limit. An event that is not in the
// register, or is not a picture event, takes nothing ('tat').
async function refusal(suKien, email, now) {
  const ev = await getEvent(suKien);
  const e = ev && ev.loai === 'anh' ? eventOpen(ev, now) : { open: false, reason: 'tat' };
  const limit = ev ? ev.gioiHan : 'moi-ngay';
  if (!e.open) return { why: e.reason, limit };
  return { why: (await blocks.load()).items.some((b) => sameEmail(b.email, email)) ? 'chan' : null, limit };
}

/**
 * Checks, before the picture is read from the request, that this Gmail may send for this character.
 * → { refused: 'tat' | 'chua-mo' | 'da-dong' | 'chan' } | { clash: { by, item } } | null (go ahead)
 */
export async function mayShare(email, acc, server, now = Date.now(), suKien = DEFAULT_EVENT) {
  const { why, limit } = await refusal(suKien, email, now);
  if (why) return { refused: why };
  const c = clash((await shares.load()).items, suKien, limit, dayOf(now), email, accKey(acc), server);
  return c ? { clash: c } : null;
}

/**
 * Adds the picture (already received: `photo` from receivePhoto) unless something changed since mayShare. The picture file is
 * given its final name here, and thrown away when the picture is not added.
 * → { item } | { refused } | { clash: { by, item } }
 */
export function addShare({ id, email, ten, acc, server, photo, suKien = DEFAULT_EVENT }, now = Date.now()) {
  return exclusive(async (commit) => {
    const list = await shares.load();
    const { why, limit } = await refusal(suKien, email, now);
    const c = why ? null : clash(list.items, suKien, limit, dayOf(now), email, accKey(acc), server);
    if (why || c) {
      await dropPhoto(photo);
      return why ? { refused: why } : { clash: c };
    }
    const item = {
      id, suKien, luc: siteNowSeconds(now), email: email.toLowerCase(), ten: ten || '', acc, accKey: accKey(acc), server,
      anh: `${id}.${photo.ext}`, bytes: photo.bytes, st: 'cho', phanHoi: '', xuLyBoi: '', xuLyLuc: '',
    };
    try {
      await finishPhoto(photo);
      list.items.push(item);
      await commit(shares);
    } catch (e) {
      const at = list.items.indexOf(item);
      if (at >= 0) list.items.splice(at, 1);
      await dropPhoto(photo);
      throw e;
    }
    return { item };
  });
}

// `code` = the event's code at this moment: an accepted picture keeps it (none when the event has none); any other state carries no code.
const stamp = (t, st, phanHoi, username, code = '') => {
  t.st = st;
  if (st === 'dat' && code) t.code = code; else delete t.code;
  t.phanHoi = st === 'cho' ? '' : phanHoi;
  t.xuLyBoi = st === 'cho' ? '' : username;
  t.xuLyLuc = st === 'cho' ? '' : siteNowSeconds();
};

/**
 * Sets a picture to cho / dat / khong. `onlyWaiting` (Claude's tools) leaves a picture somebody already handled alone.
 * `truoc` (the editor) = the state the reviewer's card showed: when the picture is in another state now, nothing changes.
 * A blocked Gmail's picture is never set to dat. Bringing a refused picture back to cho / dat is refused while the player holds
 * the place with another picture.
 * → { item } | { notFound } | { already: item } | { stale: item } | { blocked: true } | { conflict: sentence }
 */
export function setShareState(id, st, phanHoi, username, { onlyWaiting = false, truoc = '' } = {}) {
  return exclusive(async (commit) => {
    const list = await shares.load();
    const t = list.items.find((x) => x.id === id);
    if (!t) return { notFound: true };
    if (onlyWaiting && t.st !== 'cho') return { already: t };
    if (truoc && t.st !== truoc) return { stale: t };
    if (st === 'dat' && t.st !== 'dat' && await emailBlocked(t.email)) return { blocked: true };
    if (t.st === 'khong' && st !== 'khong') {
      const ev = await getEvent(eventOf(t));
      if (clash(list.items, eventOf(t), ev ? ev.gioiHan : 'moi-ngay', dayOfShare(t), t.email, t.accKey, t.server, t.id)) {
        return { conflict: 'Người chơi này (hoặc nhân vật này) đã gửi ảnh khác còn hiệu lực, không đổi ảnh này lại được.' };
      }
    }
    const ev = st === 'dat' ? await getEvent(eventOf(t)) : null;
    stamp(t, st, phanHoi, username, ev ? ev.code : '');
    await commit(shares);
    return { item: t };
  });
}

/**
 * Marks accepted the pictures in `ids` that are still waiting in event `suKien` (others in the list, and those of a blocked Gmail, are left alone).
 * → the ids accepted
 */
export function approveIds(ids, username, suKien) {
  return exclusive(async (commit) => {
    const list = await shares.load();
    const only = new Set(ids);
    const barred = new Set((await blocks.load()).items.map((b) => b.email.toLowerCase()));
    const done = [];
    const ev = await getEvent(suKien);
    for (const t of list.items) {
      if (t.st !== 'cho' || !only.has(t.id) || eventOf(t) !== suKien || barred.has(t.email.toLowerCase())) continue;
      stamp(t, 'dat', '', username, ev ? ev.code : '');
      done.push(t.id);
    }
    if (done.length) await commit(shares);
    return done;
  });
}

/** Writes `code` on the pictures of event `suKien` accepted today (Vietnam time, by the moment they were accepted); `dry` only counts. → how many */
export function applyCodeToday(suKien, code, now = Date.now(), dry = false) {
  return exclusive(async (commit) => {
    const list = await shares.load();
    const today = dayOf(now);
    let n = 0;
    for (const t of list.items) {
      if (eventOf(t) !== suKien || t.st !== 'dat' || String(t.xuLyLuc).slice(0, 10) !== today) continue;
      if (!dry) t.code = code;
      n++;
    }
    if (n && !dry) await commit(shares);
    return n;
  });
}

// ---------- CSV ----------
/** The pictures of one event in state `st` ('all' for every state) as CSV Excel opens (same guard against formulas as the ticket CSV). */
export async function sharesCsv(st = 'dat', suKien = DEFAULT_EVENT) {
  const settings = (await getEvent(suKien)) || { tenQua: '' };
  const items = (await shares.load()).items.filter((t) => eventOf(t) === suKien && (st === 'all' || t.st === st));
  const lines = ['Nhân vật trong game,Server,Tên quà,Thời gian gửi,Trạng thái,Gmail,Code'];
  for (const t of items) lines.push([t.acc, serverName(t.server), settings.tenQua, csvTime(t.luc), SHARE_STATES[t.st] || t.st, t.email, t.code || ''].map(csvCell).join(','));
  return { text: String.fromCharCode(0xfeff) + lines.join('\r\n') + '\r\n', rows: items.length };
}

// for tests: forget the in-memory copies so the next call reads the files again
export function _reset() { [shares, blocks].forEach((b) => b.forget()); queue = Promise.resolve(); }
