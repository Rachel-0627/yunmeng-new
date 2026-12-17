/** 云梦API logo:墨绿圆角方块 + 月牙 + 云。尺寸用 size 控制,小到 16px 也能认出。 */
import { useId } from 'react'

export function Logo({ size = 32, className = '' }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className={`shrink-0 ${className}`}>
      <defs>
        <mask id={`ym-moon-${id}`}>
          <rect width="32" height="32" fill="#fff" />
          <circle cx="23" cy="9" r="6.5" fill="#000" />
        </mask>
      </defs>
      <rect width="32" height="32" rx="8" fill="#2f6f4f" />
      <circle cx="18" cy="13" r="7.5" fill="#fff" mask={`url(#ym-moon-${id})`} />
      <path
        d="M8.5 25h12a3.5 3.5 0 0 0 .2-7A5 5 0 0 0 11 19.2a2.9 2.9 0 0 0-2.5 5.8z"
        fill="#fff"
        stroke="#2f6f4f"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  )
}
