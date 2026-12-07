/** Tạo / tìm kênh nhắn riêng 1-1 (chống trùng bằng dmKey) */
import { joinChannelRoom } from './sessions';
import { prisma } from '../db/prisma';

/** Khoá cặp người dùng của kênh 1-1 (không phụ thuộc thứ tự) -> Channel.dmKey @unique chống tạo trùng */
export const dmKeyOf = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** Tạo kênh 1-1; nếu cặp này đã có kênh (đua request) thì trả về kênh cũ thay vì tạo thêm. */
export async function createDirectChannel(myId: string, otherId: string, name: string) {
  try {
    return await prisma.channel.create({
      data: {
        type: 'DIRECT',
        name,
        dmKey: dmKeyOf(myId, otherId),
        members: { create: [{ userId: myId, role: 'OWNER' }, { userId: otherId, role: 'OWNER' }] },
      },
      include: { members: { include: { user: true } } },
    });
  } catch (e: any) {
    if (e?.code === 'P2002') {
      // Cặp này đã có kênh 1-1 (đua request, hoặc một bên từng rời kênh): dùng lại kênh cũ và đảm bảo cả hai là thành viên
      const key = dmKeyOf(myId, otherId);
      const existing = await prisma.channel.findUnique({ where: { dmKey: key } });
      if (existing) {
        await prisma.channelMember.createMany({
          data: [{ channelId: existing.id, userId: myId, role: 'OWNER' }, { channelId: existing.id, userId: otherId, role: 'OWNER' }],
          skipDuplicates: true,
        });
        joinChannelRoom(myId, existing.id);
        joinChannelRoom(otherId, existing.id);
        return prisma.channel.findUniqueOrThrow({ where: { id: existing.id }, include: { members: { include: { user: true } } } });
      }
    }
    throw e;
  }
}
