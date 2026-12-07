/**
 * KhoaChat — Regression test nhóm P2 (KhoaChat_KeHoach_ToiUu.md)
 *
 * P2-02 tìm không dấu trên cột chuẩn hoá (người dùng, tệp, tin; tin sửa / thu hồi) · P2-03 lịch sử keyset
 * (hasMore/hasNewer chính xác, ?around, tham số sai), không lộ dữ liệu nhạy cảm · P2-04 CORS / header · P2-05 health.
 *
 * Yêu cầu: server chạy với DB TEST đã `npm run db:reset`. Chạy: cd server && npm run test:p2
 * Nếu vừa chạy test:p0 / test:p1 thì đợi 1 phút (giới hạn 30 tin/phút). KHÔNG chạy trên DB thật.
 */
import assert from 'assert';
import crypto from 'crypto';
import { io as SocketClient, type Socket } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
let passed = 0;
const pass = (name: string) => console.log(`  ✅ [PASS ${++passed}] ${name}`);
const uuid = () => crypto.randomUUID();

async function request(path: string, opts: { method?: string; token?: string; json?: unknown; body?: any; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body = opts.body;
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
  const res = await fetch(`${SERVER_URL}${path}`, { method: opts.method || 'GET', headers, body });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* */ }
  return { status: res.status, data, headers: res.headers, text };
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
const send = (s: Socket, channelId: string, content: string) =>
  s.timeout(8000).emitWithAck('message:send', { channelId, clientId: uuid(), content });

async function run() {
  console.log('🧪 REGRESSION P2 —', SERVER_URL);
  const admin = await login('admin@khoachat.edu.vn', 'Admin@123');
  const sv1 = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const chans = (await request('/api/channels', { token: sv1.token })).data.channels as any[];
  const ct299 = chans.find((c) => c.courseCode === 'CT299-01');
  const ct177 = chans.find((c) => c.courseCode === 'CT177-02');
  assert(ct299 && ct177);
  const s1 = await connect(sv1.token);

  // ---------------------------------------------------------------- P2-05 / P2-04
  console.log('\n--- P2-04/05 Vận hành & web ---');
  const health = await request('/api/health?db=1');
  assert.equal(health.status, 200, 'Health có kiểm tra CSDL phải trả 200 khi DB chạy');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-powered-by'), null, 'Không lộ X-Powered-By');
  pass('Health ?db=1 kiểm tra CSDL; header bảo mật; ẩn X-Powered-By');

  const evil = await request('/api/health', { headers: { Origin: 'https://trang-la.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null, 'Origin lạ không được CORS cho phép');
  const good = await request('/api/health', { headers: { Origin: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',')[0] } });
  assert(good.headers.get('access-control-allow-origin'), 'Origin đã cấu hình được CORS cho phép');
  pass('CORS chỉ cho CLIENT_ORIGIN');

  // ---------------------------------------------------------------- P2-03 lịch sử
  console.log('\n--- P2-03 Lịch sử keyset ---');
  const mine: any[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await send(s1, ct299.id, `lịch sử ${i}`);
    assert(r.ok, JSON.stringify(r));
    mine.push(r.message);
  }
  const all = (await request(`/api/channels/${ct299.id}/messages?limit=100`, { token: sv1.token })).data;
  const total = all.messages.length;
  const exact = await request(`/api/channels/${ct299.id}/messages?limit=${total}`, { token: sv1.token });
  assert.equal(exact.data.hasMore, false, 'Lấy đúng bằng tổng số tin: hasMore phải false (trước đây báo nhầm true)');
  const fewer = await request(`/api/channels/${ct299.id}/messages?limit=${total - 1}`, { token: sv1.token });
  assert.equal(fewer.data.hasMore, true);
  pass('hasMore chính xác (lấy limit+1)');

  const mid = mine[2];
  const around = await request(`/api/channels/${ct299.id}/messages?around=${mid.id}&limit=4`, { token: sv1.token });
  assert.equal(around.status, 200, JSON.stringify(around.data));
  const seqs = around.data.messages.map((m: any) => m.seq);
  assert(seqs.includes(mid.seq), `?around phải chứa tin đích, nhận ${seqs}`);
  assert.deepEqual(seqs, [...seqs].sort((a: number, b: number) => a - b));
  assert.equal(around.data.hasNewer, true, 'Còn tin mới hơn sau cửa sổ around');
  pass('?around=<id> trả tin quanh tin đích (nhảy tới kết quả tìm kiếm)');

  const newer = await request(`/api/channels/${ct299.id}/messages?after=${mine[0].seq}&limit=2`, { token: sv1.token });
  assert.equal(newer.data.messages.length, 2);
  assert.equal(newer.data.hasNewer, true, 'after + còn tin: hasNewer phải true (trước đây luôn false)');
  const tail = await request(`/api/channels/${ct299.id}/messages?after=${mine[5].seq}`, { token: sv1.token });
  assert.equal(tail.data.hasNewer, false);
  pass('?after: hasNewer chính xác');

  for (const bad of ['limit=-1', 'before=abc', 'after=1.5']) {
    const r = await request(`/api/channels/${ct299.id}/messages?${bad}`, { token: sv1.token });
    assert.equal(r.status, 400, `${bad} phải bị 400, nhận ${r.status}`);
  }
  const foreignAround = await request(`/api/channels/${ct177.id}/messages?around=${mid.id}`, { token: sv1.token });
  assert.equal(foreignAround.status, 404, 'around với tin thuộc kênh khác phải 404');
  pass('Tham số sai -> 400; around khác kênh -> 404');

  const lookup = JSON.stringify(all.messages[0].sender);
  assert(!/password|tokenVersion|email/.test(lookup), `Người gửi trong tin không được chứa dữ liệu nhạy cảm: ${lookup}`);
  pass('Tin nhắn không kéo theo mật khẩu / email người gửi');

  // ---------------------------------------------------------------- P2-02 tìm không dấu
  console.log('\n--- P2-02 Tìm kiếm không dấu ---');
  const users = await request('/api/users/search?q=nguyen van an', { token: sv1.token });
  assert.equal(users.status, 200, JSON.stringify(users.data));
  assert((users.data.users as any[]).some((u) => /Nguyễn Văn An/.test(u.name)), 'Gõ không dấu "nguyen van an" phải ra "ThS. Nguyễn Văn An"');
  pass('Tìm người dùng không dấu (cột nameSearch)');

  const word = `đềcương${Date.now()}`;
  const m = await send(s1, ct299.id, `Tài liệu ${word} môn học`);
  assert(m.ok);
  const plain = word.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  let hit = await request(`/api/search?q=${encodeURIComponent(plain)}`, { token: sv1.token });
  assert((hit.data.messages as any[]).some((x) => x.id === m.message.id), 'Tìm tin không dấu phải ra tin có dấu');
  const edited = await s1.timeout(8000).emitWithAck('message:edit', { messageId: m.message.id, content: `Đã đổi thành giáo trình${Date.now()}` });
  assert(edited.ok);
  hit = await request(`/api/search?q=${encodeURIComponent(plain)}`, { token: sv1.token });
  assert(!(hit.data.messages as any[]).some((x) => x.id === m.message.id), 'Tin đã sửa không còn khớp từ cũ');
  const pct = await request(`/api/search?q=${encodeURIComponent('%')}`, { token: sv1.token });
  assert.equal(pct.status, 200, 'Ký tự % được thoát, không lỗi');
  assert((pct.data.results || pct.data.messages || []).every((x: any) => String((x.message ?? x).content).includes('%')),
    'q=% chỉ được khớp tin chứa chữ "%", không phải ký tự đại diện');
  pass('Tìm tin không dấu; tin sửa cập nhật chỉ mục; % được thoát');

  const fd = new FormData();
  fd.append('file', new Blob(['noi dung'], { type: 'text/plain' }), 'Đề cương học phần.txt');
  const up = await request(`/api/channels/${ct299.id}/uploads`, { method: 'POST', token: sv1.token, body: fd });
  assert.equal(up.status, 200, JSON.stringify(up.data));
  const sentFile = await s1.timeout(8000).emitWithAck('message:send', { channelId: ct299.id, clientId: uuid(), content: '', attachmentIds: [up.data.attachment.id] });
  assert(sentFile.ok);
  const files = await request(`/api/search/files?q=${encodeURIComponent('de cuong hoc phan')}`, { token: sv1.token });
  assert((files.data.files as any[]).some((f) => f.id === up.data.attachment.id), 'Tìm tệp tên tiếng Việt bằng từ không dấu');
  pass('Tìm tệp tên tiếng Việt không dấu (cột filenameSearch)');

  const adminUsers = await request('/api/admin/users?q=pham thu dung', { token: admin.token });
  assert.equal(adminUsers.status, 200);
  assert(!JSON.stringify(adminUsers.data).includes('$2'), 'Danh sách người dùng của admin không chứa hash bcrypt');
  pass('API quản trị không lộ hash mật khẩu');

  // ---------------------------------------------------------------- Giao diện: định dạng tìm kiếm & tải tệp bằng cookie
  console.log('\n--- Giao diện: tìm kiếm & tệp đính kèm ---');
  const sm = await request(`/api/search/messages?q=${encodeURIComponent('lich su')}&channelId=${ct299.id}&limit=5`, { token: sv1.token });
  assert.equal(sm.status, 200);
  assert(sm.data.results.length > 0, 'Phải tìm thấy tin "lịch sử"');
  for (const r of sm.data.results) {
    assert(r.id && r.channel?.id === ct299.id && r.sender?.id && Array.isArray(r.attachments), `Kết quả phải ở dạng phẳng có channel/sender/attachments (giao diện cần): ${JSON.stringify(Object.keys(r))}`);
  }
  assert(sm.data.results.length <= 5, 'limit được áp dụng');
  const onlyFiles = await request(`/api/search/messages?hasFile=1&channelId=${ct299.id}`, { token: sv1.token });
  assert(onlyFiles.data.results.length > 0 && onlyFiles.data.results.every((r: any) => r.attachments.length > 0), 'hasFile=1 chỉ trả tin có tệp (không cần từ khoá)');
  const otherCh = await request(`/api/search/messages?q=lich&channelId=${uuid()}`, { token: sv1.token });
  assert.equal(otherCh.data.results.length, 0, 'channelId ngoài quyền không trả kết quả');
  pass('/api/search/messages: dạng phẳng cho giao diện, hỗ trợ channelId / hasFile / limit');

  const loginRes = await fetch(`${SERVER_URL}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'sv01@khoachat.edu.vn', password: 'SinhVien@123' }) });
  const setCookie = loginRes.headers.get('set-cookie') || '';
  assert(/kc_file=/.test(setCookie) && /HttpOnly/i.test(setCookie), `Đăng nhập phải cấp cookie httpOnly cho tải tệp: ${setCookie}`);
  const cookie = setCookie.split(';')[0];
  const attId = up.data.attachment.id;
  const viaCookie = await fetch(`${SERVER_URL}/api/files/${attId}`, { headers: { Cookie: cookie } });
  assert.equal(viaCookie.status, 200, 'Thẻ <img>/link tải tệp (chỉ có cookie) phải tải được');
  const meViaCookie = await fetch(`${SERVER_URL}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(meViaCookie.status, 401, 'Cookie KHÔNG được dùng cho API khác (tránh CSRF)');
  const noAuth = await fetch(`${SERVER_URL}/api/files/${attId}`);
  assert.equal(noAuth.status, 401);
  pass('Tải tệp bằng cookie httpOnly chỉ áp dụng cho GET /api/files; API khác vẫn cần Bearer');

  s1.disconnect();
  console.log(`\n🎉 P2: ${passed}/${passed} PASS`);
  process.exit(0);
}

run().catch((e) => {
  console.error(`\n❌ FAIL sau ${passed} mục PASS:`, e?.message || e);
  process.exit(1);
});
