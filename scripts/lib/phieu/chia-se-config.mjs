// chia-se-config.mjs — settings and constants of "Quà chia sẻ": a player shares the game on Facebook / Zalo / a group, sends one
// screenshot of it and gets one gift once a reviewer marks the picture Đạt. Lives beside the tickets of Phiếu Bé Ngoan and keeps its
// files in the same folder (DATA_DIR):
//   chia-se.json          the pictures sent (server writes)         su-kien.json  the events and their settings (server writes, scanner reads chuKhoa)
//   chia-se-chan.json     blocked Gmail addresses (server writes)   chia-se-anh/<id>.<ext> the original pictures (never served publicly)
//   chia-se-quet/<id>.json  what the scanner found (scanner writes) chia-se-quet/<id>.xem.webp  the small picture reviewers look at (scanner writes)
import { join } from 'node:path';
import { DATA_DIR } from './phieu-config.mjs';
import { eventOpen, SHARE_EVENT } from './su-kien-config.mjs';

export const SHARE_FILE = join(DATA_DIR, 'chia-se.json');
export const BLOCK_FILE = join(DATA_DIR, 'chia-se-chan.json');
export const PHOTO_DIR = join(DATA_DIR, 'chia-se-anh');
export const SCAN_DIR = join(DATA_DIR, 'chia-se-quet');

// Every picture carries the id of its event (`suKien`); the one-per-Gmail / one-per-character rules apply per event. The events and their
// settings are in the register (su-kien-store.mjs). A picture without an id belongs to the first share event.
export const DEFAULT_EVENT = SHARE_EVENT;
export const SHARE_ID_RE = /^[a-z0-9]{6,20}$/;
// States of a picture: waiting, accepted (the gift is owed), refused (the player may send another picture)
export const SHARE_STATES = { cho: 'Đang chờ', dat: 'Đạt', khong: 'Không đạt' };
// A picture the scanner rates at or above this is shown covered (nhay-cam) and is never approved in bulk
export const NSFW_AT = 0.5;
export const REPLY_MAX = 160;
export const BLOCK_REASON_MAX = 120;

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
