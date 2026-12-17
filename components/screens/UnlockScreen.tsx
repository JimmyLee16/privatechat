// Auto-converted from Stitch export (unlock.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function UnlockScreen() {
  return (
    <>
<div className="relative flex flex-col justify-between h-full w-full max-w-md mx-auto px-6 py-3">
  {/* Top Status & Encrypted Header Anchor */}
  <header className="w-full pt-2">
    {/* Status bar mockup */}
    <div className="flex justify-between items-center text-xs text-zinc-400 font-medium px-2 mb-2">
      <span className="tracking-tight text-zinc-300 font-medium" id="clock-display">
        09:41
      </span>
      <div className="flex items-center gap-1.5 text-zinc-300">
        <span className="material-symbols-outlined text-[15px]" data-icon="signal_cellular_alt">
          signal_cellular_alt
        </span>
        <span className="material-symbols-outlined text-[15px]" data-icon="wifi">
          wifi
        </span>
        <span className="material-symbols-outlined text-[17px] text-zinc-200" data-icon="battery_full">
          battery_full
        </span>
      </div>
    </div>
    {/* Shared Component: TopAppBar (docked small_center_aligned) */}
    <div className="flex justify-center items-center w-full px-4 pt-4 max-w-md mx-auto bg-transparent dark:bg-transparent">
      <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#201e29]/80 border border-[#36333e] backdrop-blur-md shadow-sm transition-all duration-150">
        <span className="material-symbols-outlined text-[15px] text-[#7dd3fc]" style={{fontVariationSettings: "'FILL' 1"}}>
          lock
        </span>
        <span className="text-xs font-bold text-[#c5eaff] tracking-normal">
          Tin nhắn được mã hoá đầu-cuối
        </span>
      </div>
    </div>
  </header>
  {/* Center Section: Unlock Visual & Primary Call-to-action */}
  <main className="flex flex-col items-center justify-center flex-1 my-auto w-full text-center relative z-10 px-2">
    {/* Soft Ambient Pastel Glow */}
    <div className="absolute -top-10 w-72 h-72 bg-gradient-to-tr from-[#7dd3fc]/20 via-[#febc60]/15 to-transparent rounded-full blur-3xl pointer-events-none animate-ambient">
    </div>
    {/* Cute Squircle Badge with Glowing Pastel Ring */}
    <div className="relative mb-7 group cursor-pointer">
      <div className="absolute -inset-3 bg-gradient-to-tr from-[#7dd3fc]/30 to-[#febc60]/25 rounded-[36px] blur-xl opacity-60 group-hover:opacity-90 transition-opacity duration-500">
      </div>
      <div className="relative w-32 h-32 rounded-[32px] bg-gradient-to-b from-[#2b2833] to-[#201e29] border border-[#3f484e]/60 shadow-2xl flex items-center justify-center backdrop-blur-xl transition-all duration-300 transform group-hover:scale-105 active:scale-95">
        <div className="w-24 h-24 rounded-[26px] bg-gradient-to-tr from-[#0284c7] via-[#38bdf8] to-[#7dd3fc] flex items-center justify-center shadow-lg shadow-[#0284c7]/40 ring-4 ring-[#7dd3fc]/20">
          <span className="material-symbols-outlined text-5xl text-white transition-transform duration-300 group-hover:scale-110 drop-shadow-sm" data-icon="lock" id="lock-icon" style={{fontVariationSettings: "'FILL' 1"}}>
            lock
          </span>
        </div>
      </div>
    </div>
    {/* Friendly Personalized Greeting */}
    <div className="space-y-2 mb-8 max-w-xs px-2">
      <h1 className="text-3xl font-extrabold text-[#e6e0ef] tracking-normal flex items-center justify-center gap-2">
        <span>
          Chào, Nam
        </span>
        <span className="inline-block hover:rotate-12 transition-transform duration-200 select-none">
          👋
        </span>
      </h1>
      <p className="text-[15px] font-medium text-[#bec8ce] leading-relaxed">
        Nhấn để xác thực sinh trắc học và truy cập tin nhắn của bạn
      </p>
    </div>
    {/* Action Cluster */}
    <div className="w-full space-y-4 max-w-xs px-2">
      {/* Primary Friendly Pill Unlock Button */}
      <button className="w-full bg-gradient-to-r from-[#38bdf8] to-[#0ea5e9] hover:from-[#7dd3fc] hover:to-[#38bdf8] active:scale-95 text-[#001e2b] font-bold text-base py-4 px-6 rounded-full shadow-lg shadow-sky-500/25 flex items-center justify-center gap-2.5 transition-all duration-200 transform focus:outline-none focus:ring-4 focus:ring-sky-300/30" id="unlock-btn">
        <span className="material-symbols-outlined text-2xl font-semibold" data-icon="fingerprint">
          fingerprint
        </span>
        <span className="tracking-wide">
          Mở khoá
        </span>
      </button>
      {/* Friendly Fallback Pin Link */}
      <div>
        <button className="text-[15px] font-semibold text-[#c5eaff] hover:text-white transition-all py-2 px-5 rounded-full hover:bg-white/5 active:scale-95 focus:outline-none" type="button">
          Dùng mật khẩu?
        </button>
      </div>
    </div>
  </main>
  {/* Bottom Footer Anchor & Device Indicators */}
  <footer className="w-full pb-2 flex flex-col items-center gap-3">
    {/* Encryption Protocol Badge */}
    <div className="flex items-center gap-1.5 text-[#bec8ce]/70 text-xs font-semibold tracking-normal">
      <span className="material-symbols-outlined text-[15px] text-[#7dd3fc]/80" data-icon="verified_user" style={{fontVariationSettings: "'FILL' 1"}}>
        verified_user
      </span>
      <span>
        Bảo mật AES-256 &amp; Signal Protocol
      </span>
    </div>
    {/* Friendly rounded Home Indicator */}
    <div className="w-36 h-1 bg-[#36333e] rounded-full mt-1 opacity-80">
    </div>
  </footer>
</div>
{/* Interactive Feedback Script */}
    </>
  );
}
