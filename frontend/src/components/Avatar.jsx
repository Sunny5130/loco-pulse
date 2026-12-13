import { useEffect, useState } from 'react';
import { fetchAvatarUrl } from '../api';

export function initialsOf(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/**
 * Shows a user's profile photo, falling back to their initials.
 *
 * `version` changes whenever the photo is replaced, which both busts the
 * browser cache and re-runs this fetch.
 */
export default function Avatar({
  userId,
  name,
  hasAvatar,
  version = 0,
  size = 36,
  className = '',
}) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (!hasAvatar || !userId) {
      setUrl(null);
      return undefined;
    }

    let created = null;
    let cancelled = false;

    fetchAvatarUrl(userId, version)
      .then((objUrl) => {
        if (cancelled) {
          URL.revokeObjectURL(objUrl);
          return;
        }
        created = objUrl;
        setUrl(objUrl);
      })
      .catch(() => !cancelled && setUrl(null));

    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [userId, hasAvatar, version]);

  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) };

  if (url) {
    return (
      <img
        src={url}
        alt={name ? `${name}'s profile photo` : 'Profile photo'}
        className={`lp-avatar ${className}`}
        style={style}
      />
    );
  }

  return (
    <span className={`lp-avatar lp-avatar-initials ${className}`} style={style} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
}
