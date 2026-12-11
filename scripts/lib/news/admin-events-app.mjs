// admin-events-app.mjs — the browser side of two screens of /quan-tri that belong to the gift-ticket part: "Quà chia sẻ" (review of the
// pictures players send for a gift) and "Sự kiện" (the events of the ticket site: switch, schedule, rules, code). Like adminParts it is
// serialised into the page next to adminApp (never run on the server) and receives the frame's helpers as K, so every screen shares one
// set of sign-in, game and screen state.
// It talks only to /quan-tri/api/*; the server re-checks every permission and every field, so nothing here is a security boundary —
// it only keeps the screens honest (the e-mail, the block buttons and the "Sự kiện" screen exist only for the manager right).
// No inline event attributes anywhere: the page's Content-Security-Policy would block them.

export function adminEvents(K) {
  const { $, $$, esc, api, toast, can, gp, header, app, I, fmtTime } = K;
  const ic = K.svgIcon;
  const P = {
    alert: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>'),
    info: ic('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5h.01"/>'),
    mail: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
    undo: ic('<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>'),
    ban: ic('<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>'),
    plus: ic('<path d="M12 5v14M5 12h14"/>'),
    download: ic('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>'),
    back: ic('<path d="M19 12H5M11 18l-6-6 6-6"/>'),
    zoomIn: ic('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4M11 8v6M8 11h6"/>'),
    zoomOut: ic('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4M8 11h6"/>'),
    pen: ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
    key: ic('<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>'),
    img: ic('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>'),
  };
  const fmtNum = (n) => Number(n || 0).toLocaleString('vi-VN');
  const loading = (txt) => `<main class="wrap"><p class="sh-hint" style="padding:40px 0">${txt}</p></main>`;
  const failBox = (msg) => `<div class="sh-note danger" role="alert">${P.alert}<div>${esc(msg)}</div></div>`;

  // what the server calls things, in the words of the screens
  const KIND = { phieu: 'Phiếu xin quà', anh: 'Gửi ảnh nhận quà' };
  const KIND_HELP = {
    phieu: 'Người chơi ghi các món quà muốn nhận (tối đa 10 dòng) và ghi chú. Bạn trả quà trong game rồi bấm Đã trả ở màn Phiếu Bé Ngoan.',
    anh: 'Người chơi nhập tên nhân vật, chọn server và gửi 1 ảnh chụp đã chia sẻ. Bạn xem ảnh rồi bấm Đạt hoặc Không đạt ở màn Quà chia sẻ.',
  };
  const LIMIT = { 'moi-ngay': 'Mỗi ngày 1 lần', 'mot-lan': '1 lần cả sự kiện' };
  // trangThai of the admin list: tat | dang-mo | sap-mo | da-dong
  const STATE = { tat: ['Tắt', 'outline'], 'dang-mo': ['Đang mở', 'sh-b-ok'], 'sap-mo': ['Sắp mở', 'sh-b-info'], 'da-dong': ['Đã đóng', 'sh-b-danger'] };
  const stateChip = (e) => { const s = STATE[e.trangThai] || [e.trangThai, 'outline']; return `<span class="sh-badge dot ${s[1]}">${esc(s[0])}</span>`; };
  const SHARE_ST = { cho: ['Đang chờ', 'sh-b-warn'], dat: ['Đạt', 'sh-b-ok'], khong: ['Không đạt', 'sh-b-danger'] };
  const PRESETS = ['Ảnh không đúng bài chia sẻ', 'Ảnh bị mờ, không đọc được', 'Thiếu tên nhân vật hoặc server', 'Ảnh đã dùng rồi'];
  const REPLY_MAX = 160;
  const BATCH = 200; // pictures one bulk approval may name
  const PAGE = 24; // cards drawn at a time (the server sends up to 400; each card loads the whole picture)
  const when = (e) => `${e.moLuc ? 'Mở ' + fmtTime(e.moLuc) : 'Mở ngay'} · ${e.dongLuc ? 'Đóng ' + fmtTime(e.dongLuc) : 'Không hẹn đóng'}`;

  const loadEvents = () => api('GET', '/su-kien');

  // Closing is announced to players for 3 hours: an open event whose closing time is less than 3 hours away shows the countdown strip on the
  // player page. Times here are Vietnam time as "YYYY-MM-DDTHH:mm" (the admin's clock + 7 hours, read as UTC).
  const CLOSE_NOTICE_MS = 3 * 3600e3;
  const vnMinute = (offsetMs) => new Date(Date.now() + 7 * 3600e3 + offsetMs).toISOString().slice(0, 16);
  const closingSoon = (e) => e.bat && e.trangThai === 'dang-mo' && Boolean(e.dongLuc) && e.dongLuc.slice(0, 16) <= vnMinute(CLOSE_NOTICE_MS);

  // ---------- Quà chia sẻ: review ----------
  // Judge by hand: open the picture, then Đạt or Không đạt (with a short reply the player reads). Many waiting pictures at once:
  // tick them (or "Chọn tất cả đang hiện") and approve the ticked ones in one go.
  const shareView = { su: '', st: 'cho' };

  async function renderShare() {
    K.cleanupEditor();
    const mine = K.screen();
    const g = K.game();
    app.innerHTML = header('chiase') + loading('Đang tải ảnh chờ duyệt…');
    const full = can('phieu-be-ngoan', 'quan-ly'); // e-mail, block and CSV are the manager's
    const imgUrl = (id) => '/quan-tri/api' + gp('/qua-chia-se/anh/' + id);
    const stale = () => mine !== K.screen() || !K.me();

    const er = await loadEvents();
    if (stale()) return;
    if (!er.ok) { if (er.status !== 401) $('main').innerHTML = failBox(er.data.error); return; }
    const events = er.data.items.filter((e) => e.loai === 'anh');
    if (!events.length) {
      $('main').innerHTML = `${K.gameHead(g, 'chiase')}<div class="sh-card"><div class="sh-card-b qc-empty">${P.img}<h3>Chưa có sự kiện gửi ảnh nào</h3><p>${full ? 'Vào mục Sự kiện, bấm Thêm sự kiện và chọn loại Gửi ảnh nhận quà.' : 'Nhờ Quản lý tạo sự kiện loại Gửi ảnh nhận quà.'}</p></div></div>`;
      K.paintHead();
      return;
    }
    if (!events.some((e) => e.id === shareView.su)) shareView.su = (events.find((e) => e.bat) || events[0]).id;

    let data = null; // the last answer of GET qua-chia-se
    let items = []; // data.items, edited in place as pictures are judged
    let shown = PAGE;
    let blocked = null; // number of blocked Gmail (manager only)
    const sel = new Set();
    const evOf = () => events.find((e) => e.id === shareView.su);
    const byId = (id) => items.find((t) => t.id === id);

    const load = async () => {
      const r = await api('GET', `/qua-chia-se?su-kien=${encodeURIComponent(shareView.su)}&st=${shareView.st}`);
      if (stale()) return null;
      if (!r.ok) { if (r.status !== 401) $('#qc-list').innerHTML = failBox(r.data.error || 'Không tải được danh sách.'); return null; }
      return r.data;
    };

    const waitingShown = () => items.slice(0, shown).filter((t) => t.st === 'cho');
    const pill = (t) => { const s = SHARE_ST[t.st] || [esc(t.st), '']; return `<span class="sh-badge dot ${s[1]}">${s[0]}</span>`; };

    function cardMain(t) {
      const e = evOf();
      const who = esc(t.acc);
      const done = t.st !== 'cho';
      return `<div class="qc-top"><b class="qc-name">${who}</b>${pill(t)}</div>
<div class="qc-meta"><span>Máy chủ ${esc(t.serverTen || t.server)}</span><span class="sh-num">Gửi ${fmtTime(t.luc)}</span></div>
${full ? `<div class="qc-mail">${P.mail}<span>${esc(t.email)}</span>${t.biChan ? '<span class="sh-badge sh-b-danger">Đã chặn</span>' : ''}</div>` : (t.biChan ? '<div class="qc-mail"><span class="sh-badge sh-b-danger">Đã chặn</span></div>' : '')}
${done && t.xuLyBoi ? `<div class="qc-by">${esc(t.xuLyBoi)} · ${fmtTime(t.xuLyLuc)}</div>` : ''}
${t.phanHoi ? `<div class="pt-reply">${esc(t.phanHoi)}</div>` : ''}
${t.st === 'dat' && t.code ? `<div class="qc-code">${P.key}<span>Code đã ghi vào phiếu: <b>${esc(t.code)}</b></span></div>` : ''}
<div class="qc-acts" data-acts="${esc(t.id)}">${t.st === 'cho'
    ? `<button type="button" class="sh-btn sh-btn-primary qc-btn" data-ok="${esc(t.id)}"${t.biChan ? ' disabled title="Gmail này đã bị chặn, không duyệt Đạt được"' : ''}>${I.check} Đạt</button><button type="button" class="sh-btn qc-btn" data-no="${esc(t.id)}">Không đạt</button>`
    : `<button type="button" class="sh-btn sh-btn-ghost qc-btn" data-back="${esc(t.id)}">${P.undo} Đưa về Đang chờ</button>`}
${full ? (t.biChan ? `<button type="button" class="sh-btn sh-btn-ghost qc-btn" data-unban="${esc(t.id)}">Bỏ chặn Gmail</button>` : `<button type="button" class="sh-btn sh-btn-ghost sh-danger qc-btn" data-ban="${esc(t.id)}">${P.ban} Chặn Gmail</button>`) : ''}</div>`;
    }
    const cardHtml = (t) => `<article class="qc-card${sel.has(t.id) ? ' sel' : ''}" data-id="${esc(t.id)}">
<div class="qc-pic"><button type="button" class="qc-img" data-view="${esc(t.id)}" aria-label="Phóng to ảnh của ${esc(t.acc)}"><img src="${imgUrl(t.id)}" alt="Ảnh chia sẻ của ${esc(t.acc)}" loading="lazy" decoding="async"></button>
${t.st === 'cho' ? `<label class="qc-tick"><input type="checkbox" data-tick="${esc(t.id)}"${sel.has(t.id) ? ' checked' : ''}><span class="sh-sr">Chọn ảnh của ${esc(t.acc)}</span></label>` : ''}</div>
<div class="qc-main">${cardMain(t)}</div></article>`;

    // the filter bar and the counts
    function segHtml() {
      const c = data.counts.st;
      return ['cho', 'dat', 'khong', 'all'].map((s) => `<button type="button" aria-pressed="${shareView.st === s}" data-st="${s}">${s === 'all' ? 'Tất cả' : SHARE_ST[s][0]}<span class="n sh-num">${fmtNum(c[s])}</span></button>`).join('');
    }
    function evLineHtml() {
      const e = evOf();
      return `${stateChip(e)}<span>${esc(when(e))}</span><span>Giới hạn: ${esc(LIMIT[e.gioiHan] || LIMIT['moi-ngay'])}</span><span>Quà: ${esc(e.tenQua || '—')}</span>${full ? `<span>${e.code ? 'Có code' : 'Không dùng code'}</span>` : ''}`;
    }
    function allBoxHtml() {
      const w = waitingShown();
      if (!w.length) return '';
      const all = w.every((t) => sel.has(t.id));
      return `<label class="qc-all"><input type="checkbox" id="qc-all"${all ? ' checked' : ''}><span>Chọn tất cả đang hiện (${fmtNum(w.length)})</span></label>`;
    }
    function listHtml() {
      if (!items.length) {
        return `<div class="sh-card"><div class="sh-card-b qc-empty">${P.img}<h3>${data.counts.st.all ? 'Không có ảnh nào khớp bộ lọc' : 'Chưa có ai gửi ảnh'}</h3><p>${data.counts.st.all ? 'Đổi trạng thái ở trên để xem ảnh khác.' : 'Ảnh người chơi gửi sẽ hiện ở đây.'}</p></div></div>`;
      }
      const part = items.slice(0, shown);
      return `<div class="qc-grid" id="qc-grid">${part.map(cardHtml).join('')}</div>
${items.length > shown ? `<div class="qc-more"><button type="button" class="sh-btn qc-btn" id="qc-more">Xem thêm ${fmtNum(Math.min(PAGE, items.length - shown))} ảnh (còn ${fmtNum(items.length - shown)})</button></div>` : ''}
${data.more ? `<div class="sh-note qc-trunc">${P.info}<div>Chỉ hiện 400 ảnh mới nhất của bộ lọc này. Xử lý bớt rồi bấm <button type="button" class="sh-btn sh-btn-sm" id="qc-reload">Tải lại</button> để thấy tiếp.</div></div>` : ''}`;
    }
    function barHtml() {
      const n = sel.size;
      return `<div class="qc-bar" id="qc-bar"${n ? '' : ' hidden'} role="region" aria-label="Duyệt hàng loạt"><span class="qc-bar-n" role="status">Đã chọn <b class="sh-num">${fmtNum(n)}</b> ảnh</span>
<button type="button" class="sh-btn qc-btn" id="qc-clear">Bỏ chọn</button><button type="button" class="sh-btn sh-btn-primary qc-btn" id="qc-bulk">${I.check} Đạt ${fmtNum(n)} phiếu đã chọn</button></div>`;
    }
    function paintBar() {
      const bar = $('#qc-bar');
      if (bar) bar.outerHTML = barHtml();
      const al = $('#qc-allwrap');
      if (al) al.innerHTML = allBoxHtml();
    }
    function paintSeg() {
      const s = $('#qc-seg');
      if (s) s.innerHTML = segHtml();
    }
    function paintList() {
      $('#qc-list').innerHTML = listHtml();
      paintBar();
    }

    function shell() {
      const e = evOf();
      $('main').innerHTML = `${K.gameHead(g, 'chiase')}
<div class="sh-toolbar pt-toolbar"><p class="pt-intro">Người chơi gửi ảnh đã chia sẻ ở trang phiếu. Bấm vào ảnh để xem to, rồi chọn <b>Đạt</b> hoặc <b>Không đạt</b> (kèm lời nhắn). Nhiều ảnh chờ thì tick chọn rồi duyệt một lần. Phát quà trong game xong thì người chơi tự thấy kết quả.</p>
${full ? `<div class="sh-r"><button type="button" class="sh-btn" id="qc-blocks">${P.ban} Gmail bị chặn<span class="sh-badge outline" id="qc-blockn"${blocked == null ? ' hidden' : ''}>${fmtNum(blocked || 0)}</span></button><a class="sh-btn" id="qc-csv" href="/quan-tri/api${gp('/qua-chia-se/csv')}?su-kien=${encodeURIComponent(shareView.su)}&st=${shareView.st}" download>${P.download} Xuất CSV</a></div>` : ''}</div>
<div class="sh-toolbar"><label class="sh-sr" for="qc-su">Sự kiện</label>${events.length > 1
    ? `<select id="qc-su" class="sh-select qc-su">${events.map((x) => `<option value="${esc(x.id)}"${x.id === shareView.su ? ' selected' : ''}>${esc(x.ten)}${x.bat ? '' : ' (tắt)'}</option>`).join('')}</select>`
    : `<b id="qc-su" class="qc-su1">${esc(e.ten)}</b>`}
<div class="sh-seg" role="group" aria-label="Lọc theo trạng thái" id="qc-seg">${segHtml()}</div><span id="qc-allwrap">${allBoxHtml()}</span></div>
<div class="qc-evline" id="qc-evline">${evLineHtml()}</div>
<div id="qc-list"></div>${barHtml()}`;
      K.paintHead();
      paintList();
    }

    async function reload(first) {
      sel.clear(); shown = PAGE;
      if (!first) $('#qc-list').innerHTML = '<p class="sh-hint" style="padding:24px 0">Đang tải…</p>';
      const d = await load();
      if (!d) return;
      data = d; items = d.items.slice();
      if (first) shell();
      else { paintSeg(); $('#qc-evline').innerHTML = evLineHtml(); const c = $('#qc-csv'); if (c) c.href = `/quan-tri/api${gp('/qua-chia-se/csv')}?su-kien=${encodeURIComponent(shareView.su)}&st=${shareView.st}`; paintList(); }
    }

    // one picture changed state: edit the local list and the counts, and redraw only that card
    function applied(item) {
      const t = byId(item.id);
      if (!t) return;
      const c = data.counts.st;
      if (c[t.st] != null) c[t.st] -= 1;
      c[item.st] = (c[item.st] || 0) + 1;
      Object.assign(t, { st: item.st, phanHoi: item.phanHoi, xuLyBoi: item.xuLyBoi, xuLyLuc: item.xuLyLuc });
      sel.delete(t.id);
      const card = document.querySelector(`.qc-card[data-id="${t.id}"]`);
      if (shareView.st !== 'all' && shareView.st !== t.st) {
        items = items.filter((x) => x.id !== t.id);
        if (card) card.remove();
        if (!items.length) paintList();
      } else if (card) {
        card.classList.remove('sel');
        card.querySelector('.qc-main').innerHTML = cardMain(t);
        const tk = card.querySelector('.qc-tick');
        if (tk && t.st !== 'cho') tk.remove();
      }
      paintSeg(); paintBar();
    }
    function markBlocked(email, on) {
      for (const t of items) {
        if (t.email !== email) continue;
        t.biChan = on;
        const card = document.querySelector(`.qc-card[data-id="${t.id}"] .qc-main`);
        if (card) card.innerHTML = cardMain(t);
      }
    }

    async function decide(id, st, phanHoi, btn) {
      if (btn) btn.disabled = true;
      const shownSt = (byId(id) || {}).st || '';
      const r = await api('POST', `/qua-chia-se/${id}`, { st, phanHoi: phanHoi || '', truoc: shownSt });
      if (stale()) return;
      if (!r.ok) {
        if (btn) btn.disabled = false;
        if (r.status !== 401) toast(r.data.error || 'Không đổi được trạng thái.');
        if (r.status === 409) await reload(false);
        return;
      }
      applied(r.data.item);
      toast(st === 'dat' ? 'Đã duyệt: Đạt' : st === 'khong' ? 'Đã duyệt: Không đạt' : 'Đã đưa ảnh về Đang chờ');
    }

    function openReply(id) {
      const acts = document.querySelector(`[data-acts="${id}"]`);
      if (!acts || acts.parentNode.querySelector('.qc-replybox')) return;
      acts.hidden = true;
      const box = document.createElement('div');
      box.className = 'qc-replybox';
      box.innerHTML = `<label class="qc-rl" for="rep-${esc(id)}">Lời nhắn cho người chơi (không bắt buộc)</label>
<div class="qc-presets">${PRESETS.map((p) => `<button type="button" class="sh-btn sh-btn-sm qc-preset" data-preset="${esc(p)}">${esc(p)}</button>`).join('')}</div>
<input class="sh-input qc-rin" id="rep-${esc(id)}" maxlength="${REPLY_MAX}" placeholder="Lý do, tối đa ${REPLY_MAX} ký tự" data-reply="${esc(id)}" autocomplete="off">
<div class="qc-rf"><span class="qc-count sh-num" aria-hidden="true">0/${REPLY_MAX}</span><button type="button" class="sh-btn qc-btn" data-no-cancel="${esc(id)}">Huỷ</button><button type="button" class="sh-btn sh-btn-danger qc-btn" data-no-ok="${esc(id)}">Xác nhận Không đạt</button></div>`;
      acts.parentNode.appendChild(box);
      box.querySelector('input').focus();
    }
    function closeReply(id) {
      const acts = document.querySelector(`[data-acts="${id}"]`);
      if (!acts) return;
      const box = acts.parentNode.querySelector('.qc-replybox');
      if (box) box.remove();
      acts.hidden = false;
    }

    // the picture in a window: whole picture first, tap to zoom in steps, scroll to move
    function viewer(id) {
      const t = byId(id);
      if (!t) return;
      const Z = [1, 2, 3, 4];
      let z = 0;
      K.openOverlay(`<div class="sh-dlg qc-view" role="dialog" aria-modal="true" aria-labelledby="qv-t"><div class="qc-view-h"><span id="qv-t"><b>${esc(t.acc)}</b> · ${esc(t.serverTen || t.server)} · ${fmtTime(t.luc)}</span>
<div class="qc-view-t"><button type="button" class="sh-btn qc-btn" id="qv-out" aria-label="Thu nhỏ">${P.zoomOut}</button><span class="qc-zoom sh-num" id="qv-z" aria-live="polite">100%</span><button type="button" class="sh-btn qc-btn" id="qv-in" aria-label="Phóng to">${P.zoomIn}</button><button type="button" class="sh-btn sh-btn-primary qc-btn" data-act="ovClose" data-autofocus>Đóng</button></div></div>
<div class="qc-view-b" id="qv-b"><img id="qv-i" src="${imgUrl(id)}" alt="Ảnh chia sẻ của ${esc(t.acc)}"></div></div>`);
      const img = $('#qv-i'), box = $('#qv-b');
      const apply = () => {
        const s = Z[z];
        if (s === 1) { img.style.width = ''; img.classList.remove('big'); } else { img.style.width = (s * 100) + '%'; img.classList.add('big'); }
        $('#qv-z').textContent = s * 100 + '%';
        $('#qv-in').disabled = z === Z.length - 1;
        $('#qv-out').disabled = z === 0;
        if (s === 1) { box.scrollLeft = 0; box.scrollTop = 0; }
      };
      $('#qv-in').addEventListener('click', () => { if (z < Z.length - 1) { z++; apply(); } });
      $('#qv-out').addEventListener('click', () => { if (z > 0) { z--; apply(); } });
      img.addEventListener('click', () => { z = z === 0 ? 1 : 0; apply(); });
      apply();
    }

    async function bulk() {
      const ids = [...sel].filter((id) => { const t = byId(id); return t && t.st === 'cho'; });
      if (!ids.length) return;
      K.confirmDlg({ title: `Duyệt Đạt ${fmtNum(ids.length)} phiếu?`, body: 'Người chơi sẽ thấy phiếu Đạt' + (evOf().code ? ' và mã code của sự kiện' : '') + '. Phiếu đã có người xử lý trước đó hoặc của Gmail bị chặn sẽ được bỏ qua.', ok: `Đạt ${fmtNum(ids.length)} phiếu`, danger: false }, async () => {
        const btn = $('#qc-bulk');
        if (btn) btn.disabled = true;
        let done = 0, skipped = 0, failed = '';
        for (let i = 0; i < ids.length; i += BATCH) {
          const r = await api('POST', '/qua-chia-se/duyet-nhom', { suKien: shareView.su, ids: ids.slice(i, i + BATCH) });
          if (stale()) return;
          if (!r.ok) { failed = r.data.error || 'Không duyệt được.'; break; }
          done += r.data.soLuong; skipped += r.data.boQua;
        }
        toast(`Đã duyệt Đạt ${fmtNum(done)} phiếu${skipped ? `, bỏ qua ${fmtNum(skipped)} (đã xử lý hoặc Gmail bị chặn)` : ''}${failed ? '. Dừng giữa chừng: ' + failed : ''}`);
        await reload(false);
      });
    }

    async function blocksDialog() {
      const r = await api('GET', '/qua-chia-se/chan');
      if (stale()) return;
      if (!r.ok) { if (r.status !== 401) toast(r.data.error || 'Không mở được danh sách chặn.'); return; }
      const rows = (list) => (list.length ? list.map((b) => `<li class="qc-blk-i"><div><b>${esc(b.email)}</b><small>${b.lyDo ? esc(b.lyDo) + ' · ' : ''}${esc(b.boi || '')} · ${fmtTime(b.luc)}</small></div><button type="button" class="sh-btn qc-btn" data-unblock="${esc(b.email)}">Bỏ chặn</button></li>`).join('') : '<li class="qc-blk-none">Chưa chặn Gmail nào.</li>');
      K.openOverlay(`<div class="sh-dlg qc-blk" role="dialog" aria-modal="true" aria-labelledby="qb-t"><div class="sh-dlg-b"><h2 id="qb-t">Gmail bị chặn</h2><p>Gmail trong danh sách này không gửi ảnh được ở mọi sự kiện. Bỏ chặn là gửi lại được ngay.</p></div>
<ul class="qc-blk-l" id="qb-l">${rows(r.data.items)}</ul><div class="sh-dlg-f"><button type="button" class="sh-btn" data-act="ovClose" data-autofocus>Đóng</button></div></div>`);
      blocked = r.data.items.length;
      const cnt = $('#qc-blockn');
      const setCount = () => { if (cnt) { cnt.hidden = false; cnt.textContent = fmtNum(blocked); } };
      setCount();
      $('#qb-l').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-unblock]');
        if (!b) return;
        const email = b.getAttribute('data-unblock');
        b.disabled = true;
        const res = await api('POST', '/qua-chia-se/bo-chan', { email });
        if (stale()) return;
        if (!res.ok) { b.disabled = false; if (res.status !== 401) toast(res.data.error || 'Không bỏ chặn được.'); return; }
        $('#qb-l').innerHTML = rows(res.data.items);
        blocked = res.data.items.length; setCount();
        markBlocked(email, false);
        toast('Đã bỏ chặn Gmail');
      });
    }

    // events of the screen: caught once on the list area (the cards come and go)
    function bind() {
      const main = $('main');
      main.addEventListener('click', async (e) => {
        const t = e.target;
        const q = (sel2) => t.closest(sel2);
        let b;
        if ((b = q('[data-st]'))) { shareView.st = b.getAttribute('data-st'); reload(false); return; }
        if ((b = q('[data-view]'))) { viewer(b.getAttribute('data-view')); return; }
        if ((b = q('[data-ok]'))) { decide(b.getAttribute('data-ok'), 'dat', '', b); return; }
        if ((b = q('[data-no]'))) { openReply(b.getAttribute('data-no')); return; }
        if ((b = q('[data-no-cancel]'))) { closeReply(b.getAttribute('data-no-cancel')); return; }
        if ((b = q('[data-no-ok]'))) {
          const id = b.getAttribute('data-no-ok');
          const inp = document.getElementById('rep-' + id);
          decide(id, 'khong', inp ? inp.value.trim() : '', b);
          return;
        }
        if ((b = q('[data-preset]'))) {
          const inp = b.closest('.qc-replybox').querySelector('input');
          inp.value = b.getAttribute('data-preset').slice(0, REPLY_MAX);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.focus();
          return;
        }
        if ((b = q('[data-back]'))) { decide(b.getAttribute('data-back'), 'cho', '', b); return; }
        if ((b = q('[data-ban]'))) {
          const tk = byId(b.getAttribute('data-ban'));
          if (!tk) return;
          K.confirmDlg({ title: 'Chặn Gmail này?', body: `${tk.email} sẽ không gửi được ảnh ở mọi sự kiện. Bỏ chặn lại ở nút Gmail bị chặn.`, ok: 'Chặn Gmail' }, async () => {
            const r = await api('POST', '/qua-chia-se/chan', { id: tk.id });
            if (stale()) return;
            if (!r.ok) { if (r.status !== 401) toast(r.data.error || 'Không chặn được.'); return; }
            blocked = r.data.items.length;
            const cnt = $('#qc-blockn'); if (cnt) { cnt.hidden = false; cnt.textContent = fmtNum(blocked); }
            markBlocked(tk.email, true);
            toast('Đã chặn Gmail');
          });
          return;
        }
        if ((b = q('[data-unban]'))) {
          const tk = byId(b.getAttribute('data-unban'));
          if (!tk) return;
          b.disabled = true;
          const r = await api('POST', '/qua-chia-se/bo-chan', { email: tk.email });
          if (stale()) return;
          if (!r.ok) { b.disabled = false; if (r.status !== 401) toast(r.data.error || 'Không bỏ chặn được.'); return; }
          blocked = r.data.items.length;
          const cnt = $('#qc-blockn'); if (cnt) { cnt.hidden = false; cnt.textContent = fmtNum(blocked); }
          markBlocked(tk.email, false);
          toast('Đã bỏ chặn Gmail');
          return;
        }
        if (q('#qc-more')) { shown += PAGE; paintList(); return; }
        if (q('#qc-reload')) { reload(false); return; }
        if (q('#qc-clear')) { sel.clear(); $$('[data-tick]').forEach((x) => { x.checked = false; x.closest('.qc-card').classList.remove('sel'); }); paintBar(); return; }
        if (q('#qc-bulk')) { bulk(); return; }
        if (q('#qc-blocks')) { blocksDialog(); return; }
      });
      main.addEventListener('change', (e) => {
        const t = e.target;
        if (t.id === 'qc-su') { shareView.su = t.value; reload(false); return; }
        if (t.id === 'qc-all') {
          for (const w of waitingShown()) { if (t.checked) sel.add(w.id); else sel.delete(w.id); }
          $$('[data-tick]').forEach((x) => { x.checked = sel.has(x.getAttribute('data-tick')); x.closest('.qc-card').classList.toggle('sel', x.checked); });
          paintBar();
          return;
        }
        const id = t.getAttribute && t.getAttribute('data-tick');
        if (id) {
          if (t.checked) sel.add(id); else sel.delete(id);
          t.closest('.qc-card').classList.toggle('sel', t.checked);
          paintBar();
        }
      });
      // a picture that failed to load (a weak phone connection) is asked for once more
      main.addEventListener('error', (e) => {
        const t = e.target;
        if (t && t.tagName === 'IMG' && t.closest('.qc-card') && !t.dataset.retry) { t.dataset.retry = '1'; setTimeout(() => { if (t.isConnected) t.src = t.src; }, 1500); }
      }, true);
      main.addEventListener('input', (e) => {
        const t = e.target;
        if (t.classList && t.classList.contains('qc-rin')) t.closest('.qc-replybox').querySelector('.qc-count').textContent = `${t.value.length}/${REPLY_MAX}`;
      });
    }

    await reload(true);
    if (stale() || !data) return;
    bind();
    if (full) {
      api('GET', '/qua-chia-se/chan').then((r) => {
        if (stale() || !r.ok) return;
        blocked = r.data.items.length;
        const cnt = $('#qc-blockn');
        if (cnt) { cnt.hidden = false; cnt.textContent = fmtNum(blocked); }
      });
    }
  }

  // ---------- Sự kiện: manager ----------
  // The events of the ticket site. A new event starts switched off; switching one off hides it from players who have nothing in it
  // (those who do keep their history). Nothing is deleted: an event only ever goes off.
  async function renderEvents() {
    K.cleanupEditor();
    const mine = K.screen();
    const g = K.game();
    app.innerHTML = header('sukien') + loading('Đang tải sự kiện…');
    const stale = () => mine !== K.screen() || !K.me();
    let d = null;
    let mode = { m: 'list' }; // list | pick | form { id | null, loai }

    const load = async () => {
      const r = await loadEvents();
      if (stale()) return false;
      if (!r.ok) { if (r.status !== 401) $('main').innerHTML = failBox(r.data.error); return false; }
      d = r.data;
      return true;
    };
    const kindName = (id) => ((d.loai || []).find((x) => x.id === id) || {}).ten || KIND[id] || id;

    function listView() {
      const rows = d.items.slice().sort((a, b) => a.thuTu - b.thuTu);
      $('main').innerHTML = `${K.gameHead(g, 'sukien')}
<div class="sh-toolbar pt-toolbar"><p class="pt-intro">Mỗi sự kiện là một tab trên trang phiếu của người chơi. Công tắc bật hoặc tắt từng sự kiện; sự kiện tắt hoặc đã đóng bị ẩn với mọi người, người đã gửi vẫn xem lại phần của mình trong tab Lịch sử.</p>
<div class="sh-r"><button type="button" class="sh-btn sh-btn-primary" id="ev-add">${P.plus} Thêm sự kiện</button></div></div>
<div class="sh-card sh-tbl-wrap"><table class="sh-table pt-table ev-table"><thead><tr><th>Sự kiện</th><th>Trạng thái</th><th>Thời gian</th><th>Giới hạn</th><th>Code</th><th>Số gửi</th><th class="t-r">Bật / sửa</th></tr></thead><tbody>
${rows.map((e) => `<tr data-id="${esc(e.id)}"><td class="ev-name"><b>${esc(e.ten)}</b><small>${esc(kindName(e.loai))} · <span class="sh-mono">${esc(e.id)}</span></small></td>
<td>${stateChip(e)}</td>
<td class="ev-when"><span>${e.moLuc ? 'Mở ' + fmtTime(e.moLuc) : 'Mở ngay khi bật'}</span><span>${e.dongLuc ? 'Đóng ' + fmtTime(e.dongLuc) : 'Không hẹn đóng'}</span>${closingSoon(e) ? '<span class="pt-warn">Đang báo người chơi sắp đóng</span>' : ''}</td>
<td data-l="Giới hạn">${esc(LIMIT[e.gioiHan] || LIMIT['moi-ngay'])}</td>
<td data-l="Code">${e.code ? `<span class="sh-badge sh-b-info">${P.key} Có code</span>` : '<span class="sh-faint">Không</span>'}</td>
<td class="sh-num" data-l="Số gửi">${fmtNum(e.dem ? e.dem.tong : 0)}${e.dem && e.dem.cho ? ` <span class="pt-warn">(${fmtNum(e.dem.cho)} chờ)</span>` : ''}</td>
<td><div class="sh-acts ev-acts">${closingSoon(e) ? `<button type="button" class="sh-btn qc-btn" data-uncl="${esc(e.id)}">Hủy đóng</button>` : ''}<button type="button" role="switch" class="ev-sw" aria-checked="${e.bat ? 'true' : 'false'}" data-bat="${esc(e.id)}" aria-label="Bật sự kiện ${esc(e.ten)}"><i></i></button><button type="button" class="sh-btn qc-btn" data-edit="${esc(e.id)}">${P.pen} Sửa</button></div></td></tr>`).join('')}
${rows.length ? '' : '<tr class="sh-empty-tr"><td colspan="7" class="sh-empty-cell"><h3>Chưa có sự kiện</h3><p>Bấm Thêm sự kiện.</p></td></tr>'}
</tbody></table></div>`;
      K.paintHead();
    }

    function pickView() {
      $('main').innerHTML = `${K.gameHead(g, 'sukien')}
<div class="sh-toolbar"><button type="button" class="sh-btn sh-btn-ghost" id="ev-cancel">${P.back} Về danh sách</button></div>
<div class="sh-card"><div class="sh-card-h"><h2>Chọn loại sự kiện</h2></div><div class="sh-card-b ev-kinds">
${['phieu', 'anh'].map((k) => `<button type="button" class="ev-kind" data-kind="${k}"><b>${esc(kindName(k))}</b><span>${esc(KIND_HELP[k])}</span></button>`).join('')}</div></div>`;
      K.paintHead();
    }

    function formView() {
      const cur = mode.id ? d.items.find((x) => x.id === mode.id) : null;
      const loai = cur ? cur.loai : mode.loai;
      const e = cur || { ten: '', loiDan: '', tenQua: loai === 'anh' ? 'Gói quà chia sẻ' : '', moLuc: '', dongLuc: '', thuTu: '', gioiHan: 'moi-ngay', code: '' };
      const field = (name, label, control, help) => `<div class="ev-f"><label for="f-${name}">${label}</label>${control}<div class="ev-err" data-err="${name}" role="alert" hidden></div>${help ? `<p class="ev-help">${help}</p>` : ''}</div>`;
      const dt = (name, v, help) => field(name, name === 'moLuc' ? 'Mở lúc' : 'Đóng lúc', `<div class="ev-dt"><input class="sh-input" type="datetime-local" id="f-${name}" value="${esc(String(v || '').slice(0, 16))}"><button type="button" class="sh-btn sh-btn-ghost" data-clear="${name}">Xoá giờ</button></div>`, help);
      $('main').innerHTML = `${K.gameHead(g, 'sukien')}
<div class="sh-toolbar"><button type="button" class="sh-btn sh-btn-ghost" id="ev-cancel">${P.back} Về danh sách</button></div>
<div class="sh-card ev-formcard"><div class="sh-card-h"><h2>${cur ? `Sửa sự kiện “${esc(cur.ten)}”` : 'Thêm sự kiện'}</h2><span class="sh-badge outline">${esc(kindName(loai))}</span></div>
<form class="sh-card-b ev-form" id="ev-form" novalidate>
<div class="sh-note" id="ev-gen" role="alert" hidden></div>
${field('ten', 'Tên sự kiện', `<input class="sh-input" id="f-ten" maxlength="60" value="${esc(e.ten)}" autocomplete="off">`, 'Hiện làm tên tab trên trang phiếu. Mã nội bộ của sự kiện sinh từ tên và không đổi về sau.')}
${field('loiDan', 'Lời dặn cho người chơi', `<textarea class="sh-input" id="f-loiDan" maxlength="600" rows="4">${esc(e.loiDan)}</textarea>`, 'Hiện đầu tab của sự kiện, tối đa 600 ký tự. Để trống nếu không cần.')}
${field('tenQua', loai === 'anh' ? 'Tên gói quà (bắt buộc)' : 'Tên quà', `<input class="sh-input" id="f-tenQua" maxlength="60" value="${esc(e.tenQua)}" autocomplete="off">`, loai === 'anh' ? 'Ví dụ: Gói quà chia sẻ.' : 'Không bắt buộc.')}
<div class="ev-two">${dt('moLuc', e.moLuc, 'Giờ Việt Nam. Để trống = mở ngay khi bật.')}${dt('dongLuc', e.dongLuc, 'Giờ Việt Nam, phải sau giờ mở. Để trống = không hẹn đóng.')}</div>
${field('thuTu', 'Thứ tự tab', `<input class="sh-input ev-num" id="f-thuTu" type="number" inputmode="numeric" min="1" max="999" value="${esc(e.thuTu)}">`, `Số nhỏ đứng trước (1 đến 999).${cur ? '' : ' Để trống = xếp cuối.'}`)}
<fieldset class="ev-f ev-radio"><legend>Giới hạn gửi</legend>
${Object.keys(LIMIT).map((v) => `<label class="ev-opt"><input type="radio" name="gioiHan" value="${v}"${(e.gioiHan || 'moi-ngay') === v ? ' checked' : ''}><span>${LIMIT[v]}</span></label>`).join('')}
<div class="ev-err" data-err="gioiHan" role="alert" hidden></div>
<p class="ev-help">${loai === 'anh' ? 'Mỗi ngày: mỗi Gmail và mỗi nhân vật gửi 1 ảnh mỗi ngày. 1 lần: chỉ một ảnh cả sự kiện.' : 'Mỗi ngày: mỗi Gmail gửi 1 phiếu mỗi ngày. 1 lần: chỉ một phiếu cả sự kiện.'}</p></fieldset>
${field('code', 'Code của sự kiện', `<input class="sh-input" id="f-code" maxlength="64" value="${esc(e.code)}" autocomplete="off" spellcheck="false">`, 'Mã code được ghi vào phiếu lúc bấm Đạt. Đổi code chỉ áp dụng cho phiếu duyệt sau đó.' + (cur && cur.code ? '<br><button type="button" class="sh-btn" id="ev-apply" style="margin-top:8px">Áp code này cho các phiếu đã duyệt hôm nay</button>' : ''))}
<div class="ev-foot"><button type="button" class="sh-btn qc-btn" id="ev-cancel2">Huỷ</button><button type="submit" class="sh-btn sh-btn-primary qc-btn" id="ev-save">${cur ? 'Lưu thay đổi' : 'Tạo sự kiện'}</button></div>
</form></div>`;
      K.paintHead();
      const form = $('#ev-form');
      const showErr = (name, msg) => {
        const el = form.querySelector(`[data-err="${name}"]`);
        if (el) { el.textContent = msg; el.hidden = false; return true; }
        const gen = $('#ev-gen');
        gen.innerHTML = `${P.alert}<div></div>`; gen.querySelector('div').textContent = msg; gen.classList.add('danger'); gen.hidden = false;
        return false;
      };
      $$('[data-clear]', form).forEach((b) => b.addEventListener('click', () => { $('#f-' + b.getAttribute('data-clear')).value = ''; }));
      $('#ev-cancel2').addEventListener('click', () => { mode = { m: 'list' }; listView(); });
      const applyBtn = $('#ev-apply');
      if (applyBtn) applyBtn.addEventListener('click', async () => {
        if ($('#f-code').value.trim() !== cur.code) { showErr('code', 'Bấm “Lưu thay đổi” để lưu code mới trước, rồi mới áp được.'); return; }
        const c = await api('GET', `/su-kien/${cur.id}/ap-code-hom-nay`);
        if (stale()) return;
        if (!c.ok) { if (c.status !== 401) showErr('code', c.data.error || 'Không đếm được phiếu hôm nay.'); return; }
        const n = c.data.soLuong;
        if (!n) { toast('Hôm nay chưa có phiếu nào được duyệt.'); return; }
        K.confirmDlg({ title: `Áp code cho ${fmtNum(n)} phiếu?`, body: `Code hiện tại của sự kiện sẽ được ghi đè vào ${fmtNum(n)} phiếu đã duyệt hôm nay. Phiếu duyệt ngày khác giữ nguyên.`, ok: `Áp cho ${fmtNum(n)} phiếu`, danger: false }, async () => {
          const r = await api('POST', `/su-kien/${cur.id}/ap-code-hom-nay`, {});
          if (stale()) return;
          if (!r.ok) { if (r.status !== 401) showErr('code', r.data.error || 'Không áp được code.'); return; }
          toast(`Đã áp code cho ${fmtNum(r.data.soLuong)} phiếu`);
        });
      });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        $$('.ev-err', form).forEach((x) => { x.hidden = true; x.textContent = ''; });
        $('#ev-gen').hidden = true;
        const body = {
          ten: $('#f-ten').value.trim(), loiDan: $('#f-loiDan').value.trim(), tenQua: $('#f-tenQua').value.trim(),
          moLuc: $('#f-moLuc').value, dongLuc: $('#f-dongLuc').value,
          gioiHan: (form.querySelector('input[name="gioiHan"]:checked') || {}).value || 'moi-ngay',
          code: $('#f-code').value.trim(),
        };
        const th = $('#f-thuTu').value.trim();
        if (th) body.thuTu = th;
        if (!cur) body.loai = loai;
        const btn = $('#ev-save');
        btn.disabled = true;
        const r = await api('POST', cur ? `/su-kien/${cur.id}` : '/su-kien', body);
        if (stale()) return;
        btn.disabled = false;
        if (!r.ok) {
          if (r.status === 401) return;
          const f = r.data.field;
          const placed = showErr(f, r.data.error || 'Không lưu được sự kiện.');
          const inp = f && document.getElementById('f-' + f);
          if (placed && inp) inp.focus();
          return;
        }
        toast(cur ? `Đã lưu “${r.data.item.ten}”` : `Đã tạo “${r.data.item.ten}” (đang tắt, bật ở danh sách khi sẵn sàng)`);
        if (!(await load())) return;
        mode = { m: 'list' };
        listView();
      });
      const first = $('#f-ten');
      if (first && !cur) first.focus();
    }

    if (!(await load())) return;
    listView();
    const main = $('main');
    main.addEventListener('click', async (e) => {
      const t = e.target;
      let b;
      if (t.closest('#ev-add')) { mode = { m: 'pick' }; pickView(); return; }
      if (t.closest('#ev-cancel')) { mode = { m: 'list' }; listView(); return; }
      if ((b = t.closest('[data-kind]'))) { mode = { m: 'form', id: null, loai: b.getAttribute('data-kind') }; formView(); return; }
      if ((b = t.closest('[data-edit]'))) { mode = { m: 'form', id: b.getAttribute('data-edit') }; formView(); return; }
      if ((b = t.closest('[data-uncl]'))) {
        const ev = d.items.find((x) => x.id === b.getAttribute('data-uncl'));
        if (!ev) return;
        b.disabled = true;
        const r = await api('POST', `/su-kien/${ev.id}`, { dongLuc: '' });
        if (stale()) return;
        if (!r.ok) { b.disabled = false; if (r.status !== 401) toast(r.data.error || 'Không hủy được giờ đóng.'); return; }
        toast(`Đã hủy đóng “${ev.ten}”`);
        if (await load()) listView();
        return;
      }
      if ((b = t.closest('[data-bat]'))) {
        const id = b.getAttribute('data-bat');
        const ev = d.items.find((x) => x.id === id);
        if (!ev) return;
        const want = b.getAttribute('aria-checked') !== 'true';
        // an event that is open, with no closing time inside the next 3 hours: ask whether to announce the closing first
        const patch = async (body, done) => {
          b.disabled = true;
          const r = await api('POST', `/su-kien/${id}`, body);
          if (stale()) return;
          if (!r.ok) { b.disabled = false; if (r.status !== 401) toast(r.data.error || 'Không đổi được công tắc.'); return; }
          toast(done);
          if (await load()) listView();
        };
        if (!want && ev.bat && ev.trangThai === 'dang-mo' && !closingSoon(ev)) {
          let choice = 'now';
          K.openOverlay(`<div class="sh-dlg" role="alertdialog" aria-modal="true" aria-labelledby="ev-cl-t"><div class="sh-dlg-b"><h2 id="ev-cl-t">Tắt “${esc(ev.ten)}”?</h2><p>Báo trước thì người chơi thấy dòng cảnh báo đếm ngược 3 giờ rồi sự kiện tự đóng. Tắt ngay thì sự kiện đóng luôn.</p></div>
<div class="sh-dlg-f ev-cl-f"><button type="button" class="sh-btn" data-act="ovClose">Thôi</button><button type="button" class="sh-btn" data-act="ovOk" data-choice="now">Tắt ngay</button><button type="button" class="sh-btn sh-btn-primary" data-act="ovOk" data-choice="soon" data-autofocus>Đóng sau 3 giờ, báo người chơi</button></div></div>`, () => {
            if (choice === 'soon') patch({ dongLuc: vnMinute(CLOSE_NOTICE_MS) }, `Đã hẹn đóng “${ev.ten}” sau 3 giờ`);
            else patch({ bat: false }, `Đã tắt “${ev.ten}”`);
          });
          $('#overlay').querySelectorAll('[data-choice]').forEach((x) => x.addEventListener('click', () => { choice = x.getAttribute('data-choice'); }));
          return;
        }
        patch({ bat: want }, `${want ? 'Đã bật' : 'Đã tắt'} “${ev.ten}”`);
      }
    });
  }

  return { renderShare, renderEvents };
}
