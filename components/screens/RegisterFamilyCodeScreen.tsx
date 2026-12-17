// Auto-converted from Stitch export (register-family-code.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function RegisterFamilyCodeScreen() {
  return (
    <>
<div aria-hidden="true" className="fixed inset-0 pointer-events-none overflow-hidden z-0">
  <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-96 bg-primary-container/15 rounded-full blur-[110px]">
  </div>
  <div className="absolute top-1/3 -right-20 w-80 h-80 bg-tertiary-container/10 rounded-full blur-[100px]">
  </div>
  <div className="absolute bottom-10 -left-20 w-72 h-72 bg-secondary/10 rounded-full blur-[90px]">
  </div>
</div>
{/* Primary Wrapper (Safe Area & Max Width for Mobile App Experience) */}
<div className="relative z-10 w-full max-w-md mx-auto flex flex-col min-h-screen px-4 pb-6 pt-2">
  {/* Top App Bar Shared Anchor Component Mapping */}
  <header className="flex justify-between items-center w-full px-4 h-14 max-w-md mx-auto bg-transparent text-zinc-100 dark:text-zinc-100 font-headline font-medium text-base docked full-width top-0 flat no shadows">
    {/* Leading Back Action (Soft Squircle) */}
    <button aria-label="Quay lại" className="w-10 h-10 rounded-2xl bg-surface-container hover:bg-surface-container-high active:scale-95 transition-all duration-150 flex items-center justify-center text-on-surface shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-container/40" type="button">
      <span className="material-symbols-outlined text-[20px]">
        arrow_back
      </span>
    </button>
    {/* Center Step Indicator Pill (Exact Content from Anchor) */}
    <div className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-surface-container/90 border border-outline-variant/30 backdrop-blur-md shadow-inner">
      <span className="material-symbols-outlined text-primary-container text-[16px]" style={{fontVariationSettings: "'FILL' 1"}}>
        lock
      </span>
      <span className="font-headline font-semibold text-zinc-100 dark:text-zinc-100 text-label-md tracking-wide">
        Bước 3/3
      </span>
    </div>
    {/* Trailing Auxiliary Security Icon (Exact Literal Icon name "lock") */}
    <div className="w-10 h-10 rounded-2xl bg-surface-container/60 border border-white/5 flex items-center justify-center text-primary-fixed-dim" title="Bảo mật cấp gia đình">
      <span className="material-symbols-outlined text-[20px]" style={{fontVariationSettings: "'FILL' 1"}}>
        lock
      </span>
    </div>
  </header>
  {/* Main Content Canvas (Linear & Task Focused flow) */}
  <main className="flex-1 flex flex-col items-center justify-start text-center mt-2 space-y-4">
    {/* Kid-Friendly Warm Central Hero Icon / Badge */}
    <div className="relative flex flex-col items-center justify-center pt-2">
      {/* Floating Ambient Aura */}
      <div className="relative group">
        <div className="pulse-glow w-24 h-24 sm:w-28 sm:h-28 rounded-3xl bg-gradient-to-tr from-[#7dd3fc]/30 via-[#a78bfa]/25 to-[#febc60]/30 p-[2px] shadow-2xl flex items-center justify-center backdrop-blur-sm">
          <div className="w-full h-full rounded-[22px] bg-surface-container-high/90 flex items-center justify-center border border-white/10 relative overflow-hidden">
            {/* Internal Subtle Glow Shine */}
            <div className="absolute inset-0 bg-gradient-to-b from-white/15 to-transparent pointer-events-none">
            </div>
            {/* Cute Family Avatar Symbol */}
            <span className="text-4xl sm:text-5xl select-none filter drop-shadow-md transform group-hover:scale-110 transition-transform duration-300">
              👨‍👩‍👧
            </span>
          </div>
        </div>
        {/* Micro Sparkle Badges (Decorative & Fun) */}
        <div className="sparkle-anim absolute -top-2 -right-2 w-7 h-7 rounded-full bg-surface-container-highest border border-tertiary-container/40 flex items-center justify-center shadow-lg">
          <span className="text-xs">
            ✨
          </span>
        </div>
        <div className="sparkle-anim absolute -bottom-1 -left-2 w-6 h-6 rounded-full bg-surface-container-highest border border-primary-container/40 flex items-center justify-center shadow-lg" style={{animationDelay: "1.5s"}}>
          <span className="text-[10px]">
            ⭐
          </span>
        </div>
      </div>
      {/* Cute Relationship Chip Pill */}
      <div className="mt-3.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container-low border border-outline-variant/30 text-primary font-label-sm">
        <span className="w-2 h-2 rounded-full bg-primary-container animate-ping">
        </span>
        <span>
          ✨ Kết nối yêu thương
        </span>
      </div>
    </div>
    {/* Typography Section: Title & Kid-Oriented Guidance */}
    <div className="space-y-1.5 px-2">
      <h1 className="font-headline-lg text-headline-lg font-bold text-on-surface tracking-tight">
        Nhập mã gia đình 👨‍👩‍👧
      </h1>
      <p className="font-body-md text-body-md text-on-surface-variant max-w-xs mx-auto leading-relaxed">
        Ba mẹ cho con 6 số này nhé — hỏi ba mẹ nếu con chưa có!
      </p>
    </div>
    {/* 6-Digit Code Input Box with Animated Cursor & Visual Highlights */}
    <section aria-label="Nhập 6 chữ số mã gia đình" className="w-full pt-1 pb-1">
      <div className="grid grid-cols-6 gap-2 sm:gap-2.5 max-w-sm mx-auto justify-center">
        {/* Slot 1: Entered '8' */}
        <div className="aspect-square flex items-center justify-center rounded-2xl bg-surface-container border-2 border-primary-container/40 text-primary-container font-headline-lg text-2xl font-extrabold shadow-md transform transition-all duration-200">
          8
        </div>
        {/* Slot 2: Entered '4' */}
        <div className="aspect-square flex items-center justify-center rounded-2xl bg-surface-container border-2 border-primary-container/40 text-primary-container font-headline-lg text-2xl font-extrabold shadow-md transform transition-all duration-200">
          4
        </div>
        {/* Slot 3: Entered '2' */}
        <div className="aspect-square flex items-center justify-center rounded-2xl bg-surface-container border-2 border-primary-container/40 text-primary-container font-headline-lg text-2xl font-extrabold shadow-md transform transition-all duration-200">
          2
        </div>
        {/* Slot 4: Active Current Slot with Pulsing Caret */}
        <div className="aspect-square flex items-center justify-center rounded-2xl bg-primary-container/10 border-2 border-primary-container shadow-[0_0_16px_rgba(125,211,252,0.35)] relative transform scale-105 transition-all duration-200">
          <span className="w-0.5 h-6 bg-primary-container rounded-full animate-caret">
          </span>
        </div>
        {/* Slot 5: Empty Slot */}
        <div className="aspect-square flex items-center justify-center rounded-2xl bg-surface-container/60 border border-outline-variant/30 text-outline font-headline-md text-xl">
          _
        </div>
        {/* Slot 6: Empty Slot */}
        <div className="aspect-square flex items-center justify-center rounded-2xl bg-surface-container/60 border border-outline-variant/30 text-outline font-headline-md text-xl">
          _
        </div>
      </div>
    </section>
    {/* Reassurance / Trust Card Pill */}
    <div className="w-full max-w-sm px-4 py-2.5 rounded-2xl bg-surface-container/80 border border-white/5 shadow-sm backdrop-blur-md flex items-center justify-center gap-2 text-center">
      <span className="text-sm">
        🔗
      </span>
      <p className="font-body-md text-label-sm text-on-surface-variant font-medium leading-snug">
        Mã gia đình kết nối con với ba mẹ — tin nhắn con vẫn riêng tư
        <span className="text-xs">
          🔒
        </span>
      </p>
    </div>
    {/* Kid-Friendly Touch-Optimized Virtual Number Pad */}
    <section aria-label="Bàn phím số tương tác" className="w-full max-w-xs mx-auto pt-1">
      <div className="grid grid-cols-3 gap-2.5">
        {/* Row 1 */}
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          1
        </button>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          2
        </button>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          3
        </button>
        {/* Row 2 */}
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          4
        </button>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          5
        </button>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          6
        </button>
        {/* Row 3 */}
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          7
        </button>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          8
        </button>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          9
        </button>
        {/* Row 4 */}
        <div className="h-12 flex items-center justify-center text-outline-variant font-label-md">
          ✨
        </div>
        <button className="h-12 rounded-2xl bg-surface-container hover:bg-surface-container-high active:bg-surface-container-highest active:scale-95 text-on-surface font-headline-md text-xl font-bold transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          0
        </button>
        <button aria-label="Xóa số trước" className="h-12 rounded-2xl bg-surface-container-low hover:bg-surface-container active:scale-95 text-on-surface-variant hover:text-error transition-all duration-150 flex items-center justify-center shadow-sm border border-white/[0.04]" type="button">
          <span className="material-symbols-outlined text-[22px]">
            backspace
          </span>
        </button>
      </div>
    </section>
  </main>
  {/* Bottom Actions & Assurance Area */}
  <footer className="mt-4 flex flex-col items-center space-y-3 pt-2">
    {/* Main Continuation Pill Button */}
    <button className="w-full max-w-sm h-14 rounded-full bg-gradient-to-r from-primary-container via-sky-400 to-primary text-on-primary font-headline-md font-bold text-base flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(125,211,252,0.3)] hover:brightness-105 active:scale-98 transition-all duration-200" type="button">
      <span>
        Tiếp tục
      </span>
      <span className="material-symbols-outlined text-lg">
        arrow_forward
      </span>
    </button>
    {/* Alternate Switch Link for Parents */}
    <a className="font-label-md text-label-md text-on-surface-variant hover:text-primary-container transition-colors py-1 inline-block" href="#">
      Con là ba mẹ?
      <span className="text-primary-container font-semibold underline decoration-primary-container/40 underline-offset-4">
        Đăng ký tài khoản phụ huynh
      </span>
    </a>
    {/* Warm Kid Safety Footnote */}
    <div className="inline-flex items-center gap-1.5 text-label-sm text-outline pt-0.5">
      <span>
        Bảo vệ quyền riêng tư &amp; an toàn cho con
      </span>
      <span className="text-xs">
        🛡️
      </span>
    </div>
  </footer>
</div>
    </>
  );
}
