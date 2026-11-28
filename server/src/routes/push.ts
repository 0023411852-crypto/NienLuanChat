/** Đăng ký Web Push */
import { Router } from 'express';

const router = Router();

// Push notification mock
router.get('/api/push/public-key', (_req, res) => {
  res.json({ publicKey: 'mock-public-vapid-key' });
});
router.post('/api/push/subscribe', (_req, res) => res.json({ ok: true }));
router.post('/api/push/unsubscribe', (_req, res) => res.json({ ok: true }));

export default router;
