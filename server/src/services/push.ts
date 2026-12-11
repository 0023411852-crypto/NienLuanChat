/**
 * Web Push thật (chuẩn VAPID, thư viện web-push).
 * Gửi thông báo tới trình duyệt của người dùng khi họ KHÔNG online (đã đóng tab / tắt trình duyệt).
 * Khoá VAPID lấy từ biến môi trường VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, nếu không có thì tự sinh
 * và lưu ở server/.vapid.json (file này nằm trong .gitignore; đừng xoá, nếu không trình duyệt phải đăng ký lại).
 */
import fs from 'fs';
import path from 'path';
import * as webpush from 'web-push';
import { prisma } from '../db/prisma';
import { onlineUsers } from '../state/presence';
import { bannedUserIds } from '../state/moderation';

const VAPID_FILE = path.join(__dirname, '..', '..', '.vapid.json');

function loadKeys(): { publicKey: string; privateKey: string } {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  }
  try {
    if (fs.existsSync(VAPID_FILE)) return JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
  } catch {
    /* tạo mới bên dưới */
  }
  const keys = webpush.generateVAPIDKeys();
  fs.writeFileSync(VAPID_FILE, JSON.stringify(keys, null, 2));
  return keys;
}

const keys = loadKeys();
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@khoachat.local', keys.publicKey, keys.privateKey);

export const vapidPublicKey = keys.publicKey;

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  channelId: string;
  messageId: string;
  url: string;
}

/** Gửi tới mọi thiết bị đã đăng ký của một người; tự xoá đăng ký đã hết hạn (404/410). */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<number> {
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
          TTL: 60 * 60,
        });
        sent++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          await prisma.pushSubscription.deleteMany({ where: { endpoint: s.endpoint } });
        } else {
          console.warn('Web Push lỗi:', e?.statusCode || e?.message);
        }
      }
    }),
  );
  return sent;
}

/**
 * Sau khi có tin mới: đẩy Web Push cho những thành viên đang offline, theo mức thông báo từng kênh
 * (Mặc định: tin riêng & thông báo = mọi tin; lớp học phần / cộng đồng = khi bị nhắc tên).
 */
export async function pushNewMessage(message: any, channel: { id: string; type: string; name: string }): Promise<void> {
  try {
    const members = await prisma.channelMember.findMany({
      where: { channelId: channel.id, userId: { not: message.senderId } },
      select: { userId: true, notifyLevel: true },
    });
    const mentioned = new Set<string>((message.mentions || []).map((m: any) => m.id));
    const preview = message.deletedAt ? '' : String(message.content || '').trim() || (message.attachments?.length ? '📎 Tệp đính kèm' : '');
    const title = channel.type === 'DIRECT' ? message.sender?.name : `${message.sender?.name} · ${channel.name}`;

    const banned = await bannedUserIds(channel.id);
    for (const m of members) {
      if (onlineUsers.has(m.userId)) continue; // đang online: đã nhận qua socket / thông báo trong ứng dụng
      if (banned.has(m.userId)) continue;
      const isMentioned = mentioned.has(m.userId) || message.mentionAll;
      const wants =
        m.notifyLevel === 'ALL' ||
        (m.notifyLevel === 'MENTIONS' && isMentioned) ||
        (m.notifyLevel === 'DEFAULT' && (channel.type === 'DIRECT' || channel.type === 'ANNOUNCEMENT' || isMentioned));
      if (!wants) continue;
      void sendPushToUser(m.userId, {
        title: title || 'KhoaChat',
        body: preview.slice(0, 140),
        tag: channel.id,
        channelId: channel.id,
        messageId: message.id,
        url: `/?channel=${channel.id}&message=${message.id}`,
      });
    }
  } catch (e) {
    console.warn('pushNewMessage lỗi:', (e as Error).message);
  }
}
