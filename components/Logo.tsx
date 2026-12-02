/** AiChatty's mark: a four-point spark in the accent colour. */
export function Logo({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      className={`shrink-0 text-accent ${className}`}
      fill="currentColor"
    >
      <path d="M12 1.5c.5 4.9 2.1 7.4 5.1 8.9 1.4.7 3 1.1 5.4 1.6-4.9.5-7.4 2.1-8.9 5.1-.7 1.4-1.1 3-1.6 5.4-.5-4.9-2.1-7.4-5.1-8.9-1.4-.7-3-1.1-5.4-1.6 4.9-.5 7.4-2.1 8.9-5.1.7-1.4 1.1-3 1.6-5.4Z" />
    </svg>
  );
}
