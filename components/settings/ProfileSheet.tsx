"use client";

// ProfileSheet — sửa display_name + avatar (ảnh + emoji + nền gradient).
// Lưu thẳng qua supabase browser client (RLS profiles_update: self-only) rồi
// patch useChatStore.profiles[me] để card settings + bubbles đổi ngay.
// Username KHÔNG sửa — là khoá login/unique, chỉ hiển thị read-only.
// Ảnh đại diện: upload plaintext theo hợp đồng lib/account/avatar.ts — lưu
// path vào profiles.avatar_url ngay khi chọn (không chờ nút Lưu hồ sơ).

import { Button } from "@/components/ui/Button";
import { EmojiAvatarPicker, AVATAR_BGS, type AvatarPickerMode } from "@/components/ui/EmojiAvatarPicker";
import { Input } from "@/components/ui/Input";
import { Sheet } from "@/components/ui/Sheet";
import {
  pickAvatarImage,
  processAvatar,
  removeAvatarObject,
  saveAvatarUrl,
  uploadAvatar,
} from "@/lib/account/avatar";
import { showToast } from "@/lib/push/toast";
import { broadcastToUser, getSupabase } from "@/lib/realtime/channels";
import { useChatStore } from "@/lib/stores/chat";
import { createClient } from "@/lib/supabase/client";
import { useEffect, useState } from "react";

export function ProfileSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Hồ sơ của bạn">
      {/* Form trong component con: Sheet unmount children khi đóng → state tự
          reset + init lại từ store mỗi lần mở (không cần effect reset). */}
      <ProfileForm onClose={onClose} />
    </Sheet>
  );
}

function myProfileSnapshot() {
  const s = useChatStore.getState();
  return s.me ? s.profiles[s.me] : undefined;
}

