// Auto-converted from Stitch export (chats-list.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function ChatsListScreen() {
  return (
    <>
<div className="w-full max-w-md min-h-screen flex flex-col relative bg-[#14121C] border-x border-white/5 shadow-2xl">
  {/* Top App Bar / Header */}
  <header className="sticky top-0 z-40 bg-[#14121C]/90 backdrop-blur-xl border-b border-white/5">
    <div className="flex justify-between items-center w-full px-4 h-16 max-w-md mx-auto">
      {/* User Avatar & Status Profile trigger */}
      <div className="flex items-center gap-3">
        <div className="relative active:scale-95 transition-transform duration-150 cursor-pointer" title="Cài đặt cá nhân">
          <div className="w-11 h-11 rounded-full bg-gradient-to-tr from-sky-400/30 to-indigo-400/30 border-2 border-sky-400/40 p-0.5 flex items-center justify-center text-2xl shadow-inner shadow-sky-500/20">
            <span>
              🐻
            </span>
          </div>
          <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-400 border-[2.5px] border-[#14121C] rounded-full">
          </span>
        </div>
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5">
            <span className="font-black text-xl text-[#F3F0FA] tracking-tight">
              PrivateChat
            </span>
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-400/15 text-sky-300">
              <span className="material-symbols-outlined text-xs" data-icon="verified_user" style={{fontSize: "13px"}}>
                verified_user
              </span>
            </span>
          </div>
          <span className="text-[11px] text-sky-300/80 flex items-center gap-1 font-semibold tracking-tight">
            🔒 Mã hoá an toàn gia đình
          </span>
        </div>
      </div>
      {/* Trailing Action button */}
      <div className="flex items-center gap-2">
        <button aria-label="Tìm kiếm nhanh" className="w-10 h-10 rounded-full flex items-center justify-center text-sky-300 hover:text-sky-200 active:scale-95 transition-all bg-[#1E1B29] border border-white/10 hover:border-sky-400/30 shadow-sm">
          <span className="material-symbols-outlined text-xl" data-icon="search">
            search
          </span>
        </button>
        <button aria-label="Cài đặt" className="w-10 h-10 rounded-full flex items-center justify-center text-[#9D98AF] hover:text-[#F3F0FA] active:scale-95 transition-all bg-[#1E1B29] border border-white/10 shadow-sm">
          <span className="material-symbols-outlined text-xl" data-icon="tune">
            tune
          </span>
        </button>
      </div>
    </div>
    {/* Integrated Pill Search Bar */}
    <div className="px-4 pb-3 pt-1">
      <div className="relative flex items-center">
        <span className="absolute left-3.5 text-[#9D98AF] material-symbols-outlined text-lg pointer-events-none" data-icon="search">
          search
        </span>
        <input className="w-full h-11 bg-[#1E1B29] text-[#F3F0FA] placeholder:text-[#9D98AF]/70 text-sm pl-10 pr-4 rounded-full border border-white/5 focus:border-sky-400/50 focus:ring-2 focus:ring-sky-400/20 transition-all font-semibold outline-none" placeholder="Tìm kiếm bạn bè, gia đình, tin nhắn..." type="text" />
      </div>
    </div>
    {/* Quick Filter Chips Rail */}
    <div className="flex items-center gap-2 px-4 pb-3 overflow-x-auto no-scrollbar">
      <button className="px-4 py-1.5 rounded-full text-xs font-bold bg-sky-400 text-slate-900 transition-all active:scale-95 shrink-0 shadow-md shadow-sky-400/25">
        Tất cả
      </button>
      <button className="px-4 py-1.5 rounded-full text-xs font-bold bg-[#1E1B29] hover:bg-[#272336] text-[#9D98AF] hover:text-[#F3F0FA] transition-all border border-white/5 active:scale-95 shrink-0 flex items-center gap-1.5">
        <span>
          Chưa đọc
        </span>
        <span className="w-4 h-4 rounded-full bg-rose-500/25 text-rose-300 text-[10px] flex items-center justify-center font-extrabold">
          7
        </span>
      </button>
      <button className="px-4 py-1.5 rounded-full text-xs font-bold bg-[#1E1B29] hover:bg-[#272336] text-[#9D98AF] hover:text-[#F3F0FA] transition-all border border-white/5 active:scale-95 shrink-0 flex items-center gap-1">
        <span>
          🏡 Gia đình
        </span>
      </button>
      <button className="px-4 py-1.5 rounded-full text-xs font-bold bg-[#1E1B29] hover:bg-[#272336] text-[#9D98AF] hover:text-[#F3F0FA] transition-all border border-white/5 active:scale-95 shrink-0 flex items-center gap-1">
        <span>
          ✨ Bạn bè
        </span>
      </button>
    </div>
  </header>
  {/* Main Chat List Area */}
  <main className="flex-1 overflow-y-auto px-3 pt-2 pb-28 space-y-2">
    {/* Conversation Row 1: Anh (Fox avatar + Sunset Peach accent) */}
    <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-[#1E1B29]/70 hover:bg-[#272336] border border-white/[0.04] hover:border-amber-400/20 active:scale-[0.99] transition-all cursor-pointer group shadow-sm">
      <div className="relative shrink-0">
        <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-amber-400/30 to-rose-400/30 border border-amber-400/30 flex items-center justify-center text-3xl group-hover:scale-105 transition-transform duration-300 shadow-inner">
          <span>
            🦊
          </span>
        </div>
        <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 bg-emerald-400 border-[2.5px] border-[#1E1B29] rounded-full shadow-sm">
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-baseline mb-0.5">
          <h3 className="font-extrabold text-[16px] text-[#F3F0FA] group-hover:text-amber-200 transition-colors truncate tracking-tight">
            Anh
          </h3>
          <span className="text-xs text-amber-300 font-bold">
            14:32
          </span>
        </div>
        <div className="flex justify-between items-center">
          <p className="text-[13px] text-[#9D98AF] group-hover:text-[#c4bed8] truncate pr-2 font-medium">
            Nhớ check file báo cáo tài liệu mật nhé...
          </p>
          <span className="shrink-0 min-w-[22px] h-[22px] px-1.5 rounded-full bg-amber-400 text-amber-950 font-black text-xs flex items-center justify-center shadow-md shadow-amber-400/25">
            2
          </span>
        </div>
      </div>
    </div>
    {/* Conversation Row 2: Team Nhà (Panda avatar + Mint / Emerald accent) */}
    <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-[#1E1B29]/70 hover:bg-[#272336] border border-white/[0.04] hover:border-emerald-400/20 active:scale-[0.99] transition-all cursor-pointer group shadow-sm">
      <div className="relative shrink-0">
        <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-emerald-400/30 to-teal-400/30 border border-emerald-400/30 flex items-center justify-center text-3xl group-hover:scale-105 transition-transform duration-300 shadow-inner">
          <span>
            🐼
          </span>
        </div>
        <div className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#272336] border border-emerald-400/40 flex items-center justify-center">
          <span className="material-symbols-outlined text-[11px] text-emerald-300" data-icon="group">
            group
          </span>
        </div>
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-baseline mb-0.5">
          <div className="flex items-center gap-1.5 truncate">
            <h3 className="font-extrabold text-[16px] text-[#F3F0FA] group-hover:text-emerald-200 transition-colors truncate tracking-tight">
              Team Nhà
            </h3>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-400/15 text-emerald-300 font-bold">
              Gia đình
            </span>
          </div>
          <span className="text-xs text-[#9D98AF] font-semibold">
            09:15
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[13px] text-emerald-300 font-bold">
          <span>
            Minh đang gõ
          </span>
          <div className="flex items-center gap-1 pt-0.5">
            <span className="typing-dot w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block">
            </span>
            <span className="typing-dot w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block">
            </span>
            <span className="typing-dot w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block">
            </span>
          </div>
        </div>
      </div>
    </div>
    {/* Conversation Row 3: Bảo Vy (Bunny avatar + Lavender Purple accent) */}
    <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-[#1E1B29]/70 hover:bg-[#272336] border border-white/[0.04] hover:border-purple-400/20 active:scale-[0.99] transition-all cursor-pointer group shadow-sm">
      <div className="relative shrink-0">
        <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-purple-400/30 to-pink-400/30 border border-purple-400/30 flex items-center justify-center text-3xl group-hover:scale-105 transition-transform duration-300 shadow-inner">
          <span>
            🐰
          </span>
        </div>
        <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 bg-emerald-400 border-[2.5px] border-[#1E1B29] rounded-full shadow-sm">
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-baseline mb-0.5">
          <h3 className="font-extrabold text-[16px] text-[#F3F0FA] group-hover:text-purple-200 transition-colors truncate tracking-tight">
            Bảo Vy (Design)
          </h3>
          <span className="text-xs text-[#9D98AF] font-semibold">
            Hôm qua
          </span>
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[13px] text-[#9D98AF] group-hover:text-[#c4bed8] truncate">
            <span className="material-symbols-outlined text-[16px] text-purple-300" data-icon="image">
              image
            </span>
            <span>
              Đã gửi 1 ảnh mã hoá 🔒
            </span>
          </div>
          {/* Read Double Check receipt in sky blue */}
          <span className="material-symbols-outlined text-[17px] text-sky-400 shrink-0 ml-1" data-icon="done_all">
            done_all
          </span>
        </div>
      </div>
    </div>
    {/* Conversation Row 4: Dự án Phoenix (Frog avatar + Lime Cyan accent) */}
    <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-[#1E1B29]/70 hover:bg-[#272336] border border-white/[0.04] hover:border-teal-400/20 active:scale-[0.99] transition-all cursor-pointer group shadow-sm">
      <div className="relative shrink-0">
        <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-lime-400/30 to-emerald-400/30 border border-teal-400/30 flex items-center justify-center text-3xl group-hover:scale-105 transition-transform duration-300 shadow-inner">
          <span>
            🐸
          </span>
        </div>
        <span className="absolute bottom-0.5 right-0.5 w-4 h-4 bg-[#272336] border border-teal-400/40 text-[10px] text-teal-300 rounded-full flex items-center justify-center shadow-sm">
          <span className="material-symbols-outlined text-[11px]" data-icon="timer">
            timer
          </span>
        </span>
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-baseline mb-0.5">
          <div className="flex items-center gap-1.5 truncate">
            <h3 className="font-extrabold text-[16px] text-[#F3F0FA] group-hover:text-teal-200 transition-colors truncate tracking-tight">
              Dự án Phoenix
            </h3>
            <span className="material-symbols-outlined text-[14px] text-teal-300" data-icon="lock" style={{fontVariationSettings: "'FILL' 1"}}>
              lock
            </span>
          </div>
          <span className="text-xs text-teal-300 font-bold">
            Thứ Hai
          </span>
        </div>
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-1.5 text-[13px] text-[#9D98AF] group-hover:text-[#c4bed8] truncate pr-2 font-medium">
            <span className="material-symbols-outlined text-xs text-teal-300" data-icon="hourglass_top">
              hourglass_top
            </span>
            <span className="truncate">
              Tin nhắn tự huỷ trong 24h
            </span>
          </div>
          <span className="shrink-0 min-w-[22px] h-[22px] px-1.5 rounded-full bg-teal-300 text-teal-950 font-black text-xs flex items-center justify-center shadow-md shadow-teal-400/25">
            5
          </span>
        </div>
      </div>
    </div>
    {/* Conversation Row 5: Mẹ yêu (Kitty avatar + Pink Rose accent) */}
    <div className="flex items-center gap-3.5 p-3 rounded-2xl bg-[#1E1B29]/70 hover:bg-[#272336] border border-white/[0.04] hover:border-pink-400/20 active:scale-[0.99] transition-all cursor-pointer group shadow-sm">
      <div className="relative shrink-0">
        <div className="w-14 h-14 rounded-full bg-gradient-to-tr from-pink-400/30 to-rose-400/30 border border-pink-400/30 flex items-center justify-center text-3xl group-hover:scale-105 transition-transform duration-300 shadow-inner">
          <span>
            🐱
          </span>
        </div>
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-baseline mb-0.5">
          <div className="flex items-center gap-1.5 truncate">
            <h3 className="font-extrabold text-[16px] text-[#F3F0FA] group-hover:text-pink-200 transition-colors truncate tracking-tight">
              Mẹ yêu
            </h3>
            <span className="text-[12px]">
              ❤️
            </span>
          </div>
          <span className="text-xs text-[#9D98AF] font-semibold">
            24/10
          </span>
        </div>
        <div className="flex items-center justify-between">
          <p className="text-[13px] text-[#9D98AF] group-hover:text-[#c4bed8] truncate pr-2 font-medium">
            Tối về ăn cơm không con?
          </p>
          <span className="material-symbols-outlined text-[17px] text-[#9D98AF]/70 shrink-0" data-icon="done">
            done
          </span>
        </div>
      </div>
    </div>
    {/* Subdued Security Status Reassurance Card */}
    <div className="pt-6 pb-4 px-4 flex flex-col items-center justify-center text-center">
      <div className="w-11 h-11 rounded-full bg-[#1E1B29] border border-sky-400/20 flex items-center justify-center mb-2.5 text-sky-300 shadow-inner shadow-sky-500/10">
        <span className="material-symbols-outlined text-xl" data-icon="shield_with_heart" style={{fontVariationSettings: "'FILL' 1"}}>
          shield
        </span>
      </div>
      <p className="text-xs font-bold text-[#F3F0FA] tracking-tight">
        Bảo mật mã hoá đầu-cuối an toàn cho cả gia đình
      </p>
      <p className="text-[11px] text-[#9D98AF] mt-1 max-w-xs font-medium leading-relaxed">
        Các tin nhắn, hình ảnh và ghi chú thoại hoàn toàn riêng tư giữa các thành viên.
      </p>
    </div>
  </main>
  {/* Floating Action Button (FAB) for composing new encrypted chat */}
  <div className="fixed bottom-6 right-5 md:right-[calc(50%-224px+20px)] z-40">
    <button aria-label="Soạn tin nhắn mới" className="w-14 h-14 rounded-full bg-sky-400 hover:bg-sky-300 text-slate-900 flex items-center justify-center shadow-lg shadow-sky-500/30 active:scale-90 transition-all duration-200 focus:outline-none ring-4 ring-[#14121C]">
      <span className="material-symbols-outlined text-2xl" data-icon="edit" style={{fontVariationSettings: "'FILL' 1"}}>
        edit
      </span>
    </button>
  </div>
</div>
    </>
  );
}
