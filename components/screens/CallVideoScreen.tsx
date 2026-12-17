// Auto-converted from Stitch export (call-video.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function CallVideoScreen() {
  return (
    <>
<div className="absolute inset-0 z-0 overflow-hidden pointer-events-none bg-gradient-to-b from-surface-container-high via-surface-container-low to-surface-container-lowest">
  {/* Ambient glowing orbs (Lavender, Sky & Peach) */}
  <div className="absolute -top-16 left-1/4 w-80 h-80 rounded-full bg-primary-container/15 blur-3xl">
  </div>
  <div className="absolute top-1/3 -right-20 w-96 h-96 rounded-full bg-tertiary-container/10 blur-3xl">
  </div>
  <div className="absolute bottom-1/4 -left-16 w-80 h-80 rounded-full bg-secondary-container/25 blur-3xl">
  </div>
  {/* Subtle star/sparkle decorations for kid-friendly coziness */}
  <div className="absolute top-28 left-8 text-primary/30 text-lg">
    ✦
  </div>
  <div className="absolute top-44 right-12 text-tertiary/40 text-sm">
    ★
  </div>
  <div className="absolute bottom-64 left-12 text-primary-fixed-dim/30 text-base">
    ✨
  </div>
  <div className="absolute bottom-80 right-10 text-secondary/30 text-xs">
    ✦
  </div>
</div>
{/* ========================================================================= */}
{/* 2. TOP APP BAR & FLOATING HEADER OVERLAYS */}
{/* ========================================================================= */}
<header className="relative z-30 pt-safe-top pt-4 px-4 flex items-start justify-between w-full">
  {/* Top-Left: Minimize/Back Action */}
  <button aria-label="Thu nhỏ cuộc gọi" className="w-11 h-11 rounded-full bg-surface-container/80 backdrop-blur-md border border-outline-variant/40 flex items-center justify-center text-on-surface hover:bg-surface-variant transition-colors duration-150 active:scale-95 shadow-lg" type="button">
    <span className="material-symbols-outlined text-primary" data-icon="expand_more">
      expand_more
    </span>
  </button>
  {/* Top-Center: Call Duration Pill with Secure Encryption Lock */}
  <div className="flex flex-col items-center gap-1.5 mt-0.5">
    <div className="flex items-center gap-2 bg-surface-container-low/80 backdrop-blur-md border border-outline-variant/40 px-3.5 py-1.5 rounded-full shadow-lg">
      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse">
      </span>
      <span className="font-headline-md text-label-md text-on-surface tracking-wide">
        Minh · 02:41
      </span>
      <span className="material-symbols-outlined text-tertiary text-xs" data-icon="lock" style={{fontSize: "14px"}}>
        lock
      </span>
    </div>
    {/* Video Quality / E2EE Reassurance Chip */}
    <div className="flex items-center gap-1.5 bg-surface-container-lowest/60 backdrop-blur-sm px-2.5 py-0.5 rounded-full border border-outline-variant/20">
      <span className="font-label-sm text-label-sm text-secondary-fixed-dim flex items-center gap-1">
        <span className="material-symbols-outlined text-primary-container text-xs" data-icon="hd" style={{fontSize: "13px"}}>
          hd
        </span>
        Kết nối HD • Mã hoá E2EE
      </span>
    </div>
  </div>
  {/* Top-Right: Self Picture-in-Picture (PiP) Window */}
  <div className="relative group cursor-pointer">
    <div className="w-24 h-32 rounded-2xl overflow-hidden border-2 border-outline-variant/60 shadow-2xl bg-gradient-to-b from-surface-container-high to-surface-container-low flex flex-col items-center justify-between p-2 relative backdrop-blur-md transition-transform duration-200 active:scale-95">
      {/* Top tiny flip camera trigger */}
      <div className="w-full flex justify-end">
        <button aria-label="Đổi camera" className="w-6 h-6 rounded-full bg-surface-container-lowest/70 backdrop-blur-sm flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors" type="button">
          <span className="material-symbols-outlined text-xs" data-icon="flip_camera_ios" style={{fontSize: "13px"}}>
            flip_camera_ios
          </span>
        </button>
      </div>
      {/* Self Cute Avatar (Fox) */}
      <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-tertiary-container/30 to-tertiary-fixed/30 p-1 flex items-center justify-center shadow-inner">
        <div className="w-full h-full rounded-full bg-surface-container-highest flex items-center justify-center text-3xl shadow-sm select-none">
          🦊
        </div>
      </div>
      {/* Self Name Badge */}
      <div className="bg-surface-container-lowest/80 backdrop-blur-sm px-2 py-0.5 rounded-full border border-outline-variant/30 flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400">
        </span>
        <span className="font-label-sm text-label-sm text-on-surface font-semibold text-[10px]">
          Bạn
        </span>
      </div>
    </div>
  </div>
</header>
{/* ========================================================================= */}
{/* 3. CENTER CONTENT: REMOTE FRIEND AVATAR & AUDIO STATUS */}
{/* ========================================================================= */}
<main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 -mt-4">
  <div className="relative flex flex-col items-center">
    {/* Pulsing Ambient Aura Rings behind Panda */}
    <div className="absolute -inset-8 rounded-full bg-gradient-to-tr from-primary-container/20 to-tertiary/15 blur-xl animate-ring-pulse">
    </div>
    <div className="absolute -inset-4 rounded-full border-2 border-primary-container/30 animate-ping opacity-25">
    </div>
    {/* Main Glowing Circle Frame (~150px) */}
    <div className="relative w-36 h-36 md:w-44 md:h-44 rounded-full p-1.5 bg-gradient-to-b from-primary-container via-surface-variant to-tertiary shadow-2xl flex items-center justify-center">
      {/* Inner avatar container */}
      <div className="w-full h-full rounded-full bg-surface-container-high border-2 border-surface-container flex items-center justify-center overflow-hidden animate-bounce-cute">
        <span className="text-6xl md:text-7xl select-none filter drop-shadow-md">
          🐼
        </span>
      </div>
      {/* Connection status dot on avatar frame */}
      <div className="absolute bottom-2 right-2 w-6 h-6 rounded-full bg-emerald-500 border-2 border-surface flex items-center justify-center shadow-md">
        <span className="w-2 h-2 rounded-full bg-white animate-pulse">
        </span>
      </div>
    </div>
    {/* Friend Identity & Dynamic Sound Wave Indicator */}
    <div className="mt-6 flex flex-col items-center gap-2">
      <h2 className="font-headline-md text-headline-md font-bold text-on-surface tracking-tight flex items-center gap-2">
        Minh
        <span className="text-primary-container text-sm">
          ✨
        </span>
      </h2>
      {/* Speaking audio wave pill */}
      <div className="flex items-center gap-2 bg-surface-container/80 backdrop-blur-md px-4 py-1.5 rounded-full border border-outline-variant/30 shadow-md">
        {/* Animated sound bars */}
        <div className="flex items-center gap-1 h-5 w-7 justify-center">
          <span className="w-1 bg-primary-container rounded-full bar-1">
          </span>
          <span className="w-1 bg-primary rounded-full bar-2">
          </span>
          <span className="w-1 bg-tertiary rounded-full bar-3">
          </span>
          <span className="w-1 bg-primary-container rounded-full bar-4">
          </span>
        </div>
        <span className="font-label-md text-label-md text-secondary-fixed-dim">
          Minh đang nói...
        </span>
      </div>
    </div>
  </div>
</main>
{/* ========================================================================= */}
{/* 4. FLOATING QUICK REACTION STICKERS BAR (Right edge) */}
{/* ========================================================================= */}
<aside className="absolute right-4 bottom-52 z-30 flex flex-col gap-2.5 items-center">
  {/* Reaction Button 1 */}
  <button aria-label="Thả tim" className="w-11 h-11 rounded-full bg-surface-container/70 backdrop-blur-md border border-outline-variant/40 flex items-center justify-center text-xl hover:bg-surface-container-high transition-transform duration-150 active:scale-125 shadow-lg" type="button">
    ❤️
  </button>
  {/* Reaction Button 2 */}
  <button aria-label="Vỗ tay" className="w-11 h-11 rounded-full bg-surface-container/70 backdrop-blur-md border border-outline-variant/40 flex items-center justify-center text-xl hover:bg-surface-container-high transition-transform duration-150 active:scale-125 shadow-lg" type="button">
    👏
  </button>
  {/* Reaction Button 3 */}
  <button aria-label="Ăn mừng" className="w-11 h-11 rounded-full bg-surface-container/70 backdrop-blur-md border border-outline-variant/40 flex items-center justify-center text-xl hover:bg-surface-container-high transition-transform duration-150 active:scale-125 shadow-lg" type="button">
    🥳
  </button>
  {/* Reaction Button 4 */}
  <button aria-label="Mèo con" className="w-11 h-11 rounded-full bg-surface-container/70 backdrop-blur-md border border-outline-variant/40 flex items-center justify-center text-xl hover:bg-surface-container-high transition-transform duration-150 active:scale-125 shadow-lg" type="button">
    🐱
  </button>
</aside>
{/* Container for transient animated floating reactions */}
<div className="absolute inset-0 pointer-events-none z-40 overflow-hidden" id="reaction-layer">
</div>
{/* ========================================================================= */}
{/* 5. BOTTOM CONTROL CLUSTER & FOOTER REASSURANCE */}
{/* ========================================================================= */}
<footer className="relative z-30 pb-safe-bottom pb-4 px-4 w-full flex flex-col items-center">
  {/* Control Dock Card */}
  <div className="w-full max-w-sm bg-surface-container-low/95 backdrop-blur-xl border border-outline-variant/40 p-4 rounded-3xl shadow-2xl flex flex-col items-center gap-4">
    {/* Primary Action Buttons Row */}
    <div className="flex items-center justify-between w-full px-2">
      {/* Mic Toggle */}
      <div className="flex flex-col items-center gap-1">
        <button aria-label="Tắt mic" className="w-13 h-13 p-3.5 rounded-full bg-surface-variant text-on-surface hover:bg-surface-bright flex items-center justify-center shadow-md active:scale-95 transition-all" id="mic-btn" type="button">
          <span className="material-symbols-outlined text-2xl" data-icon="mic" id="mic-icon">
            mic
          </span>
        </button>
        <span className="font-label-sm text-label-sm text-on-surface-variant text-[11px]" id="mic-label">
          Mic bật
        </span>
      </div>
      {/* Camera Video Toggle */}
      <div className="flex flex-col items-center gap-1">
        <button aria-label="Tắt video" className="w-13 h-13 p-3.5 rounded-full bg-surface-variant text-on-surface hover:bg-surface-bright flex items-center justify-center shadow-md active:scale-95 transition-all" id="cam-btn" type="button">
          <span className="material-symbols-outlined text-2xl" data-icon="videocam" id="cam-icon">
            videocam
          </span>
        </button>
        <span className="font-label-sm text-label-sm text-on-surface-variant text-[11px]" id="cam-label">
          Video bật
        </span>
      </div>
      {/* Speakerphone Toggle (Active default) */}
      <div className="flex flex-col items-center gap-1">
        <button aria-label="Loa ngoài" className="w-13 h-13 p-3.5 rounded-full bg-primary-container text-on-primary-container hover:bg-primary flex items-center justify-center shadow-md active:scale-95 transition-all" id="speaker-btn" type="button">
          <span className="material-symbols-outlined text-2xl" data-icon="volume_up" id="speaker-icon">
            volume_up
          </span>
        </button>
        <span className="font-label-sm text-label-sm text-primary-container text-[11px] font-semibold" id="speaker-label">
          Loa ngoài
        </span>
      </div>
      {/* Kids Filters & Fun Effects */}
      <div className="flex flex-col items-center gap-1">
        <button aria-label="Hiệu ứng vui nhộn" className="w-13 h-13 p-3.5 rounded-full bg-surface-variant text-tertiary-container hover:bg-surface-bright flex items-center justify-center shadow-md active:scale-95 transition-all" type="button">
          <span className="material-symbols-outlined text-2xl" data-icon="auto_awesome">
            auto_awesome
          </span>
        </button>
        <span className="font-label-sm text-label-sm text-tertiary text-[11px]">
          Hiệu ứng
        </span>
      </div>
    </div>
    {/* Prominent Red End Call Button */}
    <div className="w-full flex items-center justify-center pt-1 border-t border-outline-variant/20">
      <button aria-label="Kết thúc cuộc gọi" className="w-16 h-16 rounded-full bg-rose-500 hover:bg-rose-600 active:bg-rose-700 text-white flex items-center justify-center shadow-xl shadow-rose-500/30 active:scale-95 transition-all duration-150" type="button">
        <span className="material-symbols-outlined text-3xl" data-icon="call_end">
          call_end
        </span>
      </button>
    </div>
  </div>
  {/* Reassurance Privacy Principle Footnote */}
  <div className="mt-3 flex items-center justify-center gap-1.5 text-center px-4 max-w-sm">
    <span className="material-symbols-outlined text-primary-container text-sm" data-icon="shield" style={{fontSize: "14px"}}>
      shield
    </span>
    <p className="font-label-sm text-label-sm text-on-surface-variant/80 text-[11px] leading-tight">
      Cuộc gọi được mã hoá đầu-cuối — ba mẹ không nghe được 🔒
    </p>
  </div>
</footer>
{/* ========================================================================= */}
{/* LIGHTWEIGHT INTERACTIVE JAVASCRIPT MICRO-INTERACTIONS */}
{/* ========================================================================= */}
    </>
  );
}
