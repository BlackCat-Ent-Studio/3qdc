// chia-se-config.mjs — settings and constants of "Quà chia sẻ": a player shares the game on Facebook / Zalo / a group, sends one
// screenshot of it and gets one gift once a reviewer marks the picture Đạt. Lives beside the tickets of Phiếu Bé Ngoan and keeps its
// files in the same folder (DATA_DIR):
//   chia-se.json          the pictures sent (server writes)         chia-se-cai-dat.json  { <event id>: settings } (server writes, scanner reads chuKhoa)
//   chia-se-chan.json     blocked Gmail addresses (server writes)   chia-se-anh/<id>.<ext> the original pictures (never served publicly)
//   chia-se-quet/<id>.json  what the scanner found (scanner writes) chia-se-quet/<id>.xem.webp  the small picture reviewers look at (scanner writes)
import { join } from 'node:path';
import { siteNowSeconds } from '../news/news-files.mjs';
import { DATA_DIR } from './phieu-config.mjs';

export const SHARE_FILE = join(DATA_DIR, 'chia-se.json');
export const SETTINGS_FILE = join(DATA_DIR, 'chia-se-cai-dat.json');
export const BLOCK_FILE = join(DATA_DIR, 'chia-se-chan.json');
export const PHOTO_DIR = join(DATA_DIR, 'chia-se-anh');
export const SCAN_DIR = join(DATA_DIR, 'chia-se-quet');

// The only share event so far; every picture carries its event id (`suKien`), the one-per-Gmail / one-per-character rules apply per event and
// the settings are kept per event, so the site can host more events later.
export const DEFAULT_EVENT = 'qua-chia-se';
export const SHARE_ID_RE = /^[a-z0-9]{6,20}$/;
// States of a picture: waiting, accepted (the gift is owed), refused (the player may send another picture)
export const SHARE_STATES = { cho: 'Đang chờ', dat: 'Đạt', khong: 'Không đạt' };
// A picture the scanner rates at or above this is shown covered (nhay-cam) and is never approved in bulk
export const NSFW_AT = 0.5;
export const REPLY_MAX = 160;
export const BLOCK_REASON_MAX = 120;

const KEYWORDS_DEFAULT = ['3q dai chien', '3qdc', 'dai chien', 'chia se', 'share'];
const GIFT_NAME_MAX = 60;
const GUIDE_MAX = 600;
const KEYWORD_MAX = 40;
const KEYWORDS_COUNT_MAX = 30;

export const settingsDefault = () => ({ bat: false, moLuc: '', dongLuc: '', tenQua: 'Gói quà chia sẻ', loiDan: '', chuKhoa: [...KEYWORDS_DEFAULT] });

// "2026-12-11T20:00" (also with seconds, a space for the T, or +07:00) → "2026-12-11T20:00:00+07:00"; '' stays ''; null when it is not a real time
function cleanMoment(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?(?:\+07:00)?$/);
  if (!m) return null;
  const out = `${m[1]}T${m[2]}:00+07:00`;
  const t = Date.parse(out);
  // 30 February would roll over into March: the time must read back the same
  return Number.isNaN(t) || new Date(t + 7 * 3600e3).toISOString().slice(0, 16) !== `${m[1]}T${m[2]}` ? null : out;
}

const cleanLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// `patch` may hold some of the fields; the others keep their value in `base`. → { settings } | { error, field }
export function checkSettings(patch, base = settingsDefault()) {
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const s = { ...base };
  if ('bat' in p) {
    if (typeof p.bat !== 'boolean') return { field: 'bat', error: 'Bật / tắt sự kiện chỉ nhận đúng hoặc sai.' };
    s.bat = p.bat;
  }
  for (const [key, label] of [['moLuc', 'Giờ mở'], ['dongLuc', 'Giờ đóng']]) {
    if (!(key in p)) continue;
    const at = cleanMoment(p[key]);
    if (at === null) return { field: key, error: `${label} không đọc được (ghi dạng 2026-12-31T20:00 hoặc để trống).` };
    s[key] = at;
  }
  if (s.moLuc && s.dongLuc && s.dongLuc <= s.moLuc) return { field: 'dongLuc', error: 'Giờ đóng phải sau giờ mở.' };
  if ('tenQua' in p) {
    if (/\p{C}/u.test(String(p.tenQua ?? '').replace(/\s/g, ' '))) return { field: 'tenQua', error: 'Tên gói quà không được chứa ký tự ẩn.' };
    const t = cleanLine(p.tenQua, GIFT_NAME_MAX + 1);
    if (!t) return { field: 'tenQua', error: 'Ghi tên gói quà.' };
    if (t.length > GIFT_NAME_MAX) return { field: 'tenQua', error: `Tên gói quà tối đa ${GIFT_NAME_MAX} ký tự.` };
    s.tenQua = t;
  }
  if ('loiDan' in p) {
    const t = String(p.loiDan ?? '').replace(/\r\n?/g, '\n').trim();
    if (/[\p{Cc}\p{Cf}]/u.test(t.replace(/\n/g, ' '))) return { field: 'loiDan', error: 'Lời hướng dẫn không được chứa ký tự ẩn.' };
    if (t.length > GUIDE_MAX) return { field: 'loiDan', error: `Lời hướng dẫn tối đa ${GUIDE_MAX} ký tự.` };
    s.loiDan = t;
  }
  if ('chuKhoa' in p) {
    if (!Array.isArray(p.chuKhoa)) return { field: 'chuKhoa', error: 'Chữ khoá phải là một danh sách.' };
    const seen = new Set();
    const list = [];
    for (const raw of p.chuKhoa) {
      const t = cleanLine(raw, KEYWORD_MAX + 1);
      if (!t) continue;
      if (t.length > KEYWORD_MAX) return { field: 'chuKhoa', error: `Mỗi chữ khoá tối đa ${KEYWORD_MAX} ký tự.` };
      if (/\p{C}/u.test(t)) return { field: 'chuKhoa', error: 'Chữ khoá không được chứa ký tự ẩn.' };
      const k = t.toLowerCase();
      if (!seen.has(k)) { seen.add(k); list.push(t); }
    }
    if (list.length > KEYWORDS_COUNT_MAX) return { field: 'chuKhoa', error: `Tối đa ${KEYWORDS_COUNT_MAX} chữ khoá.` };
    // an empty list would make every picture look unmatched: the starting list stays
    s.chuKhoa = list.length ? list : [...KEYWORDS_DEFAULT];
  }
  return { settings: s };
}

// Whether an event with these settings takes pictures now: { open, reason } with reason 'tat' (switched off) | 'chua-mo' | 'da-dong' | null.
// Pure (settings and time in), so any event can reuse it; times are compared as text, they all carry +07:00.
export function eventOpen(s, now = Date.now()) {
  if (!s.bat) return { open: false, reason: 'tat' };
  const t = siteNowSeconds(now);
  if (s.moLuc && t < s.moLuc) return { open: false, reason: 'chua-mo' };
  if (s.dongLuc && t >= s.dongLuc) return { open: false, reason: 'da-dong' };
  return { open: true, reason: null };
}

// What the player's page may know about the event
export const publicSettings = (s, now = Date.now()) => {
  const e = eventOpen(s, now);
  const trangThai = e.open ? 'mo' : e.reason;
  return { bat: s.bat, moLuc: s.moLuc, dongLuc: s.dongLuc, tenQua: s.tenQua, loiDan: s.loiDan, trangThai, dangMo: trangThai === 'mo' };
};

// The character name as a comparison key: the same name typed in capitals or on another keyboard is the same character.
export const accKey = (acc) => String(acc ?? '').normalize('NFC').toLowerCase();

export const maskEmail = (email) => {
  const [name, domain] = String(email).split('@');
  return `${(name || '').slice(0, 2)}***@${domain || ''}`;
};
