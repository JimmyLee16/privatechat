"use client";
import { Icon } from "@/components/ui/Icon";
import { useKeyboard } from "@/lib/hooks/use-keyboard";
import { cn } from "@/lib/utils/cn";
import { showToast } from "@/lib/push/toast";
import type { Msg, OutFile } from "@/lib/stores/chat";
import { useEffect, useRef, useState } from "react";
import { AttachmentPicker } from "./AttachmentPicker";
import { MediaPickerSheet } from "./MediaPickerSheet";
import { ReplyPreviewBar } from "./ReplyPreviewBar";
import type { StickerRef } from "@/lib/chat/stickers";
import {
  MAX_ATTACH_BYTES,
  MAX_VOICE_DURATION_MS,
} from "@/lib/chat/attachments";

function fmtRec(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Chọn mimeType MediaRecorder tốt nhất — iOS Safari chỉ hiểu audio/mp4. */
function pickAudioMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) =>
    MediaRecorder.isTypeSupported(m),
  );
}

/** Composer dưới chat — pill auto-grow, [+] attach, emoji, send gradient,
 *  quiet-hours, chế độ chỉnh sửa (prefill plaintext + bar riêng) */
export function ComposerBar({
  onSend,
  onTyping,
  replyTo,
  replySenderLabel,
  onCancelReply,
  editing,
  onCancelEdit,
  onSendFiles,
  onSendVoice,
  onSendSticker,
  onPickGame,
  quietBlocked,
  quietUntil = "06:00",
}: {
  onSend: (text: string, replyTo?: string | null) => void;
  onTyping?: () => void;
  replyTo?: Msg | null;
  replySenderLabel?: string;
  onCancelReply?: () => void;
  /** tin đang chỉnh sửa — prefill composer, submit route sang editMessage */
  editing?: Msg | null;
  onCancelEdit?: () => void;
  /** files từ AttachmentPicker → store.sendFiles */
  onSendFiles?: (files: OutFile[]) => void;
  /** voice blob → store.sendFiles (mime audio/*, duration_ms) */
  onSendVoice?: (blob: Blob, durationMs: number) => void;
  /** sticker pick → store.sendSticker */
  onSendSticker?: (s: StickerRef) => void;
  /** 🎮 trong AttachmentPicker → mở GamePickerSheet ở cha (cần convId) */
  onPickGame?: () => void;
  /** child_controls quiet hours — server chặn insert, UI khoá composer */
  quietBlocked?: boolean;
  quietUntil?: string;
}) {
  const [text, setText] = useState("");
  const [attachOpen, setAttachOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recStart, setRecStart] = useState<number | null>(null);
  const [recMs, setRecMs] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const recChunks = useRef<Blob[]>([]);
  const recTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const recLimitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const kb = useKeyboard();

  // Prefill khi vào edit mode — render-phase adjust (pattern React chính
  // thức, tránh setState-in-effect). Huỷ edit giữ nguyên draft.
  const [prevEditing, setPrevEditing] = useState<Msg | null>(null);
  if (editing !== prevEditing) {
    setPrevEditing(editing ?? null);
    if (editing?.plaintext) setText(editing.plaintext);
  }

  useEffect(() => {
    if (editing) {
      const el = taRef.current;
      el?.focus();
      if (el) {
        el.style.height = "auto";
        el.style.height = Math.min(el.scrollHeight, 120) + "px";
      }
    }
  }, [editing]);

  const autoGrow = () => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 120) + "px";
  };

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    onSend(t, replyTo?.id ?? null);
    setText("");
    onCancelReply?.();
    onCancelEdit?.();
    requestAnimationFrame(() => {
      if (taRef.current) taRef.current.style.height = "auto";
    });
    setEmojiOpen(false);
  };

  const recording = recStart !== null;

  const startRecording = async () => {
    if (!onSendVoice || recRef.current) return;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickAudioMime();
      const rec = new MediaRecorder(
        stream,
        mime ? { mimeType: mime } : undefined,
      );
      recChunks.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size) recChunks.current.push(e.data);
      };
      rec.start(250); // chunk mỗi 250ms
      recRef.current = rec;
      // eslint-disable-next-line react-hooks/purity -- timestamp chỉ chạy từ click ghi âm, không chạy trong render.
      recStartRef.current = Date.now();
      setRecStart(recStartRef.current);
      setRecMs(0);
      recTimer.current = setInterval(
        () =>
          setRecMs(
            Math.min(
              MAX_VOICE_DURATION_MS,
              Date.now() - (recStartRef.current ?? Date.now()),
            ),
          ),
        500,
      );
      // Không vứt bản thu khi chạm cap: dừng + gửi đúng 5 phút và báo rõ.
      recLimitTimer.current = setTimeout(() => {
        recLimitTimer.current = null;
        showToast("🎤 Đã đạt 5 phút — dừng và gửi tin nhắn thoại");
        stopRecording(true);
      }, MAX_VOICE_DURATION_MS);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      showToast("🎤 Không truy cập được mic — kiểm tra quyền");
    }
  };

  const recStartRef = useRef<number | null>(null);

  const stopRecording = (sendIt: boolean) => {
    const rec = recRef.current;
    if (recTimer.current) {
      clearInterval(recTimer.current);
      recTimer.current = null;
    }
    if (recLimitTimer.current) {
      clearTimeout(recLimitTimer.current);
      recLimitTimer.current = null;
    }
    const started = recStartRef.current;
    setRecStart(null);
    setRecMs(0);
    if (!rec) return;
    if (rec.state === "inactive") {
      rec.stream.getTracks().forEach((t) => t.stop());
      recRef.current = null;
      return;
    }
    rec.onstop = () => {
      rec.stream.getTracks().forEach((t) => t.stop());
      if (sendIt && started != null) {
        const blob = new Blob(recChunks.current, {
          type: rec.mimeType || "audio/webm",
        });
        const durationMs = Math.min(
          MAX_VOICE_DURATION_MS,
          Date.now() - started,
        );
        if (blob.size > MAX_ATTACH_BYTES) {
          showToast("🎤 Tin nhắn thoại vượt 50MB — không thể gửi");
        } else if (blob.size > 200) {
          onSendVoice?.(blob, durationMs);
        } else {
          showToast("🎤 Thu âm quá ngắn");
        }
      }
      recChunks.current = [];
      recRef.current = null;
    };
    rec.stop();
  };

  // dọn recorder/timer khi unmount
  useEffect(
    () => () => {
      if (recTimer.current) clearInterval(recTimer.current);
      if (recLimitTimer.current) clearTimeout(recLimitTimer.current);
      if (recRef.current) {
        recRef.current.onstop = null;
        recRef.current.stream.getTracks().forEach((t) => t.stop());
        if (recRef.current.state !== "inactive") recRef.current.stop();
      }
    },
    [],
  );

  /* Quiet hours — composer disabled */
  if (quietBlocked) {
    return (
      <div className="shrink-0 border-t border-line bg-background/95 px-3 py-3 backdrop-blur-lg safe-bottom">
        <div className="flex h-12 items-center justify-center gap-2 rounded-full border border-line bg-surface-2 text-[13px] font-bold text-foreground/50 select-none">
          🌙 Ngoài giờ cho phép — quay lại lúc {quietUntil}
        </div>
      </div>
    );
  }

  return (
    <div
      className="shrink-0 border-t border-line bg-background/95 px-3 pt-2 backdrop-blur-lg safe-bottom"
      style={kb > 0 ? { paddingBottom: kb } : undefined}
    >
      {editing ? (
        <div className="animate-fade-in mx-1 mb-2 flex items-center gap-2.5 rounded-2xl border border-line bg-surface px-3 py-2 shadow-sm">
          <span className="conv-accent-bg h-8 w-1 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="conv-accent text-[11px] font-extrabold">
              Chỉnh sửa tin nhắn
            </div>
            <div className="truncate text-[12px] font-medium text-foreground/60">
              {editing.plaintext}
            </div>
          </div>
          <button
            type="button"
            aria-label="Huỷ chỉnh sửa"
            onClick={onCancelEdit}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground/40 hover:bg-surface-2 active:scale-90"
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      ) : replyTo ? (
        <ReplyPreviewBar
          msg={replyTo}
          senderLabel={replySenderLabel ?? "tin nhắn"}
          onCancel={onCancelReply ?? (() => {})}
        />
      ) : null}

      {/* emoji + sticker sheet — emoji insert vào composer, sticker gửi luôn */}
      <MediaPickerSheet
        open={emojiOpen}
        onClose={() => setEmojiOpen(false)}
        onPickEmoji={(u) => {
          setText((t) => t + u);
          taRef.current?.focus();
          autoGrow();
        }}
        onPickSticker={(s) => {
          onSendSticker?.(s);
          setEmojiOpen(false);
        }}
      />

      {recording ? (
        <div className="flex items-center gap-2 pb-2">
          <button
            type="button"
            aria-label="Huỷ ghi âm"
            onClick={() => stopRecording(false)}
            className="mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-red-400 transition-all active:scale-95"
          >
            <Icon name="trash" size={19} />
          </button>
          <div className="flex h-12 flex-1 items-center gap-2.5 rounded-[24px] border border-red-400/40 bg-red-500/10 px-4">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
            <span className="text-[15px] font-extrabold tabular-nums text-red-400">
              {fmtRec(recMs)}
            </span>
            <span className="truncate text-[12px] font-medium text-foreground/50">
              Đang ghi âm…
            </span>
          </div>
          <button
            type="button"
            aria-label="Gửi tin nhắn thoại"
            onClick={() => stopRecording(true)}
            className="conv-own mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-lg transition-all active:scale-90"
          >
            <Icon name="send" size={19} className="ml-0.5" />
          </button>
        </div>
      ) : (
      <form
        className="flex items-end gap-2 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <button
          type="button"
          aria-label="Đính kèm"
          onClick={() => setAttachOpen(true)}
          disabled={!!editing}
          className="mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 transition-all hover:text-foreground active:scale-95 disabled:opacity-35"
        >
          <Icon name="plus" size={22} />
        </button>

        <div className="relative flex flex-1 items-end rounded-[24px] border border-line bg-surface transition-colors focus-within:border-[var(--conv-accent,var(--accent))]">
          <textarea
            ref={taRef}
            rows={1}
            value={text}
            enterKeyHint="send"
            onChange={(e) => {
              setText(e.target.value);
              autoGrow();
              onTyping?.();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Tin nhắn…"
            aria-label="Soạn tin nhắn"
            className="max-h-[120px] w-full resize-none bg-transparent py-2.5 pr-10 pl-4 text-[15px] font-medium text-foreground outline-none placeholder:text-foreground/40"
          />
          <button
            type="button"
            aria-label="Chọn emoji"
            onClick={() => setEmojiOpen((o) => !o)}
            className={cn(
              "absolute right-2 bottom-1.5 flex h-8 w-8 items-center justify-center rounded-full transition-all active:scale-90",
              emojiOpen ? "conv-accent" : "text-foreground/40 hover:text-foreground/70",
            )}
          >
            <Icon name="smile" size={21} />
          </button>
        </div>

        {text.trim() ? (
          <button
            type="submit"
            aria-label="Gửi tin nhắn"
            className={cn(
              "conv-own mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-lg transition-all",
              "active:scale-90",
            )}
          >
            <Icon name="send" size={19} className="ml-0.5" />
          </button>
        ) : onSendVoice ? (
          <button
            type="button"
            aria-label="Ghi âm tin nhắn thoại"
            onClick={() => void startRecording()}
            disabled={!!editing}
            className="mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-foreground/70 transition-all hover:text-foreground active:scale-95 disabled:opacity-35"
          >
            <Icon name="mic" size={20} />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Gửi tin nhắn"
            disabled
            className="conv-own mb-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full shadow-lg opacity-35"
          >
            <Icon name="send" size={19} className="ml-0.5" />
          </button>
        )}
      </form>
      )}

      <AttachmentPicker
        open={attachOpen}
        onClose={() => setAttachOpen(false)}
        onFiles={onSendFiles}
        onGame={onPickGame}
      />
    </div>
  );
}
