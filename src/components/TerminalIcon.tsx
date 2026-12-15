import { useId, type CSSProperties } from 'react';

export interface TerminalIconProps {
  size?: number | string;
  color?: string;
  /** Kept so the icon can stand in for the outline icons of the tabler set. */
  stroke?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * A solid terminal mark: a filled rounded square with the shell prompt cut out
 * of it, so it carries the weight of an application icon next to thin outline
 * glyphs. The colour is inherited from the button or the menu item it is in.
 */
export function TerminalIcon({ size = 16, color, className, style }: TerminalIconProps) {
  const maskId = `dd-terminal-icon-${useId().replace(/:/g, '')}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={className}
      style={color ? { color, ...style } : style}
    >
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect x="2" y="3.5" width="20" height="17" rx="4" fill="#fff" />
        <path
          d="M7.2 8.3 11.3 12 7.2 15.7"
          fill="none"
          stroke="#000"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="12.4" y="14.3" width="5.4" height="2.4" rx="1.2" fill="#000" />
      </mask>
      <rect
        x="2"
        y="3.5"
        width="20"
        height="17"
        rx="4"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}
