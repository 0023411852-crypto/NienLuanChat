/**
 * KhoaChat — Đo độ trễ thực tế (trả lời câu hỏi "5ms / 10ms đã đo chưa?")
 *  - Tìm kiếm tin nhắn: thời gian HTTP GET /api/search/messages (từ lúc gửi request đến khi nhận đủ phản hồi)
 *  - Gửi tin: từ lúc emit message:send đến khi nhận ack (server đã ghi DB)
 *  - Realtime: từ lúc người gửi emit đến khi người nhận nhận sự kiện message:new
 * Chạy trên localhost, nên KHÔNG gồm độ trễ mạng thật. Ghi tin vào DB -> chỉ chạy trên DB test.
 */
import { randomUUID } from 'crypto';
import { io as SocketClient } from 'socket.io-client';

const SERVER_URL = process.env.SERVER_URL || 'http://localhost:4001';
const N_SEARCH = Number(process.env.N_SEARCH || 200);
const N_SEND = Number(process.env.N_SEND || 25); // server giới hạn 30 tin/phút/người

const pct = (a: number[], p: number) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((p / 100) * a.length))];
const report = (name: string, a: number[]) =>
  console.log(`${name.padEnd(34)} n=${String(a.length).padStart(3)}  p50=${pct(a, 50).toFixed(1)}ms  p95=${pct(a, 95).toFixed(1)}ms  max=${Math.max(...a).toFixed(1)}ms`);

async function login(email: string, password: string) {
  const r = await fetch(`${SERVER_URL}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return ((await r.json()) as any).token as string;
}
const connect = (token: string) => new Promise<any>((res, rej) => { const s = SocketClient(SERVER_URL, { auth: { token }, transports: ['websocket'] }); s.on('connect', () => res(s)); s.on('connect_error', rej); });

async function main() {
  const gvTok = await login('gv.an@khoachat.edu.vn', 'GiangVien@123');
  const svTok = await login('sv01@khoachat.edu.vn', 'SinhVien@123');
  const H = { Authorization: `Bearer ${gvTok}` };

  const chs = ((await (await fetch(`${SERVER_URL}/api/channels`, { headers: H })).json()) as any).channels as any[];
  const ch = chs.find((c) => c.type === 'CLASS') || chs[0];
  const counts = await fetch(`${SERVER_URL}/api/search/messages?q=a`, { headers: H }).then((r) => r.json()) as any;
  console.log(`Server ${SERVER_URL} | kênh đo: ${ch.name} | kết quả tìm "a": ${(counts.messages || counts.results || []).length} tin\n`);

  for (let i = 0; i < 10; i++) await fetch(`${SERVER_URL}/api/search/messages?q=bai`, { headers: H }).then((r) => r.text()); // khởi động nóng
  const search: number[] = [];
  const queries = ['bai', 'nop', 'lich thi', 'de cuong', 'a'];
  for (let i = 0; i < N_SEARCH; i++) {
    const q = encodeURIComponent(queries[i % queries.length]);
    const t = performance.now();
    await fetch(`${SERVER_URL}/api/search/messages?q=${q}`, { headers: H }).then((r) => r.text());
    search.push(performance.now() - t);
  }
  report('Tìm kiếm tin nhắn (HTTP)', search);

  const gv = await connect(gvTok), sv = await connect(svTok);
  const ack: number[] = [], rt: number[] = [];
  for (let i = 0; i < N_SEND; i++) {
    const clientId = randomUUID();
    const gotNew = new Promise<number>((res) => sv.on('message:new', (m: any) => { if (m?.clientId === clientId || m?.message?.clientId === clientId) res(performance.now()); }));
    const t0 = performance.now();
    const acked = new Promise<number>((res) => gv.emit('message:send', { channelId: ch.id, clientId, content: `bench ${i}` }, () => res(performance.now())));
    const [tAck, tNew] = await Promise.all([acked, Promise.race([gotNew, new Promise<number>((r) => setTimeout(() => r(NaN), 3000))])]);
    ack.push(tAck - t0); if (!Number.isNaN(tNew)) rt.push(tNew - t0);
    await new Promise((r) => setTimeout(r, 30));
  }
  report('Gửi tin -> ack (đã ghi DB)', ack);
  if (rt.length) report('Gửi tin -> người nhận nhận được', rt); else console.log('Không nhận được message:new ở người nhận (sv01 không thuộc kênh đo?)');
  gv.close(); sv.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
