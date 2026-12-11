// check-qua-chia-se-ngay.mjs — the sending limit of an event (`gioiHan`): 'moi-ngay' (one entry per Gmail per Vietnam day, and for pictures
// one per character + server per day) and 'mot-lan' (one for the whole event). The stores take the time as an argument, so days are
// moved by passing a later `now`; no server is started. It works in its own temporary data folder and removes it.
//   node verify/quan-tri/check-qua-chia-se-ngay.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'kt-ngay-'));
process.env.DATA_ROOT = root;
process.env.NEWS_INSECURE_COOKIE = '1';
let n = 0;
const ok = (name) => { n++; console.log(`ok   ${name}`); };

try {
  const { DATA_DIR } = await import('../../scripts/lib/phieu/phieu-config.mjs');
  const { listEvents, createEvent, updateEvent } = await import('../../scripts/lib/phieu/su-kien-store.mjs');
  const { mayShare, addShare, setShareState, shareStanding, myShares, approveIds, applyCodeToday: applyShareCode } = await import('../../scripts/lib/phieu/chia-se-store.mjs');
  const { addPhieu, myPhieu, dayOf, playerView, trashPhieu, restorePhieu, setStatus, answerPhieu, applyCodeToday: applyTicketCode } = await import('../../scripts/lib/phieu/phieu-store.mjs');
  const { PHOTO_DIR } = await import('../../scripts/lib/phieu/chia-se-config.mjs');

  // an event register written by an older version: no `gioiHan` anywhere
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(join(DATA_DIR, 'su-kien.json'), JSON.stringify({ items: [
    { id: 'phieu-be-ngoan', loai: 'phieu', ten: 'Phiếu Bé Ngoan', bat: true, thuTu: 1, loiDan: '', tenQua: '', moLuc: '', dongLuc: '', taoLuc: '', taoBoi: '' },
    { id: 'qua-chia-se', loai: 'anh', ten: 'Quà chia sẻ', bat: true, thuTu: 2, loiDan: '', tenQua: 'Gói quà chia sẻ', moLuc: '', dongLuc: '', chuKhoa: ['x'], taoLuc: '', taoBoi: '' },
  ] }));
  const old = await listEvents();
  assert.deepEqual(old.map((e) => e.gioiHan), ['moi-ngay', 'moi-ngay'], 'an event without the field is daily');
  assert.ok(old.every((e) => !('chuKhoa' in e)), 'old keywords are dropped');
  let r = await createEvent({ loai: 'anh', ten: 'Một lần thôi', bat: true, gioiHan: 'mot-lan' }, 'kt');
  assert.equal(r.event.gioiHan, 'mot-lan'); const ONCE = r.event.id;
  r = await createEvent({ loai: 'phieu', ten: 'Phiếu một lần', bat: true, gioiHan: 'mot-lan' }, 'kt');
  const TONCE = r.event.id;
  assert.equal((await createEvent({ loai: 'anh', ten: 'Mặc định', bat: true }, 'kt')).event.gioiHan, 'moi-ngay', 'default is daily');
  assert.equal((await createEvent({ loai: 'anh', ten: 'Sai', gioiHan: 'tuan' }, 'kt')).field, 'gioiHan');
  assert.equal((await updateEvent(ONCE, { gioiHan: 'x' })).field, 'gioiHan');
  ok('limit field: old events are daily, new ones default to daily, mot-lan can be chosen, other values are refused');

  const DAY1 = Date.now();
  const DAY2 = DAY1 + 86400e3;
  const DAY3 = DAY1 + 2 * 86400e3;
  assert.notEqual(dayOf(DAY1), dayOf(DAY2));
  let seq = 0;
  const photo = (ext = 'png') => {
    const id = `kt${String(++seq).padStart(8, '0')}`;
    mkdirSync(PHOTO_DIR, { recursive: true });
    const file = join(PHOTO_DIR, `${id}.${ext}`);
    const tmp = `${file}.part`;
    writeFileSync(tmp, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    return { id, ext, bytes: 7, tmp, file };
  };
  // sends as the route does: the early check, then the real add
  const sendOk = async (email, acc, now, suKien = 'qua-chia-se', server = 'S1') => {
    const early = await mayShare(email, acc, server, now, suKien);
    assert.equal(early, null, `${email} ${acc} may send`);
    const p = photo();
    const res = await addShare({ id: p.id, email, ten: '', acc, server, photo: p, suKien }, now);
    assert.ok(res.item, `${email} ${acc} sent`);
    assert.ok(existsSync(join(PHOTO_DIR, `${p.id}.png`)));
    return res.item;
  };
  const blocked = async (email, acc, now, by, gioiHan, suKien = 'qua-chia-se', server = 'S1') => {
    const early = await mayShare(email, acc, server, now, suKien);
    assert.ok(early && early.clash, `${email} ${acc} is refused`);
    assert.equal(early.clash.by, by); assert.equal(early.clash.gioiHan, gioiHan);
    const p = photo();
    const res = await addShare({ id: p.id, email, ten: '', acc, server, photo: p, suKien }, now);
    assert.ok(res.clash && !res.item, 'addShare refuses too');
    assert.ok(!existsSync(join(PHOTO_DIR, `${p.id}.png`)) && !existsSync(`${join(PHOTO_DIR, p.id)}.png.part`), 'the refused picture is thrown away');
  };
  const events = await listEvents();
  const share = events.find((e) => e.id === 'qua-chia-se');

  // ---------- daily picture event ----------
  const a1 = await sendOk('a@x.vn', 'Nhân Vật A', DAY1);
  await blocked('a@x.vn', 'Nhân Vật Khác', DAY1, 'email', 'moi-ngay');
  await blocked('b@x.vn', 'nhân vật a', DAY1, 'acc', 'moi-ngay');
  await sendOk('c@x.vn', 'Nhân Vật A', DAY1, 'qua-chia-se', 'S2'); // the same name on another server is another character
  let st = shareStanding(await myShares('a@x.vn', 'qua-chia-se'), share, true, false, DAY1);
  assert.equal(st.coTheGui, false, 'sent today: cannot send again today'); assert.equal(st.phieu.id, a1.id); assert.equal(st.lichSu.length, 1);
  assert.deepEqual(Object.keys(st.lichSu[0]).filter((k) => ['id', 'ngay', 'luc', 'st', 'phanHoi', 'acc', 'server'].includes(k)).sort(), ['acc', 'id', 'luc', 'ngay', 'phanHoi', 'server', 'st']);
  assert.equal(st.lichSu[0].ngay, dayOf(DAY1));
  assert.ok(!('email' in st.lichSu[0]) && !('anh' in st.lichSu[0]));
  ok('moi-ngay: the same day blocks the same Gmail and the same character (any Gmail, case ignored); the other server is free; coTheGui is false');

  st = shareStanding(await myShares('a@x.vn', 'qua-chia-se'), share, true, false, DAY2);
  assert.equal(st.coTheGui, true, 'next day: may send'); assert.equal(st.phieu.id, a1.id, 'the newest picture is still shown');
  const a2 = await sendOk('a@x.vn', 'Nhân Vật A', DAY2);
  st = shareStanding(await myShares('a@x.vn', 'qua-chia-se'), share, true, false, DAY2);
  assert.deepEqual(st.lichSu.map((t) => t.id), [a2.id, a1.id], 'history is newest first'); assert.equal(st.coTheGui, false); assert.equal(st.phieu.id, a2.id);
  // the character is per day too, across two Gmails
  await blocked('d@x.vn', 'Nhân Vật A', DAY2, 'acc', 'moi-ngay');
  const d1 = await sendOk('d@x.vn', 'Nhân Vật D', DAY2);
  await blocked('e@x.vn', 'Nhân Vật D', DAY2, 'acc', 'moi-ngay');
  await sendOk('e@x.vn', 'Nhân Vật D', DAY3); // two days later the character is free again
  ok('moi-ngay: next day the same Gmail and character may send again; history lists both, newest first; one character cannot be fed by two Gmails on the same day');

  // Không đạt frees the slot the same day
  await setShareState(a2.id, 'khong', 'Ảnh mờ', 'kt');
  st = shareStanding(await myShares('a@x.vn', 'qua-chia-se'), share, true, false, DAY2);
  assert.equal(st.coTheGui, true, 'refused: may resend today'); assert.equal(st.phieu.st, 'khong'); assert.equal(st.phieu.phanHoi, 'Ảnh mờ');
  const a3 = await sendOk('a@x.vn', 'Nhân Vật A', DAY2);
  st = shareStanding(await myShares('a@x.vn', 'qua-chia-se'), share, true, false, DAY2);
  assert.equal(st.phieu.id, a3.id, 'the picture holding the place is shown'); assert.equal(st.lichSu.length, 3);
  const back = await setShareState(a2.id, 'cho', '', 'kt');
  assert.ok(back.conflict, 'the refused picture cannot be put back over the new one');
  // an earlier day's refused picture can be put back when that day is free: a1 (day 1) is waiting, so refuse then restore
  await setShareState(a1.id, 'khong', 'x', 'kt');
  assert.ok((await setShareState(a1.id, 'cho', '', 'kt')).item, 'day 1 had no other holder, so it can come back');
  // a picture accepted in bulk counts as holding the place too
  assert.deepEqual(await approveIds([a3.id, 'zzzzzz99'], 'kt', 'qua-chia-se'), [a3.id]);
  await blocked('a@x.vn', 'Nhân Vật A', DAY2, 'email', 'moi-ngay');
  assert.deepEqual(await approveIds([a3.id], 'kt', 'qua-chia-se'), [], 'not counted twice');
  assert.deepEqual(await approveIds([d1.id], 'kt', ONCE), [], 'another event is untouched');
  ok('Không đạt frees the Gmail and the character the same day; an accepted picture holds them; bulk approval takes only named waiting pictures of that event');

  // blocked / closed rules still win
  await updateEvent('qua-chia-se', { bat: false });
  assert.deepEqual(await mayShare('new@x.vn', 'Ai Đó', 'S1', DAY2, 'qua-chia-se'), { refused: 'tat' });
  assert.equal(shareStanding([], { ...share, bat: false }, false, false, DAY2).coTheGui, false, 'a closed event never says coTheGui');
  assert.equal(shareStanding([], share, true, true, DAY2).coTheGui, false, 'a blocked Gmail never says coTheGui');
  await updateEvent('qua-chia-se', { bat: true });

  // ---------- once-only picture event ----------
  const once = (await listEvents()).find((e) => e.id === ONCE);
  assert.equal(once.gioiHan, 'mot-lan');
  const o1 = await sendOk('m@x.vn', 'Một Lần', DAY1, ONCE);
  await blocked('m@x.vn', 'Khác', DAY1, 'email', 'mot-lan', ONCE);
  await blocked('m@x.vn', 'Một Lần', DAY2, 'email', 'mot-lan', ONCE);
  await blocked('n@x.vn', 'Một Lần', DAY3, 'acc', 'mot-lan', ONCE);
  st = shareStanding(await myShares('m@x.vn', ONCE), once, true, false, DAY3);
  assert.equal(st.coTheGui, false, 'mot-lan: still no the day after'); assert.equal(st.phieu.id, o1.id);
  await setShareState(o1.id, 'khong', 'Không đúng', 'kt');
  st = shareStanding(await myShares('m@x.vn', ONCE), once, true, false, DAY3);
  assert.equal(st.coTheGui, true, 'mot-lan: refused frees the place');
  await sendOk('m@x.vn', 'Một Lần', DAY3, ONCE);
  ok('mot-lan: blocks the next days too (Gmail and character); a refusal frees the place; coTheGui follows');

  // ---------- ticket events ----------
  const t1 = await addPhieu({ email: 'p@x.vn', ten: '', acc: 'P', server: 'S1', qua: ['q'], ghiChu: '' }, DAY1);
  assert.ok(t1.ok);
  assert.ok((await addPhieu({ email: 'p@x.vn', ten: '', acc: 'P', server: 'S1', qua: ['q'], ghiChu: '' }, DAY1)).already, 'daily: the same day is refused');
  assert.ok((await addPhieu({ email: 'p@x.vn', ten: '', acc: 'P', server: 'S1', qua: ['q'], ghiChu: '' }, DAY2)).ok, 'daily: the next day is allowed (the old rule)');
  assert.ok((await addPhieu({ email: 'p@x.vn', ten: '', acc: 'P', server: 'S1', qua: ['q'], ghiChu: '', suKien: TONCE, gioiHan: 'mot-lan' }, DAY1)).ok);
  assert.ok((await addPhieu({ email: 'p@x.vn', ten: '', acc: 'P', server: 'S1', qua: ['q'], ghiChu: '', suKien: TONCE, gioiHan: 'mot-lan' }, DAY2)).already, 'mot-lan: the next day is refused');
  assert.equal((await myPhieu('p@x.vn', DAY2)).lichSu.length, 2);
  // restoring a deleted ticket must not give a once-only event a second ticket
  const r1 = await addPhieu({ email: 'r@x.vn', ten: '', acc: 'R', server: 'S1', qua: ['q'], ghiChu: '', suKien: TONCE, gioiHan: 'mot-lan' }, DAY1);
  assert.ok(r1.ok);
  await trashPhieu(r1.item.id, 'kt');
  assert.ok((await addPhieu({ email: 'r@x.vn', ten: '', acc: 'R', server: 'S1', qua: ['q'], ghiChu: '', suKien: TONCE, gioiHan: 'mot-lan' }, DAY2)).ok, 'after the trash the player may send once');
  const refusedBack = await restorePhieu(r1.item.id);
  assert.match(refusedBack.conflict || '', /chỉ cho gửi một lần/, 'restoring a second ticket into a once-only event is refused with a reason');
  assert.equal((await myPhieu('r@x.vn', DAY2, TONCE)).lichSu.length, 1);
  // a daily event still restores when the player sent another one on another day
  const rd = await addPhieu({ email: 'r@x.vn', ten: '', acc: 'R', server: 'S1', qua: ['q'], ghiChu: '' }, DAY1);
  await trashPhieu(rd.item.id, 'kt');
  assert.ok((await addPhieu({ email: 'r@x.vn', ten: '', acc: 'R', server: 'S1', qua: ['q'], ghiChu: '' }, DAY2)).ok);
  assert.ok((await restorePhieu(rd.item.id)).item, 'daily: a ticket of another day comes back');
  ok('ticket events: daily = the old one a day per Gmail per event; mot-lan = one for the whole event (also when restoring from the trash)');

  // the code a player sees is the one written on the entry when it was given, never the event's current code
  const tk = (await myPhieu('p@x.vn', DAY2)).lichSu[0];
  assert.ok(!('code' in playerView({ ...tk, st: 'cho', code: 'C1' })) && !('code' in playerView({ ...tk, st: 'tu', code: 'C1' })), 'a waiting or refused ticket shows no code');
  assert.equal(playerView({ ...tk, st: 'tra', code: 'C1' }).code, 'C1'); assert.ok(!('code' in playerView({ ...tk, st: 'tra' })), 'given without a code: no code field');
  await updateEvent('phieu-be-ngoan', { code: 'T-A' });
  assert.equal((await setStatus(tk.id, 'tra', '', 'kt')).code, 'T-A', 'a given ticket carries the event code of that moment');
  await updateEvent('phieu-be-ngoan', { code: 'T-B' });
  assert.equal(playerView((await myPhieu('p@x.vn', DAY2)).lichSu[0]).code, 'T-A', 'a changed event code does not reach a ticket given earlier');
  assert.equal(await applyTicketCode('phieu-be-ngoan', 'T-B', DAY2), 0, 'given "yesterday" (the clock a day later): untouched');
  assert.equal(await applyTicketCode('phieu-be-ngoan', 'T-B', DAY1, true), 1, 'counting does not change anything'); assert.equal((await myPhieu('p@x.vn', DAY2)).lichSu[0].code, 'T-A');
  assert.equal(await applyTicketCode('phieu-be-ngoan', 'T-B', DAY1), 1);
  assert.equal(playerView((await myPhieu('p@x.vn', DAY2)).lichSu[0]).code, 'T-B');
  assert.ok(!('code' in (await setStatus(tk.id, 'cho', '', 'kt'))), 'back to waiting clears the code');
  assert.equal((await setStatus(tk.id, 'tra', '', 'kt')).code, 'T-B', 'given again: the code of that moment');
  assert.equal((await answerPhieu(tk.id, 'tu', '', 'kt')).already.code, 'T-B', 'answerPhieu leaves a handled ticket alone');
  await setStatus(tk.id, 'tu', 'x', 'kt'); assert.ok(!('code' in (await myPhieu('p@x.vn', DAY2)).lichSu[0]), 'refused: no code');
  await updateEvent('phieu-be-ngoan', { code: '' });
  await setStatus(tk.id, 'tra', '', 'kt'); assert.ok(!('code' in (await myPhieu('p@x.vn', DAY2)).lichSu[0]), 'event without code: none written');
  // the same for pictures
  await updateEvent('qua-chia-se', { code: 'S-A' });
  const sq1 = await sendOk('q1@x.vn', 'Nhân Vật Q1', DAY2); const sq2 = await sendOk('q2@x.vn', 'Nhân Vật Q2', DAY2);
  assert.deepEqual(await approveIds([sq1.id], 'kt', 'qua-chia-se'), [sq1.id]);
  await updateEvent('qua-chia-se', { code: 'S-B' });
  assert.equal((await setShareState(sq2.id, 'dat', '', 'kt')).item.code, 'S-B', 'single approval writes the code of that moment');
  const standing = async (mail) => shareStanding(await myShares(mail, 'qua-chia-se'), (await listEvents()).find((e) => e.id === 'qua-chia-se'), true, false, DAY2);
  assert.equal((await standing('q1@x.vn')).phieu.code, 'S-A', 'bulk approval wrote A; the event is on B now, the player still sees A');
  assert.equal((await standing('q2@x.vn')).phieu.code, 'S-B');
  assert.ok(!('code' in (await standing('a@x.vn')).lichSu.find((t) => t.st === 'dat')), 'accepted before any code: nothing, no backfill from the event');
  assert.ok(!('code' in (await setShareState(sq2.id, 'cho', '', 'kt')).item), 'back to waiting clears the code');
  assert.ok(!('code' in (await standing('q2@x.vn')).phieu));
  assert.equal((await setShareState(sq2.id, 'dat', '', 'kt')).item.code, 'S-B');
  const acceptedNow = (await myShares('q1@x.vn', 'qua-chia-se')).length + (await myShares('q2@x.vn', 'qua-chia-se')).length + (await myShares('a@x.vn', 'qua-chia-se')).filter((t) => t.st === 'dat').length;
  assert.equal(await applyShareCode('qua-chia-se', 'S-B', DAY2), 0, 'accepted "yesterday": untouched');
  assert.equal((await standing('q1@x.vn')).phieu.code, 'S-A');
  assert.equal(await applyShareCode('qua-chia-se', 'S-B', DAY1, true), acceptedNow, 'counting: every picture accepted today');
  assert.equal(await applyShareCode('qua-chia-se', 'S-B', DAY1), acceptedNow);
  assert.equal((await standing('q1@x.vn')).phieu.code, 'S-B'); assert.equal((await standing('a@x.vn')).lichSu.find((t) => t.st === 'dat').code, 'S-B');
  assert.equal(await applyShareCode(ONCE, 'S-B', DAY1), 0, 'another event is untouched');
  await updateEvent('qua-chia-se', { code: '' });
  ok('gift code is written on the entry when it is given (ticket and picture): a later change of the event code does not reach it, going back clears it, apply-today only touches entries given today of that event, nothing is lent from the event');

  // ---------- an event register that lost Phiếu Bé Ngoan ----------
  const lost = mkdtempSync(join(tmpdir(), 'kt-ngay2-'));
  try {
    mkdirSync(join(lost, 'games', '3qdc', 'phieu-be-ngoan'), { recursive: true });
    const file = join(lost, 'games', '3qdc', 'phieu-be-ngoan', 'su-kien.json');
    const ids = (content) => {
      writeFileSync(file, content);
      const code = "import('./scripts/lib/phieu/su-kien-store.mjs').then(async (m) => { const l = await m.listEvents(); console.log(JSON.stringify(l.map((e) => [e.id, e.bat]))); })";
      return JSON.parse(execFileSync(process.execPath, ['-e', code], { env: { ...process.env, DATA_ROOT: lost }, cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8' }).trim());
    };
    assert.deepEqual(ids('{}').map((e) => e[0]), ['phieu-be-ngoan'], 'an empty register gets Phiếu Bé Ngoan back');
    const kept = ids(JSON.stringify({ items: [{ id: 'qua-chia-se', loai: 'anh', ten: 'Quà chia sẻ', bat: true, thuTu: 2 }, { id: 'su-kien-khac', loai: 'phieu', ten: 'Khác', bat: false, thuTu: 3 }] }));
    assert.deepEqual(kept.map((e) => e[0]).sort(), ['phieu-be-ngoan', 'qua-chia-se', 'su-kien-khac'], 'the other events are kept');
    assert.equal(kept.find((e) => e[0] === 'phieu-be-ngoan')[1], true);
    assert.equal(kept.find((e) => e[0] === 'qua-chia-se')[1], true, 'an existing event keeps its switch');
  } finally {
    rmSync(lost, { recursive: true, force: true });
  }
  ok('register without phieu-be-ngoan: it is put back in memory, no existing event is dropped or changed');
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(`\n${n} checks passed`);
