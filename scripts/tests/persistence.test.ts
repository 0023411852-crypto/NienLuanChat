/**
 * KhoaChat — Test trạng thái lưu trong PostgreSQL (góp ý của thầy, mục II.1):
 * cấm chat + liên kết mời + trạng thái "đã nhận" phải còn nguyên sau khi TẮT/BẬT LẠI server.
 *
 * Cách chạy (cần restart server giữa 2 bước):
 *   npx tsx persistence.test.ts setup     # cấm 1 sinh viên, tạo link mời, ghi trạng thái nhận tin
 *   (tắt server rồi bật lại)
 *   npx tsx persistence.test.ts verify    # kiểm tra mọi thứ vẫn còn hiệu lực
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { io as SocketClient } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
const STATE_FILE = path.join(os.tmpdir(), 'khoachat-persistence-test.json');
let passed = 0;
const ok = (name: string) => console.log(`  ✅ [PASS ${++passed}] ${name}`);

async function api(p: string, token: string, init: any = {}) {
  const res = await fetch(`${SERVER_URL}${p}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  return { status: res.status, data: (await res.json().catch(() => null)) as any };
}
async function login(email: string, password: string) {
  const r = await fetch(`${SERVER_URL}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  const d: any = await r.json();
  assert(d.token, `đăng nhập ${email} thất bại`);
  return { token: d.token as string, user: d.user };
}
const connect = (token: string) =>
  new Promise<any>((resolve, reject) => {
    const s = SocketClient(SERVER_URL, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
const send = (s: any, payload: any) =>
  new Promise<any>((resolve) => s.emit('message:send', { clientId: randomUUID(), ...payload }, resolve));

async function setup() {
  const gv = await login('gv.an@khoachat.edu.vn', 'GiangVien@123');
  const sv2 = await login('sv02@khoachat.edu.vn', 'SinhVien@123');
  const gvSock = await connect(gv.token);
  const svSock = await connect(sv2.token);
  const channel = ((await api('/api/channels', gv.token)).data.channels as any[]).find((c) => c.type === 'CLASS' && c.canManage);
  assert(channel, 'cần 1 kênh lớp do gv.an quản lý');

  // Cấm chat sv02 (toggle: nếu đang bị cấm thì gỡ rồi cấm lại để chắc chắn trạng thái = đang cấm)
  let r = await api(`/api/channels/${channel.id}/mute/${sv2.user.id}`, gv.token, { method: 'POST' });
  if (!r.data.muted) r = await api(`/api/channels/${channel.id}/mute/${sv2.user.id}`, gv.token, { method: 'POST' });
  assert(r.data.muted === true, 'phải ở trạng thái đang bị cấm');
  const blocked = await send(svSock, { channelId: channel.id, content: 'tin của người bị cấm' });
  assert(blocked.ok === false && blocked.code === 'FORBIDDEN', 'người bị cấm gửi tin phải bị từ chối (FORBIDDEN)');
  ok('Cấm chat 1 sinh viên: tin bị từ chối trước khi lưu');

  // Liên kết mời
  const inv = await api(`/api/admin/channels/${channel.id}/invite`, gv.token, { method: 'POST', body: JSON.stringify({ maxUses: 5 }) });
  assert(inv.data.url, 'tạo được link mời');
  const code = inv.data.url.split('/join/')[1];
  ok('Tạo liên kết mời (có max_uses = 5)');

  // Đã nhận: gv gửi 1 tin, sv02 đang online nhận -> lastDeliveredSeq > 0
  const a = await send(gvSock, { channelId: channel.id, content: 'tin để kiểm tra đã nhận' });
  assert(a.ok, 'gv gửi được tin');
  // Trạng thái "đã nhận/đã đọc" chỉ ghi khi client báo: sv02 báo đã nhận tin này
  const ackRes: any = await new Promise((r) => svSock.emit('message:ack', { messageId: a.message.id }, r));
  assert(ackRes?.ok, 'sv02 báo đã nhận được tin');
  fs.writeFileSync(STATE_FILE, JSON.stringify({ channelId: channel.id, code, sv2Id: sv2.user.id, seq: a.message.seq }));
  console.log(`\n💾 Đã ghi ${STATE_FILE}. Bây giờ hãy TẮT rồi BẬT LẠI server, sau đó chạy: npx tsx persistence.test.ts verify`);
  gvSock.close(); svSock.close();
}

async function verify() {
  const st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  const gv = await login('gv.an@khoachat.edu.vn', 'GiangVien@123');
  const sv2 = await login('sv02@khoachat.edu.vn', 'SinhVien@123');
  const svSock = await connect(sv2.token);

  // 1) cấm chat còn hiệu lực
  const blocked = await send(svSock, { channelId: st.channelId, content: 'sau restart vẫn bị cấm' });
  assert(blocked.ok === false && blocked.code === 'FORBIDDEN', 'sau restart người bị cấm vẫn không gửi được');
  ok('Sau khi restart server: cấm chat VẪN còn hiệu lực');

  // 2) link mời còn hiệu lực
  const inv = await api(`/api/admin/channels/${st.channelId}/invite`, gv.token);
  assert(inv.data.active === true && inv.data.url.endsWith(st.code), 'link mời vẫn hoạt động sau restart');
  ok('Sau khi restart server: liên kết mời VẪN còn hiệu lực');

  // 3) link mời tham gia được + used_count tăng; thu hồi rồi thì không dùng được nữa
  const sv5 = await login('sv05@khoachat.edu.vn', 'SinhVien@123');
  const j = await api(`/api/channels/join/${st.code}`, sv5.token, { method: 'POST' });
  assert(j.status === 200, 'tham gia bằng link mời');
  const after = await api(`/api/admin/channels/${st.channelId}/invite`, gv.token);
  assert(after.data.active === true, 'liên kết còn dùng được sau khi có người tham gia (max_uses = 5 chưa hết)');
  await api(`/api/admin/channels/${st.channelId}/invite`, gv.token, { method: 'DELETE' });
  const dead = await api(`/api/channels/join/${st.code}`, (await login('sv04@khoachat.edu.vn', 'SinhVien@123')).token, { method: 'POST' });
  assert(dead.status === 404, 'link đã thu hồi phải bị từ chối');
  ok('Tham gia bằng link mời + thu hồi link hoạt động');

  // 4) trạng thái đã nhận lưu trong DB: tin cũ vẫn có 2 dấu tích sau restart
  const msgs = (await api(`/api/channels/${st.channelId}/messages?limit=50`, gv.token)).data.messages as any[];
  const m = msgs.find((x) => x.seq === st.seq);
  assert(m && m.ackUserIds.includes(st.sv2Id), 'trạng thái "đã nhận" của sv02 còn sau restart');
  ok('Sau khi restart server: trạng thái "đã nhận" (2 dấu tích) VẪN còn');

  // 5) gỡ cấm để dọn dẹp + kiểm tra lại
  await api(`/api/channels/${st.channelId}/mute/${st.sv2Id}`, gv.token, { method: 'POST' });
  const okSend = await send(svSock, { channelId: st.channelId, content: 'hết bị cấm' });
  assert(okSend.ok, 'gỡ cấm xong thì gửi được');
  ok('Gỡ cấm chat: gửi lại được bình thường');

  // 6) ack lỗi luôn có mã (client dựa vào đây để phân biệt lỗi tạm thời / lỗi vĩnh viễn)
  const nf = await send(svSock, { channelId: randomUUID(), content: 'kênh không tồn tại' });
  assert(nf.ok === false && nf.code === 'NOT_FOUND', 'kênh không tồn tại -> code NOT_FOUND (client sẽ báo Lỗi, không im lặng)');
  ok('Lỗi 404 (kênh không tồn tại) trả mã NOT_FOUND để client chuyển sang trạng thái Lỗi');

  // 7) tìm kiếm không dấu dựa trên cột contentSearch
  await send(svSock, { channelId: st.channelId, content: 'Đề cương môn Cấu trúc dữ liệu' });
  const s = await api(`/api/search?q=${encodeURIComponent('de cuong mon cau truc')}`, gv.token);
  assert(JSON.stringify(s.data).includes('Đề cương môn Cấu trúc'), 'tìm "de cuong cau truc" phải thấy "Đề cương môn Cấu trúc"');
  ok('Tìm kiếm không dấu bằng cột contentSearch (không cần extension)');
  svSock.close();
}

(async () => {
  const stage = process.argv[2];
  console.log(`🎯 Server: ${SERVER_URL}  | bước: ${stage}\n`);
  if (stage === 'setup') await setup();
  else if (stage === 'verify') await verify();
  else throw new Error('Dùng: setup | verify');
  console.log(`\n🎉 ${passed} kiểm tra đạt`);
  process.exit(0);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
