/** Đăng ký / huỷ Web Push của trình duyệt */
import { Router } from 'express';
import { prisma } from '../db/prisma';
import { AuthenticatedRequest, requireAuth } from '../middleware/auth';
import { vapidPublicKey } from '../services/push';

const router = Router();

router.get('/api/push/public-key', (_req, res) => {
  res.json({ publicKey: vapidPublicKey });
});

router.post('/api/push/subscribe', requireAuth, async (req: AuthenticatedRequest, res) => {
  const sub = req.body?.subscription;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    return res.status(400).json({ error: 'Đăng ký push không hợp lệ' });
  }
  await prisma.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    create: { userId: req.user!.id, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    update: { userId: req.user!.id, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
  });
  res.json({ ok: true });
});

router.post('/api/push/unsubscribe', requireAuth, async (req: AuthenticatedRequest, res) => {
  const endpoint = req.body?.endpoint;
  if (endpoint) await prisma.pushSubscription.deleteMany({ where: { endpoint, userId: req.user!.id } });
  res.json({ ok: true });
});

export default router;
