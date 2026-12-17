// Auto-converted from Stitch export (login.html) — design reference for Phase 2.
// Icons: material-symbols-outlined spans — swap for your icon lib (e.g. lucide) in components.
export default function LoginScreen() {
  return (
    <>
<div className="relative w-full max-w-[390px] h-[844px] max-h-screen bg-zinc-950 overflow-hidden shadow-2xl flex flex-col justify-between border-x border-zinc-900/60 sm:rounded-[44px] sm:border">
  {/* Atmospheric Ambient Glows */}
  <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-80 h-80 bg-gradient-to-tr from-sky-400/20 via-purple-500/15 to-pink-400/10 rounded-full blur-3xl">
  </div>
  <div className="pointer-events-none absolute -bottom-20 right-0 w-72 h-72 bg-indigo-500/10 rounded-full blur-3xl">
  </div>
  {/* 1. Top Section: Status Bar & Shared Components TopAppBar (Login Variant) */}
  <div className="relative z-10 w-full pt-2">
    {/* iOS Status Bar */}
    <div className="flex items-center justify-between px-7 pt-2 pb-1 text-zinc-300 select-none text-[14px] font-medium tracking-tight">
      <span>
        09:41
      </span>
      <div className="flex items-center gap-1.5 text-zinc-200">
        <span className="material-symbols-outlined text-[16px]">
          signal_cellular_alt
        </span>
        <span className="material-symbols-outlined text-[16px]">
          wifi
        </span>
        <span className="material-symbols-outlined text-[19px]">
          battery_full
        </span>
      </div>
    </div>
    {/* Shared Component: TopAppBar */}
    <header className="flex justify-between items-center w-full px-4 py-2 max-w-md mx-auto bg-transparent border-none">
      <button aria-label="Bảo mật gia đình" className="p-2 text-zinc-400 hover:text-sky-300 transition-colors active:opacity-80" type="button">
        <span className="material-symbols-outlined text-xl">
          family_restroom
        </span>
      </button>
      <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1E1B29]/90 border border-[#2a2638] shadow-sm backdrop-blur-md">
        <span className="material-symbols-outlined text-sky-400 text-xs fill" style={{fontVariationSettings: "'FILL' 1"}}>
          lock
        </span>
        <span className="text-[11px] font-semibold text-zinc-300 font-label">
          Không gian gia đình riêng tư
        </span>
      </div>
      <button aria-label="Xác thực an toàn" className="p-2 text-sky-400 hover:text-sky-300 transition-colors active:opacity-80" type="button">
        <span className="material-symbols-outlined text-xl">
          verified_user
        </span>
      </button>
    </header>
  </div>
  {/* 2. Main Scrollable/Center Content: Brand & Form */}
  <main className="relative z-10 flex-1 px-5 flex flex-col justify-center overflow-y-auto no-scrollbar py-2">
    {/* Brand Logo & Identity Header */}
    <div className="text-center mb-6">
      <div className="relative mx-auto w-20 h-20 rounded-[28px] bg-gradient-to-tr from-sky-400 via-sky-300 to-purple-400 p-[2px] shadow-xl shadow-sky-500/20 mb-3.5 group flex items-center justify-center">
        <div className="w-full h-full rounded-[26px] bg-[#14121C] flex items-center justify-center relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-tr from-sky-500/20 via-purple-500/10 to-transparent">
          </div>
          <div className="relative flex items-center justify-center">
            <span className="material-symbols-outlined text-sky-400 text-4xl">
              sentiment_satisfied
            </span>
            <span className="material-symbols-outlined text-purple-300 text-sm absolute -top-1 -right-2 fill" style={{fontVariationSettings: "'FILL' 1"}}>
              lock
            </span>
          </div>
        </div>
        <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-emerald-400 border-2 border-[#14121C] shadow-sm">
        </span>
      </div>
      <h1 className="text-2xl font-black text-white tracking-tight mb-1" style={{fontFamily: "'Nunito', sans-serif"}}>
        PrivateChat
        <span className="text-xs font-bold text-sky-300 bg-sky-500/20 px-2 py-0.5 rounded-full align-middle ml-1 border border-sky-400/30">
          Family
        </span>
      </h1>
      <p className="text-xs text-zinc-400 max-w-[270px] mx-auto leading-relaxed" style={{fontFamily: "'Nunito', sans-serif"}}>
        Bảo mật tuyệt đối &amp; ấm áp cho mọi cuộc trò chuyện gia đình
      </p>
    </div>
    {/* Login Glassmorphic Container Card */}
    <div className="bg-[#1E1B29]/90 border border-[#2a2638] rounded-3xl p-5 shadow-2xl backdrop-blur-xl relative">
      <form className="space-y-4">
        <div className="space-y-1.5 text-left">
          <label className="block text-xs font-bold text-zinc-300 pl-2" htmlFor="identifier" style={{fontFamily: "'Nunito', sans-serif"}}>
            Email hoặc ID thành viên
          </label>
          <div className="group relative flex items-center bg-[#14121C]/80 border border-[#2a2638] focus-within:border-sky-400 rounded-full px-4 py-3 transition-all duration-200 focus-within:ring-2 focus-within:ring-sky-400/20">
            <span className="material-symbols-outlined text-zinc-400 text-lg mr-2.5 transition-colors group-focus-within:text-sky-400">
              alternate_email
            </span>
            <input autoComplete="email" className="w-full bg-transparent text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none border-none p-0 font-body" id="identifier" placeholder="me@family.chat" required style={{fontFamily: "'Nunito', sans-serif"}} type="email" />
          </div>
        </div>
        <div className="space-y-1.5 text-left">
          <div className="flex items-center justify-between px-2">
            <label className="text-xs font-bold text-zinc-300" htmlFor="password" style={{fontFamily: "'Nunito', sans-serif"}}>
              Mật khẩu
            </label>
            <a className="text-xs text-sky-400 hover:text-sky-300 transition-colors font-bold" href="#" style={{fontFamily: "'Nunito', sans-serif"}}>
              Quên mật khẩu?
            </a>
          </div>
          <div className="group relative flex items-center bg-[#14121C]/80 border border-[#2a2638] focus-within:border-sky-400 rounded-full px-4 py-3 transition-all duration-200 focus-within:ring-2 focus-within:ring-sky-400/20">
            <span className="material-symbols-outlined text-zinc-400 text-lg mr-2.5 transition-colors group-focus-within:text-sky-400">
              lock
            </span>
            <input autoComplete="current-password" className="w-full bg-transparent text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none border-none p-0 font-body tracking-wider" id="password" placeholder="••••••••••••" required type="password" />
            <button aria-label="Hiện mật khẩu" className="text-zinc-500 hover:text-zinc-300 focus:outline-none transition-colors p-1" id="togglePassword" type="button">
              <span className="material-symbols-outlined text-lg" id="eyeIcon">
                visibility
              </span>
            </button>
          </div>
        </div>
        <button className="w-full bg-gradient-to-r from-sky-400 to-sky-500 hover:from-sky-300 hover:to-sky-400 active:scale-[0.98] text-[#003547] text-sm font-extrabold py-3.5 rounded-full shadow-lg shadow-sky-500/25 flex items-center justify-center gap-2 transition-all duration-150 mt-2" style={{fontFamily: "'Nunito', sans-serif"}} type="submit">
          <span>
            Đăng nhập
          </span>
          <span className="material-symbols-outlined text-lg font-bold">
            arrow_forward
          </span>
        </button>
        <div className="relative py-1 flex items-center justify-center">
          <div className="w-full border-t border-[#2a2638]">
          </div>
          <span className="absolute px-3 bg-[#1E1B29] text-[11px] text-zinc-400 uppercase tracking-wider font-bold" style={{fontFamily: "'Nunito', sans-serif"}}>
            hoặc
          </span>
        </div>
        <button className="w-full bg-[#14121C]/80 hover:bg-[#14121C] active:scale-[0.98] border border-[#2a2638] text-zinc-200 text-xs font-bold py-3 rounded-full flex items-center justify-center gap-2 transition-all duration-150 shadow-sm" id="biometricBtn" style={{fontFamily: "'Nunito', sans-serif"}} type="button">
          <span className="material-symbols-outlined text-sky-400 text-base">
            fingerprint
          </span>
          <span>
            Đăng nhập bằng Sinh trắc học
          </span>
        </button>
      </form>
    </div>
    {/* Sign-up Redirect Prompt */}
    <div className="text-center mt-5 text-xs text-zinc-400">
      <span style={{fontFamily: "'Nunito', sans-serif"}}>
        Chưa có tài khoản gia đình?
      </span>
      <a className="text-sky-400 hover:text-sky-300 font-extrabold ml-1 inline-flex items-center gap-0.5 hover:underline" href="#" style={{fontFamily: "'Nunito', sans-serif"}}>
        Tạo tài khoản mới ✨
      </a>
    </div>
  </main>
  {/* 3. Bottom Security Assurance & iOS Home Indicator Bar */}
  <footer className="relative z-10 w-full pb-2 pt-2 px-6 flex flex-col items-center select-none">
    {/* Security Badge */}
    <div className="flex items-center gap-1.5 text-zinc-500 text-[11px] mb-3">
      <span className="material-symbols-outlined text-purple-400 text-sm">
        lock_person
      </span>
      <span className="font-medium text-zinc-400" style={{fontFamily: "'Nunito', sans-serif"}}>
        Tin nhắn của gia đình bạn luôn riêng tư 🔒
      </span>
    </div>
    {/* iOS Home Bar / Pill Indicator */}
    <div className="w-32 h-1 bg-zinc-800 rounded-full mx-auto mb-1">
    </div>
  </footer>
</div>
{/* Interactive script for Password Toggle & Biometric feedback */}
    </>
  );
}
