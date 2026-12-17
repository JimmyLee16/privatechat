// Auto-converted from Stitch export (register-biometric.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function RegisterBiometricScreen() {
  return (
    <>
<div className="w-full max-w-md min-h-screen flex flex-col justify-between relative px-5 pb-6 pt-1 overflow-x-hidden">
  {/* Top Section (Status bar + TopAppBar + Security Badge) */}
  <header className="w-full flex flex-col shrink-0">
    {/* iOS / Mobile Status Bar */}
    <div className="w-full h-8 flex justify-between items-center text-xs text-zinc-400 px-2 font-semibold tracking-tight">
      <span className="text-zinc-200">
        09:41
      </span>
      <div className="flex items-center space-x-1.5 text-zinc-300">
        <span className="material-symbols-outlined text-[15px]">
          signal_cellular_alt
        </span>
        <span className="material-symbols-outlined text-[15px]">
          wifi
        </span>
        <span className="material-symbols-outlined text-[17px] rotate-90">
          battery_full
        </span>
      </div>
    </div>
    {/* Top Navigation Bar */}
    <nav className="flex justify-between items-center w-full px-1 h-14 bg-transparent">
      {/* Back Action */}
      <button aria-label="Quay lại" className="w-10 h-10 -ml-1 rounded-full bg-white/[0.04] active:bg-white/10 border border-white/5 text-zinc-200 hover:text-white transition-all flex items-center justify-center active:scale-95" type="button">
        <span className="material-symbols-outlined text-2xl" data-icon="arrow_back">
          arrow_back
        </span>
      </button>
      {/* Centered Step Indicator Pill */}
      <div className="px-3.5 py-1 rounded-full bg-[#1E1B29] border border-white/10 shadow-sm flex items-center justify-center">
        <span className="font-extrabold text-xs tracking-wider text-sky-300 uppercase">
          BƯỚC 3/3
        </span>
      </div>
      {/* Lock Indicator */}
      <button aria-label="Trạng thái mã hoá" className="w-10 h-10 -mr-1 rounded-full bg-white/[0.04] border border-white/5 text-zinc-400 flex items-center justify-center" type="button">
        <span className="material-symbols-outlined text-[20px]" data-icon="lock">
          lock
        </span>
      </button>
    </nav>
    {/* Warm Security Pill Indicator */}
    <div className="w-full flex justify-center mt-1">
      <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-sky-500/10 border border-sky-400/20 text-sky-300 text-xs font-semibold tracking-wide">
        <span className="text-sm">
          🔒
        </span>
        <span>
          Tin nhắn được mã hoá đầu-cuối
        </span>
      </div>
    </div>
  </header>
  {/* Center Hero Section: Friendly Biometrics & Warm Cards */}
  <main className="w-full flex flex-col items-center justify-center py-2 my-auto">
    {/* Concentric Soft Pastel Visual Area */}
    <div className="relative flex items-center justify-center my-4 w-64 h-64">
      {/* Ambient Pastel Radial Aura */}
      <div className="absolute inset-0 rounded-full pastel-aura pointer-events-none">
      </div>
      {/* Concentric Rings with Soft Color Gradients */}
      <div className="absolute w-56 h-56 rounded-full border border-sky-400/20 animate-pulse">
      </div>
      <div className="absolute w-44 h-44 rounded-full border border-purple-400/25">
      </div>
      <div className="absolute w-36 h-36 rounded-full border border-pink-400/20">
      </div>
      {/* Cute Center Biometric Badge */}
      <div className="relative w-28 h-28 rounded-3xl bg-gradient-to-b from-[#282338] to-[#1E1B29] border-2 border-white/15 flex flex-col items-center justify-center shadow-xl shadow-sky-500/10 backdrop-blur-xl">
        {/* Cute Dual Glyph (Smiley Face + Fingerprint) */}
        <div className="flex items-center justify-center space-x-2.5">
          <span className="material-symbols-outlined text-[32px] text-sky-400 leading-none" data-icon="fingerprint">
            fingerprint
          </span>
          <div className="h-6 w-[1.5px] bg-white/15 rounded-full">
          </div>
          <span className="material-symbols-outlined text-[30px] text-purple-300 leading-none symbol-fill" data-icon="sentiment_satisfied">
            sentiment_satisfied
          </span>
        </div>
        {/* Glowing READY Badge */}
        <div className="absolute -bottom-2.5 px-2.5 py-0.5 rounded-full bg-[#1E1B29] border border-sky-400/40 shadow-md flex items-center space-x-1">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping">
          </span>
          <span className="text-[10px] font-bold text-sky-200 tracking-wide uppercase">
            READY ✨
          </span>
        </div>
      </div>
    </div>
    {/* Friendly Enclave Pill */}
    <div className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-[#1E1B29] border border-white/10 text-zinc-300 text-xs font-semibold mb-4 shadow-sm">
      <span className="text-xs">
        ✨
      </span>
      <span>
        Chip bảo mật phần cứng an toàn
      </span>
    </div>
    {/* Typography Block */}
    <div className="text-center px-2 max-w-sm">
      <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight leading-snug">
        Thiết lập mở khoá bằng khuôn mặt/vân tay ✨
      </h1>
      <p className="text-zinc-400 text-sm font-medium mt-2 leading-relaxed">
        Khoá mã hoá của bạn được bảo vệ trên thiết bị này và không bao giờ rời khỏi bộ nhớ an toàn.
      </p>
    </div>
    {/* Security Benefit Micro Cards */}
    <div className="w-full mt-5 space-y-2.5 px-1">
      {/* Card 1 */}
      <div className="flex items-start space-x-3.5 p-3.5 rounded-2xl bg-[#1E1B29] border border-white/5 shadow-sm">
        <div className="w-9 h-9 rounded-xl bg-sky-400/15 text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
          <span className="material-symbols-outlined text-xl symbol-fill">
            shield
          </span>
        </div>
        <div className="flex-1 text-left">
          <p className="text-[13px] font-bold text-zinc-100 leading-snug">
            Lưu trữ an toàn trong chip phần cứng
          </p>
          <p className="text-xs text-zinc-400 mt-0.5 font-medium leading-normal">
            Khoá riêng tư được mã hoá sinh trắc học cấp chip độc lập.
          </p>
        </div>
      </div>
      {/* Card 2 */}
      <div className="flex items-start space-x-3.5 p-3.5 rounded-2xl bg-[#1E1B29] border border-white/5 shadow-sm">
        <div className="w-9 h-9 rounded-xl bg-purple-400/15 text-purple-300 flex items-center justify-center shrink-0 mt-0.5">
          <span className="material-symbols-outlined text-xl symbol-fill">
            vpn_key
          </span>
        </div>
        <div className="flex-1 text-left">
          <p className="text-[13px] font-bold text-zinc-100 leading-snug">
            Zero-Knowledge an tâm
          </p>
          <p className="text-xs text-zinc-400 mt-0.5 font-medium leading-normal">
            Không ai kể cả máy chủ có quyền truy cập vào tin nhắn của bạn.
          </p>
        </div>
      </div>
    </div>
  </main>
  {/* Bottom Actions & Security Guarantee Section */}
  <footer className="w-full flex flex-col items-center pt-2 space-y-2.5 shrink-0">
    {/* Primary Action CTA */}
    <button className="w-full h-12 py-3 px-6 rounded-full bg-gradient-to-r from-[#38bdf8] to-[#0ea5e9] hover:brightness-105 active:scale-[0.98] transition-all font-bold text-sm text-slate-950 flex items-center justify-center space-x-2 btn-glow-sky" type="button">
      <span>
        Thiết lập
      </span>
      <span className="text-base font-bold">
        ➔
      </span>
    </button>
    {/* Secondary Fallback Action */}
    <button className="py-2 px-4 rounded-full text-zinc-400 hover:text-zinc-200 text-xs font-semibold transition-colors" type="button">
      Bỏ qua, dùng mật khẩu
    </button>
    {/* Family Safety Guarantee Footer */}
    <div className="pt-1 pb-1 flex items-center justify-center space-x-1.5 text-zinc-400 text-xs font-medium tracking-tight">
      <span>
        Khoá của con luôn an toàn trên thiết bị này 🔒
      </span>
    </div>
    {/* iOS Home Indicator */}
    <div className="w-32 h-1 bg-zinc-700/60 rounded-full mx-auto mt-0.5">
    </div>
  </footer>
</div>
    </>
  );
}
