// Auto-converted from Stitch export (family-child-detail.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function FamilyChildDetailScreen() {
  return (
    <>
<main className="w-full max-w-md min-h-screen bg-background flex flex-col relative pb-10">
  {/* 1. Top App Bar / Header (Shared Component Anchors: Small Center Aligned format) */}
  <header className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-4 h-16 w-full max-w-md mx-auto bg-background/80 backdrop-blur-md">
    {/* Leading Back Action */}
    <button aria-label="Quay lại danh sách Gia đình" className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container-high/60 active:scale-95 transition-all duration-150" type="button">
      <span className="material-symbols-outlined text-headline-md">
        arrow_back
      </span>
    </button>
    {/* Center Child Profile Header */}
    <div className="flex items-center gap-2.5">
      {/* Cute Fox Avatar with Online Beacon */}
      <div className="relative w-10 h-10 rounded-full bg-gradient-to-tr from-tertiary-container via-tertiary to-amber-200 flex items-center justify-center shadow-inner text-xl select-none">
        <span>
          🦊
        </span>
        {/* Glowing Online Green Indicator */}
        <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-400 border-2 border-background rounded-full ring-2 ring-emerald-400/20 animate-pulse">
        </span>
      </div>
      <div className="flex flex-col text-left">
        <div className="flex items-center gap-1">
          <h1 className="text-headline-md font-headline-md tracking-tight text-on-surface">
            An
          </h1>
          <span className="material-symbols-outlined text-primary text-[17px]" style={{fontVariationSettings: "'FILL' 1"}}>
            verified
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-label-sm font-label-sm text-on-surface-variant">
          <span>
            9 tuổi
          </span>
          <span className="inline-block w-1 h-1 rounded-full bg-outline-variant">
          </span>
          <span className="text-emerald-400 font-semibold flex items-center gap-0.5">
            Đang online
          </span>
        </div>
      </div>
    </div>
    {/* Trailing Settings Gear Action */}
    <button aria-label="Cài đặt an toàn cho An" className="w-10 h-10 rounded-full flex items-center justify-center text-on-surface hover:bg-surface-container-high/60 active:scale-95 transition-all duration-150" type="button">
      <span className="material-symbols-outlined text-headline-md">
        settings
      </span>
    </button>
  </header>
  {/* Top Spacing Offset for Fixed Header */}
  <div className="h-16 shrink-0">
  </div>
  {/* Main Content Container with 4px/8px Rhythm */}
  <div className="px-4 pt-3 flex flex-col gap-4">
    {/* 2. Privacy & Gentle Monitoring Banner (Soft reassuring info card) */}
    <section className="bg-surface-container rounded-lg p-3.5 border border-outline-variant/30 flex items-start gap-3 shadow-sm">
      <div className="w-9 h-9 rounded-full bg-surface-container-high flex items-center justify-center shrink-0 text-primary-container">
        <span className="material-symbols-outlined text-headline-md">
          visibility
        </span>
      </div>
      <div className="flex-1">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="text-label-md font-label-md text-primary font-bold">
            Giám sát tôn trọng quyền riêng tư
          </span>
        </div>
        <p className="text-label-sm font-label-sm text-on-surface-variant leading-relaxed">
          👁 Ba mẹ chỉ xem được tin nhắn An gửi và lịch sử gọi — nội dung cuộc gọi và tin của bạn bè vẫn riêng tư.
        </p>
      </div>
    </section>
    {/* 3. Segmented Pill Tabs (Interactive State Switching) */}
    <nav aria-label="Phân loại hoạt động" className="bg-surface-container-low p-1.5 rounded-full flex items-center gap-1 border border-outline-variant/20">
      <button className="flex-1 py-2 px-4 rounded-full bg-primary-container text-on-primary-container text-label-md font-label-md font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all duration-200" id="tab-messages" type="button">
        <span className="material-symbols-outlined text-[18px]" style={{fontVariationSettings: "'FILL' 1"}}>
          chat_bubble
        </span>
        <span>
          Tin nhắn
        </span>
      </button>
      <button className="flex-1 py-2 px-4 rounded-full text-on-surface-variant hover:text-on-surface text-label-md font-label-md flex items-center justify-center gap-1.5 transition-all duration-200" id="tab-calls" type="button">
        <span className="material-symbols-outlined text-[18px]">
          call
        </span>
        <span>
          Cuộc gọi
        </span>
      </button>
    </nav>
    {/* 4. Active Section: Hoạt động tin nhắn của An */}
    <section className="flex flex-col gap-2 mt-1">
      {/* Section Header */}
      <div className="flex items-baseline justify-between px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-headline-md font-headline-md text-on-surface tracking-tight">
            Tin nhắn gần đây
          </h2>
          <span className="text-label-sm font-label-sm text-primary font-semibold px-2 py-0.5 rounded-full bg-primary-container/20">
            (3 hội thoại)
          </span>
        </div>
        <span className="text-label-sm font-label-sm text-on-surface-variant">
          Chỉ hiển thị tin do An gửi
        </span>
      </div>
      {/* Grouped Card Container for Messages */}
      <div className="bg-surface-container rounded-lg p-2 border border-outline-variant/30 divide-y divide-outline-variant/20">
        {/* Row 1: Minh (Friend) */}
        <article className="p-3 flex items-center gap-3.5 hover:bg-surface-container-high/40 rounded-DEFAULT transition-colors duration-150 cursor-pointer">
          {/* Panda Avatar */}
          <div className="relative w-12 h-12 rounded-full bg-emerald-950/60 border border-emerald-400/30 flex items-center justify-center text-2xl shrink-0">
            <span>
              🐼
            </span>
          </div>
          {/* Conversation Detail */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className="text-body-md font-label-md text-on-surface truncate font-semibold">
                Minh
              </h3>
              <span className="text-label-sm font-label-sm text-on-surface-variant shrink-0">
                14:35
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded-md bg-secondary-container/50 text-secondary text-[11px] font-label-sm font-bold shrink-0">
                Con gửi:
              </span>
              <p className="text-body-md font-body-md text-primary truncate italic">
                mau qua nhà chơi đi 🎮
              </p>
            </div>
          </div>
          {/* Trailing Action */}
          <span className="material-symbols-outlined text-outline-variant shrink-0">
            chevron_right
          </span>
        </article>
        {/* Row 2: Nhóm Lớp 4A */}
        <article className="p-3 flex items-center gap-3.5 hover:bg-surface-container-high/40 rounded-DEFAULT transition-colors duration-150 cursor-pointer">
          {/* School / Backpack Avatar */}
          <div className="relative w-12 h-12 rounded-full bg-indigo-950/60 border border-primary/30 flex items-center justify-center text-2xl shrink-0">
            <span>
              🎒
            </span>
          </div>
          {/* Conversation Detail */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-1.5 truncate">
                <h3 className="text-body-md font-label-md text-on-surface truncate font-semibold">
                  Nhóm Lớp 4A
                </h3>
                <span className="material-symbols-outlined text-[15px] text-on-surface-variant">
                  group
                </span>
              </div>
              <span className="text-label-sm font-label-sm text-on-surface-variant shrink-0">
                11:20
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded-md bg-secondary-container/50 text-secondary text-[11px] font-label-sm font-bold shrink-0">
                Con gửi:
              </span>
              <p className="text-body-md font-body-md text-primary truncate italic">
                bài tập xong rồi nè ✏️
              </p>
            </div>
          </div>
          {/* Trailing Action */}
          <span className="material-symbols-outlined text-outline-variant shrink-0">
            chevron_right
          </span>
        </article>
        {/* Row 3: Bé (Em gái) */}
        <article className="p-3 flex items-center gap-3.5 hover:bg-surface-container-high/40 rounded-DEFAULT transition-colors duration-150 cursor-pointer">
          {/* Bunny Avatar with Presence Dot */}
          <div className="relative w-12 h-12 rounded-full bg-pink-950/60 border border-pink-400/30 flex items-center justify-center text-2xl shrink-0">
            <span>
              🐰
            </span>
            <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-400 border-2 border-surface-container rounded-full">
            </span>
          </div>
          {/* Conversation Detail */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1">
              <h3 className="text-body-md font-label-md text-on-surface truncate font-semibold">
                Bé (Em gái)
              </h3>
              <span className="text-label-sm font-label-sm text-on-surface-variant shrink-0">
                Hôm qua
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="px-1.5 py-0.5 rounded-md bg-secondary-container/50 text-secondary text-[11px] font-label-sm font-bold shrink-0">
                Con gửi:
              </span>
              <p className="text-body-md font-body-md text-primary truncate italic">
                yêu em nhất ❤️
              </p>
            </div>
          </div>
          {/* Trailing Action */}
          <span className="material-symbols-outlined text-outline-variant shrink-0">
            chevron_right
          </span>
        </article>
      </div>
    </section>
    {/* 5. Call History Section: Lịch sử cuộc gọi gần đây */}
    <section className="flex flex-col gap-2 mt-2">
      {/* Section Header */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <span className="material-symbols-outlined text-primary text-headline-md">
            call
          </span>
          <h2 className="text-headline-md font-headline-md text-on-surface tracking-tight">
            Cuộc gọi gần đây
          </h2>
        </div>
        <button className="text-label-md font-label-md text-primary-fixed-dim hover:text-primary flex items-center gap-0.5 active:scale-95 transition-all" type="button">
          <span>
            Xem tất cả
          </span>
          <span className="material-symbols-outlined text-[16px]">
            arrow_forward
          </span>
        </button>
      </div>
      {/* Grouped Card Container for Call History */}
      <div className="bg-surface-container rounded-lg p-3.5 border border-outline-variant/30 space-y-3.5">
        {/* Row 1: Minh (Outgoing Video) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-emerald-950/60 border border-emerald-400/20 flex items-center justify-center text-xl shrink-0">
              <span>
                🐼
              </span>
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <h4 className="text-body-md font-label-md text-on-surface font-semibold truncate">
                  Minh
                </h4>
                <span className="text-label-sm font-label-sm text-primary flex items-center gap-0.5 font-medium">
                  <span className="material-symbols-outlined text-[14px]">
                    videocam
                  </span>
                  <span>
                    Cuộc gọi video đi
                  </span>
                </span>
              </div>
              <p className="text-label-sm font-label-sm text-on-surface-variant truncate">
                12 phút 41 giây · Hôm qua lúc 17:15
              </p>
            </div>
          </div>
          <div className="w-8 h-8 rounded-full bg-surface-container-high flex items-center justify-center text-primary shrink-0">
            <span className="material-symbols-outlined text-[18px]">
              videocam
            </span>
          </div>
        </div>
        {/* Divider */}
        <div className="h-px bg-outline-variant/20 w-full">
        </div>
        {/* Row 2: Bé (Incoming Voice) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-pink-950/60 border border-pink-400/20 flex items-center justify-center text-xl shrink-0">
              <span>
                🐰
              </span>
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <h4 className="text-body-md font-label-md text-on-surface font-semibold truncate">
                  Bé (Em gái)
                </h4>
                <span className="text-label-sm font-label-sm text-emerald-400 flex items-center gap-0.5 font-medium">
                  <span className="material-symbols-outlined text-[14px]">
                    call_received
                  </span>
                  <span>
                    Cuộc gọi thoại đến
                  </span>
                </span>
              </div>
              <p className="text-label-sm font-label-sm text-on-surface-variant truncate">
                5 phút 32 giây · Thứ Hai lúc 19:00
              </p>
            </div>
          </div>
          <div className="w-8 h-8 rounded-full bg-surface-container-high flex items-center justify-center text-emerald-400 shrink-0">
            <span className="material-symbols-outlined text-[18px]">
              call
            </span>
          </div>
        </div>
        {/* Divider */}
        <div className="h-px bg-outline-variant/20 w-full">
        </div>
        {/* Row 3: Minh (Missed Call) */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-full bg-emerald-950/60 border border-emerald-400/20 flex items-center justify-center text-xl shrink-0">
              <span>
                🐼
              </span>
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <h4 className="text-body-md font-label-md text-on-surface font-semibold truncate">
                  Minh
                </h4>
                <span className="text-label-sm font-label-sm text-rose-400 flex items-center gap-0.5 font-medium">
                  <span className="material-symbols-outlined text-[14px]">
                    phone_missed
                  </span>
                  <span>
                    Cuộc gọi nhỡ
                  </span>
                </span>
              </div>
              <p className="text-label-sm font-label-sm text-on-surface-variant truncate">
                Hôm kia lúc 10:20
              </p>
            </div>
          </div>
          <div className="w-8 h-8 rounded-full bg-surface-container-high flex items-center justify-center text-rose-400 shrink-0">
            <span className="material-symbols-outlined text-[18px]">
              call_missed
            </span>
          </div>
        </div>
      </div>
    </section>
    {/* 6. Bottom Quick Controls / Protection Actions */}
    <section className="mt-2 flex flex-col gap-2.5">
      <div className="grid grid-cols-2 gap-2.5">
        {/* Quick Control 1: Time Limit */}
        <div className="bg-surface-container rounded-lg p-3 border border-outline-variant/30 flex flex-col justify-between gap-2 hover:border-primary/40 transition-colors cursor-pointer">
          <div className="flex items-center justify-between">
            <span className="text-xl">
              ⏳
            </span>
            <span className="text-label-sm font-label-sm text-emerald-400 font-bold bg-emerald-950/60 border border-emerald-500/20 px-2 py-0.5 rounded-full">
              An toàn
            </span>
          </div>
          <div>
            <span className="text-label-sm font-label-sm text-on-surface-variant block">
              Thời gian dùng
            </span>
            <p className="text-label-md font-label-md text-on-surface font-bold">
              1h30m / ngày
            </p>
          </div>
        </div>
        {/* Quick Control 2: Bedtime Mode */}
        <div className="bg-surface-container rounded-lg p-3 border border-outline-variant/30 flex flex-col justify-between gap-2 hover:border-primary/40 transition-colors cursor-pointer">
          <div className="flex items-center justify-between">
            <span className="text-xl">
              🌙
            </span>
            <span className="text-label-sm font-label-sm text-primary font-bold bg-secondary-container/60 px-2 py-0.5 rounded-full">
              Đang bật
            </span>
          </div>
          <div>
            <span className="text-label-sm font-label-sm text-on-surface-variant block">
              Chế độ giờ ngủ
            </span>
            <p className="text-label-md font-label-md text-on-surface font-bold">
              Từ 21:00 tối
            </p>
          </div>
        </div>
      </div>
      {/* Trust & Reassurance Footer Note */}
      <footer className="mt-3 text-center px-4 py-3 bg-surface-container-lowest/60 rounded-DEFAULT border border-outline-variant/10">
        <p className="text-label-sm font-label-sm text-on-surface-variant flex items-center justify-center gap-1.5">
          <span>
            PrivateChat Family Edition
          </span>
          <span>
            ·
          </span>
          <span>
            Bảo vệ quyền riêng tư &amp; an toàn cho con 🛡️
          </span>
        </p>
      </footer>
    </section>
  </div>
</main>
{/* Interactive Micro-Interactions Script */}
    </>
  );
}
