// Auto-converted from Stitch export (call-incoming.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function CallIncomingScreen() {
  return (
    <>
<div className="relative w-full max-w-[412px] h-[884px] max-h-[890px] bg-background rounded-none md:rounded-xl shadow-2xl flex flex-col justify-between overflow-hidden border border-outline-variant/30">
  {/* Ambient Glow Lights Behind Layer */}
  <div className="absolute -top-16 -left-16 w-80 h-80 rounded-full bg-primary-container/20 blur-[85px] pointer-events-none">
  </div>
  <div className="absolute top-1/3 -right-20 w-80 h-80 rounded-full bg-tertiary-container/15 blur-[95px] pointer-events-none">
  </div>
  <div className="absolute -bottom-20 left-10 w-96 h-96 rounded-full bg-primary-fixed-dim/20 blur-[100px] pointer-events-none">
  </div>
  {/* Background Chat Watermark Context (Dimmed chat backdrop) */}
  <div className="absolute inset-0 opacity-[0.06] pointer-events-none flex flex-col justify-around px-space-md py-space-xl">
    <div className="self-start max-w-[70%] bg-surface-bright rounded-lg rounded-tl-none p-space-sm font-label-sm text-label-sm">
      Tối nay 8h học bài nhóm nha Minh 🐻
    </div>
    <div className="self-end max-w-[70%] bg-primary-container rounded-lg rounded-tr-none p-space-sm font-label-sm text-label-sm text-on-primary-fixed">
      Oke cậu, tớ chuẩn bị bài tập Toán rồi!
    </div>
    <div className="self-start max-w-[65%] bg-surface-bright rounded-lg rounded-tl-none p-space-sm font-label-sm text-label-sm">
      Xem tranh khủng long tớ mới vẽ nè ✨
    </div>
  </div>
  {/* SHARED COMPONENT: TopAppBar (docked full-width top-0, transparent blur) */}
  <header className="fixed top-0 left-0 w-full z-50 flex items-center justify-between px-space-md py-space-sm bg-transparent backdrop-blur-md">
    {/* Leading Icon: lock */}
    <button aria-label="Bảo mật cuộc gọi" className="w-10 h-10 rounded-full flex items-center justify-center text-primary hover:bg-surface-bright/20 active:scale-95 transition-all duration-150" type="button">
      <span className="material-symbols-outlined text-primary" data-icon="lock" style={{fontVariationSettings: "'FILL' 1"}}>
        lock
      </span>
    </button>
    {/* Center Headline from JSON */}
    <div className="flex items-center gap-space-xs px-space-sm py-1 bg-surface-container-high/60 backdrop-blur-lg rounded-full border border-outline-variant/40">
      <span className="w-2 h-2 rounded-full bg-primary-container animate-pulse">
      </span>
      <span className="font-headline-md text-headline-md font-bold text-on-surface">
        Cuộc gọi video đến...
      </span>
    </div>
    {/* Trailing Icon: more_vert */}
    <button aria-label="Tuỳ chọn thêm" className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-bright/20 active:scale-95 transition-all duration-150" type="button">
      <span className="material-symbols-outlined text-on-surface-variant" data-icon="more_vert">
        more_vert
      </span>
    </button>
  </header>
  {/* Native Mobile Status Bar simulation */}
  <div className="w-full pt-1 pb-1 px-7 flex items-center justify-between z-40 text-on-surface-variant font-label-sm text-label-sm">
    <span className="font-semibold tracking-tight text-on-surface">
      09:41
    </span>
    <div className="flex items-center gap-1.5">
      <span className="material-symbols-outlined text-sm" data-icon="signal_cellular_alt">
        signal_cellular_alt
      </span>
      <span className="material-symbols-outlined text-sm" data-icon="wifi">
        wifi
      </span>
      <span className="material-symbols-outlined text-sm" data-icon="battery_full" style={{fontVariationSettings: "'FILL' 1"}}>
        battery_full
      </span>
    </div>
  </div>
  {/* MAIN BODY CONTENT */}
  <main className="relative z-10 flex-1 flex flex-col items-center justify-between pt-12 pb-3 px-space-md">
    {/* TOP REASSURANCE PILL BADGE */}
    <div className="flex items-center gap-1.5 px-3 py-1 bg-surface-container-high/70 backdrop-blur-md rounded-full border border-outline-variant/30 text-on-surface-variant shadow-sm mt-1">
      <span className="material-symbols-outlined text-primary text-[15px]" data-icon="lock" style={{fontVariationSettings: "'FILL' 1"}}>
        lock
      </span>
      <span className="font-label-sm text-label-sm text-primary tracking-wide">
        Mã hoá đầu-cuối E2EE
      </span>
      <span className="text-xs">
        🛡️
      </span>
    </div>
    {/* CENTER CALLER HERO SECTION */}
    <div className="flex flex-col items-center justify-center w-full my-auto text-center">
      {/* AVATAR CONTAINER WITH MULTI-LAYER PULSE EFFECT */}
      <div className="relative flex items-center justify-center mb-6">
        {/* Pulse wave 1 */}
        <div className="absolute w-36 h-36 rounded-full border-2 border-primary-container/40 call-ripple-1 pointer-events-none">
        </div>
        {/* Pulse wave 2 */}
        <div className="absolute w-44 h-44 rounded-full border border-primary-fixed-dim/20 call-ripple-2 pointer-events-none">
        </div>
        {/* Glow halo */}
        <div className="absolute w-32 h-32 rounded-full bg-primary-container/25 blur-xl pointer-events-none">
        </div>
        {/* Main Soft Gradient Avatar Circle */}
        <div className="floating-avatar relative w-28 h-28 md:w-32 md:h-32 rounded-full bg-gradient-to-tr from-secondary-container via-surface-container-high to-primary-container p-[3px] shadow-lg shadow-primary-container/15">
          <div className="w-full h-full rounded-full bg-surface-container-low flex items-center justify-center relative overflow-hidden">
            <span className="text-5xl md:text-6xl select-none transform transition-transform hover:scale-110">
              🐼
            </span>
            {/* Subtle badge on avatar */}
            <div className="absolute bottom-1 right-2 w-6 h-6 rounded-full bg-surface-container-highest border-2 border-surface flex items-center justify-center shadow-md">
              <span className="text-xs">
                ✨
              </span>
            </div>
          </div>
        </div>
      </div>
      {/* CALLER NAME & ATTRIBUTES */}
      <div className="space-y-1">
        <div className="flex items-center justify-center gap-1.5">
          <h1 className="font-headline-lg text-headline-lg font-bold text-on-surface tracking-tight">
            Minh
          </h1>
          <span className="text-lg">
            🎈
          </span>
        </div>
        {/* Tag / Family & School context */}
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-surface-container-high text-on-secondary-container font-label-md text-label-md">
          <span className="w-1.5 h-1.5 rounded-full bg-primary-container">
          </span>
          <span>
            Bạn thân · Lớp 4A
          </span>
        </div>
        {/* Animated Ringing Rhythm Status */}
        <div className="flex items-center justify-center gap-1 pt-2 text-primary font-body-md text-body-md">
          <span>
            Cuộc gọi video đến
          </span>
          <div className="inline-flex items-center gap-1 ml-1 h-3">
            <span className="w-1.5 h-1.5 rounded-full bg-primary-container dot-1">
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-primary-container dot-2">
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-primary-container dot-3">
            </span>
          </div>
        </div>
      </div>
      {/* QUICK ACTION: REPLY VIA MESSAGE */}
      <div className="mt-7">
        <button className="group inline-flex items-center gap-2 px-4 py-2 rounded-full bg-surface-container-high/90 hover:bg-surface-bright/80 border border-outline-variant/40 text-on-surface font-label-md text-label-md transition-all active:scale-95 shadow-sm" type="button">
          <span className="material-symbols-outlined text-primary text-[18px] group-hover:scale-110 transition-transform" data-icon="chat">
            chat
          </span>
          <span>
            Trả lời bằng tin nhắn
          </span>
        </button>
      </div>
    </div>
    {/* BOTTOM CALL CONTROLS SECTION */}
    <div className="w-full flex flex-col items-center gap-5 pb-2">
      {/* TWO MAIN ROUND CALL BUTTONS (Decline & Accept) */}
      <div className="w-full flex items-center justify-around px-space-md max-w-xs">
        {/* DECLINE BUTTON */}
        <div className="flex flex-col items-center gap-2">
          <button aria-label="Từ chối cuộc gọi" className="w-20 h-20 rounded-full bg-gradient-to-b from-error-container to-surface-container-lowest border-2 border-error/50 text-error flex items-center justify-center shadow-lg shadow-error/20 active:scale-90 hover:opacity-95 transition-all duration-150" type="button">
            <span className="material-symbols-outlined text-3xl rotate-[135deg]" data-icon="call_end" style={{fontVariationSettings: "'FILL' 1"}}>
              call_end
            </span>
          </button>
          <span className="font-label-md text-label-md text-on-surface-variant font-medium">
            Từ chối
          </span>
        </div>
        {/* ACCEPT VIDEO CALL BUTTON */}
        <div className="flex flex-col items-center gap-2">
          <button aria-label="Trả lời video" className="relative w-20 h-20 rounded-full bg-gradient-to-tr from-primary-fixed-dim via-primary-container to-primary text-on-primary-container flex items-center justify-center shadow-xl shadow-primary-container/30 active:scale-90 hover:opacity-95 transition-all duration-150" type="button">
            <span className="material-symbols-outlined text-3xl" data-icon="videocam" style={{fontVariationSettings: "'FILL' 1"}}>
              videocam
            </span>
            {/* Subtle ripple around accept */}
            <span className="absolute inset-0 rounded-full border border-primary animate-ping opacity-25 pointer-events-none">
            </span>
          </button>
          <span className="font-label-md text-label-md text-primary font-bold">
            Trả lời video 📹
          </span>
        </div>
      </div>
      {/* REASSURING FAMILY PRIVACY FOOTER */}
      <footer className="w-full text-center pt-2 border-t border-outline-variant/15">
        <p className="font-label-sm text-label-sm text-on-surface-variant/80 flex items-center justify-center gap-1.5 px-space-sm leading-tight">
          <span>
            PrivateChat Family Edition
          </span>
          <span>
            •
          </span>
          <span className="inline-flex items-center gap-1 text-on-surface-variant">
            <span>
              Ba mẹ không nghe được cuộc gọi
            </span>
            <span className="material-symbols-outlined text-[13px] text-primary" data-icon="lock" style={{fontVariationSettings: "'FILL' 1"}}>
              lock
            </span>
          </span>
        </p>
      </footer>
    </div>
  </main>
</div>
    </>
  );
}
