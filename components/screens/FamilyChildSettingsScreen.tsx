// Auto-converted from Stitch export (family-child-settings.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function FamilyChildSettingsScreen() {
  return (
    <>
<main className="w-full max-w-md bg-surface min-h-screen relative flex flex-col pb-12 shadow-2xl">
  {/* 1. Top App Bar (Shared Components Schema aligned) */}
  <header className="bg-surface/90 backdrop-blur-md text-primary docked full-width top-0 sticky z-40 flex justify-between items-center w-full px-space-md py-space-sm">
    <div className="flex items-center gap-3">
      <button aria-label="Quay lại" className="w-10 h-10 rounded-full flex items-center justify-center bg-surface-container hover:bg-surface-container-high active:scale-95 transition-all text-on-surface">
        <span className="material-symbols-outlined text-[22px]">
          arrow_back
        </span>
      </button>
      <div className="flex flex-col">
        <h1 className="font-headline-md text-headline-md font-bold tracking-tight text-on-surface leading-tight">
          An&apos;s Controls
        </h1>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block animate-pulse">
          </span>
          <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
            Đang hoạt động · Family Safe
          </span>
        </div>
      </div>
    </div>
    {/* Right Trailing: Cute Fox Child Avatar + Info Trigger */}
    <div className="flex items-center gap-2">
      <div className="relative cursor-pointer active:scale-95 transition-transform" title="An's fox avatar">
        <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-amber-500 via-orange-400 to-rose-300 p-[1.5px] flex items-center justify-center shadow-sm">
          <div className="w-full h-full rounded-full bg-surface-container-high flex items-center justify-center text-lg">
            🦊
          </div>
        </div>
        <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-surface">
        </span>
      </div>
      <button aria-label="Thông tin bổ sung" className="w-9 h-9 rounded-full flex items-center justify-center bg-surface-container hover:bg-surface-container-high text-on-surface-variant transition-colors">
        <span className="material-symbols-outlined text-[20px]">
          info
        </span>
      </button>
    </div>
  </header>
  {/* Scrollable Screen Content */}
  <div className="px-4 pt-3 space-y-5 flex-1">
    {/* 2. Child Mini Profile Banner / Summary Chip */}
    <section className="bg-gradient-to-r from-surface-container to-surface-container-low p-4 rounded-3xl border border-white/5 relative overflow-hidden">
      <div className="absolute -right-4 -bottom-4 w-28 h-28 bg-primary-container/10 rounded-full blur-2xl pointer-events-none">
      </div>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center text-2xl">
            🦊
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-headline-md text-headline-md font-bold text-on-surface">
                An
              </span>
              <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
                · 9 tuổi
              </span>
            </div>
            <p className="font-label-sm text-label-sm text-primary flex items-center gap-1 mt-0.5">
              <span className="material-symbols-outlined text-[15px]" style={{fontVariationSettings: "'FILL' 1"}}>
                verified_user
              </span>
              Quyền riêng tư được bảo vệ
            </p>
          </div>
        </div>
        <div className="bg-secondary-container/60 text-secondary-fixed text-label-sm font-label-sm font-semibold px-3 py-1.5 rounded-full flex items-center gap-1 border border-secondary/20">
          <span>
            🛡️
          </span>
          <span>
            Trẻ em
          </span>
        </div>
      </div>
    </section>
    {/* 3. Section: GIỜ NGHỈ */}
    <section className="space-y-2">
      <div className="flex items-center gap-1.5 px-2">
        <span className="text-amber-300 text-sm">
          🌙
        </span>
        <h2 className="font-label-md text-label-md uppercase tracking-wider text-on-surface-variant font-bold">
          GIỜ NGHỈ
        </h2>
      </div>
      <div className="bg-[#1E1B29] rounded-3xl p-5 border border-white/5 space-y-4 shadow-lg shadow-black/20">
        {/* Row 1: Header Toggle */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[24px]" style={{fontVariationSettings: "'FILL' 1"}}>
                bedtime
              </span>
            </div>
            <div>
              <h3 className="font-body-lg text-body-lg font-bold text-on-surface leading-snug">
                Bật giờ nghỉ 🌙
              </h3>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                Tự động giới hạn nhắn tin đêm
              </p>
            </div>
          </div>
          {/* Cute Toggle Switch */}
          <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
            <input checked className="sr-only toggle-checkbox" type="checkbox" />
            <div className="toggle-track w-12 h-7 bg-surface-container-highest rounded-full transition-colors duration-200 ease-in-out p-1 flex items-center">
              <div className="toggle-thumb w-5 h-5 bg-white rounded-full shadow-md transition-transform duration-200 ease-in-out">
              </div>
            </div>
          </label>
        </div>
        {/* Row 2: Time Pickers Pill Row */}
        <div className="bg-surface-container-low/70 rounded-2xl p-2.5 flex items-center justify-between border border-white/5">
          <button className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-surface-container hover:bg-surface-container-high transition-colors active:scale-95 text-on-surface">
            <span className="material-symbols-outlined text-[18px] text-amber-300">
              nightlight
            </span>
            <span className="font-label-md text-label-md font-semibold">
              Từ 21:00
            </span>
          </button>
          <div className="px-2 text-on-surface-variant font-bold text-sm">
            ➔
          </div>
          <button className="flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-surface-container hover:bg-surface-container-high transition-colors active:scale-95 text-on-surface">
            <span className="material-symbols-outlined text-[18px] text-primary">
              alarm
            </span>
            <span className="font-label-md text-label-md font-semibold">
              Đến 06:00
            </span>
          </button>
        </div>
        {/* Row 3: Subtext reassurance note */}
        <div className="flex items-start gap-2 pt-1 text-on-surface-variant">
          <span className="material-symbols-outlined text-[16px] text-primary flex-shrink-0 mt-0.5">
            info
          </span>
          <p className="font-label-sm text-label-sm leading-relaxed">
            Con không gửi được tin nhắn trong giờ này (đọc vẫn được).
          </p>
        </div>
      </div>
    </section>
    {/* 4. Section: GIÁM SÁT TÔN TRỌNG */}
    <section className="space-y-2">
      <div className="flex items-center gap-1.5 px-2">
        <span className="material-symbols-outlined text-[17px] text-sky-400">
          visibility
        </span>
        <h2 className="font-label-md text-label-md uppercase tracking-wider text-on-surface-variant font-bold">
          GIÁM SÁT TÔN TRỌNG
        </h2>
      </div>
      <div className="bg-[#1E1B29] rounded-3xl border border-white/5 divide-y divide-zinc-800/40 shadow-lg shadow-black/20 overflow-hidden">
        {/* Item 1: Banner máy con */}
        <div className="p-4 flex items-center justify-between gap-3 hover:bg-surface-container/30 transition-colors">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-sky-500/15 text-sky-300 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                visibility
              </span>
            </div>
            <div>
              <h3 className="font-body-md text-body-md font-semibold text-on-surface">
                Hiện banner giám sát trên máy con 👁
              </h3>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                Con thấy nhắc nhở nhẹ nhàng
              </p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
            <input checked className="sr-only toggle-checkbox" type="checkbox" />
            <div className="toggle-track w-12 h-7 bg-surface-container-highest rounded-full transition-colors duration-200 ease-in-out p-1 flex items-center">
              <div className="toggle-thumb w-5 h-5 bg-white rounded-full shadow-md transition-transform duration-200 ease-in-out">
              </div>
            </div>
          </label>
        </div>
        {/* Item 2: Cuộc gọi thoại/video */}
        <div className="p-4 flex items-center justify-between gap-3 hover:bg-surface-container/30 transition-colors">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                videocam
              </span>
            </div>
            <div className="pr-1">
              <h3 className="font-body-md text-body-md font-semibold text-on-surface">
                Cho phép cuộc gọi thoại/video 📹
              </h3>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                Ba mẹ không nghe được cuộc gọi — chỉ xem lịch sử
              </p>
            </div>
          </div>
          <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
            <input checked className="sr-only toggle-checkbox" type="checkbox" />
            <div className="toggle-track w-12 h-7 bg-surface-container-highest rounded-full transition-colors duration-200 ease-in-out p-1 flex items-center">
              <div className="toggle-thumb w-5 h-5 bg-white rounded-full shadow-md transition-transform duration-200 ease-in-out">
              </div>
            </div>
          </label>
        </div>
        {/* Item 3: Giới hạn thời gian dùng mỗi ngày */}
        <div className="p-4 flex items-center justify-between gap-3 hover:bg-surface-container/30 transition-colors cursor-pointer active:bg-surface-container/50">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-300 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                hourglass_top
              </span>
            </div>
            <div>
              <h3 className="font-body-md text-body-md font-semibold text-on-surface">
                Giới hạn thời gian dùng mỗi ngày
              </h3>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                Hiện tại:
                <span className="text-amber-300 font-semibold">
                  1 giờ 30 phút / ngày
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-on-surface-variant">
            <span className="font-label-sm text-label-sm bg-surface-container px-2.5 py-1 rounded-full text-secondary font-medium border border-white/5">
              Đổi
            </span>
            <span className="material-symbols-outlined text-[20px]">
              chevron_right
            </span>
          </div>
        </div>
      </div>
    </section>
    {/* 5. Section: DANH BẠ AN TOÀN */}
    <section className="space-y-2">
      <div className="flex items-center gap-1.5 px-2">
        <span className="material-symbols-outlined text-[17px] text-amber-300">
          group
        </span>
        <h2 className="font-label-md text-label-md uppercase tracking-wider text-on-surface-variant font-bold">
          DANH BẠ AN TOÀN
        </h2>
      </div>
      <div className="bg-[#1E1B29] rounded-3xl border border-white/5 divide-y divide-zinc-800/40 shadow-lg shadow-black/20 overflow-hidden">
        {/* Row 1: Danh bạ được duyệt */}
        <button className="w-full text-left p-4 flex items-center justify-between gap-3 hover:bg-surface-container/30 transition-colors active:bg-surface-container/50">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-sky-500/15 text-primary flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]" style={{fontVariationSettings: "'FILL' 1"}}>
                shield_person
              </span>
            </div>
            <div>
              <h3 className="font-body-md text-body-md font-semibold text-on-surface">
                Danh bạ được duyệt
              </h3>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                5 liên hệ an toàn (Ông bà, Bố mẹ, Gia sư)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 text-on-surface-variant">
            <span className="font-label-sm text-label-sm text-primary font-semibold mr-1">
              5 người
            </span>
            <span className="material-symbols-outlined text-[20px]">
              chevron_right
            </span>
          </div>
        </button>
        {/* Row 2: Yêu cầu đang chờ duyệt */}
        <button className="w-full text-left p-4 flex items-center justify-between gap-3 hover:bg-surface-container/30 transition-colors active:bg-surface-container/50">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-300 flex items-center justify-center flex-shrink-0">
              <span className="material-symbols-outlined text-[22px]">
                person_add
              </span>
            </div>
            <div>
              <h3 className="font-body-md text-body-md font-semibold text-on-surface">
                Yêu cầu đang chờ duyệt
              </h3>
              <p className="font-label-sm text-label-sm text-on-surface-variant">
                Liên hệ mới cần ba mẹ đồng ý
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 text-label-sm font-label-sm font-bold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping">
              </span>
              1 chờ duyệt
            </span>
            <span className="material-symbols-outlined text-[20px] text-on-surface-variant">
              chevron_right
            </span>
          </div>
        </button>
      </div>
    </section>
    {/* 6. Bottom Security Reassurance Card */}
    <footer className="pt-2 pb-4">
      <div className="p-4 rounded-3xl bg-gradient-to-b from-surface-container-low to-surface-container-lowest border border-sky-400/20 shadow-md">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-2xl bg-sky-400/15 text-sky-300 flex items-center justify-center flex-shrink-0 mt-0.5">
            <span className="material-symbols-outlined text-[20px]" style={{fontVariationSettings: "'FILL' 1"}}>
              lock
            </span>
          </div>
          <div className="space-y-1">
            <p className="font-body-md text-body-md font-medium text-on-surface leading-snug">
              Kiểm soát của ba mẹ không phá mã hoá — con vẫn riêng tư với bạn bè
            </p>
            <p className="font-label-sm text-label-sm text-on-surface-variant/80 font-normal">
              Mã hoá đầu-cuối AES-256 · PrivateChat Family Edition
            </p>
          </div>
        </div>
      </div>
    </footer>
  </div>
</main>
    </>
  );
}
