/** ❤️ burst khi double-tap bubble — đặt absolute trong bubble (relative) */
export function ReactionHeart({ burstKey }: { burstKey: number }) {
  if (burstKey <= 0) return null;
  return (
    <span
      key={burstKey}
      aria-hidden
      className="animate-heart pointer-events-none absolute -top-3 left-1/2 z-10 text-3xl drop-shadow-lg select-none"
      style={{ marginLeft: -14 }}
    >
      ❤️
    </span>
  );
}
