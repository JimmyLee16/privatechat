"use client";

// Nút điều khiển trong cuộc gọi — mic / camera / loa ngoài / kết thúc.
// Touch target ≥56px (chuẩn mobile). Đọc state trực tiếp từ callStore.

import { useCall, useCallStore } from "@/lib/stores/call";
import { callEngine } from "@/lib/call/use-call";
import { Icon, type IconName } from "@/components/ui/Icon";
import { showToast } from "@/lib/push/toast";

interface CtrlBtnProps {
  label: string;
  icon: IconName;
  active?: boolean;
  danger?: boolean;
  /** Disabled-mềm — vẫn click được (hiện toast) nhưng giảm opacity. */
  dimmed?: boolean;
  onClick: () => void;
  ariaLabel: string;
}

function CtrlBtn({ label, icon, active, danger, dimmed, onClick, ariaLabel }: CtrlBtnProps) {
  return (
    <div className={`flex flex-col items-center gap-1 ${dimmed ? "opacity-40" : ""}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-pressed={active}
        aria-disabled={dimmed}
        onClick={onClick}
        className={`flex h-14 w-14 items-center justify-center rounded-full shadow-md transition-all duration-150 active:scale-95 ${
          danger
            ? "bg-rose-500 text-white hover:bg-rose-600"
            : active
              ? "bg-sky-300 text-slate-900"
              : "bg-white/10 text-slate-100 hover:bg-white/20"
        }`}
      >
        <Icon name={icon} size={24} />
      </button>
      <span
        className={`text-[11px] ${active ? "font-semibold text-sky-300" : "text-slate-300"}`}
      >
        {label}
      </span>
    </div>
  );
}

export function CallControls() {
  const { media, hangup, toggleMute, toggleCam } = useCall();
  const muted = useCallStore((s) => s.muted);
  const camOn = useCallStore((s) => s.camOn);
  const speakerOn = useCallStore((s) => s.speakerOn);
  const outputSwitchable = useCallStore((s) => s.outputSwitchable);

  return (
    <div className="flex w-full flex-col items-center gap-4">
      <div className="flex w-full items-center justify-between px-2">
        <CtrlBtn
          ariaLabel={muted ? "Bật mic" : "Tắt mic"}
          label={muted ? "Mic tắt" : "Mic bật"}
          icon={muted ? "mic-off" : "mic"}
          active={muted}
          onClick={toggleMute}
        />
        {media === "video" && (
          <CtrlBtn
            ariaLabel={camOn ? "Tắt camera" : "Bật camera"}
            label={camOn ? "Video bật" : "Video tắt"}
            icon={camOn ? "video" : "video-off"}
            active={!camOn}
            onClick={toggleCam}
          />
        )}
        <CtrlBtn
          ariaLabel="Loa ngoài"
          label={speakerOn ? "Loa ngoài" : "Loa trong"}
          icon={speakerOn ? "volume-2" : "volume-1"}
          active={speakerOn}
          dimmed={!outputSwitchable}
          onClick={
            outputSwitchable
              ? callEngine.toggleSpeaker
              : () =>
                  showToast({
                    title:
                      "Thiết bị không hỗ trợ đổi loa (cần iOS 26+ trên iPhone)",
                  })
          }
        />
      </div>
      {/* End call — đỏ, giữa, to */}
      <button
        type="button"
        aria-label="Kết thúc cuộc gọi"
        onClick={hangup}
        className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-500 text-white shadow-xl shadow-rose-500/30 transition-all duration-150 hover:bg-rose-600 active:scale-95"
      >
        <Icon name="phone-off" size={30} />
      </button>
    </div>
  );
}
