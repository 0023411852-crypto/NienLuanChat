/**
 * KhoaChat — Regression test nhóm P0 (KhoaChat_KeHoach_ToiUu.md)
 *
 * P0-01 transaction & seq · P0-02 phiên/Socket · P0-03 phân quyền · P0-04 idempotency
 * P0-05 reply/mention/attachment · P0-06 đăng ký nội bộ.
 *
 * Yêu cầu: server chạy với DB TEST đã `npm run db:reset` (dữ liệu seed), ALLOW_PUBLIC_REGISTER không bật.
 * Chạy: cd server && npm run test:p0
 * Test có thay đổi dữ liệu (khoá/mở khoá sv05, tạo tin, tạo user) -> KHÔNG chạy trên DB thật.
 */
import assert from 'assert';
import crypto from 'crypto';
import { io as SocketClient, type Socket } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
let passed = 0;
const pass = (name: string) => console.log(`  ✅ [PASS ${++passed}] ${name}`);

async function request(path: string, opts: { method?: string; token?: string; json?: unknown; body?: any } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body = opts.body;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(`${SERVER_URL}${path}`, { method: opts.method || 'GET', headers, body });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* */ }
  return { status: res.status, data };
}

async function login(email: string, password: string) {
  const r = await request('/api/auth/login', { method: 'POST', json: { email, password } });
  assert.equal(r.status, 200, `Đăng nhập ${email}: ${JSON.stringify(r.data)}`);
  return { token: r.data.token as string, user: r.data.user as { id: string } };
}

function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = SocketClient(SERVER_URL, { auth: { token }, transports: ['websocket'], reconnection: false });
    s.once('connect', () => resolve(s));
    s.once('connect_error', (e) => reject(e));
  });
}

const send = (s: Socket, payload: Record<string, unknown>) => s.timeout(8000).emitWithAck('message:send', payload);
const uuid = () => crypto.randomUUID();

