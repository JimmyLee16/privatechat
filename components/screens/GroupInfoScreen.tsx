// Auto-converted from Stitch export (group-info.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function GroupInfoScreen() {
  return (
    <>
<div className="w-full max-w-md min-h-screen bg-background flex flex-col relative pb-12 shadow-2xl">
  {/* TopAppBar from Shared Components Specification */}
  <header className="sticky top-0 z-50 flex items-center justify-between w-full h-11 px-4 bg-zinc-950/90 dark:bg-zinc-950/90 backdrop-blur-md border-b border-zinc-900 dark:border-zinc-900 transition-colors">
    <button aria-label="Quay lại" className="flex items-center justify-center w-8 h-8 rounded-full text-blue-400 dark:text-blue-400 active:scale-95 transition-transform duration-150" type="button">
      <span className="material-symbols-outlined text-[20px]">
        arrow_back_ios_new
      </span>
    </button>
    <h1 className="font-headline text-base font-semibold text-zinc-100 dark:text-zinc-100 tracking-tight text-center">
      Thông tin nhóm
    </h1>
    <button className="text-blue-400 dark:text-blue-400 font-medium hover:text-blue-400 active:opacity-70 transition-opacity active:scale-95 text-sm px-2 py-1" type="button">
      Sửa
    </button>
  </header>
  {/* Main Content Canvas */}
  <main className="flex-1 px-4 pt-5 pb-8 space-y-5">
    {/* Group Profile Header Section */}
    <section className="flex flex-col items-center text-center pt-1">
      {/* Cute Family Emoji Badge with Camera Button */}
      <div className="relative group cursor-pointer mb-3">
        <div className="w-24 h-24 rounded-full bg-gradient-to-tr from-sky-400 via-indigo-400 to-pink-400 p-[3px] shadow-lg shadow-sky-500/20 active:scale-95 transition-transform duration-200">
          <div className="w-full h-full rounded-full bg-[#1e1b29] flex items-center justify-center overflow-hidden relative">
            <span className="text-4xl filter drop-shadow select-none">
              🏡
            </span>
            <div className="absolute inset-0 bg-white/5 backdrop-blur-[1px]">
            </div>
          </div>
        </div>
        {/* Edit photo badge */}
        <div className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-primary-container text-on-primary-container border-2 border-background flex items-center justify-center shadow-md active:scale-90 transition-transform">
          <span className="material-symbols-outlined text-base">
            photo_camera
          </span>
        </div>
      </div>
      {/* Group Title & Edit Pencil */}
      <div className="flex items-center justify-center gap-1.5 mt-1">
        <h2 className="font-headline-lg text-headline-lg font-bold text-on-surface tracking-tight">
          Team Nhà
        </h2>
        <button className="w-6 h-6 rounded-full flex items-center justify-center text-on-surface-variant hover:text-primary active:scale-90 transition-all">
          <span className="text-sm">
            ✏️
          </span>
        </button>
      </div>
      {/* Subtitle Info */}
      <p className="font-body-md text-label-md text-on-surface-variant mt-0.5">
        5 thành viên
        <span className="mx-1">
          •
        </span>
        <span className="text-emerald-400 font-medium">
          2 đang hoạt động
        </span>
      </p>
      {/* E2EE Pill Badge */}
      <div className="mt-3.5 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container-low border border-primary/20 text-primary text-[12px] font-semibold tracking-wide shadow-sm shadow-primary/10">
        <span className="material-symbols-outlined text-sm" style={{fontVariationSettings: "'FILL' 1"}}>
          lock
        </span>
        <span>
          Mã hoá đầu-cuối AES-256
        </span>
      </div>
    </section>
    {/* Quick Action Buttons */}
    <section className="grid grid-cols-4 gap-2.5 pt-1">
      {/* Mute Button */}
      <button className="flex flex-col items-center gap-1.5 p-2.5 rounded-[22px] bg-[#1e1b29] border border-white/5 active:scale-95 hover:bg-[#252233] transition-all">
        <div className="w-11 h-11 rounded-full bg-surface-container-high flex items-center justify-center text-secondary-fixed-dim">
          <span className="material-symbols-outlined text-xl">
            notifications_off
          </span>
        </div>
        <span className="font-label-sm text-label-sm text-on-surface font-semibold">
          Tắt chuông
        </span>
      </button>
      {/* Search Button */}
      <button className="flex flex-col items-center gap-1.5 p-2.5 rounded-[22px] bg-[#1e1b29] border border-white/5 active:scale-95 hover:bg-[#252233] transition-all">
        <div className="w-11 h-11 rounded-full bg-surface-container-high flex items-center justify-center text-secondary-fixed-dim">
          <span className="material-symbols-outlined text-xl">
            search
          </span>
        </div>
        <span className="font-label-sm text-label-sm text-on-surface font-semibold">
          Tìm kiếm
        </span>
      </button>
      {/* Media Button */}
      <button className="flex flex-col items-center gap-1.5 p-2.5 rounded-[22px] bg-[#1e1b29] border border-white/5 active:scale-95 hover:bg-[#252233] transition-all">
        <div className="w-11 h-11 rounded-full bg-surface-container-high flex items-center justify-center text-secondary-fixed-dim">
          <span className="material-symbols-outlined text-xl">
            photo_library
          </span>
        </div>
        <span className="font-label-sm text-label-sm text-on-surface font-semibold">
          File &amp; Ảnh
        </span>
      </button>
      {/* Add Member Button */}
      <button className="flex flex-col items-center gap-1.5 p-2.5 rounded-[22px] bg-[#1e1b29] border border-white/5 active:scale-95 hover:bg-[#252233] transition-all">
        <div className="w-11 h-11 rounded-full bg-surface-container-high flex items-center justify-center text-secondary-fixed-dim">
          <span className="material-symbols-outlined text-xl">
            person_add
          </span>
        </div>
        <span className="font-label-sm text-label-sm text-on-surface font-semibold">
          Thêm người
        </span>
      </button>
    </section>
    {/* IMPORTANT NEW SECTION: Conversation Theme & Palette */}
    <section className="rounded-[24px] bg-[#1e1b29] border border-white/5 p-4 shadow-lg">
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-2">
          <span className="text-base">
            🎨
          </span>
          <h3 className="font-headline-md text-[14px] font-bold tracking-wider uppercase text-on-surface">
            Chủ đề &amp; Màu sắc
          </h3>
        </div>
        <span className="text-[12px] font-bold text-sky-400 bg-sky-400/10 px-2 py-0.5 rounded-full border border-sky-400/20">
          Màu xanh Sky
        </span>
      </div>
      <p className="font-body-md text-label-sm text-on-surface-variant mb-3.5 leading-relaxed">
        Chọn màu sắc yêu thích cho bong bóng chat và biểu tượng cảm xúc gia đình
      </p>
      {/* Color Dot Swatches (Wrapped Responsive Grid) */}
      <div className="grid grid-cols-5 gap-3 pt-1" id="theme-swatch-container">
        {/* 1. Sky Blue (SELECTED) */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#38bdf8] flex items-center justify-center shadow-lg ring-2 ring-white ring-offset-2 ring-offset-[#1e1b29] active:scale-90 transition-all duration-150" data-color="#38bdf8" title="Sky" type="button">
          <span className="check-icon material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 2. Ocean Blue */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#60a5fa] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#60a5fa" title="Ocean Blue" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 3. Sweet Pink */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#f472b6] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#f472b6" title="Sweet Pink" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 4. Mint Green */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#4ade80] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#4ade80" title="Mint Green" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 5. Lavender Purple */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#c084fc] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#c084fc" title="Lavender Purple" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 6. Peach Orange */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#fb923c] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#fb923c" title="Peach Orange" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 7. Coral */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#fb7185] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#fb7185" title="Coral" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 8. Lilac */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#a78bfa] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#a78bfa" title="Lilac" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 9. Sunshine Yellow */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#facc15] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#facc15" title="Sunshine Yellow" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
        {/* 10. Soft Rose */}
        <button className="swatch-btn relative w-11 h-11 rounded-full bg-[#fda4af] flex items-center justify-center hover:opacity-90 active:scale-90 transition-all duration-150" data-color="#fda4af" title="Soft Rose" type="button">
          <span className="check-icon hidden material-symbols-outlined text-white font-black text-xl drop-shadow">
            check
          </span>
        </button>
      </div>
    </section>
    {/* Member List Section */}
    <section className="rounded-[24px] bg-[#1e1b29] border border-white/5 p-4 shadow-lg">
      <div className="flex items-center justify-between pb-3 border-b border-white/5">
        <div className="flex items-center gap-2">
          <span className="text-base">
            👨‍👩‍👧‍👦
          </span>
          <h3 className="font-headline-md text-[14px] font-bold tracking-wider uppercase text-on-surface">
            THÀNH VIÊN
          </h3>
        </div>
        <span className="font-label-sm text-label-sm font-semibold text-secondary-fixed-dim bg-surface-container-high px-2.5 py-0.5 rounded-full">
          5 thành viên
        </span>
      </div>
      {/* Add Member Row */}
      <div className="py-2.5 flex items-center justify-between border-b border-white/5 cursor-pointer active:opacity-75 transition-opacity">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/10 border border-dashed border-primary/40 flex items-center justify-center text-primary">
            <span className="material-symbols-outlined text-xl">
              add
            </span>
          </div>
          <div>
            <p className="font-body-md text-[15px] font-semibold text-primary">
              Thêm thành viên
            </p>
            <p className="font-label-sm text-xs text-on-surface-variant">
              Mời người thân qua mã QR hoặc liên kết
            </p>
          </div>
        </div>
        <span className="material-symbols-outlined text-outline text-lg">
          chevron_right
        </span>
      </div>
      {/* Member items */}
      <div className="divide-y divide-white/5">
        {/* 1. Nam Nguyễn (Bạn) */}
        <div className="py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative w-11 h-11 rounded-full bg-gradient-to-tr from-amber-400 via-orange-300 to-rose-300 p-[2px] flex-shrink-0">
              <div className="w-full h-full rounded-full bg-[#201e29] flex items-center justify-center text-2xl">
                🦊
              </div>
              {/* Online indicator */}
              <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#1e1b29]">
              </span>
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <span className="font-body-md text-[15px] font-bold text-on-surface">
                  Nam Nguyễn
                </span>
                <span className="text-xs text-on-surface-variant font-medium">
                  (Bạn)
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-sky-400 bg-sky-400/10 px-2 py-0.5 rounded-full border border-sky-400/20">
                  Trưởng nhóm
                </span>
                <span className="text-[11px] text-emerald-400 font-medium">
                  Đang online
                </span>
              </div>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-base">
            more_horiz
          </span>
        </div>
        {/* 2. Mẹ yêu */}
        <div className="py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative w-11 h-11 rounded-full bg-gradient-to-tr from-pink-400 via-rose-300 to-purple-300 p-[2px] flex-shrink-0">
              <div className="w-full h-full rounded-full bg-[#201e29] flex items-center justify-center text-2xl">
                🐱
              </div>
            </div>
            <div className="space-y-0.5">
              <p className="font-body-md text-[15px] font-bold text-on-surface">
                Mẹ yêu
              </p>
              <p className="font-label-sm text-xs text-on-surface-variant">
                Hoạt động 10 phút trước
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-base">
            more_horiz
          </span>
        </div>
        {/* 3. Bố */}
        <div className="py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative w-11 h-11 rounded-full bg-gradient-to-tr from-emerald-400 via-teal-300 to-sky-300 p-[2px] flex-shrink-0">
              <div className="w-full h-full rounded-full bg-[#201e29] flex items-center justify-center text-2xl">
                🐼
              </div>
            </div>
            <div className="space-y-0.5">
              <p className="font-body-md text-[15px] font-bold text-on-surface">
                Bố
              </p>
              <p className="font-label-sm text-xs text-on-surface-variant">
                Hoạt động hôm nay lúc 08:30
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-base">
            more_horiz
          </span>
        </div>
        {/* 4. Anh Hai */}
        <div className="py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative w-11 h-11 rounded-full bg-gradient-to-tr from-lime-400 via-amber-300 to-green-300 p-[2px] flex-shrink-0">
              <div className="w-full h-full rounded-full bg-[#201e29] flex items-center justify-center text-2xl">
                🐸
              </div>
              {/* Online indicator */}
              <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#1e1b29]">
              </span>
            </div>
            <div className="space-y-0.5">
              <p className="font-body-md text-[15px] font-bold text-on-surface">
                Anh Hai
              </p>
              <p className="font-label-sm text-xs text-emerald-400 font-medium">
                Đang online
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-base">
            more_horiz
          </span>
        </div>
        {/* 5. Bé Út */}
        <div className="py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="relative w-11 h-11 rounded-full bg-gradient-to-tr from-purple-400 via-violet-300 to-pink-300 p-[2px] flex-shrink-0">
              <div className="w-full h-full rounded-full bg-[#201e29] flex items-center justify-center text-2xl">
                🐰
              </div>
            </div>
            <div className="space-y-0.5">
              <p className="font-body-md text-[15px] font-bold text-on-surface">
                Bé Út
              </p>
              <p className="font-label-sm text-xs text-on-surface-variant">
                Hoạt động hôm qua
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-base">
            more_horiz
          </span>
        </div>
      </div>
    </section>
    {/* Security & Privacy Section */}
    <section className="rounded-[24px] bg-[#1e1b29] border border-white/5 p-4 shadow-lg space-y-4">
      <div className="flex items-center gap-2 pb-1">
        <span className="text-base">
          🛡️
        </span>
        <h3 className="font-headline-md text-[14px] font-bold tracking-wider uppercase text-on-surface">
          BẢO MẬT &amp; QUYỀN RIÊNG TƯ
        </h3>
      </div>
      <div className="space-y-3.5">
        {/* Row 1: E2EE verification */}
        <div className="flex items-center justify-between p-3 rounded-[18px] bg-surface-container-high/60 border border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
              <span className="material-symbols-outlined text-lg" style={{fontVariationSettings: "'FILL' 1"}}>
                verified_user
              </span>
            </div>
            <div>
              <p className="font-body-md text-[14px] font-bold text-on-surface">
                Mã hoá đầu-cuối
              </p>
              <p className="font-label-sm text-xs text-emerald-400">
                Đã xác minh khoá an toàn
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-lg">
            chevron_right
          </span>
        </div>
        {/* Row 2: Disappearing messages */}
        <div className="flex items-center justify-between p-3 rounded-[18px] bg-surface-container-high/60 border border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-amber-500/15 text-amber-300 flex items-center justify-center">
              <span className="material-symbols-outlined text-lg">
                timer
              </span>
            </div>
            <div>
              <p className="font-body-md text-[14px] font-bold text-on-surface">
                Tin nhắn tự huỷ
              </p>
              <p className="font-label-sm text-xs text-on-surface-variant">
                Tự động xoá trên mọi thiết bị
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-sky-400 text-xs font-bold">
            <span>
              24 giờ
            </span>
            <span className="material-symbols-outlined text-outline text-lg">
              chevron_right
            </span>
          </div>
        </div>
        {/* Row 3: Parental Supervision */}
        <div className="flex items-center justify-between p-3 rounded-[18px] bg-surface-container-high/60 border border-white/5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-purple-500/15 text-purple-300 flex items-center justify-center">
              <span className="material-symbols-outlined text-lg">
                visibility
              </span>
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <p className="font-body-md text-[14px] font-bold text-on-surface">
                  Quyền giám hộ
                </p>
                <span className="text-[10px] bg-purple-400/20 text-purple-300 font-bold px-1.5 py-0.2 rounded-full border border-purple-400/30">
                  Phụ huynh
                </span>
              </div>
              <p className="font-label-sm text-xs text-on-surface-variant">
                Chế độ bảo vệ an toàn trẻ em đang bật
              </p>
            </div>
          </div>
          <span className="material-symbols-outlined text-outline text-lg">
            chevron_right
          </span>
        </div>
      </div>
    </section>
    {/* Bottom Action Section: Leave Group */}
    <section className="pt-2 pb-4 space-y-2.5">
      <button className="w-full py-3.5 px-4 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-400 font-bold text-[15px] flex items-center justify-center gap-2 active:scale-98 hover:bg-rose-500/15 transition-all shadow-sm" type="button">
        <span className="material-symbols-outlined text-xl">
          logout
        </span>
        <span>
          Rời nhóm
        </span>
      </button>
      <p className="font-label-sm text-xs text-on-surface-variant/70 text-center px-4 leading-normal">
        Khoá mã hoá E2EE của bạn sẽ bị xoá cục bộ ngay sau khi rời khỏi nhóm.
      </p>
    </section>
  </main>
</div>
{/* Micro-interactions Script for Theme Swatches */}
    </>
  );
}
