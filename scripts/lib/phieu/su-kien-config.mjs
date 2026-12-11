// su-kien-config.mjs — what an event of the ticket page is, and the rules for its fields. The page is a gateway to several events; each
// event belongs to a KIND that has its own code:
//   phieu  a gift ticket (Phiếu Bé Ngoan): up to 10 gift lines and a note, one ticket per Gmail per day per event
//   anh    a picture sent for a gift (Quà chia sẻ): one picture per Gmail and per character in the event, scanned for review
// An event is { id, loai, ten, loiDan, tenQua, bat, moLuc, dongLuc, thuTu, chuKhoa (anh only), taoLuc, taoBoi }. The register
// (su-kien-store.mjs) keeps them in su-kien.json; a new event of an existing kind needs no code.
import { join } from 'node:path';
import { siteNowSeconds } from '../news/news-files.mjs';
import { DATA_DIR } from './phieu-config.mjs';

export const EVENT_FILE = join(DATA_DIR, 'su-kien.json');
// The first version kept the settings of the one share event here; read once when the register is first made, then not used
export const LEGACY_SETTINGS_FILE = join(DATA_DIR, 'chia-se-cai-dat.json');

export const KINDS = { phieu: 'Phiếu xin quà', anh: 'Gửi ảnh nhận quà' };
// The two events the register starts with. Tickets without an event id belong to TICKET_EVENT; pictures without one to SHARE_EVENT.
export const TICKET_EVENT = 'phieu-be-ngoan';
export const SHARE_EVENT = 'qua-chia-se';
export const EVENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const KEYWORDS_DEFAULT = ['3q dai chien', '3qdc', 'dai chien', 'chia se', 'share'];
export const NAME_MAX = 60;
export const GIFT_NAME_MAX = 60;
export const GUIDE_MAX = 600;
export const KEYWORD_MAX = 40;
export const KEYWORDS_COUNT_MAX = 30;
export const ORDER_MAX = 999;

export const eventDefaults = (loai) => ({
  ten: '', loiDan: '', tenQua: loai === 'anh' ? 'Gói quà chia sẻ' : '', bat: false, moLuc: '', dongLuc: '', thuTu: ORDER_MAX,
  ...(loai === 'anh' ? { chuKhoa: [...KEYWORDS_DEFAULT] } : {}),
});