function ProfileForm({ onClose }: { onClose: () => void }) {
  const me = useChatStore((s) => s.me);
  const username = useChatStore((s) =>
    s.me ? s.profiles[s.me]?.username : undefined,
  );
  const [name, setName] = useState(() => myProfileSnapshot()?.name ?? "");
  const [emoji, setEmoji] = useState(() => myProfileSnapshot()?.emoji ?? "🙂");
  const [bg, setBg] = useState(
    () => myProfileSnapshot()?.bg ?? AVATAR_BGS[0],
  );
  // Giới thiệu (profiles.about ≤140) — store cache không có about nên đọc
  // thẳng row của mình như avatar_url phía dưới.
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [avatarPath, setAvatarPath] = useState<string | null>(null);
  const [avatarMode, setAvatarMode] = useState<AvatarPickerMode>("emoji");
  const [avatarBusy, setAvatarBusy] = useState(false);

  // Path ảnh hiện tại + about của chính mình — cache store profiles không có
  // avatar_url/about nên đọc thẳng row của mình mỗi lần mở sheet (ProfileForm
  // remount khi Sheet mở lại → effect chạy fresh, không stale).
  useEffect(() => {
    if (!me) return;
    let alive = true;
    void getSupabase()
      .from("profiles")
      .select("avatar_url,about")
      .eq("id", me)
      .single()
      .then(({ data }) => {
         if (alive && data) {
           setAvatarPath(data.avatar_url);
           setAvatarMode(data.avatar_url ? "photo" : "emoji");
           setAbout(data.about ?? "");
         }
      });
    return () => {
      alive = false;
    };
  }, [me]);

  const notifyAvatar = (path: string | null, e: string, b: string) => {
    if (!me) return;
    const peers = new Set<string>();
    for (const c of useChatStore.getState().conversations) {
      for (const uid of c.memberIds) if (uid !== me) peers.add(uid);
    }
    for (const uid of peers) {
      void broadcastToUser(uid, "profile.updated", {
        user_id: me,
        avatar_url: path,
        avatar_emoji: e,
        avatar_bg: b,
      });
    }
  };

  const patchMyProfile = (path: string | null, e: string, b: string) => {
    if (!me) return;
    useChatStore.setState((s) => ({
      profiles: {
        ...s.profiles,
        [me]: {
          username: s.profiles[me]?.username ?? username ?? "",
          name: name.trim() || s.profiles[me]?.name || username || "",
          emoji: e,
          bg: b,
          avatarUrl: path,
        },
      },
    }));
  };

  // Chọn ảnh → resize → upload → lưu path → preview optimistic (blob đã
  // được cache local ngay trong uploadAvatar, không tải lại).
  const chooseAvatar = async () => {
    if (!me || avatarBusy) return;
    setAvatarBusy(true);
    try {
      const file = await pickAvatarImage();
      if (!file) return;
      const previousPath = avatarPath;
      const blob = await processAvatar(file);
      const path = await uploadAvatar(me, blob);
      try {
        await saveAvatarUrl(me, path);
      } catch (error) {
        // Profile chưa trỏ tới object mới → dọn ngay để không tạo orphan khi
        // upload thành công nhưng update profile thất bại.
        await removeAvatarObject(me, path);
        throw error;
      }
      setAvatarPath(path);
      setAvatarMode("photo");
      patchMyProfile(path, emoji, bg);
      notifyAvatar(path, emoji, bg);
      // Chỉ xoá object cũ SAU khi profile đã lưu path mới thành công.
      if (previousPath && previousPath !== path) {
        void removeAvatarObject(me, previousPath);
      }
      showToast("Đã đổi ảnh đại diện ✓");
    } catch {
      showToast("Không đổi được ảnh — thử lại nhé");
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeAvatar = async () => {
    if (!me || avatarBusy || !avatarPath) return;
    setAvatarBusy(true);
    const previousPath = avatarPath;
    try {
      await saveAvatarUrl(me, null);
      setAvatarPath(null);
      setAvatarMode("emoji");
      patchMyProfile(null, emoji, bg);
      notifyAvatar(null, emoji, bg);
      // Null profile chỉ gỡ tham chiếu; xoá cả plaintext object cũ best-effort.
      void removeAvatarObject(me, previousPath);
      showToast("Đã xoá ảnh đại diện");
    } catch {
      showToast("Không xoá được ảnh — thử lại nhé");
    } finally {
      setAvatarBusy(false);
    }
  };

  const save = async () => {
    const displayName = name.trim();
    if (!me || !displayName || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const nextAvatarPath = avatarMode === "photo" ? avatarPath : null;
      const { error } = await createClient()
        .from("profiles")
        .update({
          display_name: displayName,
          avatar_emoji: emoji,
          avatar_bg: bg,
          avatar_url: nextAvatarPath,
          about: about.trim() || null,
        })
        .eq("id", me);
      if (error) {
        setErr("Không lưu được — thử lại nhé");
        return;
      }
      if (avatarMode !== "photo" && avatarPath) {
        void removeAvatarObject(me, avatarPath);
        setAvatarPath(null);
      }
      const savedPath = avatarMode === "photo" ? avatarPath : null;
      patchMyProfile(savedPath, emoji, bg);
      notifyAvatar(savedPath, emoji, bg);
      showToast("Đã lưu hồ sơ ✓");
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5 pb-2">
      <EmojiAvatarPicker
        emoji={emoji}
        bg={bg}
        path={avatarPath}
        mode={avatarMode}
        onModeChange={setAvatarMode}
        imageBusy={avatarBusy}
        onPickImage={() => void chooseAvatar()}
        onRemoveImage={() => void removeAvatar()}
        onChange={(e, b) => {
          setEmoji(e);
          setBg(b);
          setAvatarMode("emoji");
        }}
      />

      <div>
        <Input
          id="profile-name"
          label="Tên hiển thị"
          icon="pencil"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          placeholder="Tên của bạn"
          autoComplete="off"
        />
        {username ? (
          <p className="mt-2 pl-2 text-[11px] font-medium text-foreground/45">
            @{username} · tên đăng nhập không đổi được
          </p>
        ) : null}
      </div>

      <div>
        <Input
          id="profile-about"
          label="Giới thiệu"
          icon="info"
          value={about}
          onChange={(e) => setAbout(e.target.value)}
          maxLength={140}
          placeholder="Vd: Ba của Mini 🛡️"
          autoComplete="off"
        />
        <p className="mt-2 pl-2 text-[11px] font-medium text-foreground/45">
          Tùy chọn — hiện dưới tên bạn · tối đa 140 ký tự
        </p>
      </div>

      {err ? (
        <p className="rounded-2xl bg-red-500/10 px-4 py-2.5 text-[13px] font-semibold text-red-400">
          {err}
        </p>
      ) : null}

      <Button
        size="lg"
        full
        loading={busy}
        disabled={!me || !name.trim()}
        onClick={() => void save()}
      >
        Lưu hồ sơ
      </Button>
    </div>
  );
}
