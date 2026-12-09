import { useEffect, useState } from 'react';
import { ipc } from '@/lib/ipc';

let nativeIconPromise: Promise<string | null> | null = null;
let resolvedNativeIcon: string | null | undefined;

function hostPlatform(): string {
  if (typeof navigator === 'undefined') return 'linux';
  if (/Windows/i.test(navigator.userAgent)) return 'windows';
  if (/Macintosh|Mac OS X/i.test(navigator.userAgent)) return 'macos';
  return 'linux';
}

/** Small, self-contained file-manager marks that remain legible in either color scheme. */
export function FileManagerIcon({
  platform,
  size = 14,
}: {
  platform?: string | null;
  size?: number;
}) {
  const currentPlatform = platform ?? hostPlatform();
  const matchesHost = currentPlatform === hostPlatform();
  const [nativeIcon, setNativeIcon] = useState<string | null>(resolvedNativeIcon ?? null);

  useEffect(() => {
    if (!matchesHost || typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
      return;
    }
    let active = true;
    const promise =
      resolvedNativeIcon !== undefined
        ? Promise.resolve(resolvedNativeIcon)
        : (nativeIconPromise ??= ipc
            .fileManagerIcon()
            .catch(() => null)
            .then((icon) => {
              resolvedNativeIcon = icon;
              return icon;
            }));
    void promise.then((icon) => {
      if (active) setNativeIcon(icon);
    });
    return () => {
      active = false;
    };
  }, [matchesHost]);

  // The local SVG appears immediately; a native image replaces it once loaded.
  if (matchesHost && nativeIcon) {
    return (
      <img
        src={nativeIcon}
        alt=""
        aria-hidden="true"
        onError={() => {
          resolvedNativeIcon = null;
          setNativeIcon(null);
        }}
        width={size}
        height={size}
        style={{ display: 'block', flexShrink: 0, objectFit: 'contain' }}
      />
    );
  }

  const mark =
    currentPlatform === 'windows' ? (
      <>
        {/* Explorer's warm folder and blue file rail. */}
        <path
          d="M3.4 5.2h5.4l2 2.1h9a1.7 1.7 0 0 1 1.7 1.7v9.1a1.7 1.7 0 0 1-1.7 1.7H4.1a1.7 1.7 0 0 1-1.7-1.7V6.2a1 1 0 0 1 1-1Z"
          fill="#F5D36D"
        />
        <path
          d="M3.1 10h18.3l-1.5 8.8a1.5 1.5 0 0 1-1.5 1.3H5.2a1.5 1.5 0 0 1-1.5-1.3L2.2 11a.9.9 0 0 1 .9-1Z"
          fill="#E9AA34"
        />
        <path d="M3.2 10.2h18.1l-.4 2.7H3.7l-.5-2.7Z" fill="#FFE185" />
        <path d="M3.6 12.6h17.2l-.35 2.3H4l-.4-2.3Z" fill="#388FC3" />
        <path
          d="M2.5 10.2h18.8l-1.5 8.6a1.5 1.5 0 0 1-1.5 1.3H5.2a1.5 1.5 0 0 1-1.5-1.3L2.2 11a.9.9 0 0 1 .3-.8Z"
          stroke="#9C6B23"
          strokeOpacity=".4"
          strokeWidth=".65"
        />
      </>
    ) : currentPlatform === 'macos' ? (
      <>
        {/* A two-tone Finder face, drawn here as a compact native-style mark. */}
        <rect x="1.4" y="1.4" width="21.2" height="21.2" rx="4.3" fill="#D0EBF9" />
        <path
          d="M5.7 1.4h7.2L10.7 22.6h-5a4.3 4.3 0 0 1-4.3-4.3V5.7a4.3 4.3 0 0 1 4.3-4.3Z"
          fill="#4FA3D4"
        />
        <path d="m12.9 1.4-2.2 21.2" stroke="#2875A3" strokeOpacity=".55" strokeWidth=".8" />
        <path
          d="M5.9 10.1c.6-.7 1.3-.7 1.9 0m8.2 0c.6-.7 1.3-.7 1.9 0M6.7 16c3.1 3.1 7.6 3.1 10.7 0"
          fill="none"
          stroke="#234861"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
        <rect
          x="1.4"
          y="1.4"
          width="21.2"
          height="21.2"
          rx="4.3"
          fill="none"
          stroke="#1F638C"
          strokeOpacity=".28"
          strokeWidth=".8"
        />
      </>
    ) : (
      <>
        {/* A distribution-neutral Files folder, with a document in its pocket. */}
        <path
          d="M3.4 5.5h5.4l2 2h9.5a1.5 1.5 0 0 1 1.5 1.5v9.5a1.5 1.5 0 0 1-1.5 1.5H3.7a1.5 1.5 0 0 1-1.5-1.5V6.7a1.2 1.2 0 0 1 1.2-1.2Z"
          fill="#83B1D0"
        />
        <path
          d="M3.7 9.3h16.6a1.5 1.5 0 0 1 1.5 1.5v7.7a1.5 1.5 0 0 1-1.5 1.5H3.7a1.5 1.5 0 0 1-1.5-1.5v-7.7a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="#4D87B6"
        />
        <rect x="6.1" y="11.1" width="11.8" height="7.1" rx="1" fill="#F0F7FA" />
        <path
          d="M8.2 13.3h7.6M8.2 15.7h5.4"
          stroke="#79A5BE"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
        <path
          d="M3.7 9.3h16.6a1.5 1.5 0 0 1 1.5 1.5v7.7a1.5 1.5 0 0 1-1.5 1.5H3.7a1.5 1.5 0 0 1-1.5-1.5v-7.7a1.5 1.5 0 0 1 1.5-1.5Z"
          fill="none"
          stroke="#315D7C"
          strokeOpacity=".38"
          strokeWidth=".7"
        />
      </>
    );

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={{ display: 'block', flexShrink: 0 }}
    >
      {mark}
    </svg>
  );
}
