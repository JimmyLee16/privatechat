"use client";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";
import { useState, type FormEvent } from "react";

/**
 * Form đăng nhập/đăng ký theo mode:
 *  - login:  identifier (email hoặc username) + password
 *  - parent: email thật + username + password  (generalplan §2.4: parent = email+password → username)
 *  - child:  username + password                (con → pseudo-email qua toAuthEmail)
 */
export function PasswordForm({
  onSubmit,
  submitLabel = "Đăng nhập",
  mode = "login",
  loading,
  onForgot,
  initialIdentifier,
  remember,
  onRememberChange,
}: {
  onSubmit: (v: {
    identifier: string;
    username: string;
    password: string;
  }) => void | Promise<void>;
  submitLabel?: string;
  mode?: "login" | "parent" | "child";
  loading?: boolean;
  /** Login: link "Quên mật khẩu?" — nhận identifier user đang gõ. */
  onForgot?: (identifier: string) => void;
  /** Login: identifier đã nhớ từ lần trước — điền sẵn sau mount. */
  initialIdentifier?: string;
  /** Login: checkbox "Ghi nhớ tài khoản" — controlled từ page. */
  remember?: boolean;
  onRememberChange?: (v: boolean) => void;
}) {
  const [identifier, setIdentifier] = useState(initialIdentifier ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);

  // initialIdentifier đến sau mount (localStorage đọc trong effect page) —
  // render-phase adjust: prop đổi → sync vào input, chỉ khi user chưa gõ gì.
  const [seenInit, setSeenInit] = useState(initialIdentifier);
  if (initialIdentifier !== seenInit) {
    setSeenInit(initialIdentifier);
    if (initialIdentifier) setIdentifier((cur) => cur || initialIdentifier);
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void onSubmit({
      identifier: mode === "parent" ? identifier.trim() : (mode === "child" ? username : identifier).trim(),
      username: username.trim().toLowerCase(),
      password,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {mode === "parent" && (
        <Input
          id="reg-email"
          label="Email"
          icon="at-sign"
          type="email"
          placeholder="me@example.com"
          autoComplete="email"
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
      )}
      {mode !== "login" ? (
        <Input
          id="reg-username"
          label="Tên đăng nhập"
          icon="at-sign"
          placeholder="vd: beyeu"
          autoComplete="username"
          required
          minLength={3}
          maxLength={24}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      ) : (
        <Input
          id="login-identifier"
          label="Email hoặc ID thành viên"
          icon="at-sign"
          placeholder="me@family.chat"
          autoComplete="email"
          required
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
      )}

      <Input
        id="password"
        label="Mật khẩu"
        icon="lock"
        type={showPw ? "text" : "password"}
        placeholder="••••••••••••"
        autoComplete={mode === "login" ? "current-password" : "new-password"}
        required
        minLength={6}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        trailing={
          <button
            type="button"
            aria-label={showPw ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
            onClick={() => setShowPw((s) => !s)}
            className="ml-2 flex h-8 w-8 items-center justify-center rounded-full text-foreground/40 transition-colors hover:text-foreground/70"
          >
            <Icon name={showPw ? "eye-off" : "eye"} size={18} />
          </button>
        }
      />

      {mode === "login" && onRememberChange && (
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 pl-1 text-xs font-bold text-foreground/60 select-none">
          <input
            type="checkbox"
            checked={remember ?? false}
            onChange={(e) => onRememberChange(e.target.checked)}
            className="h-4 w-4 shrink-0 accent-accent"
          />
          Ghi nhớ tài khoản trên máy này
        </label>
      )}

      <Button
        type="submit"
        size="lg"
        full
        loading={loading}
        icon={<Icon name="arrow-right" size={18} />}
        className="mt-2"
      >
        {submitLabel}
      </Button>

      {onForgot && (
        <button
          type="button"
          onClick={() => onForgot(identifier)}
          className="mx-auto block text-[11px] font-bold text-foreground/45 transition-colors hover:text-accent"
        >
          Quên mật khẩu?
        </button>
      )}
    </form>
  );
}
