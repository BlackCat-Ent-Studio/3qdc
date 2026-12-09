// upload-links.mjs — one-time picture upload links for a member's own Claude (MCP tool link_tai_anh).
// A Claude cannot send a picture file through MCP (it would have to type the whole file as text), so the tool hands out a
// short-lived link instead:
//   GET  /tai-anh/<code>   a small page: the person picks pictures on their computer, the page sends them one by one
//   POST /tai-anh/<code>   the picture itself as the raw body (Content-Type image/jpeg|png|webp), e.g. from
//                          curl --data-binary @anh.png -H "Content-Type: image/png" <link>; answers { url, bytes } in JSON
// Each link: one game, the member who asked for it, 15 minutes, at most 20 pictures. Links live in memory only (a restart
// drops them; asking again is cheap). Pictures go through the same saveUpload as the admin page (5 MB, real JPG/PNG/WEBP
// checked by their first bytes), so they show up in ds_anh and can be used as anh_bia or <img src>.
import { randomBytes } from 'node:crypto';
import { uploadsOf } from '../../news/news-uploads.mjs';
import { appendAudit } from '../audit-log.mjs';
import { gameById } from '../games.mjs';

export const LINK_TTL_MS = 15 * 60e3;
export const LINK_USES = 20;
const LINKS_MAX = 200; // links alive at once, all members together
const PATH_RE = /^\/tai-anh\/([A-Za-z0-9_-]{32})$/;
const links = new Map(); // code → { gameId, who, exp, left }

function sweep(now = Date.now()) {
  for (const [k, v] of links) if (v.exp <= now || v.left <= 0) links.delete(k);
}

/** A new link for one game: { code, exp, uses }. `who` is the audit name ("<username> (Claude)"). */
export function createUploadLink(gameId, who, now = Date.now()) {
  sweep(now);
  if (links.size >= LINKS_MAX) return null;
  const code = randomBytes(24).toString('base64url'); // 32 characters, unguessable
  links.set(code, { gameId, who, exp: now + LINK_TTL_MS, left: LINK_USES });
  return { code, exp: now + LINK_TTL_MS, uses: LINK_USES };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', ...extra });
  res.end(body);
}
const json = (res, status, obj, extra) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj), extra);

function page(gameName, left, minutes) {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Tải ảnh lên · ${esc(gameName)}</title>
<style>body{margin:0;font:17px/1.5 system-ui,"Segoe UI",sans-serif;background:#f4ead6;color:#2a180c}main{max-width:560px;margin:0 auto;padding:28px 18px}
h1{font-size:24px;margin:0 0 6px}p{margin:6px 0}.n{color:#6b5640;font-size:15px}label.b{display:inline-block;margin:16px 0;padding:12px 20px;border:2px solid #a77a36;background:#8a2412;color:#fbecc9;font-weight:700;cursor:pointer}
label.b input{display:none}ul{list-style:none;padding:0;margin:8px 0}li{padding:8px 0;border-top:1px solid #d8c49b;word-break:break-all}.ok{color:#1f5228}.loi{color:#8a2412}code{background:#fff6e3;padding:1px 4px}</style></head>
<body><main><h1>Tải ảnh lên Tin tức · ${esc(gameName)}</h1>
<p>Chọn ảnh trên máy (JPG, PNG hoặc WEBP, mỗi ảnh tối đa 5 MB; nên khoảng 1200×675). Được chọn nhiều ảnh một lúc.</p>
<p class="n">Link này còn dùng được <b id="con">${left}</b> ảnh, hết hạn sau khoảng ${minutes} phút. Tải xong, quay lại nói với Claude "đã tải ảnh" — Claude dùng ds_anh để lấy ảnh vừa tải.</p>
<label class="b">Chọn ảnh từ máy<input type="file" id="f" accept="image/jpeg,image/png,image/webp" multiple></label>
<ul id="kq"></ul></main>
<script>
(function () {
  var f = document.getElementById('f'), kq = document.getElementById('kq'), con = document.getElementById('con');
  function dong(t, cls) { var li = document.createElement('li'); li.className = cls || ''; li.textContent = t; kq.appendChild(li); return li; }
  f.addEventListener('change', async function () {
    for (var i = 0; i < f.files.length; i++) {
      var file = f.files[i], li = dong('Đang tải ' + file.name + '…');
      try {
        var r = await fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
        var d = await r.json().catch(function () { return {}; });
        if (r.ok && d.url) { li.className = 'ok'; li.textContent = '✓ ' + file.name + ' → ' + d.url; if (d.left != null) con.textContent = d.left; }
        else { li.className = 'loi'; li.textContent = '✗ ' + file.name + ': ' + (d.error || ('lỗi ' + r.status)); }
      } catch (e) { li.className = 'loi'; li.textContent = '✗ ' + file.name + ': mất kết nối, thử lại.'; }
    }
    f.value = '';
  });
})();
</script></body></html>`;
}

/** Answers /tai-anh/<code>; returns false for any other address. */
export async function handleUploadLink(req, res, pathname) {
  const m = PATH_RE.exec(pathname);
  if (!m) return false;
  sweep();
  const link = links.get(m[1]);
  if (!link) {
    if (req.method === 'POST') { json(res, 410, { error: 'Link đã hết hạn hoặc đã dùng hết. Nhờ Claude tạo link mới (link_tai_anh).' }, { Connection: 'close' }); return true; }
    send(res, 410, 'text/html; charset=utf-8', '<!doctype html><meta charset="utf-8"><title>Link hết hạn</title><p style="font:17px system-ui;padding:24px">Link tải ảnh đã hết hạn hoặc đã dùng hết. Nhờ Claude tạo link mới.</p>');
    return true;
  }
  const game = gameById(link.gameId);
  if (req.method === 'GET' || req.method === 'HEAD') {
    send(res, 200, 'text/html; charset=utf-8', req.method === 'HEAD' ? undefined : page(game ? game.name : link.gameId, link.left, Math.max(1, Math.round((link.exp - Date.now()) / 60e3))));
    return true;
  }
  if (req.method !== 'POST') { json(res, 405, { error: 'Chỉ nhận GET hoặc POST.' }, { Allow: 'GET, POST' }); return true; }
  link.left--; // counted before saving: a refused or broken picture also uses one of the 20
  let r;
  try {
    r = await uploadsOf(link.gameId).saveUpload(req);
  } catch (e) {
    console.error('[tai-anh] save failed:', e && e.message ? e.message : e);
    json(res, 500, { error: 'Không lưu được ảnh. Thử lại sau.' }, { Connection: 'close' });
    return true;
  }
  if (r.error) { json(res, r.status || 400, { error: r.error, left: Math.max(0, link.left) }, { Connection: 'close' }); return true; }
  await appendAudit({ ai: link.who, qua: 'claude', viec: 'tin-tuc-tai-anh', doiTuong: r.url, game: link.gameId, phan: 'tin-tuc', chiTiet: `${r.bytes} byte, qua link tải ảnh` });
  json(res, 200, { url: r.url, bytes: r.bytes, left: Math.max(0, link.left) });
  return true;
}
