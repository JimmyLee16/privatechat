// Auto-converted from Stitch export (chat-view.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function ChatViewScreen() {
  return (
    <>
<div className="w-full max-w-md mx-auto min-h-screen flex flex-col bg-zinc-950 relative shadow-2xl border-x border-zinc-900/50" style={{backgroundColor: "#14121C", borderColor: "rgba(255, 255, 255, 0.06)"}}>
  <div className="w-full flex items-center justify-between px-6 pt-3 pb-1 text-xs font-bold text-zinc-300 select-none z-50">
    <span className="text-[14px] font-extrabold tracking-tight text-white">
      14:34
    </span>
    <div className="flex items-center gap-2">
      <span className="material-symbols-outlined text-[17px]">
        signal_cellular_alt
      </span>
      <span className="material-symbols-outlined text-[17px]">
        wifi
      </span>
      <span className="material-symbols-outlined text-[19px] rotate-90">
        battery_full
      </span>
    </div>
  </div>
  {/* 1. Header / Top Navigation Bar (Shared Component Source of Truth & Spec) */}
  <header className="fixed top-0 left-0 w-full z-50 flex items-center justify-between px-3 py-2.5 bg-zinc-950/90 backdrop-blur-md border-b border-zinc-900 max-w-md mx-auto right-0" style={{background: "rgba(20, 18, 28, 0.92)", borderBottom: "1px solid rgba(255, 255, 255, 0.07)", top: "32px"}}>
    <div className="flex items-center gap-2.5">
      <button aria-label="Quay lại" className="w-9 h-9 flex items-center justify-center text-zinc-300 hover:text-white rounded-full active:scale-95 transition-all" style={{backgroundColor: "#1E1B29"}} type="button">
        <span className="material-symbols-outlined text-[22px]">
          arrow_back
        </span>
      </button>
      <div className="relative flex-shrink-0 cursor-pointer">
        <div className="w-10 h-10 rounded-full flex items-center justify-center text-xl shadow-md border-2 border-[#2b273b] select-none" style={{background: "linear-gradient(135deg, #ffedd5 0%, #fed7aa 50%, #fb923c 100%)"}}>
          🦊
        </div>
        <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-400 border-2 border-[#14121C] rounded-full" title="Đang hoạt động">
        </span>
      </div>
      <div className="flex flex-col ml-0.5 leading-tight cursor-pointer">
        <div className="flex items-center gap-1.5">
          <h1 className="text-[17px] font-extrabold text-white tracking-tight">
            Anh
          </h1>
          <span className="material-symbols-outlined text-sky-400 text-[16px]" style={{fontVariationSettings: "'FILL' 1"}} title="Tài khoản xác thực">
            verified
          </span>
        </div>
        <span className="text-[12px] text-emerald-400 font-semibold flex items-center gap-1 mt-0.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse">
          </span>
          đang hoạt động
        </span>
      </div>
    </div>
    <div className="flex items-center gap-1.5">
      <button aria-label="Gọi thoại" className="w-9 h-9 flex items-center justify-center text-zinc-200 hover:text-white rounded-full active:scale-95 transition-all border border-white/5" style={{backgroundColor: "#1E1B29"}} type="button">
        <span className="material-symbols-outlined text-[20px] text-sky-300">
          call
        </span>
      </button>
      <button aria-label="Gọi video" className="w-9 h-9 flex items-center justify-center text-zinc-200 hover:text-white rounded-full active:scale-95 transition-all border border-white/5" style={{backgroundColor: "#1E1B29"}} type="button">
        <span className="material-symbols-outlined text-[20px] text-sky-300">
          videocam
        </span>
      </button>
    </div>
  </header>
  {/* Content / Chat Stream Area */}
  <main className="flex-1 overflow-y-auto px-4 pt-20 pb-24 space-y-4 flex flex-col justify-start" style={{paddingTop: "86px", paddingBottom: "96px"}}>
    {/* Security E2E Badge */}
    <div className="flex justify-center mt-3 mb-1">
      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border shadow-sm backdrop-blur-sm" style={{backgroundColor: "#1E1B29", borderColor: "rgba(255, 255, 255, 0.08)"}}>
        <span className="material-symbols-outlined text-amber-300 text-[14px]" style={{fontVariationSettings: "'FILL' 1"}}>
          lock
        </span>
        <span className="text-[11px] font-bold text-zinc-300 tracking-wide">
          Tin nhắn được mã hoá đầu-cuối
        </span>
      </div>
    </div>
    {/* Parental Child Monitoring Banner (Gentle Lavender tint) */}
    <div className="flex justify-center mb-2 px-1">
      <div className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2 rounded-2xl border shadow-sm" style={{background: "rgba(88, 28, 135, 0.18)", borderColor: "rgba(168, 85, 247, 0.25)"}}>
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-purple-300 text-[18px]">
            visibility
          </span>
          <span className="text-[12px] font-semibold text-purple-200 leading-snug">
            Phụ huynh có thể đọc tin nhắn của con
          </span>
        </div>
        <span className="material-symbols-outlined text-purple-300/80 text-[16px] cursor-pointer hover:text-purple-100" title="Tìm hiểu thêm về an toàn gia đình">
          info
        </span>
      </div>
    </div>
    {/* Date Divider */}
    <div className="flex items-center justify-center my-2">
      <div className="text-zinc-400 text-[12px] font-bold px-3 py-0.5 rounded-full border shadow-inner" style={{backgroundColor: "#1E1B29", borderColor: "rgba(255, 255, 255, 0.06)"}}>
        Hôm nay
      </div>
    </div>
    {/* Incoming Message 1 (Anh) */}
    <div className="flex flex-col items-start max-w-[85%] group">
      <div className="px-4 py-3 text-[15px] shadow-sm leading-relaxed font-medium text-zinc-100 border" style={{backgroundColor: "#1E1B29", borderColor: "rgba(255, 255, 255, 0.08)", borderRadius: "22px 22px 22px 6px"}}>
        Chào bạn! Hồ sơ bảo mật đã được đồng bộ an toàn qua PrivateChat.
      </div>
      <span className="text-[11px] text-zinc-400 mt-1 ml-1.5 font-bold select-none">
        14:28
      </span>
    </div>
    {/* Incoming Message 2 (Alo alo) */}
    <div className="flex flex-col items-start max-w-[80%] group">
      <div className="px-4 py-2.5 text-[15px] shadow-sm leading-relaxed font-medium text-zinc-100 border" style={{backgroundColor: "#1E1B29", borderColor: "rgba(255, 255, 255, 0.08)", borderRadius: "22px 22px 22px 6px"}}>
        Alo alo
      </div>
      <span className="text-[11px] text-zinc-400 mt-1 ml-1.5 font-bold select-none">
        14:30
      </span>
    </div>
    {/* Incoming Jumbo Emoji from Anh */}
    <div className="flex flex-col items-start pl-1 my-0.5 group">
      <div className="text-5xl select-none transform hover:scale-110 transition-transform cursor-pointer filter drop-shadow-md py-1">
        🥰
      </div>
      <span className="text-[11px] text-zinc-400 mt-0.5 ml-1.5 font-bold select-none">
        14:31
      </span>
    </div>
    {/* Outgoing Message (Nghe nè with heart badge) */}
    <div className="flex flex-col items-end self-end max-w-[80%] group">
      <div className="relative">
        <div className="text-white px-4 py-2.5 text-[15px] shadow-md leading-relaxed select-text font-bold" style={{background: "linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)", borderRadius: "22px 22px 6px 22px"}}>
          Nghe nè
        </div>
        {/* Cute Floating Heart Reaction Badge */}
        <div className="absolute -bottom-2.5 -left-2 w-6 h-6 rounded-full flex items-center justify-center text-[12px] shadow-md border-2 border-[#14121C] select-none transform hover:scale-125 transition-transform" style={{backgroundColor: "#1E1B29"}}>
          ❤️
        </div>
      </div>
      <div className="flex items-center gap-1 mt-2.5 mr-1 select-none">
        <span className="text-[11px] text-zinc-400 font-bold">
          14:32
        </span>
        <span className="material-symbols-outlined text-sky-400 text-[15px]" style={{fontVariationSettings: "'FILL' 0, 'wght' 700"}} title="Đã xem">
          done_all
        </span>
      </div>
    </div>
    {/* Outgoing Message 2 with Encrypted Document Card */}
    <div className="flex flex-col items-end self-end max-w-[86%] group">
      <div className="p-3 shadow-lg text-white" style={{background: "linear-gradient(135deg, #0284c7 0%, #1d4ed8 100%)", borderRadius: "22px 22px 6px 22px", border: "1px solid rgba(255, 255, 255, 0.2)"}}>
        <div className="flex items-center gap-3 p-2.5 rounded-2xl mb-2 backdrop-blur-sm" style={{background: "rgba(0, 0, 0, 0.22)", border: "1px solid rgba(255, 255, 255, 0.15)"}}>
          <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-inner" style={{background: "rgba(56, 189, 248, 0.35)"}}>
            <span className="material-symbols-outlined text-white text-[22px]">
              enhanced_encryption
            </span>
          </div>
          <div className="overflow-hidden pr-2 text-left">
            <div className="text-[13px] font-extrabold text-white truncate tracking-tight">
              bao_cao_tai_chinh_q3.pdf.enc
            </div>
            <div className="text-[11px] text-sky-200 font-semibold">
              2.4 MB • Mã hoá 256-bit AES
            </div>
          </div>
        </div>
        <p className="text-[14px] leading-relaxed font-semibold text-white/95 px-0.5">
          Tài liệu đã được khoá bảo mật, cậu kiểm tra nhé.
        </p>
      </div>
      <div className="flex items-center gap-1 mt-1.5 mr-1 select-none">
        <span className="text-[11px] text-zinc-400 font-bold">
          14:33
        </span>
        <span className="material-symbols-outlined text-sky-400 text-[15px]" style={{fontVariationSettings: "'FILL' 0, 'wght' 700"}}>
          done_all
        </span>
      </div>
    </div>
    {/* Incoming Typing Indicator Bubble */}
    <div className="flex items-center gap-2.5 mt-2">
      <div className="border px-3.5 py-2.5 shadow-sm inline-flex items-center gap-1.5" style={{backgroundColor: "#1E1B29", borderColor: "rgba(255, 255, 255, 0.08)", borderRadius: "20px 20px 20px 6px"}}>
        <span className="w-2 h-2 rounded-full bg-zinc-400 dot-1">
        </span>
        <span className="w-2 h-2 rounded-full bg-zinc-400 dot-2">
        </span>
        <span className="w-2 h-2 rounded-full bg-zinc-400 dot-3">
        </span>
      </div>
      <span className="text-[12px] text-zinc-400 font-bold italic">
        Anh đang soạn tin...
      </span>
    </div>
  </main>
  {/* 4. Bottom Message Composer */}
  <footer className="fixed bottom-0 left-0 w-full bg-zinc-950/95 backdrop-blur-lg border-t border-zinc-900 px-3 py-2.5 z-40 max-w-md mx-auto right-0" style={{background: "rgba(20, 18, 28, 0.95)", borderTop: "1px solid rgba(255, 255, 255, 0.07)", paddingBottom: "6px"}}>
    <form className="flex items-center gap-2" id="chat-form">
      <button aria-label="Đính kèm tệp tin" className="w-10 h-10 flex items-center justify-center text-zinc-300 hover:text-white rounded-full active:scale-95 transition-all flex-shrink-0 border border-white/5" style={{backgroundColor: "#1E1B29"}} type="button">
        <span className="material-symbols-outlined text-[24px]">
          add
        </span>
      </button>
      <div className="flex-1 relative flex items-center rounded-full border transition-colors" style={{backgroundColor: "#1E1B29", borderColor: "rgba(255, 255, 255, 0.08)"}}>
        <input autoComplete="off" className="w-full bg-transparent text-[15px] font-medium text-zinc-100 placeholder-zinc-400 py-2.5 pl-4 pr-10 focus:outline-none focus:ring-0 border-none" id="message-input" placeholder="Tin nhắn..." type="text" />
        <button aria-label="Chọn biểu tượng cảm xúc" className="absolute right-2 text-zinc-400 hover:text-zinc-200 transition-colors p-1 flex items-center justify-center active:scale-90" type="button">
          <span className="material-symbols-outlined text-[22px]">
            sentiment_satisfied
          </span>
        </button>
      </div>
      <button aria-label="Gửi tin nhắn" className="w-10 h-10 rounded-full flex items-center justify-center text-white shadow-lg active:scale-90 transition-all flex-shrink-0" id="send-btn" style={{background: "linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)"}} type="submit">
        <span className="material-symbols-outlined text-[20px] font-bold -rotate-45 ml-0.5">
          send
        </span>
      </button>
    </form>
    <div className="w-32 h-1 bg-zinc-700/60 rounded-full mx-auto mt-2.5 mb-0.5">
    </div>
  </footer>
</div>
{/* Inline interactive micro-behavior */}
    </>
  );
}
