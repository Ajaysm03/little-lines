import type { SVGProps } from 'react'

/** A little vintage radio (antenna, speaker, dial) in the same line style as the lucide icons. */
export function RadioIcon({ strokeWidth = 2, ...props }: SVGProps<SVGSVGElement> & { strokeWidth?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <path d="M7 8.5 17 3" />
      <rect x="2.5" y="8.5" width="19" height="12.5" rx="3" />
      <circle cx="8.5" cy="14.75" r="3.25" />
      <path d="M14.5 12.5h4M14.5 15.5h4" />
      <circle cx="16.5" cy="18.4" r="0.6" fill="currentColor" />
    </svg>
  )
}
