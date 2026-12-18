import { mediaUrl } from "../lib/api";
import type { User } from "../lib/types";
import { hashColor, initials } from "../lib/util";
import { presenceColor } from "../lib/presence";

export function Avatar({ user, size = 36, dot = false }: { user?: User | null; size?: number; dot?: boolean }) {
  const name = user?.display_name || "?";
  return (
    <div className="sc-avatar relative shrink-0" style={{ width: size, height: size }}>
      {user?.avatar_url ? (
        <img src={mediaUrl(user.avatar_url)} alt="" className="h-full w-full rounded-full object-cover" draggable={false} />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center rounded-full font-bold text-onmedia"
          style={{ background: hashColor(user?.id || name), fontSize: size * 0.38 }}
        >
          {initials(name)}
        </div>
      )}
      {dot && (
        <span
          className="absolute right-0 bottom-0 rounded-full border-2"
          style={{
            width: size * 0.3,
            height: size * 0.3,
            background: presenceColor(!!user?.online, user?.presence),
            borderColor: "var(--sc-panel)",
          }}
        />
      )}
    </div>
  );
}
