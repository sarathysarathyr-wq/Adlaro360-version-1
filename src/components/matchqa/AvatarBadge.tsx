import { avatarInitialOf } from "@/lib/avatar-rules";
import { useUserAvatar } from "@/lib/avatars";

export interface AvatarBadgeProps {
  userId?: string | null | undefined;
  name: string;
  srcOverride?: string | null | undefined;
  fallbackLabel?: string | undefined;
  className?: string | undefined;
  fallbackBackground?: string | undefined;
  decorative?: boolean | undefined;
}

export function AvatarBadge({
  userId,
  name,
  srcOverride,
  fallbackLabel,
  className = "",
  fallbackBackground,
  decorative = true,
}: AvatarBadgeProps) {
  const storedAvatar = useUserAvatar(userId);
  const src = srcOverride !== undefined ? srcOverride : storedAvatar;
  const initial = fallbackLabel ?? avatarInitialOf(name);

  return (
    <span
      className={`avatar-badge ${src ? "has-photo" : ""} ${className}`.trim()}
      style={!src && fallbackBackground ? { background: fallbackBackground } : undefined}
      aria-hidden={decorative || undefined}
    >
      {src ? (
        <img
          src={src}
          alt={decorative ? "" : `${name}'s profile picture`}
          className="avatar-badge-img"
        />
      ) : (
        <span className="avatar-badge-initial">{initial}</span>
      )}
    </span>
  );
}
