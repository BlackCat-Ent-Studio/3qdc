// chia-se-review.mjs — what a reviewer of "Quà chia sẻ" sees: the pictures of one event, newest first. The editor page
// (modules/qua-chia-se-api.mjs) and Claude's tools (admin/mcp/qua-chia-se.mjs) both use it, so they list the same way.
// Pictures are judged by a person; there is no automatic label or group.
import { serverName } from './phieu-config.mjs';
import { allShares, listBlocks } from './chia-se-store.mjs';
import { SHARE_STATES, DEFAULT_EVENT } from './chia-se-config.mjs';

export const LIST_MAX = 400;
export const isShareState = (v) => Object.hasOwn(SHARE_STATES, v);

/**
 * Of one event (`suKien`). st = 'all' | cho | dat | khong. withEmail adds the Gmail (accounts that may see addresses); every item says whether its Gmail is blocked (`biChan`), for every account.
 * → { items (at most LIST_MAX, newest first), more, counts: { st: { all, cho, dat, khong } } } (counts cover every picture of the event)
 */
export async function listReview({ st = 'all', withEmail = false, suKien = DEFAULT_EVENT } = {}) {
  const all = await allShares(suKien);
  const counts = { st: { all: all.length, cho: 0, dat: 0, khong: 0 } };
  for (const t of all) counts.st[t.st] = (counts.st[t.st] || 0) + 1;
  const picked = (isShareState(st) ? all.filter((t) => t.st === st) : all).slice().reverse();
  const blocked = new Set((await listBlocks()).map((b) => b.email.toLowerCase()));
  const items = picked.slice(0, LIST_MAX).map((t) => ({
    id: t.id, luc: t.luc, acc: t.acc, server: t.server, serverTen: serverName(t.server), st: t.st, phanHoi: t.phanHoi,
    xuLyBoi: t.xuLyBoi, xuLyLuc: t.xuLyLuc, bytes: t.bytes, ...(t.st === 'dat' && t.code ? { code: t.code } : {}),
    biChan: blocked.has(t.email.toLowerCase()), ...(withEmail ? { email: t.email } : {}),
  }));
  return { items, more: picked.length > LIST_MAX, counts };
}
