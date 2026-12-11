// chia-se-store.mjs — the pictures players send for "Quà chia sẻ", the event settings and the blocked Gmail addresses.
// Like the tickets (phieu-store.mjs) each file is read once into memory and rewritten atomically on every change, and every change
// goes through ONE queue, so two requests at the same moment can never give one Gmail (or one character) two pictures.
// Rules kept here, whoever calls:
//   - one picture per Gmail and one per (character, server) in each event (`suKien`) while it is waiting or accepted; a refused picture frees both
//   - the blocklist is for every event
//   - a blocked Gmail sends nothing; nothing is sent while the event is off, not yet open or closed
import { mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { readJson, writeJsonAtomic, siteNowSeconds } from '../news/news-files.mjs';
import { DATA_DIR, serverName } from './phieu-config.mjs';
import { csvCell, csvTime } from './phieu-store.mjs';
import { SHARE_FILE, SETTINGS_FILE, BLOCK_FILE, SHARE_STATES, DEFAULT_EVENT, settingsDefault, checkSettings, eventOpen, accKey } from './chia-se-config.mjs';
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
// { <event id>: settings }. A settings object that is missing or invalid (a file edited by hand) falls back to the starting settings
// rather than stopping the page; the first version of the file held the settings of the one event directly.
const settingsBox = box(SETTINGS_FILE, (s) => {
  const all = s && typeof s === 'object' && !Array.isArray(s) ? ('bat' in s ? { [DEFAULT_EVENT]: s } : s) : {};
  const out = {};
  for (const [id, v] of Object.entries(all)) out[id] = checkSettings(v).settings || settingsDefault();
  if (!out[DEFAULT_EVENT]) out[DEFAULT_EVENT] = settingsDefault();
  return out;
});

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
const eventOf = (t) => t.suKien || DEFAULT_EVENT; // pictures sent before events had ids belong to the first event

// What the player sees of their own picture (no email, no file name).
export const playerShare = (t) => ({ id: t.id, luc: t.luc, acc: t.acc, server: t.server, serverTen: serverName(t.server), st: t.st, phanHoi: t.phanHoi });

// ---------- settings ----------
/** The settings of one event (a copy). */
export async function settingsOf(eventId = DEFAULT_EVENT) {
  const all = await settingsBox.load();
  return { ...(all[eventId] || settingsDefault()) };
}
export const getSettings = settingsOf;

/** Saves a change of the settings (some fields or all). → { settings, before } | { error, field } */
export function putSettings(patch, eventId = DEFAULT_EVENT) {
  return exclusive(async (commit) => {
    const all = await settingsBox.load();
    const before = { ...(all[eventId] || settingsDefault()) };
    const r = checkSettings(patch, before);
    if (r.error) return r;
    all[eventId] = r.settings;
    await commit(settingsBox);
    return { settings: { ...r.settings }, before };
  });
}

// ---------- blocked Gmail ----------
export async function listBlocks() { return (await blocks.load()).items.slice().reverse(); }
export async function isBlocked(email) { return (await blocks.load()).items.some((b) => sameEmail(b.email, email)); }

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
/** All pictures, oldest first (the stored objects: callers must not change them). */
export async function allShares() { return (await shares.load()).items.slice(); }

/** One player's pictures, newest first. */
export async function myShares(email, suKien = DEFAULT_EVENT) {
  return (await shares.load()).items.filter((t) => eventOf(t) === suKien && sameEmail(t.email, email)).reverse();
}

// The picture that already holds the Gmail's or the character's place, if any. → { by: 'email' | 'acc', item } | null
function clash(items, suKien, email, key, server, exceptId = '') {
  for (const t of items) {
    if (t.id === exceptId || !holdsSlot(t) || eventOf(t) !== suKien) continue;
    if (sameEmail(t.email, email)) return { by: 'email', item: t };
    if (t.accKey === key && t.server === server) return { by: 'acc', item: t };
  }
  return null;
}

// Why this Gmail cannot send now: 'tat' | 'chua-mo' | 'da-dong' | 'chan', or null
async function refusal(suKien, email, now) {
  const e = eventOpen(await settingsOf(suKien), now);
  if (!e.open) return e.reason;
  return (await blocks.load()).items.some((b) => sameEmail(b.email, email)) ? 'chan' : null;
}

/**
 * Checks, before the picture is read from the request, that this Gmail may send for this character.
 * → { refused: 'tat' | 'chua-mo' | 'da-dong' | 'chan' } | { clash: { by, item } } | null (go ahead)
 */
export async function mayShare(email, acc, server, now = Date.now(), suKien = DEFAULT_EVENT) {
  const why = await refusal(suKien, email, now);
  if (why) return { refused: why };
  const c = clash((await shares.load()).items, suKien, email, accKey(acc), server);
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
    const why = await refusal(suKien, email, now);
    const c = why ? null : clash(list.items, suKien, email, accKey(acc), server);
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

const stamp = (t, st, phanHoi, username) => {
  t.st = st;
  t.phanHoi = st === 'cho' ? '' : phanHoi;
  t.xuLyBoi = st === 'cho' ? '' : username;
  t.xuLyLuc = st === 'cho' ? '' : siteNowSeconds();
};

/**
 * Sets a picture to cho / dat / khong. `onlyWaiting` (Claude's tools) leaves a picture somebody already handled alone.
 * Bringing a refused picture back to cho / dat is refused while the player holds the place with another picture.
 * → { item } | { notFound } | { already: item } | { conflict: sentence }
 */
export function setShareState(id, st, phanHoi, username, { onlyWaiting = false } = {}) {
  return exclusive(async (commit) => {
    const list = await shares.load();
    const t = list.items.find((x) => x.id === id);
    if (!t) return { notFound: true };
    if (onlyWaiting && t.st !== 'cho') return { already: t };
    if (t.st === 'khong' && st !== 'khong' && clash(list.items, eventOf(t), t.email, t.accKey, t.server, t.id)) {
      return { conflict: 'Người chơi này (hoặc nhân vật này) đã gửi ảnh khác còn hiệu lực, không đổi ảnh này lại được.' };
    }
    stamp(t, st, phanHoi, username);
    await commit(shares);
    return { item: t };
  });
}

/**
 * Marks accepted every waiting picture for which `pick(item)` says yes (and, when `ids` is given, only those). → the ids accepted
 * The queue is held while `pick` reads the scans, so no picture is added or judged halfway.
 */
export function approveWhere(pick, username, ids = null) {
  return exclusive(async (commit) => {
    const list = await shares.load();
    const only = ids ? new Set(ids) : null;
    const done = [];
    for (const t of list.items) {
      if (t.st !== 'cho' || (only && !only.has(t.id))) continue;
      if (await pick(t)) { stamp(t, 'dat', '', username); done.push(t.id); }
    }
    if (done.length) await commit(shares);
    return done;
  });
}

// ---------- CSV ----------
/** The pictures in state `st` ('all' for every state) as CSV Excel opens (same guard against formulas as the ticket CSV). */
export async function sharesCsv(st = 'dat') {
  const settings = await settingsOf();
  const items = (await shares.load()).items.filter((t) => st === 'all' || t.st === st);
  const lines = ['Nhân vật trong game,Server,Tên quà,Thời gian gửi,Trạng thái,Gmail'];
  for (const t of items) lines.push([t.acc, serverName(t.server), settings.tenQua, csvTime(t.luc), SHARE_STATES[t.st] || t.st, t.email].map(csvCell).join(','));
  return { text: String.fromCharCode(0xfeff) + lines.join('\r\n') + '\r\n', rows: items.length };
}

// for tests: forget the in-memory copies so the next call reads the files again
export function _reset() { [shares, blocks, settingsBox].forEach((b) => b.forget()); queue = Promise.resolve(); }
