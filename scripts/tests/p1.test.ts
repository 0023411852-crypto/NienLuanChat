/**
 * KhoaChat — Regression test nhóm P1 (KhoaChat_KeHoach_ToiUu.md)
 *
 * P1-01 đã đọc không lùi / không vượt lastSeq / đồng bộ nhiều tab · P1-03 sync phân trang + validate cursor
 * P1-04 typing ngoài kênh, xoá thành viên đang online · P1-05 payload sai, lỗi chuẩn · P1-06 upload trái quyền, MIME
 *
 * Yêu cầu: server chạy với DB TEST đã `npm run db:reset`. Chạy: cd server && npm run test:p1
 * Mỗi người dùng chỉ gửi vài tin (giới hạn 30 tin/phút); nếu vừa chạy test:p0 thì đợi 1 phút.
 * Test thay đổi dữ liệu (xoá rồi thêm lại sv03 vào CT177) -> KHÔNG chạy trên DB thật.
 */
import assert from 'assert';
import crypto from 'crypto';
import { io as SocketClient, type Socket } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
let passed = 0;
const pass = (name: string) => console.log(`  ✅ [PASS ${++passed}] ${name}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const uuid = () => crypto.randomUUID();

async function request(path: string, opts: { method?: string; token?: string; json?: unknown; body?: any; rawBody?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body = opts.body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  if (opts.rawBody !== undefined) { headers['Content-Type'] = 'application/json'; body = opts.rawBody; }
  const res = await fetch(`${SERVER_URL}${path}`, { method: opts.method || 'GET', headers, body });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* */ }
  return { status: res.status, data, headers: res.headers };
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
    s.once('connect_error', reject);
  });
}
const emit = (s: Socket, ev: string, payload: unknown) => s.timeout(8000).emitWithAck(ev, payload);
const send = (s: Socket, channelId: string, content: string) => emit(s, 'message:send', { channelId, clientId: uuid(), content });

/** Chờ sự kiện thoả điều kiện trong `ms`; hết giờ trả null. */
function waitFor<T = any>(s: Socket, ev: string, pred: (d: T) => boolean = () => true, ms = 2000): Promise<T | null> {
  return new Promise((resolve) => {
    const h = (d: T) => { if (pred(d)) { s.off(ev, h); clearTimeout(t); resolve(d); } };
    const t = setTimeout(() => { s.off(ev, h); resolve(null); }, ms);
    s.on(ev, h);
  });
}

async function run() {
  console.log('🧪 REGRESSION P1 —', SERVER_URL);
  const admin = await login('admin@khoachat.edu.vn', 'Admin@123');
  const gvMai = await login('gv.mai@khoachat.edu.vn', 'GiangVien@123');
  const sv1 = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const sv2 = await login('sv02@khoachat.edu.vn', 'SinhVien@123');
  const sv3 = await login('sv03@khoachat.edu.vn', 'SinhVien@123');
  const sv5 = await login('sv05@khoachat.edu.vn', 'SinhVien@123');

  const chans = (await request('/api/channels', { token: sv1.token })).data.channels as any[];
  const ct177 = chans.find((c) => c.courseCode === 'CT177-02');
  assert(ct177, 'Seed phải có CT177-02 (gvMai, sv1, sv2, sv3)');

  const s1a = await connect(sv1.token);
  const s1b = await connect(sv1.token); // tab thứ 2 của sv1
  const s2 = await connect(sv2.token);
  const s3 = await connect(sv3.token);
  const s5 = await connect(sv5.token);
  const sMai = await connect(gvMai.token);

  // ---------------------------------------------------------------- P1-01
  console.log('\n--- P1-01 Đã đọc đa thiết bị ---');
  const m1 = await send(s2, ct177.id, 'tin đọc 1');
  const m2 = await send(s2, ct177.id, 'tin đọc 2');
  assert(m1.ok && m2.ok);

  const otherTab = waitFor(s1b, 'channel:read', (d: any) => d.userId === sv1.user.id && d.seq >= m2.message.seq);
  const r2 = await emit(s1a, 'channel:read', { channelId: ct177.id, messageId: m2.message.id });
  assert(r2.ok && r2.seq === m2.message.seq && r2.messageId === m2.message.id, JSON.stringify(r2));
  assert(await otherTab, 'Tab thứ 2 phải nhận channel:read');
  pass('Đọc ở tab 1 -> tab 2 của cùng tài khoản được cập nhật');

  const back = await emit(s1a, 'message:ack', { messageId: m1.message.id });
  assert(back.ok);
  const chAfter = (await request(`/api/channels/${ct177.id}`, { token: sv1.token })).data.channel;
  assert.equal(chAfter.lastReadSeq, m2.message.seq, `message:ack tin cũ không được kéo lùi con trỏ (còn ${chAfter.lastReadSeq})`);
  const backRead = await emit(s1b, 'channel:read', { channelId: ct177.id, seq: m1.message.seq });
  assert.equal(backRead.seq, m2.message.seq, 'channel:read với seq cũ hơn trả về giá trị thực tế, không lùi');
  pass('Đọc tin cũ sau tin mới không làm lùi con trỏ');

  const huge = await request(`/api/channels/${ct177.id}/read`, { method: 'POST', token: sv1.token, json: { maxSeq: 999999 } });
  assert.equal(huge.status, 200);
  assert(huge.data.seq <= m2.message.seq + 5, `Con trỏ không được vượt lastSeq của kênh, nhận ${huge.data.seq}`);
  const badSeq = await emit(s1a, 'channel:read', { channelId: ct177.id, seq: 'abc' });
  assert(!badSeq.ok && badSeq.code === 'BAD_REQUEST', 'seq không phải số nguyên phải bị từ chối');
  pass('Con trỏ đã đọc bị giới hạn bởi lastSeq; seq sai kiểu bị từ chối');

  // ---------------------------------------------------------------- P1-03
  console.log('\n--- P1-03 Sync phân trang ---');
  const base = m2.message.seq;
  const sent: number[] = [];
  for (const s of [s2, sMai, s2, sMai, s2, sMai, s2]) {
    const r = await send(s, ct177.id, `tải bù ${sent.length}`);
    assert(r.ok, JSON.stringify(r));
    sent.push(r.message.seq);
  }
  const got: number[] = [];
  let cursors: Record<string, number> = { [ct177.id]: base };
  let pages = 0;
  for (;;) {
    const r = await request(`/api/sync?channels=0&limit=3&cursors=${encodeURIComponent(JSON.stringify(cursors))}`, { token: sv1.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    pages++;
    const mine = (r.data.messages as any[]).filter((m) => m.channelId === ct177.id);
    assert(mine.length <= 3, 'Mỗi trang tối đa `limit` tin mỗi kênh');
    got.push(...mine.map((m) => m.seq));
    cursors = { ...cursors, ...r.data.cursors };
    if (!r.data.hasMore) break;
    assert(pages < 10, 'Sync không kết thúc');
  }
  assert(pages >= 3, `7 tin với limit=3 phải cần ít nhất 3 trang, nhận ${pages}`);
  assert.deepEqual(got, [...got].sort((a, b) => a - b), 'Tin trả về theo seq tăng dần');
  assert.equal(new Set(got).size, got.length, 'Không trùng tin giữa các trang');
  for (const s of sent) assert(got.includes(s), `Thiếu seq ${s} sau khi tải bù`);
  pass(`Tải bù ${got.length} tin qua ${pages} trang: đủ, không trùng, đúng thứ tự, hasMore chính xác`);

  for (const bad of ['[]', '{"x":-1}', '{"x":1.5}', 'khong-phai-json']) {
    const r = await request(`/api/sync?cursors=${encodeURIComponent(bad)}`, { token: sv1.token });
    assert.equal(r.status, 400, `cursors=${bad} phải bị từ chối 400, nhận ${r.status}`);
  }
  const foreign = await request(`/api/sync?channels=0&cursors=${encodeURIComponent(JSON.stringify({ [ct177.id]: 0 }))}`, { token: sv5.token });
  assert.equal(foreign.data.messages.length, 0, 'Không tải bù được kênh mình không tham gia');
  pass('Cursor sai bị từ chối; không tải bù kênh ngoài quyền');

  // ---------------------------------------------------------------- P1-04
  console.log('\n--- P1-04 Typing & thành viên ---');
  const typing = waitFor(s1a, 'typing', (d: any) => d.userId === sv5.user.id, 800);
  s5.emit('typing', { channelId: ct177.id, isTyping: true });
  assert.equal(await typing, null, 'Người ngoài kênh không phát được typing');
  const typingOk = waitFor(s1a, 'typing', (d: any) => d.userId === sv2.user.id, 1500);
  s2.emit('typing', { channelId: ct177.id, isTyping: true });
  assert(await typingOk, 'Thành viên vẫn phát typing bình thường');
  s2.emit('typing', null); // payload sai không làm sập server
  pass('Typing chỉ trong kênh mình tham gia; payload sai bị bỏ qua');

  const removed = waitFor(s3, 'channel:removed', (d: any) => d.channelId === ct177.id);
  const rm = await request(`/api/admin/channels/${ct177.id}/members/${sv3.user.id}`, { method: 'DELETE', token: gvMai.token });
  assert.equal(rm.status, 200, JSON.stringify(rm.data));
  assert(await removed, 'Người bị xoá phải nhận channel:removed');
  const leak = waitFor(s3, 'message:new', (d: any) => d.channelId === ct177.id, 1500);
  await send(s2, ct177.id, 'tin sau khi xoá sv03');
  assert.equal(await leak, null, 'Người đã bị xoá không còn nhận tin mới qua socket');
  assert.equal((await request(`/api/channels/${ct177.id}/messages`, { token: sv3.token })).status, 403, 'REST cũng từ chối');
  await request(`/api/admin/channels/${ct177.id}/members`, { method: 'POST', token: gvMai.token, json: { userIds: [sv3.user.id] } });
  pass('Xoá thành viên đang online: rời phòng ngay, không nhận tin, REST 403');

  // ---------------------------------------------------------------- P1-05
  console.log('\n--- P1-05 Validation & lỗi ---');
  for (const payload of [null, 'chuoi', { channelId: 123 }, { channelId: ct177.id, clientId: uuid(), content: 'x'.repeat(10_001) }]) {
    const r = await emit(s1a, 'message:send', payload);
    assert(!r.ok && r.code === 'BAD_REQUEST', `Payload sai phải trả BAD_REQUEST: ${JSON.stringify(payload)?.slice(0, 60)} -> ${JSON.stringify(r)}`);
  }
  s1a.emit('message:send', { channelId: ct177.id }); // không có ack: không được làm sập server
  const empty = await emit(s1a, 'message:send', { channelId: ct177.id, clientId: uuid(), content: '   ' });
  assert(!empty.ok && empty.code === 'BAD_REQUEST', 'Tin trống phải bị từ chối');
  pass('Payload sai / quá dài / trống / không ack: trả BAD_REQUEST, server không sập');

  const badJson = await request('/api/channels/x/read', { method: 'POST', token: sv1.token, rawBody: '{sai' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.data.code, 'BAD_REQUEST');
  const notFound = await request('/api/khong-ton-tai', { token: sv1.token });
  assert.equal(notFound.status, 404);
  assert.equal(typeof notFound.data, 'object', 'API 404 trả JSON');
  assert((await request('/api/health')).status === 200, 'Server vẫn sống');
  pass('JSON hỏng -> 400 chuẩn; route lạ -> 404 JSON; không lộ stack');

  // ---------------------------------------------------------------- P1-06
  console.log('\n--- P1-06 Upload ---');
  const fd1 = new FormData();
  fd1.append('file', new Blob(['xin chao'], { type: 'text/plain' }), 'a.txt');
  const outsiderUp = await request(`/api/channels/${ct177.id}/uploads`, { method: 'POST', token: sv5.token, body: fd1 });
  assert.equal(outsiderUp.status, 403, `Người ngoài kênh tải tệp lên phải bị 403, nhận ${outsiderUp.status}`);
  pass('Người ngoài kênh không tải tệp lên được (chặn trước khi ghi đĩa)');

  const fd2 = new FormData();
  fd2.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'gia-mao.txt');
  const up = await request(`/api/channels/${ct177.id}/uploads`, { method: 'POST', token: sv1.token, body: fd2 });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert(!String(up.data.attachment.mime).includes('html'), `MIME phải do server quyết định, nhận ${up.data.attachment.mime}`);
  const dl = await request(`/api/files/${up.data.attachment.id}`, { token: sv1.token });
  assert(!String(dl.headers.get('content-type')).includes('html'), 'Tải xuống không được trả text/html');
  pass('MIME client gửi lên bị bỏ qua; không phục vụ HTML');

  for (const s of [s1a, s1b, s2, s3, s5, sMai]) s.disconnect();
  void admin;
  console.log(`\n🎉 P1: ${passed}/${passed} PASS`);
  process.exit(0);
}

run().catch((e) => {
  console.error(`\n❌ FAIL sau ${passed} mục PASS:`, e?.message || e);
  process.exit(1);
});
