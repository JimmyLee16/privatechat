// Auto-converted from Stitch export (settings.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function SettingsScreen() {
  return (
    <>
<div className="w-full max-w-[390px] min-h-screen flex flex-col bg-[#14121C] relative pb-10">
  {/* Top App Bar (Header with Sticky Position) */}
  <header className="sticky top-0 z-50 flex items-center justify-between w-full h-14 px-4 bg-[#14121C]/90 backdrop-blur-md transition-colors border-b border-white/[0.04]">
    {/* Back Action */}
    <button aria-label="Quay lại" className="w-10 h-10 -ml-1 rounded-full flex items-center justify-center text-primary-container hover:bg-white/5 active:scale-95 transition-all" type="button">
      <span className="material-symbols-outlined text-[20px]" data-icon="arrow_back_ios_new">
        arrow_back_ios_new
      </span>
    </button>
    {/* Screen Title */}
    <h1 className="font-headline-md text-headline-md font-bold text-on-surface tracking-tight">
      Cài đặt
    </h1>
    {/* Right Soft Shield / Lock Badge */}
    <div className="w-10 h-10 -mr-1 flex items-center justify-center">
      <div className="w-8 h-8 rounded-full bg-primary-container/10 border border-primary-container/20 flex items-center justify-center text-primary-container" title="Bảo mật đầu cuối gia đình">
        <span className="material-symbols-outlined fill-icon text-[18px]" data-icon="verified_user">
          verified_user
        </span>
      </div>
    </div>
  </header>
  {/* Main Settings Scroll Area */}
  <main className="flex-1 px-4 pt-3 flex flex-col gap-6">
    {/* Profile Card (Parent Account) */}
    <div className="relative bg-[#1E1B29] rounded-[24px] p-4 border border-white/5 shadow-sm hover:border-white/10 transition-all cursor-pointer group active:scale-[0.99]">
      <div className="flex items-center gap-3.5">
        {/* Avatar: Cute Fox on Peach Gradient with Online Pulse Dot */}
        <div className="relative flex-shrink-0">
          <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-amber-500 via-orange-400 to-rose-300 flex items-center justify-center text-3xl shadow-inner border-2 border-white/10 select-none">
            🦊
          </div>
          {/* Online status green badge */}
          <span className="absolute bottom-0 right-0 w-4 h-4 bg-emerald-400 rounded-full border-2 border-[#1E1B29] shadow-sm flex items-center justify-center">
            <span className="w-1.5 h-1.5 bg-white rounded-full">
            </span>
          </span>
        </div>
        {/* Profile Details */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 className="font-headline-md text-headline-md font-extrabold text-on-surface truncate">
              Nam
            </h2>
            <span className="w-4 h-4 rounded-full bg-primary-container text-on-primary-container inline-flex items-center justify-center text-[10px] font-bold" title="Tài khoản cha mẹ đã xác thực">
              ✓
            </span>
          </div>
          <p className="font-label-sm text-label-sm text-zinc-400">
            @nam
          </p>
          {/* Parent Shield Badge / Chip */}
          <div className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary-container/15 border border-primary-container/25 text-primary-container font-label-sm text-[11px] font-semibold">
            <span className="material-symbols-outlined fill-icon text-[12px]" data-icon="shield">
              shield
            </span>
            <span>
              Tài khoản Trưởng gia đình 🛡️
            </span>
          </div>
        </div>
        {/* Chevron Right */}
        <div className="text-zinc-500 group-hover:text-primary-container transition-colors">
          <span className="material-symbols-outlined text-[20px]" data-icon="chevron_right">
            chevron_right
          </span>
        </div>
      </div>
      {/* Subtle security signature footnote in card */}
      <div className="mt-3 pt-2.5 border-t border-white/[0.04] flex items-center justify-between text-zinc-400 font-label-sm text-[11px]">
        <span>
          Mã khoá gia đình #E2E-89A4
        </span>
        <span className="text-emerald-400/90 flex items-center gap-1 font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse">
          </span>
          Đồng bộ an toàn
        </span>
      </div>
    </div>
    {/* Section: GIA ĐÌNH */}
    <section>
      <div className="flex items-center justify-between px-1 mb-2">
        <h3 className="text-[12px] tracking-wider uppercase text-zinc-400 font-bold font-label-sm flex items-center gap-1.5">
          <span>
            👨‍👩‍👦
          </span>
          <span>
            GIA ĐÌNH
          </span>
        </h3>
        <span className="font-label-sm text-[11px] text-zinc-400">
          2 trẻ liên kết
        </span>
      </div>
      <div className="bg-[#1E1B29] rounded-[24px] border border-white/5 divide-y divide-white/[0.04] overflow-hidden shadow-sm">
        {/* Row 1: Gia đình with cute squircle and pending badge */}
        <button className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] active:bg-white/[0.04] transition-colors group" type="button">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[16px] bg-gradient-to-br from-amber-400/20 to-orange-500/20 border border-amber-400/30 flex items-center justify-center text-xl flex-shrink-0">
              👨‍👩‍👧
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-body-lg text-body-md font-bold text-on-surface">
                  Gia đình
                </span>
              </div>
              <p className="font-body-md text-label-sm text-zinc-400 truncate">
                2 con · 1 yêu cầu duyệt kết bạn
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {/* Pending Pill Warning Tag */}
            <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-label-sm text-[12px] font-bold inline-flex items-center gap-1 shadow-sm">
              <span>
                1 chờ duyệt
              </span>
              <span className="text-[11px]">
                ⏳
              </span>
            </span>
            <span className="material-symbols-outlined text-zinc-500 group-hover:text-primary-container transition-colors text-[20px]" data-icon="chevron_right">
              chevron_right
            </span>
          </div>
        </button>
        {/* Row 2: Chế độ an toàn cho trẻ (Parental Controls toggle) */}
        <div className="w-full p-4 flex items-center justify-between gap-3 text-left">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[16px] bg-gradient-to-br from-sky-400/20 to-blue-500/20 border border-sky-400/30 flex items-center justify-center text-primary-container flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]" data-icon="health_and_safety">
                health_and_safety
              </span>
            </div>
            <div className="min-w-0">
              <span className="font-body-lg text-body-md font-bold text-on-surface block">
                Chế độ an toàn cho trẻ
              </span>
              <p className="font-body-md text-label-sm text-zinc-400 truncate">
                Chặn liên hệ lạ &amp; bộ lọc nhạy cảm
              </p>
            </div>
          </div>
          {/* iOS Style Toggle */}
          <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
            <input checked className="sr-only peer" id="safety-toggle" type="checkbox" />
            <div className="w-11 h-6 bg-zinc-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary-container">
            </div>
          </label>
        </div>
      </div>
    </section>
    {/* Section: BẢO MẬT */}
    <section>
      <div className="flex items-center px-1 mb-2">
        <h3 className="text-[12px] tracking-wider uppercase text-zinc-400 font-bold font-label-sm flex items-center gap-1.5">
          <span>
            🛡️
          </span>
          <span>
            BẢO MẬT
          </span>
        </h3>
      </div>
      <div className="bg-[#1E1B29] rounded-[24px] border border-white/5 divide-y divide-white/[0.04] overflow-hidden shadow-sm">
        {/* Row 1: Thiết bị & khoá */}
        <button className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] active:bg-white/[0.04] transition-colors group" type="button">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[16px] bg-sky-500/10 border border-sky-500/20 text-primary-container flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]" data-icon="key">
                key
              </span>
            </div>
            <div className="min-w-0">
              <span className="font-body-lg text-body-md font-bold text-on-surface block">
                Thiết bị &amp; khoá
              </span>
              <p className="font-body-md text-label-sm text-zinc-400">
                iPhone 14 Pro, iPad Mini
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <span className="font-label-md text-label-sm text-zinc-400 font-medium">
              2 thiết bị
            </span>
            <span className="material-symbols-outlined text-zinc-500 group-hover:text-primary-container transition-colors text-[20px]" data-icon="chevron_right">
              chevron_right
            </span>
          </div>
        </button>
        {/* Row 2: Đăng ký lại khuôn mặt */}
        <button className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] active:bg-white/[0.04] transition-colors group" type="button">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[16px] bg-purple-500/10 border border-purple-500/20 text-purple-300 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]" data-icon="face">
                face
              </span>
            </div>
            <div className="min-w-0">
              <span className="font-body-lg text-body-md font-bold text-on-surface block">
                Đăng ký lại khuôn mặt
              </span>
              <p className="font-body-md text-label-sm text-zinc-400">
                Face ID mở khoá phụ huynh
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-zinc-500 group-hover:text-primary-container transition-colors text-[20px] flex-shrink-0" data-icon="chevron_right">
            chevron_right
          </span>
        </button>
        {/* Row 3: Sao lưu khoá */}
        <button className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] active:bg-white/[0.04] transition-colors group" type="button">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[16px] bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined fill-icon text-[22px]" data-icon="shield">
                shield
              </span>
            </div>
            <div className="min-w-0">
              <span className="font-body-lg text-body-md font-bold text-on-surface block">
                Sao lưu khoá
              </span>
              <p className="font-body-md text-label-sm text-zinc-400">
                Đám mây mã hoá riêng tư
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-label-sm text-[12px] font-semibold">
              Đã bật
            </span>
            <span className="material-symbols-outlined text-zinc-500 group-hover:text-primary-container transition-colors text-[20px]" data-icon="chevron_right">
              chevron_right
            </span>
          </div>
        </button>
      </div>
    </section>
    {/* Section: GIAO DIỆN */}
    <section>
      <div className="flex items-center px-1 mb-2">
        <h3 className="text-[12px] tracking-wider uppercase text-zinc-400 font-bold font-label-sm flex items-center gap-1.5">
          <span>
            🎨
          </span>
          <span>
            GIAO DIỆN
          </span>
        </h3>
      </div>
      <div className="bg-[#1E1B29] rounded-[24px] p-4 border border-white/5 shadow-sm flex flex-col gap-3.5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[14px] bg-pink-500/10 border border-pink-500/20 text-pink-300 flex items-center justify-center flex-shrink-0">
            <span className="material-symbols-outlined text-[20px]" data-icon="palette">
              palette
            </span>
          </div>
          <div>
            <span className="font-body-lg text-body-md font-bold text-on-surface block">
              Chế độ hiển thị
            </span>
            <p className="font-body-md text-label-sm text-zinc-400">
              Tuỳ biến phong cách ngày và đêm
            </p>
          </div>
        </div>
        {/* Segmented Pill Control */}
        <div className="grid grid-cols-3 p-1 bg-[#14121C] rounded-full border border-white/[0.06] text-center" role="tablist">
          {/* Active Segment: Tự động */}
          <button className="py-2 px-3 rounded-full bg-primary-container text-on-primary-container font-label-md text-label-md font-bold shadow-sm transition-transform active:scale-95 flex items-center justify-center gap-1" type="button">
            <span>
              Tự động
            </span>
          </button>
          {/* Inactive: Tối */}
          <button className="py-2 px-3 rounded-full text-zinc-400 hover:text-on-surface font-label-md text-label-md font-semibold transition-colors flex items-center justify-center gap-1" type="button">
            <span>
              Tối
            </span>
          </button>
          {/* Inactive: Sáng */}
          <button className="py-2 px-3 rounded-full text-zinc-400 hover:text-on-surface font-label-md text-label-md font-semibold transition-colors flex items-center justify-center gap-1" type="button">
            <span>
              Sáng
            </span>
          </button>
        </div>
      </div>
    </section>
    {/* Danger Zone / Logout Action */}
    <section className="pt-2 flex flex-col gap-2.5">
      <button className="w-full py-3.5 rounded-full bg-red-500/10 text-red-400 hover:bg-red-500/15 border border-red-500/20 flex items-center justify-center gap-2 font-headline-md text-body-lg font-bold active:scale-[0.98] transition-all shadow-sm" type="button">
        <span className="material-symbols-outlined text-[20px]" data-icon="logout">
          logout
        </span>
        <span>
          Đăng xuất
        </span>
      </button>
      <p className="font-label-sm text-[12px] leading-relaxed text-zinc-400 text-center px-3">
        Đăng xuất sẽ xoá khoá phiên trên thiết bị này. Bạn sẽ cần nhập lại khoá sao lưu để truy cập các tin nhắn đã qua.
      </p>
    </section>
    {/* Footer Info */}
    <footer className="pt-4 pb-6 flex flex-col items-center justify-center text-center gap-1 border-t border-white/[0.04]">
      <div className="inline-flex items-center gap-1.5 text-zinc-400 font-label-sm text-[12px] font-semibold">
        <span>
          PrivateChat · Tin nhắn gia đình luôn riêng tư 🔒
        </span>
      </div>
      <span className="text-zinc-500 font-label-sm text-[11px]">
        Phiên bản 2.4 (Family Edition)
      </span>
    </footer>
  </main>
</div>
    </>
  );
}
