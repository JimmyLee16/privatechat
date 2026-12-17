"use client";
import { PasswordForm } from "@/components/auth/PasswordForm";
import { Icon } from "@/components/ui/Icon";
import { useUnlock } from "@/lib/hooks/use-unlock";
import { showToast } from "@/lib/push/toast";
import { createClient } from "@/lib/supabase/client";
import { toAuthEmail } from "@/lib/utils/auth-email";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

// L11 (accepted — quyết định có chủ đích, log tasklog-laneG): lưu identifier
// đăng nhập (username hoặc email ba mẹ) plaintext trong localStorage khi user
// tick "Ghi nhớ" — convenience remember-me kiểu Gmail. Đây là ĐỊNH DANH,
// không phải credential (không bao giờ lưu password/key material). Trade-off:
// ai đọc được profile browser này biết tài khoản tồn tại — chấp nhận được cho
// app family; user bỏ tick → xoá ngay (onRememberChange + nhánh else submit).
const REMEMBER_KEY = "pc-remembered-id";

// Đăng nhập — Supabase Auth (email/password; username → email synthetic).
// Sau signIn, AppGate ở (app)/layout lo phần unlock khoá (Face ID/passphrase).
export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [remember, setRemember] = useState(true);
  const [savedId, setSavedId] = useState("");
  const { unlockWithBiometric } = useUnlock();

  // Đọc sau mount — SSR/prerender không có localStorage. Defer qua
  // setTimeout: set-state-in-effect cấm setState đồng bộ trong effect body.
  useEffect(() => {
    const t = setTimeout(() => {
      const v = localStorage.getItem(REMEMBER_KEY);
      if (v) setSavedId(v);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <main className="flex flex-1 flex-col justify-center px-5 py-8">
      {/* Brand */}
      <div className="mb-6 text-center">
        <div className="relative mx-auto mb-3.5 flex h-20 w-20 items-center justify-center rounded-[28px] bg-gradient-to-tr from-sky-400 via-sky-300 to-purple-400 p-[2px] shadow-xl shadow-sky-500/20">
          <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[26px] bg-background">
            <Icon
              name="message-circle"
              size={40}
              className="text-accent"
            />
          </div>
          <span className="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full border-2 border-background bg-emerald-400 shadow-sm" />
        </div>
        <h1 className="mb-1 text-2xl font-black tracking-tight text-foreground">
          PrivateChat{" "}
          <span className="ml-1 rounded-full border border-accent/30 bg-accent/15 px-2 py-0.5 align-middle text-xs font-bold text-accent">
            Family
          </span>
        </h1>
        <p className="mx-auto max-w-[270px] text-xs leading-relaxed text-foreground/55">
          Bảo mật tuyệt đối &amp; ấm áp cho mọi cuộc trò chuyện gia đình
        </p>
      </div>

      {/* Card form */}
      <div className="rounded-3xl border border-line bg-surface/90 p-5 shadow-xl backdrop-blur-xl">
        <PasswordForm
          mode="login"
          loading={loading}
          initialIdentifier={savedId}
          remember={remember}
          onRememberChange={(v) => {
            setRemember(v);
            if (!v) localStorage.removeItem(REMEMBER_KEY);
          }}
          onSubmit={async ({ identifier, password }) => {
            setLoading(true);
            const supabase = createClient();
            const { error } = await supabase.auth.signInWithPassword({
              email: toAuthEmail(identifier),
              password,
            });
            setLoading(false);
            if (error) {
              showToast("⚠️ Sai tên đăng nhập hoặc mật khẩu");
              return;
            }
            // Chỉ ghi khi user giữ tick "Ghi nhớ" — bound độ dài phòng
            // input bất thường phình storage.
            if (remember) {
              localStorage.setItem(REMEMBER_KEY, identifier.slice(0, 128));
            } else {
              localStorage.removeItem(REMEMBER_KEY);
            }
            showToast("Chào mừng trở lại! 👋");
            router.push("/chats");
          }}
          onForgot={async (identifier) => {
            // Parent dùng email thật → reset mail đến được; con pseudo-email →
            // Supabase trả OK nhưng không gửi (không leak account tồn tại hay không).
            if (!identifier.trim()) {
              showToast("Nhập email ba mẹ vào ô trên trước nhé");
              return;
            }
            await createClient().auth.resetPasswordForEmail(
              toAuthEmail(identifier),
            );
            showToast("Nếu email tồn tại, link đặt lại đã gửi 📬");
          }}
        />
        <div className="relative flex items-center justify-center py-1">
          <div className="w-full border-t border-line" />
          <span className="absolute bg-surface px-3 text-[11px] font-bold tracking-wider text-foreground/45 uppercase">
            hoặc
          </span>
        </div>
        <button
          type="button"
          onClick={async () => {
            // Cần session Supabase trước (assertion chỉ mở khoá, không tạo session)
            const { data } = await createClient().auth.getUser();
            if (!data.user) {
              showToast("🔐 Đăng nhập mật khẩu lần đầu để bật sinh trắc học");
              return;
            }
            const res = await unlockWithBiometric();
            if (res.ok) {
              showToast("Đã mở khoá 🔓");
              router.push("/chats");
            } else if (res.reason !== "cancelled") {
              showToast("⚠️ Sinh trắc học chưa sẵn sàng — dùng mật khẩu");
            }
          }}
          className="flex w-full items-center justify-center gap-2 rounded-full border border-line bg-surface-2/80 py-3 text-xs font-bold text-foreground shadow-sm transition-all hover:bg-surface-2 active:scale-[0.98]"
        >
          <Icon name="fingerprint" size={17} className="text-accent" />
          Đăng nhập bằng Sinh trắc học
        </button>
      </div>

      <p className="mt-5 text-center text-xs text-foreground/55">
        Chưa có tài khoản gia đình?{" "}
        <Link
          href="/register"
          className="font-extrabold text-accent hover:underline"
        >
          Tạo tài khoản mới ✨
        </Link>
      </p>

      <p className="mt-6 flex items-center justify-center gap-1.5 text-[11px] font-medium text-foreground/40">
        <Icon name="lock" size={13} className="text-purple-400" />
        Tin nhắn của gia đình bạn luôn riêng tư 🔒
      </p>
    </main>
  );
}
