// chia-se-scan.mjs — what the picture scanner (a separate program) found about each picture, and the group it puts a picture in.
// The scanner writes chia-se-quet/<id>.json = { phash, nsfw, chuKhoa: [..], trungVoi: [id..], xem, luc, loi? }; this server only
// reads it. A picture without a result is "chưa quét". The scanner never refuses a picture: it only labels and sorts, a person decides.
//   sach       a keyword was read, not 18+, not a copy of an earlier picture → may be approved in bulk
//   xem-ky     no keyword read, not scanned yet, or the scan failed → look at the picture
//   trung      the same picture (or nearly) as an earlier one
//   nhay-cam   18+ score at or above NSFW_AT → shown covered
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SCAN_DIR, SHARE_ID_RE, NSFW_AT } from './chia-se-config.mjs';

export const GROUPS = ['sach', 'xem-ky', 'trung', 'nhay-cam'];
export const GROUP_LABELS = { sach: 'Sạch', 'xem-ky': 'Xem kỹ', trung: 'Trùng', 'nhay-cam': 'Nhạy cảm' };
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/** The scan of one picture: null (not scanned yet) | { loi } | { nsfw, chuKhoa, trungVoi, coXem }. */
export async function readScan(id) {
  if (!SHARE_ID_RE.test(id)) return null;
  let raw;
  try {
    raw = JSON.parse(await readFile(join(SCAN_DIR, `${id}.json`), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    return { loi: 'Không đọc được kết quả quét.' };
  }
  if (!raw || typeof raw !== 'object') return { loi: 'Không đọc được kết quả quét.' };
  if (raw.loi) return { loi: String(raw.loi).slice(0, 200) };
  if (typeof raw.nsfw !== 'number' || !Number.isFinite(raw.nsfw)) return { loi: 'Kết quả quét thiếu điểm 18+.' };
  return { nsfw: raw.nsfw, chuKhoa: strings(raw.chuKhoa), trungVoi: strings(raw.trungVoi), coXem: typeof raw.xem === 'string' };
}

/** The group of a scan (see the top of this file). */
export function groupOf(scan) {
  if (!scan || scan.loi) return 'xem-ky';
  if (scan.nsfw >= NSFW_AT) return 'nhay-cam';
  if (scan.trungVoi.length) return 'trung';
  return scan.chuKhoa.length ? 'sach' : 'xem-ky';
}

/** The scans of many pictures at once: Map id → scan (null = not scanned). Reads a few dozen files at a time. */
export async function readScans(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 64) {
    const part = ids.slice(i, i + 64);
    const got = await Promise.all(part.map(readScan));
    part.forEach((id, k) => out.set(id, got[k]));
  }
  return out;
}

/** What a reviewer sees of a scan. */
export function scanView(scan) {
  if (!scan) return { trangThai: 'chua', nsfw: null, chuKhoa: [], trungVoi: [], coXem: false };
  if (scan.loi) return { trangThai: 'loi', loi: scan.loi, nsfw: null, chuKhoa: [], trungVoi: [], coXem: false };
  return { trangThai: 'xong', nsfw: Math.round(scan.nsfw * 1000) / 1000, chuKhoa: scan.chuKhoa, trungVoi: scan.trungVoi, coXem: scan.coXem };
}
