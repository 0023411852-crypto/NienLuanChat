/**
 * KhoaChat — Test seq theo kênh, chống trùng kênh 1-1, @all, sync theo con trỏ
 * (góp ý của thầy: seq đánh số riêng từng kênh; ràng buộc chống trùng DM; @all trong Message)
 */
import assert from 'assert';
import { randomUUID } from 'crypto';
import { io as SocketClient } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
let passed = 0;
const ok = (name: string) => console.log(`  ✅ [PASS ${++passed}] ${name}`);

async function api(path: string, token: string, init: any = {}) {
  const res = await fetch(`${SERVER_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  return { status: res.status, data: await res.json().catch(() => null) as any };
}
async function login(email: string, password: string) {
  const r = await fetch(`${SERVER_URL}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  const d: any = await r.json();
  assert(d.token, `đăng nhập ${email} thất bại`);
  return { token: d.token as string, user: d.user };
}
function connect(token: string) {
  return new Promise<any>((resolve, reject) => {
    const s = SocketClient(SERVER_URL, { auth: { token }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}
const send = (s: any, payload: any) =>
  new Promise<any>((resolve) => s.emit('message:send', { clientId: randomUUID(), ...payload }, resolve));

async function main() {
  console.log(`🎯 Server: ${SERVER_URL}\n`);
  const gv = await login('gv.an@khoachat.edu.vn', 'GiangVien@123');
  const sv = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const gvSock = await connect(gv.token);
  const svSock = await connect(sv.token);

  const chs = (await api('/api/channels', gv.token)).data.channels as any[];
  const classes = chs.filter((c) => c.canPost && c.type !== 'DIRECT').sort((a, b) => Number(a.type === 'ANNOUNCEMENT') - Number(b.type === 'ANNOUNCEMENT'));
  assert(classes.length >= 2, 'cần ít nhất 2 kênh gửi được để so sánh seq giữa các kênh');
  const [c1, c2] = classes;

  // 1) 20 tin gửi ĐỒNG THỜI vào cùng kênh -> seq liên tục, không trùng
  const before1 = Math.max(0, ...(await api(`/api/channels/${c1.id}/messages?limit=100`, gv.token)).data.messages.map((m: any) => m.seq));
  const acks = await Promise.all(Array.from({ length: 12 }, (_, i) => send(gvSock, { channelId: c1.id, content: `seq-test ${i}` })));
  assert(acks.every((a) => a.ok), 'mọi tin gửi đồng thời phải thành công');
  const seqs = acks.map((a) => a.message.seq).sort((a, b) => a - b);
  assert.deepStrictEqual(seqs, Array.from({ length: 12 }, (_, i) => before1 + 1 + i), 'seq phải liên tục, không trùng, không hở');
  ok('12 tin gửi đồng thời vào 1 kênh: seq liên tục, không trùng');

  // 2) seq của kênh khác độc lập (tăng từ giá trị riêng của kênh đó)
  const before2 = Math.max(0, ...(await api(`/api/channels/${c2.id}/messages?limit=100`, gv.token)).data.messages.map((m: any) => m.seq));
  const a2 = await send(gvSock, { channelId: c2.id, content: 'seq kênh 2' });
  assert.strictEqual(a2.message.seq, before2 + 1, 'seq kênh 2 phải = seq lớn nhất kênh 2 + 1, không bị ảnh hưởng bởi kênh 1');
  ok('seq của các kênh độc lập nhau');

  // 3) Chống gửi trùng clientId vẫn không tiêu hao seq
  const cid = randomUUID();
  const d1 = await send(gvSock, { channelId: c2.id, clientId: cid, content: 'dup' });
  const d2 = await send(gvSock, { channelId: c2.id, clientId: cid, content: 'dup' });
  assert(d2.duplicate && d2.message.seq === d1.message.seq, 'gửi lại cùng clientId phải trả tin cũ');
  const d3 = await send(gvSock, { channelId: c2.id, content: 'sau dup' });
  assert.strictEqual(d3.message.seq, d1.message.seq + 1, 'tin trùng không được làm hở seq');
  ok('gửi trùng clientId không làm hở seq');

  // 4) sync theo con trỏ từng kênh
  const cursors = { [c1.id]: before1 + 10, [c2.id]: before2 };
  const sync = await api(`/api/sync?cursors=${encodeURIComponent(JSON.stringify(cursors))}`, gv.token);
  const m1 = sync.data.messages.filter((m: any) => m.channelId === c1.id);
  const m2 = sync.data.messages.filter((m: any) => m.channelId === c2.id);
  assert.strictEqual(m1.length, 2, 'kênh 1: chỉ trả 2 tin có seq > con trỏ');
  assert(m1.every((m: any) => m.seq > before1 + 10));
  assert.strictEqual(m2.length, 3, 'kênh 2: trả 3 tin mới');
  ok('GET /api/sync?cursors= tải bù đúng theo từng kênh');
  assert.strictEqual((await api('/api/sync?cursors=khong-phai-json', gv.token)).status, 400);
  ok('sync từ chối cursors không hợp lệ (400)');

  // 5) @all: GV được, SV thường không
  const allOk = await send(gvSock, { channelId: c1.id, content: '@all nộp bài trước thứ 6' });
  assert(allOk.ok, JSON.stringify(allOk));
  assert.strictEqual(allOk.message.mentionAll, true, 'GV gửi @all -> mentionAll = true');
  const svChannels = (await api('/api/channels', sv.token)).data.channels as any[];
  const svC1 = svChannels.find((c) => c.id === c1.id);
  if (svC1) {
    const allNo = await send(svSock, { channelId: c1.id, content: '@all thử' });
    assert(allNo.ok, JSON.stringify(allNo));
    assert.strictEqual(allNo.message.mentionAll, Boolean(svC1.canMentionAll), 'mentionAll chỉ bật khi người gửi có quyền @all (canMentionAll)');
    ok('@all lưu cột Message.mentionAll; chỉ người có quyền quản lý mới bật');
  } else ok('@all lưu cột Message.mentionAll (GV)');

  // 6) Chống trùng kênh 1-1: 10 request mở DM đồng thời cho cùng 1 cặp -> đúng 1 kênh
  const users = (await api('/api/users', sv.token)).data.users as any[];
  const target = users.find((u) => u.id !== sv.user.id && u.email !== 'admin@khoachat.edu.vn' && u.email.startsWith('sv0') && u.email !== 'sv01@khoachat.edu.vn');
  assert(target, 'cần một sinh viên khác để mở DM');
  const rs = await Promise.all(Array.from({ length: 10 }, () => api('/api/direct', sv.token, { method: 'POST', body: JSON.stringify({ userId: target.id }) })));
  assert(rs.every((r) => r.status === 200), 'mọi request mở DM phải thành công');
  assert.strictEqual(new Set(rs.map((r) => r.data.channel.id)).size, 1, '10 request đồng thời chỉ được tạo 1 kênh');
  const rev = await api('/api/direct', (await login(target.email, 'SinhVien@123')).token, { method: 'POST', body: JSON.stringify({ userId: sv.user.id }) });
  assert.strictEqual(rev.data.channel.id, rs[0].data.channel.id, 'chiều ngược lại (B mở với A) vẫn ra cùng 1 kênh');
  ok('Kênh 1-1: một cặp người dùng chỉ có 1 kênh (kể cả khi đua request và đổi chiều)');

  // 7) 'Xoá đoạn chat' phía mình: chỉ người xoá bị ẩn lịch sử, người khác vẫn thấy; tin mới thì hiện lại
  if (svC1) {
    const clr = await api(`/api/channels/${c1.id}/clear`, sv.token, { method: 'POST', body: '{}' });
    assert.strictEqual(clr.status, 200);
    assert.strictEqual(clr.data.channel.lastMessage, null, 'sau khi xoá, lastMessage của người xoá phải null');
    const mineAfter = await api(`/api/channels/${c1.id}/messages?limit=100`, sv.token);
    assert.strictEqual(mineAfter.data.messages.length, 0, 'người xoá không còn thấy tin cũ');
    const gvSees = await api(`/api/channels/${c1.id}/messages?limit=100`, gv.token);
    assert(gvSees.data.messages.length > 10, 'người khác vẫn thấy đủ lịch sử');
    const newMsg = await send(gvSock, { channelId: c1.id, content: 'tin mới sau khi sv xoá' });
    const mine2 = await api(`/api/channels/${c1.id}/messages?limit=100`, sv.token);
    assert.deepStrictEqual(mine2.data.messages.map((m: any) => m.id), [newMsg.message.id], 'chỉ thấy tin mới gửi sau khi xoá');
    const ch2 = (await api('/api/channels', sv.token)).data.channels.find((c: any) => c.id === c1.id);
    assert.strictEqual(ch2.lastMessage?.id, newMsg.message.id, 'đoạn chat hiện lại nhờ tin mới');
    const memberIds = new Set((c1.members || []).map((m: any) => m.id));
    const outsider = ((await api('/api/users', sv.token)).data.users as any[]).find((u) => !memberIds.has(u.id) && /^sv0\d@/.test(u.email));
    if (outsider) {
      const o = await login(outsider.email, 'SinhVien@123');
      assert.strictEqual((await api(`/api/channels/${c1.id}/clear`, o.token, { method: 'POST', body: '{}' })).status, 403, 'người ngoài kênh không được xoá');
    }
    ok("'Xoá đoạn chat' chỉ ẩn lịch sử phía mình, tin mới hiện lại, người ngoài kênh bị chặn");
  }

  gvSock.close(); svSock.close();
  console.log(`\n🎉 ${passed}/${passed} test đạt`);
}
main().catch((e) => { console.error('❌', e.message); process.exit(1); });
