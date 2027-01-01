export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="24" height="24" rx="5" fill="#202522" />
      <path d="M7.5 9.5H20.5V12H7.5V9.5Z" fill="#F5F3EE" />
      <path d="M7.5 14H15.5V16.5H7.5V14Z" fill="#B45F3B" />
      <path d="M17.2 17.8L19.1 19.6L22.5 15.2" stroke="#5EA67F" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.5 18.5H13.5V20.5H7.5V18.5Z" fill="#D2CEC4" />
    </svg>
  );
}
