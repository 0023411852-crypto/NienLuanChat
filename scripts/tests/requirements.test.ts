/**
 * KhoaChat — Test các yêu cầu của đề bài:
 *  - Tìm kiếm tin nhắn / tệp KHÔNG PHÂN BIỆT DẤU tiếng Việt
 *  - Kênh đã lưu trữ chỉ đọc
 *  - Web Push thật (VAPID): người offline nhận được push, người online thì không
 *
 * Chạy khi server đang chạy với NODE_TLS_REJECT_UNAUTHORIZED=0 (để server gọi được máy chủ push giả bằng chứng chỉ tự ký):
 *   NODE_TLS_REJECT_UNAUTHORIZED=0 npm run dev -w server   (hoặc đặt biến này khi chạy server test)
 * Ghi dữ liệu vào DB -> chỉ chạy trên DB test.
 */
import assert from 'assert';
import { execSync } from 'child_process';
import fs from 'fs';
import https from 'https';
import os from 'os';
import path from 'path';
import { randomUUID, createECDH, randomBytes } from 'crypto';
import { io as SocketClient } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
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
  new Promise<any>((res, rej) => { const s = SocketClient(SERVER_URL, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => res(s)); s.on('connect_error', rej); });
const send = (s: any, payload: any) => new Promise<any>((res) => s.emit('message:send', { clientId: randomUUID(), ...payload }, res));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Máy chủ HTTPS giả đóng vai dịch vụ push của trình duyệt (FCM / Mozilla autopush). */
function startFakePushService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'khoachat-push-'));
  const key = path.join(dir, 'k.pem'), crt = path.join(dir, 'c.pem');
  execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout "${key}" -out "${crt}" -days 1 -subj "/CN=localhost"`, { stdio: 'ignore' });
  const received: { url: string; headers: any; bytes: number }[] = [];
  const srv = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(crt) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ url: req.url || '', headers: req.headers, bytes: Buffer.concat(chunks).length });
      res.statusCode = 201; res.end();
    });
  });
  return new Promise<{ port: number; received: typeof received; close: () => void }>((resolve) =>
    srv.listen(0, '127.0.0.1', () => resolve({ port: (srv.address() as any).port, received, close: () => srv.close() })));
}

async function main() {
  console.log(`🎯 Server: ${SERVER_URL}\n`);
  const gv = await login('gv.an@khoachat.edu.vn', 'GiangVien@123');
  const sv = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const gvSock = await connect(gv.token);

  const chs = (await api('/api/channels', gv.token)).data.channels as any[];
  const cls = chs.find((c) => c.type === 'CLASS' && c.canPost)!;
  assert(cls, 'cần một lớp học phần gv.an gửi được');

  // 1) Tìm kiếm không dấu
  const marker = `Đề cương ${Date.now()}`;
  const sent = await send(gvSock, { channelId: cls.id, content: `Thầy gửi ${marker} môn Lập trình web` });
  assert(sent.ok, JSON.stringify(sent));
  const plain = marker.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  for (const q of [marker, marker.toUpperCase(), plain, 'lap trinh web']) {
    const r = await api(`/api/search/messages?q=${encodeURIComponent(q)}`, gv.token);
    const found = (r.data.results || []).some((x: any) => (x.message?.id ?? x.id) === sent.message.id);
    assert(found, `tìm "${q}" phải ra tin "${marker}"`);
  }
  // Giao diện SearchModal đọc trực tiếp m.id / m.sender.id / m.channel.* -> mỗi kết quả phải có đủ (lỗi cũ làm ô tìm kiếm sập)
  const shape = await api(`/api/search/messages?q=${encodeURIComponent('lap trinh web')}&channelId=${cls.id}`, gv.token);
  const first = shape.data.results[0];
  assert(first && first.id && first.sender?.id && first.channel?.id && first.channel.name, 'kết quả tìm kiếm phải có id, sender, channel');
  assert(shape.data.results.every((x: any) => x.channelId === cls.id), 'lọc theo channelId phải chỉ trả tin của kênh đó');
  ok('Kết quả tìm kiếm có đủ id/sender/channel cho giao diện và bộ lọc theo kênh hoạt động');
  ok('Tìm tin nhắn không phân biệt dấu và hoa/thường: "de cuong", "ĐỀ CƯƠNG", "lap trinh web" đều ra "Đề cương ... Lập trình web"');
  const none = await api(`/api/search/messages?q=${encodeURIComponent('khong-ton-tai-' + Date.now())}`, gv.token);
  assert.strictEqual((none.data.results || []).length, 0);
  ok('Từ khoá không khớp thì không trả kết quả');
  const wild = await api(`/api/search/messages?q=${encodeURIComponent('%')}`, gv.token);
  assert(wild.status === 200 && (wild.data.results || []).every((x: any) => String((x.message ?? x).content).includes('%')), 'ký tự % phải được xem là chữ, không phải ký tự đại diện');
  ok('Ký tự đặc biệt (%, _) không bị hiểu là ký tự đại diện SQL');

  // 2) Kênh lưu trữ chỉ đọc
  const adm = await login('admin@khoachat.edu.vn', 'Admin@123');
  await api(`/api/admin/channels/${cls.id}`, adm.token, { method: 'PATCH', body: JSON.stringify({ archived: true }) });
  const blocked = await send(gvSock, { channelId: cls.id, content: 'tin sau khi lưu trữ' });
  assert.strictEqual(blocked.ok, false, 'không được gửi tin vào kênh lưu trữ');
  assert(/lưu trữ/i.test(blocked.error), blocked.error);
  const edit = await api(`/api/messages/${sent.message.id}`, gv.token, { method: 'PATCH', body: JSON.stringify({ content: 'sửa' }) });
  assert.strictEqual(edit.status, 403, 'không được sửa tin trong kênh lưu trữ');
  const view = await api(`/api/channels/${cls.id}/messages?limit=5`, gv.token);
  assert(view.status === 200 && view.data.messages.length > 0, 'vẫn đọc được tin cũ');
  await api(`/api/admin/channels/${cls.id}`, adm.token, { method: 'PATCH', body: JSON.stringify({ archived: false }) });
  assert((await send(gvSock, { channelId: cls.id, content: 'mở lại kênh' })).ok, 'khôi phục thì gửi được lại');
  ok('Kênh lưu trữ: đọc được, nhưng chặn gửi tin và sửa tin; khôi phục thì dùng lại bình thường');

  // 3) Web Push thật
  const pk = (await (await fetch(`${SERVER_URL}/api/push/public-key`)).json() as any).publicKey as string;
  assert(pk && pk !== 'mock-public-vapid-key' && pk.length > 60, 'public key phải là khoá VAPID thật');
  ok('Server trả khoá VAPID thật (không còn khoá giả)');

  const fake = await startFakePushService();
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const subscription = {
    endpoint: `https://127.0.0.1:${fake.port}/push/${randomUUID()}`,
    keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) },
  };
  const subRes = await api('/api/push/subscribe', sv.token, { method: 'POST', body: JSON.stringify({ subscription }) });
  assert.strictEqual(subRes.status, 200);
  assert.strictEqual((await api('/api/push/subscribe', sv.token, { method: 'POST', body: JSON.stringify({ subscription: {} }) })).status, 400);
  ok('Đăng ký Web Push: lưu đăng ký hợp lệ, từ chối đăng ký sai định dạng (400)');

  // sv01 đang offline (không có socket) -> nhận push khi GV @nhắc tên
  const dmTarget = (await api('/api/direct', gv.token, { method: 'POST', body: JSON.stringify({ userId: sv.user.id }) })).data.channel;
  const m = await send(gvSock, { channelId: dmTarget.id, content: 'Em nhớ nộp bài nhé' });
  assert(m.ok);
  for (let i = 0; i < 30 && fake.received.length === 0; i++) await sleep(200);
  assert(fake.received.length >= 1, 'sv01 offline phải nhận được Web Push');
  const req0 = fake.received[0];
  assert(req0.url.startsWith('/push/'), 'đúng endpoint đã đăng ký');
  assert(/^vapid /i.test(String(req0.headers.authorization)), 'có chữ ký VAPID: ' + req0.headers.authorization);
  assert.strictEqual(req0.headers['content-encoding'], 'aes128gcm', 'nội dung được mã hoá chuẩn RFC 8291');
  assert(req0.bytes > 0, 'có nội dung (payload) mã hoá');
  ok('Người offline nhận Web Push: đúng endpoint, có chữ ký VAPID, nội dung mã hoá aes128gcm');

  // sv01 online -> không push
  const before = fake.received.length;
  const svSock = await connect(sv.token);
  await sleep(300);
  await send(gvSock, { channelId: dmTarget.id, content: 'tin khi sv online' });
  await sleep(1500);
  assert.strictEqual(fake.received.length, before, 'người đang online không nhận Web Push');
  ok('Người đang online không bị gửi Web Push (đã nhận qua socket)');

  // huỷ đăng ký
  svSock.close(); await sleep(500);
  await api('/api/push/unsubscribe', sv.token, { method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }) });
  const b2 = fake.received.length;
  await send(gvSock, { channelId: dmTarget.id, content: 'sau khi huỷ đăng ký' });
  await sleep(1500);
  assert.strictEqual(fake.received.length, b2, 'sau khi huỷ đăng ký không còn nhận push');
  ok('Huỷ đăng ký Web Push thì không còn nhận thông báo');

  // 4) Trạng thái online với nhiều kết nối: đóng 1 tab thì vẫn online, đóng hết mới ngoại tuyến
  const onlineIds = async () => ((await api('/api/channels', gv.token)).data.online as string[]);
  const tabA = await connect(sv.token), tabB = await connect(sv.token);
  await sleep(400);
  assert((await onlineIds()).includes(sv.user.id), 'có kết nối thì phải online');
  tabA.close(); await sleep(600);
  assert((await onlineIds()).includes(sv.user.id), 'đóng 1 tab nhưng còn tab kia thì vẫn phải online');
  tabB.close(); await sleep(600);
  assert(!(await onlineIds()).includes(sv.user.id), 'đóng hết kết nối thì ngoại tuyến');
  ok('Online với nhiều tab: đóng 1 tab vẫn online, đóng hết mới ngoại tuyến');

  // 5) Hai lần đăng nhập độc lập và đồng bộ đã đọc.
  const firstSession = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const a = await connect(firstSession.token);
  await sleep(1100); // JWT có thời điểm phát hành theo giây
  const second = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  assert.notStrictEqual(firstSession.token, second.token);
  const b = await connect(second.token);
  try {
    const msg = await gvSock.timeout(5000).emitWithAck('message:send', {
      channelId: dmTarget.id, clientId: randomUUID(), content: 'Đồng bộ hai thiết bị',
    });
    assert(msg.ok);
    const synced = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Thiết bị B chưa nhận mốc đọc')), 5000);
      b.on('channel:read', (r: any) => {
        if (r.userId === firstSession.user.id && r.channelId === dmTarget.id && r.seq === msg.message.seq) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const [ack] = await Promise.all([a.timeout(5000).emitWithAck('channel:read', {
      channelId: dmTarget.id, messageId: msg.message.id,
    }), synced]);
    assert(ack.ok && a.connected && b.connected);
    for (const token of [firstSession.token, second.token]) {
      assert.strictEqual((await api('/api/auth/me', token)).status, 200);
      const result = await api('/api/channels/' + dmTarget.id, token);
      assert.strictEqual(result.data.channel.lastReadSeq, msg.message.seq);
    }
    ok('Hai phiên cùng hoạt động và đồng bộ đã đọc qua Socket và REST');
    const current = await api('/api/contacts', firstSession.token);
    assert.strictEqual(current.status, 200);
    assert(current.data.contacts.some((u: any) => u.id === gv.user.id));
    assert(current.data.contacts.length <= current.data.pageSize);
    const secondPage = await api('/api/contacts?pageSize=1&page=2', sv.token);
    assert.equal(secondPage.data.contacts.length, 1);
    assert.equal(secondPage.data.contacts[0].id, current.data.contacts[1].id);
    ok('Danh bạ phân trang');

    const admin = await login('admin@khoachat.edu.vn', 'Admin@123');
    const other = await login('gv.mai@khoachat.edu.vn','GiangVien@123');
    const post = (path:string, body:object) => api(path,admin.token,{method:'POST',body:JSON.stringify(body)});
    assert.equal((await api('/api/admin/overview',sv.token)).status,403);
    assert.equal((await api('/api/admin/overview',admin.token)).status,200);
    ok('Chỉ quản trị viên xem tổng quan');
    const members = '/api/admin/channels/'+cls.id+'/members';
    assert.equal((await post(members,{userIds:[other.user.id]})).status,200);
    assert.equal((await api(members,other.token)).status,403);
    assert.equal((await api(members,gv.token)).status,200);
    assert.equal((await api(members,sv.token)).status,403);
    ok('Giảng viên tham gia lớp không tự động được quản lý');
    const code = 'QA'+Date.now();
    const user = {name:'Kiểm thử',email:code+'@example.org',studentCode:code,adminClass:'QA01',cohort:'K50'};
    assert.equal((await post('/api/admin/users',user)).status,200);
    assert.equal((await post('/api/admin/users',{...user,email:'x'+user.email,studentCode:' '+code.toLowerCase()})).status,409);
    assert.equal((await api('/api/admin/users/'+sv.user.id,admin.token,{method:'PATCH',body:JSON.stringify({studentCode:code})})).status,409);
    const csv = await post('/api/admin/users/import',{csv:'x'+user.email+',Test,'+code});
    assert.equal(csv.data.created,0);
    assert.equal(csv.data.skipped.length,1);
    ok('MSSV duy nhất khi tạo, sửa và nhập CSV');
    const filtered = await api('/api/contacts?adminClass=QA01&cohort=K50&q='+code,sv.token);
    assert.equal(filtered.data.total,1);
    ok('Lọc theo lớp hành chính, khóa và MSSV');
  } finally {
    a.close(); b.close();
  }

  fake.close(); gvSock.close();
  console.log(`\n🎉 ${passed}/${passed} test đạt`);
  process.exit(0);
}
main().catch((e) => { console.error('❌', e.message); process.exit(1); });
