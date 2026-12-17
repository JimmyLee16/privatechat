// Auto-converted from Stitch export (family-dashboard.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function FamilyDashboardScreen() {
  return (
    <>
<div className="w-full max-w-md min-h-screen flex flex-col bg-background relative shadow-2xl overflow-x-hidden pb-12">
  {/* TopAppBar Component (from Shared Components JSON specs) */}
  <header className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-4 h-16 w-full max-w-md mx-auto bg-background/80 backdrop-blur-md">
    <button aria-label="Quay lại" className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container-high/60 transition-colors duration-200 active:scale-95" type="button">
      <span className="material-symbols-outlined text-[22px]" data-icon="arrow_back">
        arrow_back
      </span>
    </button>
    <h1 className="text-headline-md font-headline-md text-on-surface tracking-tight font-extrabold flex items-center gap-1.5">
      Gia đình
      <span className="inline-block w-2 h-2 rounded-full bg-primary-container">
      </span>
    </h1>
    <button aria-label="Cài đặt gia đình" className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container-high/60 transition-colors duration-200 active:scale-95" type="button">
      <span className="material-symbols-outlined text-[22px]" data-icon="settings">
        settings
      </span>
    </button>
  </header>
  {/* Main Scrollable Content Canvas */}
  <main className="flex-1 px-4 pt-20 pb-6 space-y-6">
    {/* Friendly Parent Welcome Banner */}
    <section className="relative overflow-hidden bg-gradient-to-r from-surface-container to-surface-container-high border border-white/5 rounded-3xl p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-label-sm font-bold uppercase tracking-wider text-primary px-2.5 py-0.5 rounded-full bg-secondary-container/60 border border-primary-fixed-dim/20">
              Chế độ Ba Mẹ
            </span>
            <span className="flex items-center text-xs text-on-surface-variant font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block mr-1.5 animate-pulse">
              </span>
              An toàn 100%
            </span>
          </div>
          <h2 className="text-headline-md font-headline-md font-bold text-on-surface pt-1">
            Bảo vệ con yêu an tâm ✨
          </h2>
          <p className="text-body-md font-body-md text-on-surface-variant">
            Theo dõi kết nối và quyền trò chuyện của các bé
          </p>
        </div>
        <div className="w-12 h-12 rounded-2xl bg-primary-container/20 flex items-center justify-center text-2xl shadow-inner shrink-0 ml-2">
          🛡️
        </div>
      </div>
    </section>
    {/* Section: CON CÁI (Child Accounts Management) */}
    <section className="space-y-3">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-on-surface-variant font-label-md">
            CON CÁI
          </span>
          <span className="text-label-sm font-label-sm px-2 py-0.5 rounded-full bg-surface-container-high text-primary font-bold text-[11px]">
            2 thành viên
          </span>
        </div>
        <span className="text-label-sm font-label-sm text-outline text-[12px]">
          Chạm để quản lý
        </span>
      </div>
      <div className="space-y-2.5">
        {/* Child 1: An */}
        <div className="group relative bg-[#1E1B29] hover:bg-surface-container-high border border-white/5 hover:border-white/10 rounded-3xl p-4 transition-all duration-200 cursor-pointer active:scale-[0.98]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              {/* Avatar Emoji with warm peach glow */}
              <div className="relative">
                <div className="w-13 h-13 w-[52px] h-[52px] rounded-full bg-gradient-to-tr from-amber-500/30 via-orange-400/25 to-rose-400/20 border border-orange-400/30 flex items-center justify-center text-2xl shadow-inner">
                  🦊
                </div>
                {/* Active status green dot */}
                <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-400 border-2 border-[#1E1B29] rounded-full ring-2 ring-emerald-400/30">
                </span>
              </div>
              {/* Info */}
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-headline-md font-headline-md font-bold text-on-surface">
                    An
                  </span>
                  <span className="text-[11px] font-bold font-label-sm px-2 py-0.5 rounded-full bg-surface-container text-tertiary border border-tertiary-container/30">
                    9 tuổi
                  </span>
                </div>
                <div className="flex items-center text-label-sm font-label-sm text-on-surface-variant gap-1.5">
                  <span className="material-symbols-outlined text-[15px] text-primary" data-icon="forum">
                    forum
                  </span>
                  <span>
                    3 cuộc trò chuyện · 2 cuộc gọi hôm nay
                  </span>
                </div>
              </div>
            </div>
            {/* Trailing chevron icon */}
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-outline group-hover:text-on-surface transition-colors">
              <span className="material-symbols-outlined text-[20px]" data-icon="chevron_right">
                chevron_right
              </span>
            </div>
          </div>
        </div>
        {/* Child 2: Bé */}
        <div className="group relative bg-[#1E1B29] hover:bg-surface-container-high border border-white/5 hover:border-white/10 rounded-3xl p-4 transition-all duration-200 cursor-pointer active:scale-[0.98]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3.5">
              {/* Avatar Emoji with soft lavender glow */}
              <div className="relative">
                <div className="w-[52px] h-[52px] rounded-full bg-gradient-to-tr from-purple-500/30 via-indigo-400/25 to-sky-400/20 border border-purple-400/30 flex items-center justify-center text-2xl shadow-inner">
                  🐰
                </div>
                {/* Active status green dot */}
                <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-400 border-2 border-[#1E1B29] rounded-full ring-2 ring-emerald-400/30">
                </span>
              </div>
              {/* Info */}
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-headline-md font-headline-md font-bold text-on-surface">
                    Bé
                  </span>
                  <span className="text-[11px] font-bold font-label-sm px-2 py-0.5 rounded-full bg-surface-container text-primary border border-primary/20">
                    7 tuổi
                  </span>
                </div>
                <div className="flex items-center text-label-sm font-label-sm text-on-surface-variant gap-1.5">
                  <span className="material-symbols-outlined text-[15px] text-emerald-400" data-icon="schedule">
                    schedule
                  </span>
                  <span>
                    1 cuộc trò chuyện · Vừa hoạt động 15 phút trước
                  </span>
                </div>
              </div>
            </div>
            {/* Trailing chevron icon */}
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-outline group-hover:text-on-surface transition-colors">
              <span className="material-symbols-outlined text-[20px]" data-icon="chevron_right">
                chevron_right
              </span>
            </div>
          </div>
        </div>
      </div>
      {/* Add Child Button (Dashed pastel pill card) */}
      <button className="w-full mt-2 border-2 border-dashed border-sky-400/40 hover:border-sky-400/70 bg-sky-400/5 hover:bg-sky-400/10 rounded-3xl p-4 flex items-center justify-center gap-2.5 cursor-pointer transition-all duration-200 active:scale-[0.98] group" type="button">
        <div className="w-7 h-7 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center font-bold text-sm shadow-sm group-hover:scale-110 transition-transform">
          <span className="material-symbols-outlined text-[18px]" data-icon="add">
            add
          </span>
        </div>
        <span className="text-body-md font-headline-md font-bold text-primary tracking-wide">
          Thêm tài khoản con ➕
        </span>
      </button>
    </section>
    {/* Section: YÊU CẦU DUYỆT (Amber Accent) */}
    <section className="space-y-3 pt-1">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px] text-tertiary-container" data-icon="hourglass_top">
            hourglass_top
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-tertiary-container font-label-md">
            YÊU CẦU DUYỆT (1)
          </span>
        </div>
        <span className="text-label-sm font-label-sm text-tertiary-container/80 font-semibold bg-tertiary-container/10 px-2 py-0.5 rounded-full border border-tertiary-container/20">
          Cần phụ huynh xem xét
        </span>
      </div>
      {/* Contact Request Card */}
      <div className="bg-[#1E1B29] border border-amber-500/20 rounded-3xl p-5 space-y-4 shadow-[0_4px_24px_rgba(254,188,96,0.06)] relative overflow-hidden">
        {/* Subtle glow indicator */}
        <div className="absolute -top-10 -right-10 w-28 h-28 bg-amber-500/10 rounded-full blur-2xl pointer-events-none">
        </div>
        {/* Card Header Pill Badge */}
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-tertiary font-label-sm text-[12px] font-bold">
            <span className="material-symbols-outlined text-[14px] text-tertiary-container fill-icon" data-icon="shield">
              shield
            </span>
            <span>
              Chờ phê duyệt liên hệ mới
            </span>
          </div>
          <span className="text-label-sm font-label-sm text-outline text-[12px]">
            2 giờ trước
          </span>
        </div>
        {/* Details & Description */}
        <div className="flex items-start gap-3.5 bg-surface-container-low/70 p-3.5 rounded-2xl border border-white/5">
          <div className="w-11 h-11 rounded-full bg-purple-500/20 border border-purple-400/30 flex items-center justify-center text-xl shrink-0">
            🐰
          </div>
          <div className="space-y-1">
            <p className="text-body-md font-body-md text-on-surface font-semibold leading-snug">
              <span className="text-primary font-bold">
                Bé
              </span>
              muốn kết nối và chat với
              <span className="text-tertiary-container font-bold">
                Bình (@bin.tran)
              </span>
            </p>
            <p className="text-label-sm font-label-sm text-on-surface-variant flex items-center gap-1">
              <span className="material-symbols-outlined text-[14px]" data-icon="school">
                school
              </span>
              Cùng trường Tiểu học · Lớp 2B
            </p>
          </div>
        </div>
        {/* Action Pill Buttons */}
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button className="bg-zinc-800/80 hover:bg-zinc-800 text-zinc-300 px-5 py-2.5 rounded-full text-label-md font-label-md font-medium transition-all duration-150 active:scale-95 border border-white/5" type="button">
            Từ chối
          </button>
          <button className="bg-primary-container hover:bg-sky-300 text-on-primary-fixed px-6 py-2.5 rounded-full text-label-md font-headline-md font-bold shadow-lg shadow-sky-400/20 transition-all duration-150 active:scale-95 flex items-center gap-1.5" type="button">
            <span className="material-symbols-outlined text-[16px] font-bold" data-icon="check">
              check
            </span>
            Duyệt ✓
          </button>
        </div>
      </div>
    </section>
    {/* Section: MÃ GIA ĐÌNH (Family Invite Code) */}
    <section className="space-y-3 pt-1">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[18px] text-primary" data-icon="key">
            key
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-on-surface-variant font-label-md">
            MÃ GIA ĐÌNH
          </span>
        </div>
        <span className="text-label-sm font-label-sm text-primary font-semibold">
          Bảo mật mã hoá
        </span>
      </div>
      <div className="bg-[#1E1B29] border border-white/5 rounded-3xl p-5 space-y-4 shadow-sm relative overflow-hidden">
        <div className="flex items-center justify-between">
          <p className="text-body-md font-headline-md font-bold text-on-surface">
            Mã kết nối an toàn cho thiết bị của con
          </p>
          <span className="text-lg">
            📱
          </span>
        </div>
        {/* 6-digit Display Boxes */}
        <div className="grid grid-cols-6 gap-2 pt-1 pb-1">
          <div className="h-14 rounded-2xl bg-zinc-900/80 border border-dashed border-sky-400/40 flex items-center justify-center text-2xl font-mono font-extrabold text-primary-container shadow-inner">
            8
          </div>
          <div className="h-14 rounded-2xl bg-zinc-900/80 border border-dashed border-sky-400/40 flex items-center justify-center text-2xl font-mono font-extrabold text-primary-container shadow-inner">
            4
          </div>
          <div className="h-14 rounded-2xl bg-zinc-900/80 border border-dashed border-sky-400/40 flex items-center justify-center text-2xl font-mono font-extrabold text-primary-container shadow-inner">
            2
          </div>
          <div className="h-14 rounded-2xl bg-zinc-900/80 border border-dashed border-sky-400/40 flex items-center justify-center text-2xl font-mono font-extrabold text-primary-container shadow-inner">
            7
          </div>
          <div className="h-14 rounded-2xl bg-zinc-900/80 border border-dashed border-sky-400/40 flex items-center justify-center text-2xl font-mono font-extrabold text-primary-container shadow-inner">
            9
          </div>
          <div className="h-14 rounded-2xl bg-zinc-900/80 border border-dashed border-sky-400/40 flex items-center justify-center text-2xl font-mono font-extrabold text-primary-container shadow-inner">
            1
          </div>
        </div>
        {/* Subtext timer info */}
        <div className="flex items-center justify-between text-label-sm font-label-sm text-outline px-1">
          <span className="flex items-center gap-1">
            <span className="material-symbols-outlined text-[15px]" data-icon="info">
              info
            </span>
            Nhập mã khi cài đặt ứng dụng bé
          </span>
          <span className="text-primary font-semibold">
            Hết hạn 23:59 hôm nay
          </span>
        </div>
        {/* Bottom Action Buttons */}
        <div className="flex items-center gap-2.5 pt-2 border-t border-white/5">
          <button className="flex-1 bg-surface-container hover:bg-surface-container-high text-on-surface text-label-md font-label-md py-2.5 rounded-full transition-all duration-150 active:scale-95 flex items-center justify-center gap-1.5 border border-white/5" type="button">
            <span className="material-symbols-outlined text-[16px]" data-icon="refresh">
              refresh
            </span>
            Đổi mã 🔄
          </button>
          <button className="flex-1 bg-primary-container/15 hover:bg-primary-container/25 text-primary text-label-md font-headline-md font-bold py-2.5 rounded-full transition-all duration-150 active:scale-95 flex items-center justify-center gap-1.5 border border-primary-container/30" type="button">
            <span className="material-symbols-outlined text-[16px]" data-icon="share">
              share
            </span>
            Chia sẻ 📤
          </button>
        </div>
      </div>
    </section>
    {/* Trust & Privacy Guarantee Soft Pill Badge Footer */}
    <footer className="pt-4 pb-2 flex flex-col items-center justify-center">
      <div className="w-full max-w-sm px-4 py-3 rounded-full bg-surface-container-low/90 border border-white/5 shadow-inner flex items-center justify-center gap-2 text-center">
        <span className="material-symbols-outlined text-[16px] text-primary shrink-0" data-icon="lock">
          lock
        </span>
        <p className="text-label-sm font-label-sm text-on-surface-variant font-medium leading-tight">
          Ba mẹ chỉ đọc tin nhắn con gửi — tin của bạn bè vẫn riêng tư
        </p>
      </div>
      <p className="text-[11px] font-label-sm text-outline/60 mt-3 text-center">
        PrivateChat Family Edition · Bảo mật đầu cuối E2EE
      </p>
    </footer>
  </main>
</div>
    </>
  );
}
