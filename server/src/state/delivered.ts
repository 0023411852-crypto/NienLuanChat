/** Trạng thái đã nhận tin (2 dấu tích), lưu file JSON */
import path from 'path';
import fs from 'fs';

// Quản lý trạng thái đã nhận tin nhắn (2 dấu tích)
const DELIVERED_FILE = path.join(__dirname, '../../delivered.json');
let deliveredMap = new Map<string, number>(); // "channelId:userId" -> maxSeq

function loadDelivered() {
  try {
    if (fs.existsSync(DELIVERED_FILE)) {
      const data = JSON.parse(fs.readFileSync(DELIVERED_FILE, 'utf-8'));
      deliveredMap = new Map(Object.entries(data));
    }
  } catch (e) {
    console.error('Lỗi đọc delivered.json', e);
  }
}
loadDelivered();

function saveDelivered() {
  try {
    const obj = Object.fromEntries(deliveredMap.entries());
    fs.writeFileSync(DELIVERED_FILE, JSON.stringify(obj, null, 2), 'utf-8');
  } catch (e) {
    console.error('Lỗi ghi delivered.json', e);
  }
}

export function getDeliveredSeq(channelId: string, userId: string): number {
  return deliveredMap.get(`${channelId}:${userId}`) || 0;
}

export function setDeliveredSeq(channelId: string, userId: string, seq: number) {
  const key = `${channelId}:${userId}`;
  const cur = deliveredMap.get(key) || 0;
  if (seq > cur) {
    deliveredMap.set(key, seq);
    saveDelivered();
  }
}
