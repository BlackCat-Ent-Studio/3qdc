// qua-chia-se.mjs — Claude's tools for "Quà chia sẻ" (pictures players share for a gift; a part of Phiếu Bé Ngoan, same rights).
//   duyet     xem_qua_chia_se, dat_qua_chia_se, khong_dat_qua_chia_se — Claude cannot look at the pictures: it only sees the scanner's labels
//             (group, 18+ score, keywords read, copies), so a person decides what is Đạt. They only touch a picture that is still waiting.
//   quan-ly   xem_qua_chia_se also shows the Gmail (counted and recorded like the ticket list).
import { serverName } from '../../phieu/phieu-config.mjs';
import { SHARE_STATES, SHARE_ID_RE, REPLY_MAX } from '../../phieu/chia-se-config.mjs';
import { setShareState } from '../../phieu/chia-se-store.mjs';
import { resolveEvent } from '../../phieu/su-kien-store.mjs';
import { listReview, isShareState, isGroup } from '../../phieu/chia-se-review.mjs';
import { GROUPS, GROUP_LABELS } from '../../phieu/chia-se-scan.mjs';
import { siteNow } from '../../news/news-files.mjs';
import { can } from '../grants.mjs';
import { text, fail, fmt, needs, audit, refuseWrite, refuseRead } from './common.mjs';

const GAME = '3qdc';
const PART = 'phieu-be-ngoan';
const LIST_MAX = 100;
const seesEmail = (user) => can(user, GAME, PART, 'quan-ly');

function describe(t) {
  const q = t.quet;
  const scan = q.trangThai === 'chua' ? 'chưa quét' : q.trangThai === 'loi' ? `quét lỗi (${q.loi})` : `18+ ${q.nsfw}; chữ khoá đọc được: ${q.chuKhoa.length ? q.chuKhoa.join(', ') : 'không có'}`;
  const lines = [
    `• Mã ${t.id} · gửi ${fmt(t.luc)} · ${SHARE_STATES[t.st] || t.st} · nhóm ${GROUP_LABELS[t.nhom]}`,
    `  Nhân vật: ${t.acc} · Server: ${t.serverTen}`,
    `  Máy quét: ${scan}`,
  ];
  if (t.trungVoi.length) lines.push(`  Giống ảnh: ${t.trungVoi.map((o) => `${o.id} (${o.acc})`).join('; ')}`);
  if (t.email !== undefined) lines.push(`  Email: ${t.email}`);
  if (t.st !== 'cho') lines.push(`  Xử lý: ${t.xuLyBoi || '?'} lúc ${fmt(t.xuLyLuc)}${t.phanHoi ? ` · Phản hồi: ${t.phanHoi}` : ''}`);
  return lines.join('\n');
}

async function answer(ctx, args, name) {
  const id = String(args.id || '');
  if (!SHARE_ID_RE.test(id)) return fail('Mã ảnh không hợp lệ. Lấy mã (id) từ xem_qua_chia_se.');
  const phanHoi = String(args.phan_hoi || '').replace(/\s+/g, ' ').trim();
  if (phanHoi.length > REPLY_MAX) return fail(`Phản hồi tối đa ${REPLY_MAX} ký tự.`);
  if (name === 'khong_dat_qua_chia_se' && !phanHoi) return fail('Không đạt cần ghi lý do cho người chơi (phan_hoi).');
  const limited = refuseWrite(ctx);
  if (limited) return limited;
  const st = name === 'dat_qua_chia_se' ? 'dat' : 'khong';
  const r = await setShareState(id, st, phanHoi, ctx.who, { onlyWaiting: true });
  if (r.notFound) return fail(`Không tìm thấy ảnh ${id}.`);
  if (r.already) return fail(`Ảnh ${id} đã được xử lý trước đó (${SHARE_STATES[r.already.st] || r.already.st} bởi ${r.already.xuLyBoi || '?'}), không đổi nữa.`);
  console.log(`[phieu-mcp] ${siteNow()} ${ctx.who} set share ${id} to ${st}`);
  await audit(ctx, st === 'dat' ? 'qua-chia-se-dat' : 'qua-chia-se-khong-dat', `ảnh ${id}`, { phan: PART, chiTiet: `${r.item.acc} (${serverName(r.item.server)})` });
  return text(`Đã đánh dấu ảnh ${id}: ${SHARE_STATES[st]}.`);
}

const ID_PROP = { type: 'string', pattern: '^[a-z0-9]{6,20}$', description: 'Mã ảnh (id) lấy từ xem_qua_chia_se.' };

