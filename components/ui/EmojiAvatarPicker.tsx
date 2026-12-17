"use client";
// Chọn avatar = ảnh thật (tuỳ chọn) hoặc emoji + nền gradient pastel
// (profiles.avatar_url / avatar_emoji + avatar_bg)
import { cn } from "@/lib/utils/cn";
import { useState } from "react";
import { Avatar } from "./Avatar";
import { Button } from "./Button";
import { SegmentedControl } from "./SegmentedControl";

export type AvatarPickerMode = "emoji" | "photo";

const EMOJIS = [
  "🐻", "🦊", "🐰", "🐱", "🐼", "🐸", "🐨", "🐯",
  "🦁", "🐷", "🐥", "🦄", "🐝", "🦋", "🌸", "🌻",
  "⭐", "🌈", "🍓", "🍉", "⚽", "🎨", "🚀", "🎧",
];

export const AVATAR_BGS = [
  "linear-gradient(135deg,#fcd34d,#f59e0b)",
  "linear-gradient(135deg,#fdba74,#fb7185)",
  "linear-gradient(135deg,#d8b4fe,#f9a8d4)",
  "linear-gradient(135deg,#6ee7b7,#22d3ee)",
  "linear-gradient(135deg,#f9a8d4,#fb7185)",
  "linear-gradient(135deg,#93c5fd,#a78bfa)",
  "linear-gradient(135deg,#fde047,#fb923c)",
  "linear-gradient(135deg,#94a3b8,#38bdf8)",
];

export function EmojiAvatarPicker({
  emoji,
  bg,
  onChange,
  path,
  mode,
  onModeChange,
  imageBusy,
  onPickImage,
  onRemoveImage,
}: {
  emoji: string;
  bg: string;
  onChange: (emoji: string, bg: string) => void;
  path?: string | null;
  mode?: AvatarPickerMode;
  onModeChange?: (mode: AvatarPickerMode) => void;
  imageBusy?: boolean;
  onPickImage?: () => void;
  onRemoveImage?: () => void;
}) {
  const [selEmoji, setSelEmoji] = useState(emoji);
  const [selBg, setSelBg] = useState(bg);
  const activeMode = mode ?? "emoji";

  const pickEmoji = (e: string) => {
    setSelEmoji(e);
    onModeChange?.("emoji");
    onChange(e, selBg);
  };
  const pickBg = (b: string) => {
    setSelBg(b);
    onChange(selEmoji, b);
  };

  return (
    <div className="flex flex-col items-center gap-4">
      {onModeChange ? (
        <SegmentedControl<AvatarPickerMode>
          aria-label="Kiểu avatar"
          value={activeMode}
          onChange={onModeChange}
          className="w-full"
          options={[
            { value: "emoji", label: "Emoji", icon: <span>😀</span> },
            { value: "photo", label: "Ảnh", icon: <span>🖼️</span> },
          ]}
        />
      ) : null}
      <Avatar
        emoji={selEmoji}
        bg={selBg}
        path={activeMode === "photo" ? path : undefined}
        size="xl"
        className="animate-pop"
      />
      {activeMode === "photo" && onPickImage ? (
        <div className="flex w-full flex-col gap-2">
          <Button
            variant="surface"
            full
            loading={imageBusy}
            onClick={onPickImage}
          >
            {path ? "Đổi ảnh" : "Chọn ảnh"}
          </Button>
          {path && onRemoveImage ? (
            <Button
              variant="danger"
              full
              disabled={imageBusy}
              onClick={onRemoveImage}
            >
              Xoá ảnh
            </Button>
          ) : null}
          <p className="px-1 text-[11px] font-medium text-foreground/45">
            Ảnh lưu riêng tư trong app — emoji vẫn dùng khi ảnh lỗi hoặc bị xoá.
          </p>
        </div>
      ) : null}
      {activeMode === "emoji" ? (
        <>
      <div className="w-full">
        <p className="mb-2 px-1 text-xs font-bold text-foreground/60">
          Chọn nhân vật của bạn
        </p>
        <div className="grid grid-cols-6 gap-2">
          {EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => pickEmoji(e)}
              aria-label={`Chọn ${e}`}
              className={cn(
                "flex h-11 items-center justify-center rounded-2xl border text-2xl transition-all active:scale-90",
                e === selEmoji
                  ? "border-accent bg-accent/15 shadow-md scale-105"
                  : "border-line bg-surface-2/60 hover:bg-surface-2",
              )}
            >
              {e}
            </button>
          ))}
        </div>
      </div>
      <div className="w-full">
        <p className="mb-2 px-1 text-xs font-bold text-foreground/60">
          Màu nền
        </p>
        <div className="flex flex-wrap gap-2">
          {AVATAR_BGS.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => pickBg(b)}
              aria-label="Chọn màu nền"
              className={cn(
                "h-9 w-9 rounded-full border-2 shadow-inner transition-transform active:scale-90",
                b === selBg
                  ? "scale-110 border-accent"
                  : "border-transparent",
              )}
              style={{ background: b }}
            />
          ))}
        </div>
      </div>
        </>
      ) : null}
    </div>
  );
}
