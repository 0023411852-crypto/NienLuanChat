/** Trạng thái cấm chat / khoá chat (lưu file JSON) */
import path from 'path';
import fs from 'fs';

// ==========================================
// CHANNEL MODERATION STATE (CẤM CHAT & KHÓA CHAT)
// ==========================================
const SETTINGS_FILE = path.join(__dirname, '..', '..', 'channel_moderation.json');
let moderationData: {
  mutedMembers: string[];
  lockedChannels: string[];
} = { mutedMembers: [], lockedChannels: [] };

try {
  if (fs.existsSync(SETTINGS_FILE)) {
    moderationData = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  }
} catch (e) {
  console.error('Error loading moderation data', e);
}

export const mutedMembers = new Set<string>(moderationData.mutedMembers || []);
export const channelChatLocked = new Set<string>(moderationData.lockedChannels || []);

export function saveModerationData() {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify({
      mutedMembers: Array.from(mutedMembers),
      lockedChannels: Array.from(channelChatLocked),
    }, null, 2));
  } catch (e) {
    console.error('Error saving moderation data', e);
  }
}