export const CHIA_SE_TOOLS = [
  {
    name: 'xem_qua_chia_se', games: needs(PART, 'duyet'), takesGame: false,
    def: {
      title: 'Xem ảnh chia sẻ nhận quà',
      description: 'Liệt kê ảnh người chơi gửi để nhận gói quà chia sẻ (mặc định: ảnh đang chờ). Mỗi ảnh có mã (id), nhân vật, server, trạng thái và nhãn của máy quét: nhóm (sach = có chữ khoá, không 18+, không trùng; xem-ky; trung; nhay-cam), điểm 18+, chữ khoá đọc được, ảnh giống. Claude không xem được chính bức ảnh.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    schema: {
      type: 'object',
      properties: {
        trang_thai: { type: 'string', enum: ['cho', 'dat', 'khong', 'tat-ca'], description: 'cho = đang chờ, dat = đạt, khong = không đạt, tat-ca = mọi trạng thái. Mặc định cho.' },
        nhom: { type: 'string', enum: [...GROUPS, 'tat-ca'], description: 'Nhóm của máy quét. Mặc định tat-ca.' },
        su_kien: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,39}$', description: 'Mã sự kiện loại anh (xem ds_su_kien). Mặc định: sự kiện gửi ảnh đầu tiên đang bật.' },
      },
      additionalProperties: false,
    },
    async run(ctx, args) {
      const st = isShareState(args.trang_thai) ? args.trang_thai : args.trang_thai === 'tat-ca' ? 'all' : 'cho';
      const nhom = isGroup(args.nhom) ? args.nhom : 'all';
      const found = await resolveEvent('anh', args.su_kien);
      if (!found.event) return fail(`${found.error} Lấy mã từ ds_su_kien.`);
      const withEmail = seesEmail(ctx.user);
      if (withEmail) { const limited = refuseRead(ctx); if (limited) return limited; }
      const d = await listReview({ st, nhom, withEmail, suKien: found.event.id });
      const shown = d.items.slice(0, LIST_MAX);
      const c = d.counts;
      const head = `Sự kiện: ${found.event.id}. Lọc: ${st === 'all' ? 'mọi trạng thái' : SHARE_STATES[st]}, nhóm ${nhom === 'all' ? 'mọi nhóm' : GROUP_LABELS[nhom]}. Tổng ảnh ${c.st.all} (đang chờ ${c.st.cho}, đạt ${c.st.dat}, không đạt ${c.st.khong}). `
        + `Trong lọc: ${GROUPS.map((g) => `${GROUP_LABELS[g]} ${c.nhom[g]}`).join(', ')}. Đang chờ thuộc nhóm sạch: ${d.choSach}.`;
      const more = d.items.length > LIST_MAX || d.more ? '\n(Còn ảnh nữa không hiện; thu hẹp bộ lọc.)' : '';
      const body = shown.length ? shown.map(describe).join('\n') : 'Không có ảnh nào khớp.';
      const structured = shown.map((t) => ({
        id: t.id, luc: t.luc, nhanVat: t.acc, server: t.serverTen, trangThai: t.st, nhom: t.nhom, phanHoi: t.phanHoi, xuLyBoi: t.xuLyBoi,
        quet: { trangThai: t.quet.trangThai, nsfw: t.quet.nsfw, chuKhoa: t.quet.chuKhoa }, trungVoi: t.trungVoi.map((o) => o.id),
        ...(withEmail ? { email: t.email } : {}),
      }));
      if (withEmail && shown.length) await audit(ctx, 'xem-email-qua-chia-se', `${shown.length} ảnh`, { phan: PART, chiTiet: `${found.event.id}, ${st}, ${nhom}` });
      return text(`${head}\n\n${body}${more}`, { structuredContent: { dem: c, choSach: d.choSach, items: structured } });
    },
  },
  {
    name: 'dat_qua_chia_se', games: needs(PART, 'duyet'), takesGame: false, write: true,
    def: {
      title: 'Duyệt đạt ảnh chia sẻ',
      description: 'Đánh dấu một ảnh chia sẻ đang chờ là Đạt (người chơi được nhận gói quà). Chỉ dùng khi người dùng đã xem ảnh hoặc bảo duyệt rõ ràng: nhãn của máy quét không thay cho việc duyệt. Ảnh đã xử lý rồi thì không đổi được.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    schema: { type: 'object', properties: { id: ID_PROP }, required: ['id'], additionalProperties: false },
    run: (ctx, args) => answer(ctx, args, 'dat_qua_chia_se'),
  },
  {
    name: 'khong_dat_qua_chia_se', games: needs(PART, 'duyet'), takesGame: false, write: true,
    def: {
      title: 'Không đạt ảnh chia sẻ',
      description: 'Đánh dấu một ảnh chia sẻ đang chờ là Không đạt, kèm lý do người chơi đọc được; người chơi được gửi lại ảnh khác. Ảnh đã xử lý rồi thì không đổi được.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    schema: {
      type: 'object',
      properties: { id: ID_PROP, phan_hoi: { type: 'string', minLength: 1, maxLength: REPLY_MAX, description: `Lý do không đạt cho người chơi (bắt buộc, tối đa ${REPLY_MAX} ký tự).` } },
      required: ['id', 'phan_hoi'],
      additionalProperties: false,
    },
    run: (ctx, args) => answer(ctx, args, 'khong_dat_qua_chia_se'),
  },
];