// "2026-12-11T20:00" (also with seconds, a space for the T, or +07:00) → "2026-12-11T20:00:00+07:00"; '' stays ''; null when it is not a real time
export function cleanMoment(v) {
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

/**
 * Checks the fields in `patch` (some or all) on top of `base` (an event or the defaults of a kind). The kind and the id are never changed here.
 * → { event } | { error, field }
 */
export function checkEvent(patch, base) {
  const p = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  const s = { ...base };
  if ('ten' in p) {
    if (/\p{C}/u.test(String(p.ten ?? '').replace(/\s/g, ' '))) return { field: 'ten', error: 'Tên sự kiện không được chứa ký tự ẩn.' };
    const t = cleanLine(p.ten, NAME_MAX + 1);
    if (!t) return { field: 'ten', error: 'Ghi tên sự kiện.' };
    if (t.length > NAME_MAX) return { field: 'ten', error: `Tên sự kiện tối đa ${NAME_MAX} ký tự.` };
    s.ten = t;
  }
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
    if (/\p{C}/u.test(String(p.tenQua ?? '').replace(/\s/g, ' '))) return { field: 'tenQua', error: 'Tên quà không được chứa ký tự ẩn.' };
    const t = cleanLine(p.tenQua, GIFT_NAME_MAX + 1);
    if (!t && s.loai === 'anh') return { field: 'tenQua', error: 'Ghi tên gói quà.' };
    if (t.length > GIFT_NAME_MAX) return { field: 'tenQua', error: `Tên quà tối đa ${GIFT_NAME_MAX} ký tự.` };
    s.tenQua = t;
  }
  if ('loiDan' in p) {
    const t = String(p.loiDan ?? '').replace(/\r\n?/g, '\n').trim();
    if (/[\p{Cc}\p{Cf}]/u.test(t.replace(/\n/g, ' '))) return { field: 'loiDan', error: 'Lời dặn không được chứa ký tự ẩn.' };
    if (t.length > GUIDE_MAX) return { field: 'loiDan', error: `Lời dặn tối đa ${GUIDE_MAX} ký tự.` };
    s.loiDan = t;
  }
  if ('thuTu' in p) {
    const n = typeof p.thuTu === 'string' && /^\d{1,4}$/.test(p.thuTu.trim()) ? Number(p.thuTu) : p.thuTu;
    if (!Number.isInteger(n) || n < 1 || n > ORDER_MAX) return { field: 'thuTu', error: `Thứ tự là số nguyên từ 1 đến ${ORDER_MAX}.` };
    s.thuTu = n;
  }
  if ('chuKhoa' in p) {
    if (s.loai !== 'anh') {
      if (Array.isArray(p.chuKhoa) && !p.chuKhoa.length) return { event: s };
      return { field: 'chuKhoa', error: 'Chữ khoá chỉ dùng cho sự kiện gửi ảnh.' };
    }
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
  return { event: s };
}

// An id from a name: no marks, lower case, letters and digits joined by "-", at most 40 characters ("Quà Tết 2027" → "qua-tet-2027")
export function slugOf(ten) {
  const s = String(ten ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s || 'su-kien';
}

/** Whether an event takes entries now: { open, reason } with reason 'tat' (switched off) | 'chua-mo' | 'da-dong' | null. Times are compared as text, they all carry +07:00. */
export function eventOpen(ev, now = Date.now()) {
  if (!ev || !ev.bat) return { open: false, reason: 'tat' };
  const t = siteNowSeconds(now);
  if (ev.moLuc && t < ev.moLuc) return { open: false, reason: 'chua-mo' };
  if (ev.dongLuc && t >= ev.dongLuc) return { open: false, reason: 'da-dong' };
  return { open: true, reason: null };
}

/** 'dang-mo' | 'sap-mo' (on, not yet open) | 'da-dong' (closed, or switched off). */
export function phaseOf(ev, now = Date.now()) {
  const e = eventOpen(ev, now);
  return e.open ? 'dang-mo' : e.reason === 'chua-mo' ? 'sap-mo' : 'da-dong';
}

// "20:00 ngày 11/12/2026" from "2026-12-11T20:00:00+07:00"
export const momentText = (iso) => `${iso.slice(11, 16)} ngày ${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// The sentence for a refusal of an entry: `reason` is the code of eventOpen (or 'chan' for a blocked Gmail)
export function refusalText(reason, ev) {
  const ten = ev && ev.ten ? ` “${ev.ten}”` : '';
  if (reason === 'chua-mo') return `Sự kiện${ten} chưa mở${ev && ev.moLuc ? `, mở lúc ${momentText(ev.moLuc)}` : ''}.`;
  if (reason === 'da-dong') return `Sự kiện${ten} đã đóng${ev && ev.dongLuc ? ` lúc ${momentText(ev.dongLuc)}` : ''}.`;
  if (reason === 'chan') return 'Gmail này không nhận quà chia sẻ được. Cần hỏi thêm thì liên hệ quản trị viên.';
  return `Sự kiện${ten} hiện chưa bật.`;
}

/** What the player's page may know about an event (no keywords, no creator). `trangThai`: dang-mo | sap-mo | da-dong; `reason`: tat | chua-mo | da-dong | null. */
export function publicEvent(ev, now = Date.now()) {
  const e = eventOpen(ev, now);
  return {
    id: ev.id, loai: ev.loai, ten: ev.ten, loiDan: ev.loiDan, tenQua: ev.tenQua, thuTu: ev.thuTu,
    open: e.open, reason: e.reason, trangThai: phaseOf(ev, now), moLuc: ev.moLuc, dongLuc: ev.dongLuc,
  };
}

/** What the editor shows of an event: everything stored, plus `trangThai`: tat | dang-mo | sap-mo | da-dong. Keywords only when `withKeywords`. */
export function adminEvent(ev, now = Date.now(), withKeywords = true) {
  const e = eventOpen(ev, now);
  const { chuKhoa, ...rest } = ev;
  return {
    ...rest, ...(withKeywords && chuKhoa ? { chuKhoa: [...chuKhoa] } : {}),
    open: e.open, reason: e.reason, trangThai: ev.bat ? phaseOf(ev, now) : 'tat',
  };
}
