// (auth) — shell login/register: cột mobile giữa màn, nền ambient.
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="relative flex min-h-dvh flex-col items-center overflow-hidden">
      {/* Ambient glows */}
      <div className="pointer-events-none absolute -top-24 left-1/2 h-80 w-80 -translate-x-1/2 rounded-full bg-gradient-to-tr from-sky-400/20 via-purple-500/15 to-pink-400/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-20 right-0 h-72 w-72 rounded-full bg-indigo-500/10 blur-3xl" />
      <div className="relative z-10 flex w-full max-w-md flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
