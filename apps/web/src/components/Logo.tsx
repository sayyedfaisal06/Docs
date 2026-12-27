/** The app's mark: a pen nib on an indigo tile. */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="3" y="3" width="34" height="34" rx="9" fill="#4f46e5" />
      <path d="M20 8l7 13-5 10h-4l-5-10z" fill="#fff" />
      <path d="M20 9v11" stroke="#4f46e5" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="20" cy="21.5" r="2.2" fill="#4f46e5" />
    </svg>
  );
}
