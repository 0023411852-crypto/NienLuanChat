import Avatar from './Avatar';

type M = { id: string; name: string; avatar?: string | null };

/**
 * Ảnh nhóm ghép từ ảnh thành viên (kiểu Zalo):
 * 2 người: hai vòng chéo nhau · 3 người: tam giác · 4+ người: lưới 2×2, ô cuối là "+N" khi còn nhiều hơn.
 */
export default function GroupAvatar({ members, size = 48, meId }: { members: M[]; size?: number; meId?: string }) {
  // Ưu tiên người khác trước, mình ở cuối
  const list = [...members].sort((a, b) => Number(a.id === meId) - Number(b.id === meId));
  const n = list.length;
  const ring = 'rounded-full ring-2 ring-white dark:ring-[#22262B]';

  if (n <= 1) {
    const m = list[0];
    return m ? <Avatar id={m.id} name={m.name} src={m.avatar} size={size} /> : <div style={{ width: size, height: size }} className="rounded-full bg-slate-200 dark:bg-slate-700" />;
  }

  if (n === 2) {
    const s = Math.round(size * 0.66);
    return (
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <div className={`absolute left-0 top-0 ${ring}`}><Avatar id={list[0].id} name={list[0].name} src={list[0].avatar} size={s} /></div>
        <div className={`absolute bottom-0 right-0 ${ring}`}><Avatar id={list[1].id} name={list[1].name} src={list[1].avatar} size={s} /></div>
      </div>
    );
  }

  const s = Math.round(size * 0.54);
  if (n === 3) {
    return (
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <div className={`absolute top-0 ${ring}`} style={{ left: (size - s) / 2 }}><Avatar id={list[0].id} name={list[0].name} src={list[0].avatar} size={s} /></div>
        <div className={`absolute bottom-0 left-0 ${ring}`}><Avatar id={list[1].id} name={list[1].name} src={list[1].avatar} size={s} /></div>
        <div className={`absolute bottom-0 right-0 ${ring}`}><Avatar id={list[2].id} name={list[2].name} src={list[2].avatar} size={s} /></div>
      </div>
    );
  }

  const shown = list.slice(0, n > 4 ? 3 : 4);
  const pos = ['left-0 top-0', 'right-0 top-0', 'left-0 bottom-0', 'right-0 bottom-0'];
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {shown.map((m, i) => (
        <div key={m.id} className={`absolute ${pos[i]} ${ring}`}><Avatar id={m.id} name={m.name} src={m.avatar} size={s} /></div>
      ))}
      {n > 4 && (
        <div
          className={`absolute bottom-0 right-0 flex items-center justify-center bg-slate-200 font-semibold text-slate-600 dark:bg-[#3A3F46] dark:text-slate-200 ${ring}`}
          style={{ width: s, height: s, fontSize: s * 0.36 }}
        >
          {n - 3 > 99 ? '99+' : n - 3}
        </div>
      )}
    </div>
  );
}
