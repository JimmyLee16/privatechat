"use client";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Sheet } from "@/components/ui/Sheet";
import { showToast } from "@/lib/push/toast";
import type { OutFile } from "@/lib/stores/chat";
import {
  isActivePreviewMime,
  MAX_ATTACH_BYTES,
  MAX_ATTACH_FILES,
  MAX_ATTACH_TOTAL_BYTES,
} from "@/lib/chat/attachments";
import { useGamesEnabled } from "@/lib/games/enabled";
import { useRef } from "react";

export type AttachmentKind = "image" | "file" | "camera";

const OPTIONS: { kind: AttachmentKind; icon: IconName; emojiBg: string; label: string; hint: string }[] = [
  { kind: "image", icon: "image", emojiBg: "bg-purple-500/15 text-purple-400", label: "Ảnh", hint: "Chọn từ thư viện" },
  { kind: "camera", icon: "camera", emojiBg: "bg-sky-500/15 text-sky-400", label: "Camera", hint: "Chụp ảnh mới" },
  { kind: "file", icon: "file", emojiBg: "bg-emerald-500/15 text-emerald-400", label: "Tài liệu", hint: "PDF, văn bản…" },
];

/** Sheet [+] trong composer — file inputs thật → OutFile[] lên store,
 *  encrypt+upload E2E trong sendFiles (lib/chat/attachments). */
export function AttachmentPicker({
  open,
  onClose,
  onPick,
  onFiles,
  onGame,
}: {
  open: boolean;
  onClose: () => void;
  onPick?: (kind: AttachmentKind) => void;
  /** files đã chọn → store.sendFiles (encrypt + upload + send) */
  onFiles?: (files: OutFile[]) => void;
  /** 🎮 → mở GamePickerSheet (đóng sheet này trước) */
  onGame?: () => void;
}) {
  const imageRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // parent tắt games_enabled → ẩn nút 🎮 (gate client-side như calls)
  const gamesOn = useGamesEnabled();

  const pick = (kind: AttachmentKind) => {
    onPick?.(kind);
    const input =
      kind === "image" ? imageRef : kind === "camera" ? cameraRef : fileRef;
    input.current?.click();
    // sheet giữ mở cho tới khi file về (onChange) hoặc user cancel picker
  };

  const onChange = (list: FileList | null) => {
    onClose();
    if (!list?.length || !onFiles) return;
    const files: OutFile[] = [];
    const warnings: string[] = [];
    let totalBytes = 0;
    let oversize = 0;
    let activeMime = 0;
    let tooMany = 0;
    let totalOverflow = 0;

    for (const f of Array.from(list)) {
      if (files.length >= MAX_ATTACH_FILES) {
        tooMany += 1;
      } else if (f.size > MAX_ATTACH_BYTES) {
        oversize += 1;
      } else if (isActivePreviewMime(f.type)) {
        activeMime += 1;
      } else if (totalBytes + f.size > MAX_ATTACH_TOTAL_BYTES) {
        totalOverflow += 1;
      } else {
        totalBytes += f.size;
        files.push({
          blob: f,
          name: f.name || "tep-dinh-kem",
          mime: f.type || "application/octet-stream",
        });
      }
    }
    if (tooMany) warnings.push(`${tooMany} tệp vượt giới hạn 8 tệp/lần`);
    if (oversize) warnings.push(`${oversize} tệp vượt 50MB`);
    if (totalOverflow) warnings.push(`${totalOverflow} tệp làm tổng vượt 100MB`);
    if (activeMime) warnings.push(`${activeMime} tệp SVG/active bị chặn`);
    if (warnings.length) showToast(`⚠️ Đã bỏ qua: ${warnings.join(" · ")}`);
    if (files.length) onFiles(files);
  };

  return (
    <Sheet open={open} onClose={onClose} title="Đính kèm">
      <div className="grid grid-cols-3 gap-2.5 pb-2">
        {OPTIONS.map((o) => (
          <button
            key={o.kind}
            type="button"
            onClick={() => pick(o.kind)}
            className="flex flex-col items-center gap-2 rounded-3xl border border-line bg-surface-2/50 p-4 transition-all active:scale-95 hover:bg-surface-2"
          >
            <span
              className={`flex h-12 w-12 items-center justify-center rounded-2xl ${o.emojiBg}`}
            >
              <Icon name={o.icon} size={24} />
            </span>
            <span className="text-[13px] font-extrabold">{o.label}</span>
            <span className="text-[10px] font-medium text-foreground/45">
              {o.hint}
            </span>
          </button>
        ))}
      </div>
      {onGame && gamesOn !== false ? (
        <button
          type="button"
          onClick={() => {
            onClose();
            onGame();
          }}
          className="mb-2 flex w-full items-center gap-3 rounded-3xl border border-line bg-surface-2/50 p-3.5 transition-all hover:bg-surface-2 active:scale-[0.98]"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-violet-500/15 text-2xl">
            🎮
          </span>
          <span className="flex-1 text-left">
            <span className="block text-[13px] font-extrabold">Trò chơi</span>
            <span className="block text-[10px] font-medium text-foreground/45">
              Caro, Xếp 4… — thách đấu ngay trong chat
            </span>
          </span>
          <Icon name="chevron-right" size={18} className="text-foreground/35" />
        </button>
      ) : null}
      <p className="flex items-center justify-center gap-1 pt-1 pb-1 text-center text-[11px] font-medium text-foreground/45">
        <Icon name="lock" size={12} filled className="text-accent" />
        Mọi tệp được mã hoá đầu-cuối trước khi rời thiết bị
      </p>

      {/* hidden file inputs — upload thật qua onFiles */}
      <input
        ref={imageRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        multiple
        hidden
        onChange={(e) => {
          onChange(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
        capture="environment"
        hidden
        onChange={(e) => {
          onChange(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onChange(e.target.files);
          e.target.value = "";
        }}
      />
    </Sheet>
  );
}
