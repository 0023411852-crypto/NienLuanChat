/** Chỉ chạy trên CSDL riêng có tên chứa constraints_verify hoặc constraints_test.
 * SERVER_URL được phục vụ bởi test tự khởi động; không dùng server/CSDL thật.
 * Chạy từ server/: npm run test:constraints (cần DATABASE_URL trỏ CSDL kiểm tra).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { once } from 'node:events';
import { io, type Socket } from 'socket.io-client';
import { PrismaClient } from '../../server/src/generated/client';

const db = new URL(process.env.DATABASE_URL || '');
assert.match(db.pathname, /^\/constraints_(verify|test)[a-zA-Z0-9_]*$/);
const prisma = new PrismaClient();
const port = 44190;
const base = `http://localhost:${port}`;
let passed = 0;
const pass = (s: string) => console.log(`PASS ${++passed}: ${s}`);
const sockets: Socket[] = [];
const fixtureIds: string[] = [];
let logs = '';
const server = spawn(process.execPath, ['dist/index.js'], {
  cwd: path.resolve(process.cwd()),
  env: { ...process.env, PORT: String(port), JWT_SECRET: 'constraints-test-secret-only-123456789', CLIENT_ORIGIN: 'http://localhost:5173' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
server.stdout.on('data', x => { logs += x; });
server.stderr.on('data', x => { logs += x; });
async function request(url: string, token: string, method = 'GET', json?: unknown) {
  const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(json === undefined ? {} : { body: JSON.stringify(json) }) });
  return { status: response.status, body: await response.json() };
}
async function login(email: string, password: string) {
  const r = await request('/api/auth/login', '', 'POST', { email, password });
  assert.equal(r.status, 200); return r.body.token as string;
}
async function socket(token: string) {
  const s = io(base, { auth: { token }, transports: ['websocket'], reconnection: false }); sockets.push(s);
  await Promise.race([once(s, 'connect'), new Promise((_, reject) => setTimeout(() => reject(Error('Socket timeout')), 5000))]);
  return s;
}
const emit = (s: Socket, event: string, data: unknown) => s.timeout(5000).emitWithAck(event, data);
async function rollback(fn: (tx: any) => Promise<void>) {
  const sentinel = new Error('test rollback');
  try { await prisma.$transaction(async tx => { await fn(tx); throw sentinel; }); }
  catch (e) { if (e !== sentinel) throw e; }
}
async function main() {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw Error(logs);
    try { if ((await fetch(base + '/api/health?db=1')).ok) break; } catch {}
    if (i === 79) throw Error('Server unavailable: ' + logs);
    await new Promise(r => setTimeout(r, 250));
  }
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@khoachat.edu.vn' } });
  const student = await prisma.user.findUniqueOrThrow({ where: { email: 'sv01@khoachat.edu.vn' } });
  const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'gv.an@khoachat.edu.vn' } });
  const channel = await prisma.channel.create({ data: { name: 'Constraints test', type: 'COMMUNITY', lastSeq: 2, members: { create: [{ userId: admin.id }, { userId: student.id }, { userId: lecturer.id, role: 'OWNER' }] } } });
  fixtureIds.push(channel.id);
  const own = await prisma.message.create({ data: { channelId: channel.id, senderId: student.id, seq: 1, clientId: `constraint-student-${channel.id}`, content: 'original' } });
  const adminMessage = await prisma.message.create({ data: { channelId: channel.id, senderId: admin.id, seq: 2, clientId: `constraint-admin-${channel.id}`, content: 'admin historical' } });
  const invite = await prisma.inviteLink.create({ data: { code: `constraint-${channel.id}`, channelId: channel.id, createdBy: lecturer.id } });
  const checks: [string, string, string, string][] = [
    ['User', 'tokenVersion', 'id', student.id], ['Channel', 'lastSeq', 'id', channel.id],
    ['ChannelMember', 'lastReadSeq', 'userId', student.id], ['ChannelMember', 'lastDeliveredSeq', 'userId', student.id], ['ChannelMember', 'clearedSeq', 'userId', student.id],
    ['Message', 'seq', 'id', own.id], ['invite_links', 'maxUses', 'code', invite.code], ['invite_links', 'usedCount', 'code', invite.code],
  ];
  const attachment = await prisma.attachment.create({ data: { filename: 'constraint.txt', mime: 'text/plain', size: 0, path: 'constraint.txt', url: '', channelId: channel.id, uploaderId: student.id } });
  checks.push(['Attachment', 'size', 'id', attachment.id]);
  for (const [table, column, key, value] of checks) {
    await assert.rejects(prisma.$transaction(tx => tx.$executeRawUnsafe(`UPDATE "${table}" SET "${column}" = -1 WHERE "${key}" = $1`, value)), (e: any) => e.meta?.code === '23514');
    pass(`${table}.${column} rejects negatives`);
  }
  await rollback(async tx => {
    await assert.rejects(tx.channelMember.update({ where: { channelId_userId: { channelId: channel.id, userId: student.id } }, data: { lastReadMessageId: 'missing-message' } }), (e: any) => e.code === 'P2003');
  }); pass('lastReadMessageId rejects missing message');
  await rollback(async tx => {
    await tx.channelMember.update({ where: { channelId_userId: { channelId: channel.id, userId: student.id } }, data: { lastReadMessageId: own.id, lastReadSeq: 1 } });
    await tx.message.delete({ where: { id: own.id } });
    const member = await tx.channelMember.findUniqueOrThrow({ where: { channelId_userId: { channelId: channel.id, userId: student.id } } });
    assert.equal(member.lastReadMessageId, null); assert.equal(member.lastReadSeq, 1);
  }); pass('ON DELETE SET NULL, rolled back test');
  const adminToken = await login(admin.email, 'Admin@123'); const studentToken = await login(student.email, 'SinhVien@123'); const lecturerToken = await login(lecturer.email, 'GiangVien@123');
  const adminSocket = await socket(adminToken); const studentSocket = await socket(studentToken);
  const flags = await request(`/api/channels/${channel.id}`, adminToken);
  assert.equal(flags.status, 200); assert.equal(flags.body.channel.canPost, false); assert.equal(flags.body.channel.canPin, false); assert.equal(flags.body.channel.canModerate, false); assert.equal(flags.body.channel.canManage, true); pass('admin sees channel, manages channel, cannot change messages');
  assert.equal((await request(`/api/channels/${channel.id}/messages`, adminToken)).status, 200); pass('admin can read accessible history');
  for (const id of [own.id, adminMessage.id]) {
    for (const [method, suffix, body] of [['PATCH', '', { content: 'blocked' }], ['DELETE', '', undefined], ['POST', '/pin', { pinned: true }]] as const) {
      assert.equal((await request(`/api/messages/${id}${suffix}`, adminToken, method, body)).status, 403);
    }
  } pass('admin REST cannot edit/delete/pin own or others messages');
  for (const event of ['message:edit', 'message:delete', 'message:pin', 'message:send']) {
    const result = await emit(adminSocket, event, { channelId: channel.id, messageId: adminMessage.id, clientId: `blocked-${event}-${channel.id}`, content: 'blocked', pinned: true });
    assert.equal(result.ok, false); assert.equal(result.code, 'FORBIDDEN');
  } pass('admin Socket cannot send/edit/delete/pin');
  assert.equal((await request(`/api/messages/${own.id}`, studentToken, 'PATCH', { content: 'edited text' })).status, 200); pass('student can edit own message');
  await prisma.channelMember.update({ where: { channelId_userId: { channelId: channel.id, userId: student.id } }, data: { lastReadMessageId: own.id, lastReadSeq: 1 } });
  const total = await prisma.message.count();
  assert.equal((await request(`/api/messages/${own.id}`, studentToken, 'DELETE')).status, 200);
  const deleted = await prisma.message.findUniqueOrThrow({ where: { id: own.id } });
  assert.ok(deleted.deletedAt); assert.equal(deleted.content, 'edited text'); assert.equal(await prisma.message.count(), total);
  const member = await prisma.channelMember.findUniqueOrThrow({ where: { channelId_userId: { channelId: channel.id, userId: student.id } } });
  assert.equal(member.lastReadMessageId, own.id); pass('REST soft delete preserves row/content/count/read pointer');
  const repeated = await emit(studentSocket, 'message:delete', { messageId: own.id }); assert.equal(repeated.ok, true); assert.equal(await prisma.message.count(), total); pass('Socket repeated withdrawal is idempotent');
  const history = await request(`/api/channels/${channel.id}/messages`, studentToken);
  assert.equal(history.body.messages.find((m: any) => m.id === own.id).content, 'Tin nhắn đã bị thu hồi'); pass('withdrawn content hidden by API');
  const stats = await request('/api/admin/overview', adminToken); assert.equal(stats.status, 200); assert.equal(stats.body.messagesCount, total); pass('admin statistics include withdrawn messages');
  const archived = await request(`/api/admin/channels/${channel.id}`, adminToken, 'DELETE'); assert.equal(archived.status, 200); assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: channel.id } })).archived, true); assert.equal(await prisma.message.count(), total); assert.equal(await prisma.attachment.count({ where: { id: attachment.id } }), 1); pass('channel removal archives and preserves messages/files');
  assert.equal((await emit(studentSocket, 'message:send', { channelId: channel.id, clientId: `archive-${channel.id}`, content: 'blocked' })).code, 'FORBIDDEN'); pass('archived channel cannot receive new messages');
  assert.equal((await request(`/api/admin/channels/${channel.id}`, adminToken, 'PATCH', { archived: false })).status, 200); pass('admin can restore archived channel');
  assert.equal((await request(`/api/messages/${adminMessage.id}`, lecturerToken, 'DELETE')).status, 200); assert.equal(await prisma.message.count(), total); pass('lecturer owner withdraws by soft delete');
  console.log(`RESULT ${passed} checks passed`);
}
main().catch(e => { console.error(e, logs); process.exitCode = 1; }).finally(async () => {
  for (const s of sockets) s.disconnect();
  server.kill();
  if (server.exitCode === null) await once(server, 'exit');
  for (const id of fixtureIds) await prisma.channel.delete({ where: { id } }); // isolated DB fixtures only
  await prisma.$disconnect();
});
