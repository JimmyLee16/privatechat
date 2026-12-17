// Auto-converted from Stitch export (family-monitor-chat.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function FamilyMonitorChatScreen() {
  return (
    <>
<main className="w-full max-w-md min-h-screen bg-surface flex flex-col relative shadow-2xl overflow-hidden">
  {/* 1. STICKY TOP APP BAR (Shared Anchor Translation with Parental Mode Context) */}
  <header className="fixed top-0 left-0 w-full max-w-md z-50 flex items-center justify-between px-4 py-2.5 bg-surface/90 backdrop-blur-md border-b border-outline-variant/30">
    <div className="flex items-center space-x-3">
      {/* Leading Action: Back Button */}
      <button aria-label="Quay lại" className="w-10 h-10 flex items-center justify-center text-secondary rounded-full hover:bg-surface-container active:scale-95 transition-all" type="button">
        <span className="material-symbols-outlined text-[24px]">
          arrow_back
        </span>
      </button>
      {/* Child & Peer Badges & Identity */}
      <div className="flex items-center space-x-2.5">
        {/* Combined Child/Peer Avatar Stack */}
        <div className="relative flex items-center">
          {/* Child Avatar Badge (An - Fox) */}
          <div className="w-10 h-10 rounded-full bg-tertiary-fixed flex items-center justify-center text-xl shadow-sm z-10 border-2 border-surface">
            <span>
              🦊
            </span>
          </div>
          {/* Peer Avatar (Minh - Panda, slightly tucked) */}
          <div className="w-8 h-8 rounded-full bg-surface-container-high flex items-center justify-center text-base -ml-3 z-0 border-2 border-surface opacity-90">
            <span>
              🐼
            </span>
          </div>
          {/* Online status green pulse on child */}
          <span className="absolute bottom-0 right-3.5 z-20 w-3 h-3 bg-emerald-400 border-2 border-surface rounded-full">
          </span>
        </div>
        {/* Channel Title & Subtitle */}
        <div className="flex flex-col text-left">
          <div className="flex items-center space-x-1.5">
            <h1 className="font-nunito font-extrabold text-[17px] text-on-surface tracking-tight leading-tight">
              An ↔ Minh
            </h1>
            <span className="px-1.5 py-0.2 bg-primary-container/20 text-primary-fixed-dim text-[10px] font-bold rounded-full border border-primary-container/30">
              Gia đình
            </span>
          </div>
          <div className="flex items-center space-x-1 text-on-surface-variant font-label-sm text-label-sm">
            <span className="text-xs">
              👁
            </span>
            <span className="font-medium text-[11px] text-on-surface-variant/90 tracking-wide">
              Chế độ xem của ba mẹ
            </span>
          </div>
        </div>
      </div>
    </div>
    {/* Trailing Action: Info Button */}
    <div className="flex items-center">
      <button aria-label="Thông tin bảo vệ trẻ em" className="w-10 h-10 flex items-center justify-center text-secondary rounded-full hover:bg-surface-container active:scale-95 transition-all" type="button">
        <span className="material-symbols-outlined text-[22px]">
          info
        </span>
      </button>
    </div>
  </header>
  {/* CONTENT WRAPPER WITH TOP PADDING FOR STICKY BARS */}
  <div className="flex-1 flex flex-col pt-16 pb-28 px-4 w-full">
    {/* 2. INFORMATION BANNER / PILL (Transparency & Privacy Guarantee) */}
    <section className="mt-2.5 mb-4">
      <div className="w-full bg-surface-container/95 border border-outline-variant/40 rounded-2xl p-3 shadow-sm backdrop-blur-sm flex items-start space-x-2.5">
        <div className="w-7 h-7 rounded-full bg-surface-container-high flex items-center justify-center shrink-0 mt-0.5 text-primary-fixed">
          <span className="material-symbols-outlined text-[16px]">
            lock
          </span>
        </div>
        <div className="flex-1">
          <p className="font-nunito text-[12.5px] leading-relaxed text-on-surface-variant font-medium">
            Chỉ đọc được tin nhắn của
            <strong className="text-primary-container font-semibold">
              An
            </strong>
            — tin nhắn đối ứng của
            <strong className="text-secondary font-semibold">
              Minh
            </strong>
            vẫn được mã hóa riêng tư.
          </p>
        </div>
      </div>
    </section>
    {/* 3. CHAT CONVERSATION STREAM */}
    <section className="flex-1 flex flex-col space-y-3.5">
      {/* Date Badge Centered */}
      <div className="flex justify-center my-2">
        <div className="px-3.5 py-1 bg-surface-container-low/90 border border-outline-variant/30 rounded-full shadow-inner">
          <span className="font-label-sm text-label-sm text-on-surface-variant/80 font-semibold tracking-wider">
            Hôm nay
          </span>
        </div>
      </div>
      {/* PEER MESSAGE 1: LOCKED PLACEHOLDER (Left Side) */}
      <div className="flex items-end space-x-2 justify-start max-w-[85%] group">
        {/* Peer Avatar */}
        <div className="w-7 h-7 rounded-full bg-surface-container-high border border-outline-variant/30 flex items-center justify-center text-sm shrink-0 mb-1" title="Minh">
          <span>
            🐼
          </span>
        </div>
        <div className="flex flex-col items-start">
          <div className="bg-surface-container/90 border border-dashed border-outline-variant/60 rounded-2xl rounded-bl-sm px-4 py-2.5 shadow-sm flex items-center space-x-2 backdrop-blur-sm">
            <span className="text-sm">
              🔒
            </span>
            <span className="italic font-nunito text-[13.5px] text-on-surface-variant/75 font-normal tracking-wide">
              Tin nhắn riêng tư
            </span>
          </div>
          <span className="font-label-sm text-[10.5px] text-on-surface-variant/60 mt-1 ml-1.5">
            14:30
          </span>
        </div>
      </div>
      {/* CHILD'S MESSAGE 1: READABLE BY PARENT (Right Side) */}
      <div className="flex flex-col items-end self-end max-w-[82%]">
        <div className="bg-primary-container text-on-primary-fixed font-nunito font-semibold rounded-2xl rounded-tr-sm px-4 py-3 shadow-md border border-primary/40 text-[14.5px] leading-relaxed">
          mau qua nhà chơi đi 🎮
        </div>
        <div className="flex items-center space-x-1 mt-1 mr-1">
          <span className="font-label-sm text-[10.5px] text-on-surface-variant/70">
            14:32
          </span>
          {/* Double checkmark in sky accent */}
          <span className="material-symbols-outlined text-[15px] text-primary-container" style={{fontVariationSettings: "'FILL' 1"}}>
            done_all
          </span>
        </div>
      </div>
      {/* PEER MESSAGE 2: LOCKED PLACEHOLDER (Left Side) */}
      <div className="flex items-end space-x-2 justify-start max-w-[85%]">
        {/* Peer Avatar */}
        <div className="w-7 h-7 rounded-full bg-surface-container-high border border-outline-variant/30 flex items-center justify-center text-sm shrink-0 mb-1" title="Minh">
          <span>
            🐼
          </span>
        </div>
        <div className="flex flex-col items-start">
          <div className="bg-surface-container/90 border border-dashed border-outline-variant/60 rounded-2xl rounded-bl-sm px-4 py-2.5 shadow-sm flex items-center space-x-2 backdrop-blur-sm">
            <span className="text-sm">
              🔒
            </span>
            <span className="italic font-nunito text-[13.5px] text-on-surface-variant/75 font-normal tracking-wide">
              Tin nhắn riêng tư
            </span>
          </div>
          <span className="font-label-sm text-[10.5px] text-on-surface-variant/60 mt-1 ml-1.5">
            14:33
          </span>
        </div>
      </div>
      {/* CHILD'S MESSAGE 2: READABLE (Right Side - Consecutive Sequence 1) */}
      <div className="flex flex-col items-end self-end max-w-[82%] mt-1">
        <div className="bg-primary-container text-on-primary-fixed font-nunito font-semibold rounded-2xl rounded-tr-sm px-4 py-3 shadow-md border border-primary/40 text-[14.5px] leading-relaxed">
          mình mới lên level 20! 🏆
        </div>
        <div className="flex items-center space-x-1 mt-1 mr-1">
          <span className="font-label-sm text-[10.5px] text-on-surface-variant/70">
            14:35
          </span>
          <span className="material-symbols-outlined text-[15px] text-primary-container" style={{fontVariationSettings: "'FILL' 1"}}>
            done_all
          </span>
        </div>
      </div>
      {/* CHILD'S MESSAGE 3: READABLE (Right Side - Consecutive Sequence 2, tight 4px gap) */}
      <div className="flex flex-col items-end self-end max-w-[82%] !mt-1">
        <div className="bg-primary-container text-on-primary-fixed font-nunito font-semibold rounded-2xl rounded-tr-sm px-4 py-2.5 shadow-md border border-primary/40 text-[14.5px] leading-relaxed">
          alooo
        </div>
        <div className="flex items-center space-x-1 mt-1 mr-1">
          <span className="font-label-sm text-[10.5px] text-on-surface-variant/70">
            14:36
          </span>
          <span className="material-symbols-outlined text-[15px] text-primary-container" style={{fontVariationSettings: "'FILL' 1"}}>
            done_all
          </span>
        </div>
      </div>
      {/* System Guard Note (End of stream reassurance) */}
      <div className="flex justify-center pt-3 pb-1">
        <div className="flex items-center space-x-1.5 text-on-surface-variant/50 text-[11px] font-nunito">
          <span className="material-symbols-outlined text-[13px]">
            verified_user
          </span>
          <span>
            Mã hóa đầu cuối E2EE cho gia đình
          </span>
        </div>
      </div>
    </section>
  </div>
  {/* 4. BOTTOM PROTECTIVE AREA (Strictly NO chat composer or input field) */}
  <footer className="fixed bottom-0 left-0 w-full max-w-md z-40 px-4 pt-3 pb-6 bg-surface/95 backdrop-blur-lg border-t border-outline-variant/30 flex flex-col items-center justify-center">
    {/* Primary Protective Mode Capsule */}
    <div className="w-full bg-surface-container py-2.5 px-4 rounded-full border border-outline-variant/50 flex items-center justify-center space-x-2 shadow-inner">
      <span className="text-sm">
        👁
      </span>
      <span className="font-nunito font-bold text-[13.5px] text-on-surface tracking-tight">
        Chế độ xem — ba mẹ không thể nhắn tin
      </span>
    </div>
    {/* Subtext reassuring privacy & protection */}
    <div className="flex items-center space-x-1.5 mt-2 text-on-surface-variant font-nunito text-[11.5px] font-medium opacity-85">
      <span>
        Bảo vệ quyền riêng tư &amp; an toàn cho con
      </span>
      <span className="text-[13px]">
        🛡️
      </span>
    </div>
    {/* Native Mobile Home Indicator Spacing */}
    <div className="w-32 h-1 bg-outline-variant/40 rounded-full mt-3">
    </div>
  </footer>
</main>
    </>
  );
}
