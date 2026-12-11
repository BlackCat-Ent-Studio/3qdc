// chia-se-review.mjs — what a reviewer of "Quà chia sẻ" sees: the pictures with the scanner's labels, grouped and sorted, and the
// bulk approval of the clean group. The editor page (modules/qua-chia-se-api.mjs) and Claude's tools (admin/mcp/qua-chia-se.mjs) both
// use these, so they list and judge the same way.
import { serverName } from './phieu-config.mjs';
import { allShares, approveWhere, listBlocks } from './chia-se-store.mjs';
import { SHARE_STATES, DEFAULT_EVENT } from './chia-se-config.mjs';
import { GROUPS, GROUP_LABELS, readScan, readScans, groupOf, scanView } from './chia-se-scan.mjs';

export const LIST_MAX = 400;
export const isShareState = (v) => Object.hasOwn(SHARE_STATES, v);
export const isGroup = (v) => GROUPS.includes(v);

/**
 * Of one event (`suKien`). st = 'all' | cho | dat | khong, nhom = 'all' | a group. withEmail adds the Gmail and whether it is blocked (accounts that may see addresses).
 * → { items (at most LIST_MAX: the clean group first, then the rest, newest first inside a group), more, counts: { st, nhom }, choSach }
 *   counts.st counts every picture; counts.nhom counts the pictures that pass `st`; choSach = waiting pictures in the clean group
 */
export async function listReview({ st = 'all', nhom = 'all', withEmail = false, suKien = DEFAULT_EVENT } = {}) {
  const all = await allShares(suKien);
  const counts = { st: { all: all.length, cho: 0, dat: 0, khong: 0 }, nhom: Object.fromEntries(GROUPS.map((g) => [g, 0])) };
  for (const t of all) counts.st[t.st] = (counts.st[t.st] || 0) + 1;
  const inState = isShareState(st) ? all.filter((t) => t.st === st) : all;
  const need = new Set(inState.map((t) => t.id));
  for (const t of all) if (t.st === 'cho') need.add(t.id);
  const scans = await readScans([...need]);
  const groupFor = (t) => groupOf(scans.get(t.id));
  for (const t of inState) counts.nhom[groupFor(t)]++;
  const choSach = all.filter((t) => t.st === 'cho' && groupFor(t) === 'sach').length;
  const picked = (isGroup(nhom) ? inState.filter((t) => groupFor(t) === nhom) : inState).slice().reverse();
  // the scanner only sorts: the clean group first (fast to approve), then what needs a look
  if (!isGroup(nhom)) picked.sort((a, b) => GROUPS.indexOf(groupFor(a)) - GROUPS.indexOf(groupFor(b)));
  // a copy may be of a picture sent to another event, so the lookup covers every picture
  const byId = new Map((await allShares()).map((t) => [t.id, t]));
  const blocked = withEmail ? new Set((await listBlocks()).map((b) => b.email)) : null;
  const items = picked.slice(0, LIST_MAX).map((t) => {
    const scan = scans.get(t.id);
    const g = groupFor(t);
    const { trungVoi, ...quet } = scanView(scan);
    return {
      id: t.id, luc: t.luc, acc: t.acc, server: t.server, serverTen: serverName(t.server), st: t.st, phanHoi: t.phanHoi,
      xuLyBoi: t.xuLyBoi, xuLyLuc: t.xuLyLuc, bytes: t.bytes, nhom: g, nhomTen: GROUP_LABELS[g], quet,
      // the earlier pictures this one copies (only those still in the list)
      trungVoi: trungVoi.map((id) => byId.get(id)).filter(Boolean).map((o) => ({ id: o.id, acc: o.acc, server: o.server, serverTen: serverName(o.server), st: o.st })),
      ...(withEmail ? { email: t.email, biChan: blocked.has(t.email) } : {}),
    };
  });
  return { items, more: picked.length > LIST_MAX, counts, choSach };
}

/**
 * Accepts the waiting pictures that are in the clean group NOW (the scan is read again at this moment). `ids` (the pictures the
 * reviewer was looking at) limits it to those, so a picture that arrived after the list was shown is never approved unseen.
 * Only pictures of the event. → the ids accepted
 */
export function approveClean(username, ids = null, suKien = DEFAULT_EVENT) {
  return approveWhere(async (t) => groupOf(await readScan(t.id)) === 'sach', username, ids, suKien);
}