async function run() {
  console.log('🧪 REGRESSION P0 —', SERVER_URL);
  const admin = await login('admin@khoachat.edu.vn', 'Admin@123');
  const gvAn = await login('gv.an@khoachat.edu.vn', 'GiangVien@123');
  const gvMai = await login('gv.mai@khoachat.edu.vn', 'GiangVien@123');
  const sv1 = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const sv2 = await login('sv02@khoachat.edu.vn', 'SinhVien@123');
  const sv5 = await login('sv05@khoachat.edu.vn', 'SinhVien@123');

  const chans = (await request('/api/channels', { token: sv1.token })).data.channels as any[];
  const ct299 = chans.find((c) => c.courseCode === 'CT299-01');
  const ct177 = chans.find((c) => c.courseCode === 'CT177-02');
  const dm = chans.find((c) => c.type === 'DIRECT');
  assert(ct299 && ct177 && dm, 'Seed phải có CT299-01, CT177-02 và DM gvAn–sv1');

  const s1 = await connect(sv1.token);
  const s2 = await connect(sv2.token);
  const s5 = await connect(sv5.token);

  // ---------------------------------------------------------------- P0-02
  console.log('\n--- P0-02 Xác thực Socket & phiên ---');
  const badErr: any = await connect('token-sai').then(() => null, (e) => e);
  assert(badErr && badErr.data?.code === 'UNAUTHORIZED', `Token sai phải bị từ chối với data.code=UNAUTHORIZED, nhận ${JSON.stringify(badErr?.data)}`);
  pass('Handshake token sai -> connect_error UNAUTHORIZED');

  const disconnected = new Promise<void>((r) => s5.once('disconnect', () => r()));
  const lock = await request(`/api/admin/users/${sv5.user.id}`, { method: 'PATCH', token: admin.token, json: { locked: true } });
  assert.equal(lock.status, 200);
  assert(!('password' in lock.data.user), 'Phản hồi admin không được chứa hash mật khẩu');
  await Promise.race([disconnected, new Promise((_, rej) => setTimeout(() => rej(new Error('Socket sv05 không bị ngắt sau khi khoá')), 3000))]);
  pass('Khoá tài khoản -> socket đang mở bị ngắt; phản hồi không lộ password');

  const lockedErr: any = await connect(sv5.token).then(() => null, (e) => e);
  assert(lockedErr && ['LOCKED', 'UNAUTHORIZED'].includes(lockedErr.data?.code), 'Tài khoản khoá không được kết nối lại');
  assert((await request('/api/channels', { token: sv5.token })).status >= 401, 'REST với token của tài khoản khoá phải bị từ chối');
  pass('Tài khoản khoá không kết nối lại được (Socket + REST)');

  await request(`/api/admin/users/${sv5.user.id}`, { method: 'PATCH', token: admin.token, json: { locked: false } });
  assert.equal((await request('/api/channels', { token: sv5.token })).status, 401, 'Token cũ phải hết hiệu lực sau khi bị thu hồi (tokenVersion)');
  const sv5b = await login('sv05@khoachat.edu.vn', 'SinhVien@123');
  assert.equal((await request('/api/channels', { token: sv5b.token })).status, 200);
  pass('Mở khoá: token cũ vẫn bị thu hồi, đăng nhập lại thì dùng được');

  // ---------------------------------------------------------------- P0-03
  console.log('\n--- P0-03 Phân quyền ---');
  const adminDm = await request(`/api/channels/${dm.id}/messages`, { token: admin.token });
  assert.equal(adminDm.status, 403, `ADMIN không được đọc DM của người khác, nhận ${adminDm.status}`);
  pass('ADMIN không đọc được DM mình không tham gia');

  const dmSecret = `bimat-${uuid().slice(0, 8)}`;
  const sDm = await send(s1, { channelId: dm.id, clientId: uuid(), content: dmSecret });
  assert(sDm.ok, JSON.stringify(sDm));
  const adminSearch = await request(`/api/search?q=${dmSecret}`, { token: admin.token });
  assert.equal((adminSearch.data.messages || []).length, 0, 'ADMIN tìm kiếm không được thấy tin DM');
  pass('Tìm kiếm của ADMIN không lộ tin DM');

  const own = await send(s1, { channelId: ct299.id, clientId: uuid(), content: 'tin để thử thu hồi' });
  assert(own.ok);
  const maiDel = await request(`/api/messages/${own.message.id}`, { method: 'DELETE', token: gvMai.token });
  assert(maiDel.status === 403 || maiDel.status === 404, `GV ngoài lớp không được thu hồi tin lớp khác, nhận ${maiDel.status}`);
  pass('GV không thuộc lớp không thu hồi được tin của lớp đó');

  const maiMembers = await request(`/api/admin/channels/${ct299.id}/members`, { token: gvMai.token });
  assert.equal(maiMembers.status, 403, `GV ngoài lớp không quản lý được thành viên, nhận ${maiMembers.status}`);
  const anMembers = await request(`/api/admin/channels/${ct299.id}/members`, { token: gvAn.token });
  assert.equal(anMembers.status, 200, 'GV phụ trách lớp vẫn quản lý được thành viên');
  pass('GV chỉ quản lý thành viên lớp mình phụ trách');

  const sv2Invite = await request(`/api/admin/channels/${ct299.id}/invite`, { method: 'POST', token: sv2.token, json: {} });
  assert.equal(sv2Invite.status, 403, `Thành viên thường không được tạo link mời, nhận ${sv2Invite.status}`);
  const dmInvite = await request(`/api/admin/channels/${dm.id}/invite`, { method: 'POST', token: gvAn.token, json: {} });
  assert.equal(dmInvite.status, 400, `Không được tạo link mời cho DM, nhận ${dmInvite.status}`);
  pass('Link mời: chỉ người quản lý, không áp dụng cho DM');

  // ---------------------------------------------------------------- P0-04
  console.log('\n--- P0-04 Idempotency ---');
  const cid = uuid();
  const first = await send(s1, { channelId: ct177.id, clientId: cid, content: 'tin idempotent' });
  const retry = await send(s1, { channelId: ct177.id, clientId: cid, content: 'tin idempotent' });
  assert(first.ok && retry.ok && retry.duplicate, 'Gửi lại cùng clientId phải trả duplicate');
  assert.equal(retry.message.id, first.message.id);
  assert.equal(retry.message.seq, first.message.seq);
  pass('ACK mất rồi gửi lại: cùng id và seq');

  const other = await send(s2, { channelId: ct177.id, clientId: cid, content: 'x' });
  assert(!other.ok && other.code === 'CONFLICT' && !other.message, `clientId của người khác -> CONFLICT không kèm nội dung, nhận ${JSON.stringify(other)}`);
  pass('clientId trùng của người khác bị từ chối, không lộ tin');

  const parallelCid = uuid();
  const [p1, p2] = await Promise.all([
    send(s1, { channelId: ct177.id, clientId: parallelCid, content: 'song song' }),
    send(s1, { channelId: ct177.id, clientId: parallelCid, content: 'song song' }),
  ]);
  assert(p1.ok && p2.ok && p1.message.id === p2.message.id, `Hai request cùng clientId song song phải ra 1 tin: ${JSON.stringify([p1, p2])}`);
  pass('Hai request song song cùng clientId -> đúng 1 tin');

  // ---------------------------------------------------------------- P0-05
  console.log('\n--- P0-05 Reply / mention / attachment ---');
  const crossReply = await send(s1, { channelId: ct177.id, clientId: uuid(), content: 'trả lời', replyToId: own.message.id });
  assert(!crossReply.ok && crossReply.code === 'BAD_REQUEST', `Reply tin khác kênh phải bị từ chối, nhận ${JSON.stringify(crossReply)}`);
  pass('Reply tin thuộc kênh khác bị từ chối');

  const badMention = await send(s1, { channelId: ct177.id, clientId: uuid(), content: '@sv05', mentionIds: [sv5.user.id] });
  assert(!badMention.ok && badMention.code === 'BAD_REQUEST', 'Mention người ngoài kênh phải bị từ chối');
  pass('Mention người ngoài kênh bị từ chối');

  // sv2 tải tệp lên CT299 (chưa gửi); sv1 cố gắn tệp đó vào tin của mình
  const fd = new FormData();
  fd.append('file', new Blob(['noi dung thu'], { type: 'text/plain' }), 'thu.txt');
  const up = await request(`/api/channels/${ct299.id}/uploads`, { method: 'POST', token: sv2.token, body: fd });
  assert.equal(up.status, 200, `Upload: ${JSON.stringify(up.data)}`);
  const stealCid = uuid();
  const steal = await send(s1, { channelId: ct299.id, clientId: stealCid, content: 'lấy tệp', attachmentIds: [up.data.attachment.id] });
  assert(!steal.ok && steal.code === 'BAD_REQUEST', `Gắn tệp của người khác phải bị từ chối, nhận ${JSON.stringify(steal)}`);
  const after = await request(`/api/channels/${ct299.id}/messages?limit=100`, { token: sv1.token });
  assert(!(after.data.messages as any[]).some((m) => m.clientId === stealCid), 'Transaction phải rollback: không còn tin rác');
  pass('Gắn tệp người khác bị từ chối và rollback (không có tin rác)');

  const sv1Files = await request(`/api/channels/${ct299.id}/files`, { token: sv1.token });
  assert(!(sv1Files.data.files || []).some((f: any) => f.id === up.data.attachment.id), 'Tệp chưa gửi không được hiện trong danh sách tệp kênh');
  const sv1Get = await request(`/api/files/${up.data.attachment.id}`, { token: sv1.token });
  assert.equal(sv1Get.status, 404, 'Người khác không tải được tệp đang chờ gửi');
  const sv2Get = await request(`/api/files/${up.data.attachment.id}`, { token: sv2.token });
  assert.equal(sv2Get.status, 200, 'Người tải lên vẫn xem trước được tệp của mình');
  pass('Tệp đang chờ gửi chỉ người tải lên thấy');

  const okFile = await send(s2, { channelId: ct299.id, clientId: uuid(), content: '', attachmentIds: [up.data.attachment.id] });
  assert(okFile.ok, JSON.stringify(okFile));
  const reuse = await send(s2, { channelId: ct299.id, clientId: uuid(), content: 'dùng lại', attachmentIds: [up.data.attachment.id] });
  assert(!reuse.ok, 'Tệp đã gắn vào tin khác không được dùng lại');
  pass('Tệp đã gửi không gắn được vào tin thứ hai');

  const del = await request(`/api/messages/${okFile.message.id}`, { method: 'DELETE', token: sv2.token });
  assert.equal(del.status, 200);
  assert.equal(del.data.message.attachments.length, 0, 'Tin thu hồi không trả metadata tệp');
  pass('Tin đã thu hồi không trả nội dung / tệp');

  // ---------------------------------------------------------------- P0-01
  console.log('\n--- P0-01 seq trong transaction ---');
  const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => send(i % 2 ? s1 : s2, { channelId: ct177.id, clientId: uuid(), content: `đồng thời ${i}` })));
  assert(burst.every((b) => b.ok), JSON.stringify(burst.find((b) => !b.ok)));
  const seqs = burst.map((b) => b.message.seq).sort((a, b) => a - b);
  assert.equal(new Set(seqs).size, 12, 'seq không được trùng');
  assert.equal(seqs[11] - seqs[0], 11, `seq phải liên tục, nhận ${seqs.join(',')}`);
  pass('12 tin gửi đồng thời: seq không trùng, không nhảy cóc');

  const lastBefore = (await request(`/api/channels/${ct299.id}/messages?limit=1`, { token: sv1.token })).data.messages.at(-1)?.seq;
  await send(s1, { channelId: ct299.id, clientId: uuid(), content: 'x', attachmentIds: ['khong-ton-tai'] }); // bị rollback
  const okAfter = await send(s1, { channelId: ct299.id, clientId: uuid(), content: 'sau rollback' });
  assert.equal(okAfter.message.seq, lastBefore + 1, `Rollback không được làm nhảy seq (trước ${lastBefore}, sau ${okAfter.message.seq})`);
  pass('Lỗi giữa transaction không làm nhảy seq');

  // ---------------------------------------------------------------- P0-06
  console.log('\n--- P0-06 Đăng ký nội bộ ---');
  const reg = await request('/api/auth/register', { method: 'POST', json: { email: `x${Date.now()}@gmail.com`, password: 'MatKhau@123', name: 'Người lạ', role: 'ADMIN' } });
  assert.equal(reg.status, 403, `Đăng ký công khai phải tắt mặc định, nhận ${reg.status}`);
  assert.equal(reg.data.code, 'REGISTRATION_DISABLED');
  pass('Đăng ký công khai tắt mặc định');

  const badRole = await request('/api/admin/users', { method: 'POST', token: admin.token, json: { email: `gv${Date.now()}@khoachat.edu.vn`, name: 'Thử', role: 'SUPERADMIN' } });
  assert.equal(badRole.status, 400, 'Vai trò không hợp lệ phải bị từ chối');
  pass('Admin tạo user: chặn vai trò không hợp lệ');

  for (const s of [s1, s2]) s.disconnect();
  console.log(`\n🎉 P0: ${passed}/${passed} PASS`);
  process.exit(0);
}

run().catch((e) => {
  console.error(`\n❌ FAIL sau ${passed} mục PASS:`, e?.message || e);
  process.exit(1);
});
