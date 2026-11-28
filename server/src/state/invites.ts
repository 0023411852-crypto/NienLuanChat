/** Liên kết mời kênh (lưu trong bộ nhớ) */
export const channelInviteTokens = new Map<string, string>(); // channelId -> token
export const inviteTokenToChannel = new Map<string, string>(); // token -> channelId
