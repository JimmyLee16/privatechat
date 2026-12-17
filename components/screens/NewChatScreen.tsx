// Auto-converted from Stitch export (new-chat.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function NewChatScreen() {
  return (
    <>
<div className="w-full max-w-md bg-surface flex flex-col min-h-screen relative shadow-2xl overflow-x-hidden pb-32">
  {/* Top Status Bar Placeholder for Mobile Frame Feel */}
  <div className="w-full h-2 bg-transparent z-50">
  </div>
  {/* TopAppBar JSON Executed Component */}
  <header className="fixed top-0 left-0 w-full z-50 flex items-center justify-between px-4 h-14 bg-zinc-950/90 backdrop-blur-md border-b border-zinc-850">
    {/* Leading back navigation */}
    <button aria-label="Quay lại" className="w-10 h-10 -ml-2 rounded-full flex items-center justify-center text-zinc-100 hover:text-blue-300 transition-colors active:opacity-70 focus:outline-none" type="button">
      <span className="material-symbols-outlined text-2xl" data-icon="arrow_back">
        arrow_back
      </span>
    </button>
    {/* Center Headline */}
    <div className="flex flex-col items-center">
      <h1 className="font-headline text-base font-semibold text-zinc-100 tracking-tight">
        Tin nhắn mới
      </h1>
      <span className="font-label text-[10px] text-primary-container font-medium -mt-0.5 tracking-wide flex items-center gap-1">
        <span className="w-1.5 h-1.5 rounded-full bg-primary-container inline-block animate-pulse">
        </span>
        Tài khoản Bé Yêu
      </span>
    </div>
    {/* Trailing Action Text */}
    <button className="text-blue-400 font-label text-base font-medium px-2 py-1 rounded-full hover:text-blue-300 transition-colors active:opacity-70 focus:outline-none" type="button">
      Hủy
    </button>
  </header>
  {/* Main Content Canvas (Compensate fixed header) */}
  <main className="flex-1 px-4 pt-16 flex flex-col gap-3.5">
    {/* Friendly Child-Safety Badge Banner */}
    <section className="mt-1">
      <div className="bg-surface-container-low rounded-xl p-3 border border-outline-variant/30 flex items-center gap-2.5 shadow-sm">
        <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0 text-primary-container">
          <span className="material-symbols-outlined text-lg" data-icon="verified_user" style={{fontVariationSettings: "'FILL' 1"}}>
            verified_user
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-label-md text-label-md text-on-surface font-family-cute font-bold">
              Danh bạ an toàn gia đình
            </span>
            <span className="bg-secondary-container/60 text-secondary-fixed text-[10px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider">
              E2EE
            </span>
          </div>
          <p className="font-label-sm text-[11px] text-on-surface-variant leading-tight truncate">
            Mã hoá bảo mật tự động kích hoạt cho bé
          </p>
        </div>
        <span className="material-symbols-outlined text-outline text-base" data-icon="shield">
          shield
        </span>
      </div>
    </section>
    {/* Segmented Control (Pill switcher) */}
    <nav aria-label="Kiểu trò chuyện" className="bg-surface-container-lowest p-1 rounded-full border border-outline-variant/20 flex gap-1 items-center">
      <button className="flex-1 py-1.5 px-4 rounded-full font-label-md text-label-md font-bold transition-all text-center flex items-center justify-center gap-1.5 bg-primary-container text-on-primary-container shadow-sm" type="button">
        <span className="material-symbols-outlined text-base" data-icon="person" style={{fontVariationSettings: "'FILL' 1"}}>
          person
        </span>
        <span>
          Cá nhân
        </span>
      </button>
      <button className="flex-1 py-1.5 px-4 rounded-full font-label-md text-label-md font-semibold text-on-surface-variant hover:text-on-surface transition-all text-center flex items-center justify-center gap-1.5 active:scale-95" type="button">
        <span className="material-symbols-outlined text-base" data-icon="group">
          group
        </span>
        <span>
          Nhóm
        </span>
        <span className="bg-surface-container-high text-outline text-[10px] px-1.5 py-0.2 rounded-full">
          Gia đình
        </span>
      </button>
    </nav>
    {/* Pill Search Bar */}
    <div className="relative flex items-center">
      <span className="material-symbols-outlined absolute left-3.5 text-outline text-lg pointer-events-none" data-icon="search">
        search
      </span>
      <input className="w-full h-11 pl-10 pr-10 bg-surface-container-low border border-outline-variant/30 rounded-full font-body-md text-body-md text-on-surface placeholder:text-outline focus:outline-none focus:border-primary-container focus:ring-1 focus:ring-primary-container transition-all" placeholder="Tìm bạn bè, người thân..." type="text" />
      <button aria-label="Bộ lọc thoại" className="absolute right-3 w-6 h-6 rounded-full flex items-center justify-center text-outline hover:text-on-surface active:scale-90 transition-transform" type="button">
        <span className="material-symbols-outlined text-base" data-icon="mic">
          mic
        </span>
      </button>
    </div>
    {/* Selected Chips Row */}
    <section aria-labelledby="selected-chips-title" className="space-y-1.5 pt-0.5">
      <div className="flex items-center justify-between px-1">
        <span className="font-label-sm text-label-sm text-secondary font-bold tracking-wide" id="selected-chips-title">
          ĐÃ CHỌN (2):
        </span>
        <button className="font-label-sm text-[11px] text-outline hover:text-error transition-colors" type="button">
          Xoá hết
        </button>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto pb-1.5 pt-0.5 no-scrollbar">
        {/* Chip 1: Fox */}
        <div className="inline-flex items-center gap-1.5 bg-surface-container-high border border-primary-container/40 pl-1.5 pr-2.5 py-1 rounded-full text-on-surface shadow-sm shrink-0 transition-transform active:scale-95">
          <div className="w-6 h-6 rounded-full bg-gradient-to-br from-amber-400 via-orange-400 to-rose-400 flex items-center justify-center text-xs shadow-inner">
            🦊
          </div>
          <span className="font-label-md text-label-md font-bold text-on-surface font-family-cute">
            Anh
          </span>
          <button aria-label="Bỏ chọn Anh" className="w-4 h-4 ml-0.5 rounded-full bg-surface-container hover:bg-surface-variant flex items-center justify-center text-on-surface-variant hover:text-on-surface text-xs leading-none transition-colors" type="button">
            ✕
          </button>
        </div>
        {/* Chip 2: Bunny */}
        <div className="inline-flex items-center gap-1.5 bg-surface-container-high border border-primary-container/40 pl-1.5 pr-2.5 py-1 rounded-full text-on-surface shadow-sm shrink-0 transition-transform active:scale-95">
          <div className="w-6 h-6 rounded-full bg-gradient-to-br from-purple-400 via-violet-400 to-pink-300 flex items-center justify-center text-xs shadow-inner">
            🐰
          </div>
          <span className="font-label-md text-label-md font-bold text-on-surface font-family-cute">
            Bảo Vy
          </span>
          <button aria-label="Bỏ chọn Bảo Vy" className="w-4 h-4 ml-0.5 rounded-full bg-surface-container hover:bg-surface-variant flex items-center justify-center text-on-surface-variant hover:text-on-surface text-xs leading-none transition-colors" type="button">
            ✕
          </button>
        </div>
        {/* Add Quick Helper Tag */}
        <div className="inline-flex items-center gap-1 bg-surface-container-lowest border border-dashed border-outline-variant/60 px-3 py-1 rounded-full text-outline hover:text-secondary text-label-sm font-medium shrink-0 cursor-pointer">
          <span className="material-symbols-outlined text-xs" data-icon="add">
            add
          </span>
          <span>
            Thêm tag
          </span>
        </div>
      </div>
    </section>
    {/* Contact List Header */}
    <section className="mt-1 space-y-2">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-3.5 bg-primary-container rounded-full inline-block">
          </span>
          <h2 className="font-label-sm text-label-sm font-extrabold text-on-surface-variant tracking-wider uppercase">
            LIÊN HỆ AN TOÀN
          </h2>
          <span className="bg-surface-container-highest text-secondary-fixed text-[11px] font-bold px-1.5 py-0.2 rounded-full">
            5 liên hệ
          </span>
        </div>
        <span className="font-label-sm text-[11px] text-outline flex items-center gap-0.5">
          <span className="material-symbols-outlined text-xs text-primary-container" data-icon="verified">
            verified
          </span>
          Phụ huynh bảo hộ
        </span>
      </div>
      {/* Bento/Card Stack Contacts List */}
      <div className="bg-surface-container-low rounded-2xl border border-white/5 divide-y divide-white/5 overflow-hidden shadow-md">
        {/* 1. Anh (Selected) */}
        <article className="p-3 flex items-center justify-between hover:bg-surface-container transition-colors cursor-pointer group">
          <div className="flex items-center gap-3 min-w-0">
            {/* Avatar */}
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-amber-300 via-orange-400 to-rose-400 flex items-center justify-center text-2xl shadow-inner border border-white/10">
                🦊
              </div>
              {/* Presence indicator */}
              <span className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-surface-container-low" title="Đang online">
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="font-headline-md text-body-lg font-family-cute font-extrabold text-on-surface group-hover:text-primary-container transition-colors truncate">
                  Anh
                </h3>
                <span className="bg-primary/10 text-primary-container text-[10px] font-bold px-1.5 py-0.2 rounded-full">
                  Anh trai
                </span>
              </div>
              <p className="font-label-sm text-label-sm text-on-surface-variant truncate">
                @anh.ng
              </p>
            </div>
          </div>
          {/* Selected Sky Blue Radio Checkmark */}
          <div className="w-7 h-7 rounded-full bg-primary-container flex items-center justify-center text-on-primary-container shadow-sm shrink-0">
            <span className="material-symbols-outlined text-base font-bold" data-icon="check">
              check
            </span>
          </div>
        </article>
        {/* 2. Bảo Vy (Selected) */}
        <article className="p-3 flex items-center justify-between hover:bg-surface-container transition-colors cursor-pointer group">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-purple-300 via-violet-400 to-pink-300 flex items-center justify-center text-2xl shadow-inner border border-white/10">
                🐰
              </div>
              {/* Idle/Mobile Presence indicator */}
              <span className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-surface-container-low" title="Đang online">
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="font-headline-md text-body-lg font-family-cute font-extrabold text-on-surface group-hover:text-primary-container transition-colors truncate">
                  Bảo Vy
                </h3>
                <span className="bg-purple-950/60 text-purple-200 text-[10px] font-bold px-1.5 py-0.2 rounded-full border border-purple-800/30">
                  Chị họ
                </span>
              </div>
              <p className="font-label-sm text-label-sm text-on-surface-variant truncate">
                @baovy.design
              </p>
            </div>
          </div>
          {/* Selected Sky Blue Radio Checkmark */}
          <div className="w-7 h-7 rounded-full bg-primary-container flex items-center justify-center text-on-primary-container shadow-sm shrink-0">
            <span className="material-symbols-outlined text-base font-bold" data-icon="check">
              check
            </span>
          </div>
        </article>
        {/* 3. Mẹ yêu (Unselected) */}
        <article className="p-3 flex items-center justify-between hover:bg-surface-container transition-colors cursor-pointer group">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-pink-300 via-rose-400 to-red-400 flex items-center justify-center text-2xl shadow-inner border border-white/10">
                🐱
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="font-headline-md text-body-lg font-family-cute font-extrabold text-on-surface group-hover:text-primary-container transition-colors truncate">
                  Mẹ yêu
                </h3>
                <span className="bg-rose-950/70 text-rose-200 text-[10px] font-bold px-1.5 py-0.2 rounded-full border border-rose-800/40">
                  Gia đình ❤️
                </span>
              </div>
              <p className="font-label-sm text-label-sm text-on-surface-variant truncate">
                @meyeu
              </p>
            </div>
          </div>
          {/* Unselected Circle Radio Button */}
          <div className="w-7 h-7 rounded-full border-2 border-outline-variant hover:border-primary-container flex items-center justify-center shrink-0 transition-colors">
          </div>
        </article>
        {/* 4. Dự án Phoenix (Unselected) */}
        <article className="p-3 flex items-center justify-between hover:bg-surface-container transition-colors cursor-pointer group">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-emerald-300 via-teal-400 to-cyan-400 flex items-center justify-center text-2xl shadow-inner border border-white/10">
                🐸
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="font-headline-md text-body-lg font-family-cute font-extrabold text-on-surface group-hover:text-primary-container transition-colors truncate">
                  Dự án Phoenix
                </h3>
                <span className="bg-teal-950/60 text-teal-200 text-[10px] font-bold px-1.5 py-0.2 rounded-full border border-teal-800/40">
                  Học tập
                </span>
              </div>
              <p className="font-label-sm text-label-sm text-on-surface-variant truncate">
                @phoenix.bot
              </p>
            </div>
          </div>
          {/* Unselected Circle Radio Button */}
          <div className="w-7 h-7 rounded-full border-2 border-outline-variant hover:border-primary-container flex items-center justify-center shrink-0 transition-colors">
          </div>
        </article>
        {/* 5. Bin (Gated Child Account Contact) */}
        <article className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-surface-container-lowest/60 hover:bg-surface-container/50 transition-colors opacity-95">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full bg-gradient-to-br from-slate-400 via-zinc-500 to-sky-600 flex items-center justify-center text-2xl shadow-inner border border-white/10 grayscale-[30%]">
                🤖
              </div>
              {/* Warning badge on avatar */}
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-tertiary-container text-on-tertiary-container flex items-center justify-center text-[10px] font-bold">
                !
              </span>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="font-headline-md text-body-lg font-family-cute font-bold text-on-surface/90 truncate">
                  Bin
                </h3>
                <span className="bg-surface-variant text-outline text-[10px] font-semibold px-1.5 py-0.2 rounded-full">
                  Bạn cùng lớp
                </span>
              </div>
              <p className="font-label-sm text-label-sm text-outline truncate">
                @bin
              </p>
            </div>
          </div>
          {/* CHILD GATED LOCK PILL: Pending Parent Approval */}
          <div className="self-start sm:self-center">
            <div className="inline-flex items-center gap-1.5 bg-tertiary-container/15 text-tertiary-fixed-dim border border-tertiary-container/30 px-3 py-1.5 rounded-full shadow-sm text-left">
              <span className="material-symbols-outlined text-sm animate-spin" data-icon="hourglass_top" style={{animationDuration: "4s"}}>
                hourglass_top
              </span>
              <span className="font-label-sm text-[11px] font-bold font-family-cute whitespace-nowrap">
                Đang chờ ba mẹ duyệt
              </span>
            </div>
          </div>
        </article>
      </div>
    </section>
    {/* Parent Tip Callout */}
    <section className="bg-surface-container/50 border border-outline-variant/20 rounded-2xl p-3 flex items-start gap-2.5 mt-0.5">
      <div className="text-tertiary-container text-lg leading-none shrink-0 mt-0.5">
        💡
      </div>
      <p className="font-label-sm text-[12px] text-on-surface-variant leading-relaxed">
        Muốn thêm bạn mới? Hãy nhờ ba hoặc mẹ mở app quét mã QR an toàn trên thiết bị của bạn nhé!
      </p>
    </section>
  </main>
  {/* Bottom Floating / Docked CTA Area with Safety Footer */}
  <div className="fixed bottom-0 left-0 right-0 max-w-md mx-auto px-4 pb-6 pt-3 bg-gradient-to-t from-surface via-surface/95 to-transparent backdrop-blur-md z-40 flex flex-col items-center gap-2">
    {/* Main Action Pill CTA Button */}
    <button className="w-full h-13 py-3.5 px-6 rounded-full bg-primary-container text-on-primary-container font-family-cute font-extrabold text-body-lg flex items-center justify-center gap-2.5 shadow-lg shadow-sky-500/20 active:scale-[0.98] hover:brightness-105 transition-all focus:outline-none" type="button">
      <span className="material-symbols-outlined text-2xl" data-icon="forum" style={{fontVariationSettings: "'FILL' 1"}}>
        forum
      </span>
      <span>
        Bắt đầu trò chuyện (2)
      </span>
    </button>
    {/* Mandatory Footer Security Caption */}
    <div className="flex items-center justify-center gap-1.5 text-outline text-label-sm text-[11px] font-medium tracking-tight">
      <span className="material-symbols-outlined text-xs text-primary-container" data-icon="lock" style={{fontVariationSettings: "'FILL' 1"}}>
        lock
      </span>
      <span>
        Tin nhắn được mã hoá an toàn cho cả gia đình
      </span>
    </div>
  </div>
</div>
    </>
  );
}
