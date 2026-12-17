"use client";
import { EnrollFace } from "@/components/auth/EnrollFace";
import { PasswordForm } from "@/components/auth/PasswordForm";
import { Button } from "@/components/ui/Button";
import { AVATAR_BGS, EmojiAvatarPicker } from "@/components/ui/EmojiAvatarPicker";
import { Header } from "@/components/ui/Header";
import { Icon } from "@/components/ui/Icon";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { FamilyCodeField } from "@/components/family/LinkFamilySheet";
import {
  pickAvatarImage,
  processAvatar,
  removeAvatarObject,
  saveAvatarUrl,
  uploadAvatar,
} from "@/lib/account/avatar";
import { generateIdentityKeyPair } from "@/lib/crypto/identity";
import { showToast } from "@/lib/push/toast";
import { useUnlockStore } from "@/lib/stores/unlock";
import { createClient } from "@/lib/supabase/client";
import { toAuthEmail } from "@/lib/utils/auth-email";
import { useRouter } from "next/navigation";
import { useState } from "react";

type Role = "parent" | "child";
type ParentTitle = "dad" | "mom" | "guardian";
type Step = "account" | "family-code" | "avatar" | "enroll";

// Đăng ký: Supabase signUp (username → email synthetic) → (con) link mã gia đình
// → avatar → keygen identity → EnrollFace wrap khoá → /chats.
export default function RegisterPage() {
  const router = useRouter();
  const [role, setRole] = useState<Role>("parent");
  const [parentTitle, setParentTitle] = useState<ParentTitle>("mom");
  const [step, setStep] = useState<Step>("account");
  const [loading, setLoading] = useState(false);
  const [codeErr, setCodeErr] = useState("");
  const [famCode, setFamCode] = useState("");
  const [username, setUsername] = useState("");
  const [avatar, setAvatar] = useState({ emoji: "🐻", bg: AVATAR_BGS[0] });
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarMode, setAvatarMode] = useState<"emoji" | "photo">("emoji");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [identity, setIdentity] = useState<CryptoKeyPair | null>(null);

  const totalSteps = role === "child" ? 4 : 3;
  const stepNo =
    step === "account" ? 1
    : step === "family-code" ? 2
    : step === "avatar" ? (role === "child" ? 3 : 2)
    : totalSteps;

  const stepBadge = (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[11px] font-bold text-foreground/60">
      <Icon name="lock" size={11} filled className="text-accent" />
      Bước {stepNo}/{totalSteps}
    </span>
  );

  const pickRegisterAvatar = async () => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    try {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      if (!data.user) throw new Error("no session");
      const file = await pickAvatarImage();
      if (!file) return;
      const previousPath = avatarPath;
      const blob = await processAvatar(file);
      const path = await uploadAvatar(data.user.id, blob);
      try {
        await saveAvatarUrl(data.user.id, path);
      } catch (error) {
        await removeAvatarObject(data.user.id, path);
        throw error;
      }
      setAvatarPath(path);
      setAvatarMode("photo");
      if (previousPath && previousPath !== path) {
        void removeAvatarObject(data.user.id, previousPath);
      }
      showToast("Đã chọn ảnh đại diện ✓");
    } catch {
      showToast("Không đổi được ảnh — thử lại nhé");
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeRegisterAvatar = async () => {
    if (avatarBusy || !avatarPath) return;
    setAvatarBusy(true);
    try {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      if (!data.user) throw new Error("no session");
      const previousPath = avatarPath;
      await saveAvatarUrl(data.user.id, null);
      setAvatarPath(null);
      setAvatarMode("emoji");
      void removeAvatarObject(data.user.id, previousPath);
      showToast("Đã xoá ảnh đại diện");
    } catch {
      showToast("Không xoá được ảnh — thử lại nhé");
    } finally {
      setAvatarBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-1 flex-col px-4 pb-6">
      <Header
        back
        onBack={() =>
          step === "account"
            ? router.push("/login")
            : step === "avatar" && role === "parent"
              ? setStep("account")
              : step === "avatar"
                ? setStep("family-code")
                : setStep("account")
        }
        center
        title={stepBadge}
        className="-mx-4 border-none bg-transparent backdrop-blur-none"
      />

      {/* Bước 1 — vai trò + tài khoản */}
      {step === "account" && (
        <main className="flex flex-1 flex-col justify-center py-4">
          <div className="mb-5 text-center">
            <h1 className="text-xl font-black tracking-tight text-foreground">
              Tạo tài khoản ✨
            </h1>
            <p className="mt-1 text-xs text-foreground/55">
              Bạn là ba mẹ hay là con?
            </p>
          </div>

          <SegmentedControl<Role>
            aria-label="Vai trò"
            value={role}
            onChange={setRole}
            className="mb-4"
            options={[
              { value: "parent", label: "Ba mẹ", icon: <span>🛡️</span> },
              { value: "child", label: "Con", icon: <span>🧒</span> },
            ]}
          />

          {role === "parent" && (
            <SegmentedControl<ParentTitle>
              aria-label="Danh xưng phụ huynh"
              value={parentTitle}
              onChange={setParentTitle}
              className="mb-4"
              options={[
                { value: "dad", label: "Bố", icon: <span>🛡️</span> },
                { value: "mom", label: "Mẹ", icon: <span>🛡️</span> },
                { value: "guardian", label: "Người thân (ông/bà...)" },
              ]}
            />
          )}

          <div className="rounded-3xl border border-line bg-surface/90 p-5 shadow-xl backdrop-blur-xl">
            <PasswordForm
              mode={role}
              submitLabel="Tiếp tục"
              loading={loading}
              onSubmit={async ({ identifier, username: uname, password }) => {
                setLoading(true);
                // Spec §2.4: parent = email thật; child = username → pseudo-email
                const name = (role === "parent" ? uname : identifier)
                  .trim()
                  .toLowerCase();
                const email =
                  role === "parent" ? identifier.trim().toLowerCase() : toAuthEmail(name);
                const supabase = createClient();
                const { error } = await supabase.auth.signUp({
                  email,
                  password,
                  options: {
                    data: {
                      username: name,
                      display_name: name,
                      avatar_emoji: avatar.emoji,
                      avatar_bg: avatar.bg,
                      ...(role === "parent"
                        ? { parent_title: parentTitle }
                        : null),
                    },
                  },
                });
                if (error) {
                  setLoading(false);
                  showToast(
                    error.message.includes("already")
                      ? role === "parent"
                        ? "⚠️ Email đã được dùng"
                        : "⚠️ Tên đăng nhập đã được dùng"
                      : `⚠️ ${error.message}`,
                  );
                  return;
                }
                // Nếu project bật email-confirm → chưa có session → thử signIn
                const { data } = await supabase.auth.getUser();
                if (!data.user) {
                  await supabase.auth.signInWithPassword({ email, password });
                }
                setUsername(name);
                setLoading(false);
                setStep(role === "child" ? "family-code" : "avatar");
              }}
            />
          </div>

          <p className="mt-4 text-center text-xs text-foreground/50">
            Đã có tài khoản?{" "}
            <button
              type="button"
              className="font-extrabold text-accent hover:underline"
              onClick={() => router.push("/login")}
            >
              Đăng nhập
            </button>
          </p>
        </main>
      )}

      {/* Bước 2 (con) — mã gia đình 8 chữ số */}
      {step === "family-code" && (
        <main className="flex flex-1 flex-col items-center justify-center gap-5 py-4 text-center">
          <div className="animate-pop text-6xl select-none">👨‍👩‍👧</div>
          <div>
            <h1 className="text-xl font-black tracking-tight text-foreground">
              Nhập mã gia đình
            </h1>
            <p className="mx-auto mt-1.5 max-w-xs text-[13px] leading-relaxed text-foreground/55">
              Ba mẹ cho con 8 chữ số này nhé — hỏi ba mẹ nếu con chưa có!
            </p>
          </div>
          <div className="w-full">
            <FamilyCodeField
              value={famCode}
              onChange={(v) => {
                setFamCode(v);
                setCodeErr("");
              }}
              error={codeErr}
            />
            <Button
              full
              size="lg"
              className="mt-4"
              loading={loading}
              disabled={famCode.length !== 8}
              onClick={async () => {
                if (!/^\d{8}$/.test(famCode)) {
                  setCodeErr("Mã gia đình gồm 8 chữ số");
                  return;
                }
                setLoading(true);
                try {
                  const res = await fetch("/api/family/link", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ code: famCode }),
                  });
                  if (!res.ok) {
                    const d = (await res.json().catch(() => ({}))) as {
                      error?: string;
                    };
                    setCodeErr(
                      d.error ?? "Mã chưa đúng — hỏi ba mẹ lại nha 😊",
                    );
                    return;
                  }
                  setCodeErr("");
                  showToast("Đã kết nối gia đình 🎉");
                  setStep("avatar");
                } finally {
                  setLoading(false);
                }
              }}
            >
              Tiếp tục 🚀
            </Button>
          </div>
          <p className="flex items-center justify-center gap-1 text-[11px] font-medium text-foreground/45">
            <Icon name="key" size={12} />
            Mã do ba mẹ tạo trong phần Gia đình → Mã mời
          </p>
        </main>
      )}

      {/* Bước cuối — chọn avatar emoji hoặc ảnh */}
      {step === "avatar" && (
        <main className="flex flex-1 flex-col justify-center gap-5 py-4">
          <div className="text-center">
            <h1 className="text-xl font-black tracking-tight text-foreground">
              Chọn avatar của bạn
            </h1>
            <p className="mt-1 text-xs text-foreground/55">
              Emoji dễ thương hoặc ảnh của bạn — ảnh lưu riêng tư trong app.
            </p>
          </div>
          <div className="rounded-3xl border border-line bg-surface/90 p-5 shadow-xl">
            <EmojiAvatarPicker
              emoji={avatar.emoji}
              bg={avatar.bg}
              path={avatarPath}
              mode={avatarMode}
              onModeChange={setAvatarMode}
              imageBusy={avatarBusy}
              onPickImage={() => void pickRegisterAvatar()}
              onRemoveImage={() => void removeRegisterAvatar()}
              onChange={(emoji, bg) => {
                setAvatar({ emoji, bg });
                setAvatarMode("emoji");
              }}
            />
          </div>
          <Button
            size="lg"
            full
            loading={loading}
            onClick={async () => {
              setLoading(true);
              try {
                const supabase = createClient();
                const { data } = await supabase.auth.getUser();
                if (!data.user) throw new Error("no session");
                await supabase
                  .from("profiles")
                  .update({
                    avatar_emoji: avatar.emoji,
                    avatar_bg: avatar.bg,
                    avatar_url: avatarMode === "photo" ? avatarPath : null,
                  })
                  .eq("id", data.user.id);
                if (avatarMode !== "photo" && avatarPath) {
                  void removeAvatarObject(data.user.id, avatarPath);
                }
                // Keygen identity — pair sống trong memory (unlocked),
                // EnrollFace wrap + backup ở bước sau.
                const pair = await generateIdentityKeyPair();
                useUnlockStore.getState().unlock(pair, data.user.id);
                setIdentity(pair);
                setStep("enroll");
              } catch (e) {
                showToast(
                  `⚠️ ${e instanceof Error ? e.message : "Có lỗi — thử lại nhé"}`,
                );
              } finally {
                setLoading(false);
              }
            }}
          >
            Tiếp tục 🚀
          </Button>
        </main>
      )}

      {/* Bước cuối — enroll Face ID / passphrase wrap identity key */}
      {step === "enroll" && (
        <main className="flex flex-1 flex-col justify-center py-4">
          <EnrollFace
            identityKey={identity}
            deviceLabel={username}
            onDone={({ method }) => {
              showToast(
                method === "skipped"
                  ? "Bỏ qua khoá sinh trắc — mở lại sau trong Cài đặt"
                  : "Chào mừng vào PrivateChat! 🎊",
              );
              router.push("/chats");
            }}
          />
        </main>
      )}
    </div>
  );
}
