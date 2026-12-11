// chia-se-photo.mjs — the pictures players send for "Quà chia sẻ": the raw request body is written beside the data in
// chia-se-anh/<id>.<jpg|png|webp>. The name is the picture's id (never anything the player typed), the first bytes must really be
// that format, and nothing in this folder has a public address: only the editor API hands a picture out, after a rights check.
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { IMAGE_TYPES, UPLOAD_MAX } from '../news/news-uploads.mjs';
import { PHOTO_DIR, SHARE_ID_RE } from './chia-se-config.mjs';

export const PHOTO_MAX = UPLOAD_MAX;
// A too-big picture is read and thrown away up to this size before the refusal is sent, so the phone gets the sentence instead of a
// dropped connection (a browser cannot read an answer while it is still sending); beyond it the connection is simply cut.
export const DRAIN_MAX = 25 * 1024 * 1024;
const PARALLEL_MAX = 4;
// A phone that sends no byte for this long is cut off, so a slow upload cannot hold one of the PARALLEL_MAX places for minutes.
export const IDLE_MS = 30_000;
const STALE_PART_MS = 3600e3;
let running = 0;

/** Removes picture files left half-written by a stopped process (`*.part` older than an hour). */
export async function cleanStaleParts(now = Date.now()) {
  let names;
  try { names = await readdir(PHOTO_DIR); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    if (!name.endsWith('.part')) continue;
    const s = await stat(join(PHOTO_DIR, name)).catch(() => null);
    if (s && s.isFile() && now - s.mtimeMs > STALE_PART_MS) { await rm(join(PHOTO_DIR, name), { force: true }).catch(() => {}); n++; }
  }
  return n;
}
cleanStaleParts().catch(() => {});
const EXT_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Reads and discards the rest of the request body, at most DRAIN_MAX bytes. → true when all of it was read. */
export async function drainBody(req) {
  let seen = 0;
  for await (const chunk of req) { seen += chunk.length; if (seen > DRAIN_MAX) return false; }
  return true;
}

/** The picture type of a Content-Type header, or null. */
export const photoKind = (req) => IMAGE_TYPES[String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()] || null;

/**
 * Writes the request body to a temporary file of picture `id`. The caller has checked the session, the Origin and the type.
 * → { id, ext, bytes, tmp, file } (file = where finishPhoto puts it) | { status, error }. After a refusal the caller closes the
 * connection when the body may still be arriving (413).
 */
export async function receivePhoto(req, id) {
  const kind = photoKind(req);
  if (!kind) return { status: 415, error: 'Chỉ nhận ảnh JPG, PNG hoặc WEBP.' };
  const tooBig = { status: 413, error: 'Ảnh lớn hơn 5 MB. Hãy chụp lại hoặc giảm kích thước rồi gửi lại.' };
  if (Number(req.headers['content-length']) > PHOTO_MAX) return tooBig;
  if (running >= PARALLEL_MAX) return { status: 503, error: 'Đang có nhiều ảnh gửi lên cùng lúc. Thử lại sau vài giây.' };
  running++;
  const file = join(PHOTO_DIR, `${id}.${kind.ext}`);
  const tmp = `${file}.part`;
  let fh = null;
  let timedOut = false;
  const idle = setTimeout(() => { timedOut = true; req.destroy(); }, IDLE_MS);
  try {
    await mkdir(PHOTO_DIR, { recursive: true });
    fh = await open(tmp, 'wx');
    let size = 0;
    let head = Buffer.alloc(0);
    let over = false;
    for await (const chunk of req) {
      idle.refresh();
      size += chunk.length;
      if (over) { if (size > DRAIN_MAX) break; continue; }
      if (size > PHOTO_MAX) {
        // too big: drop what was written and read (discard) the rest, so the answer can be read
        await fh.close(); fh = null;
        await rm(tmp, { force: true });
        over = true;
        continue;
      }
      if (head.length < 12) head = Buffer.concat([head, chunk.subarray(0, 12 - head.length)]);
      await fh.write(chunk);
    }
    if (over) return tooBig;
    await fh.close(); fh = null;
    if (size === 0) { await rm(tmp, { force: true }); return { status: 400, error: 'Chưa chọn ảnh hoặc file ảnh rỗng.' }; }
    if (!kind.ok(head)) {
      await rm(tmp, { force: true });
      return { status: 415, error: `File không phải ảnh ${kind.ext.toUpperCase()} thật (có thể chỉ đổi đuôi). Hãy chụp màn hình lại rồi gửi.` };
    }
    return { id, ext: kind.ext, bytes: size, tmp, file };
  } catch (e) {
    if (fh) await fh.close().catch(() => {});
    await rm(tmp, { force: true }).catch(() => {});
    if (timedOut) return { status: 408, error: 'Ảnh gửi quá chậm nên đã bị ngắt. Thử gửi lại khi sóng tốt hơn.' };
    throw e;
  } finally {
    clearTimeout(idle);
    running--;
  }
}

/** Gives the received picture its final name (a half-written file never has the final name). */
export const finishPhoto = (p) => rename(p.tmp, p.file);
/** Throws a received picture away (it was refused, or saving the list failed). */
export const dropPhoto = (p) => Promise.all([rm(p.tmp, { force: true }), rm(p.file, { force: true })]).catch(() => {});

/**
 * Answers a GET for the original of picture `id`. The caller has checked the rights.
 * → true when answered; false when there is no such picture.
 */
export async function sendPhoto(req, res, id, ext) {
  if (!SHARE_ID_RE.test(id) || !Object.hasOwn(EXT_MIME, ext)) return false;
  const file = join(PHOTO_DIR, `${id}.${ext}`);
  const type = EXT_MIME[ext];
  const s = await stat(file).catch(() => null);
  if (!s || !s.isFile()) return false;
  res.writeHead(200, {
    'Content-Type': type, 'Content-Length': s.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Content-Disposition': 'inline',
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
  return true;
}
