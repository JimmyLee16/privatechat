"use client";
// BattleshipBoard — bắn tàu 10×10 commit–reveal.
//
// Setup: layout random sẵn (🎲 đổi) → ✔ commit hash + lưu {nonce, layout}
// Dexie. Battle: mobile = tab 🚢 Tàu mình / 🎯 Bắn địch (ô ~30px đọc được),
// md+ = 2 lưới cạnh nhau. Report TỰ ĐỘNG khi tới lượt trả lời. Kết thúc →
// AUTO reveal layout cho engine recount.
//
// C5: SeaGrid DOM → SeaCanvas 2D (./battleship-sea) — hooks/Dexie/
// auto-report/auto-reveal/nút/tab/status GIỮ NGUYÊN (containment —
// docs/games-polish-plan.md §4.C5).
// W6-A3: ô slate rời → hạm đội 5 tàu procedural (clusterShips +
// drawShipShape trong sea module) — CHỈ đổi lớp vẽ tàu.

import { cn } from "@/lib/utils/cn";
import { playSfx } from "@/components/games/fx";
import { easeOutCubic, reducedMotion } from "@/lib/games/canvas";
import {
  commitOf,
  loadGameSecret,
  newNonce,
  saveGameSecret,
} from "@/lib/games/secrets";
import {
  isValidBattleshipLayout,
  randomBattleshipLayout,
  type BattleshipState,
} from "@/lib/games/engines/battleship";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  SEA_FADE_MS,
  SHIP_ALPHA,
  SHIP_BATTLE_ALPHA,
  SHIP_DIM_ALPHA,
  SeaCanvas,
  clusterShips,
  drawShipShape,
  paintHitMark,
  paintMissMark,
  type SeaRect,
  type Ship,
} from "./battleship-sea";

interface Secret {
  nonce: string;
  layout: number[];
}

const shipKey = (ship: Ship) => ship.cells.join("-");
const sunkShipKeys = (fleet: Ship[], shots: Map<number, boolean | null>) =>
  new Set(
    fleet
      .filter((ship) => ship.cells.every((cell) => shots.get(cell) === true))
      .map(shipKey),
  );

export function BattleshipBoard({
  state,
  sessionId,
  mySeat,
  active,
  onCommit,
  onFire,
  onReport,
  onReveal,
}: {
  state: BattleshipState;
  sessionId: string;
  mySeat: number;
  active: boolean;
  onCommit: (hash: string) => void;
  onFire: (cell: number) => void;
  onReport: (hit: boolean) => void;
  onReveal: (layout: number[], nonce: string) => void;
}) {
  const key = `bs:${sessionId}`;
  const [layout, setLayout] = useState<number[] | null>(null);
  const [nonce, setNonce] = useState<string | null>(null);
  const [tab, setTab] = useState<"fleet" | "sea">("sea");
  const reportedShot = useRef(-1);
  const revealed = useRef(false);

  // Nếu optimistic report/reveal bị rollback (seq_conflict), mở lại quyền
  // auto-submit thay vì giữ ref "đã gửi" và kẹt ván. Đổi session cũng reset.
  useEffect(() => {
    const reported = state.shots[reportedShot.current];
    if (reportedShot.current >= 0 && (!reported || reported.hit === null)) {
      reportedShot.current = -1;
    }
    if (state.phase === "commit") {
      reportedShot.current = -1;
      revealed.current = false;
    } else if (
      revealed.current &&
      state.phase === "reveal" &&
      !state.reveals[mySeat]
    ) {
      revealed.current = false;
    }
  }, [state.shots, state.phase, state.reveals, mySeat]);

  // load/create layout+nonce từ Dexie (idempotent — reload vẫn cùng tàu)
  useEffect(() => {
    let alive = true;
    void loadGameSecret<Secret>(key).then(async (s) => {
      if (!alive) return;
      if (s?.layout && s.nonce && isValidBattleshipLayout(s.layout)) {
        setLayout(s.layout);
        setNonce(s.nonce);
        return;
      }
      const l = randomBattleshipLayout();
      const n = newNonce();
      await saveGameSecret(key, { layout: l, nonce: n } satisfies Secret);
      if (alive) {
        setLayout(l);
        setNonce(n);
      }
    });
    return () => {
      alive = false;
    };
  }, [key]);

  const myShips = useMemo(() => new Set(layout ?? []), [layout]);
  const myShots = useMemo(
    () => new Map(state.shots.filter((s) => s.seat === mySeat).map((s) => [s.cell, s.hit])),
    [state.shots, mySeat],
  );
  const oppShots = useMemo(
    () => new Map(state.shots.filter((s) => s.seat !== mySeat).map((s) => [s.cell, s.hit])),
    [state.shots, mySeat],
  );

  // W6-A3 (chỉ render): gom 17 ô flat → 5 tàu liền, useMemo 1 lần theo
  // layout/reveals. myShips Set bên trên vẫn là nguồn lookup cho logic
  // auto-report — fleet không đụng flow commit-reveal.
  const myFleet = useMemo(() => clusterShips(layout ?? []), [layout]);
  const oppLayout = state.reveals[1 - mySeat];
  const oppFleet = useMemo(
    () => (oppLayout ? clusterShips(oppLayout) : null),
    [oppLayout],
  );
  const mySunk = useMemo(() => sunkShipKeys(myFleet, oppShots), [myFleet, oppShots]);
  const oppSunk = useMemo(
    () => (oppFleet ? sunkShipKeys(oppFleet, myShots) : new Set<string>()),
    [oppFleet, myShots],
  );

  // AUTO-report: tới lượt mình trả lời phát bắn cuối — máy mình tự tính
  useEffect(() => {
    if (!active || !layout || state.phase !== "battle") return;
    if (state.awaitKind !== "report" || state.awaitSeat !== mySeat) return;
    const idx = state.shots.length - 1;
    if (idx < 0 || reportedShot.current === idx) return;
    const shot = state.shots[idx];
    if (!shot || shot.hit !== null) return;
    reportedShot.current = idx;
    onReport(myShips.has(shot.cell));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.shots, state.awaitKind, state.awaitSeat, layout, active]);

  // AUTO-reveal khi ván xong
  useEffect(() => {
    if (!active || state.phase !== "reveal" || state.reveals[mySeat]) return;
    if (revealed.current || !layout || !nonce) return;
    revealed.current = true;
    onReveal(layout, nonce);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase, state.reveals[mySeat], layout, nonce, active]);

  // Âm thanh chỉ chạy cho report MỚI sau mount; reload/replay không bắn lại SFX.
  const shotSoundState = useRef(
    state.shots.map((shot) => (shot.hit === null ? "?" : shot.hit ? "H" : "M")).join("|"),
  );
  useEffect(() => {
    const next = state.shots
      .map((shot) => (shot.hit === null ? "?" : shot.hit ? "H" : "M"))
      .join("|");
    const previous = shotSoundState.current.split("|");
    if (next !== shotSoundState.current) {
      state.shots.forEach((shot, i) => {
        if (shot.hit === null) return;
        const before = previous[i];
        if (before !== "?" && before !== undefined) return;
        playSfx(shot.hit ? "explosion" : "drop");
      });
    }
    shotSoundState.current = next;
  }, [state.shots]);

  const seenSunk = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (seenSunk.current === null) {
      seenSunk.current = new Set(mySunk);
      return;
    }
    for (const key of mySunk) {
      if (
        !seenSunk.current.has(key) &&
        (state.phase === "battle" || state.phase === "reveal")
      ) {
        playSfx("hit");
      }
    }
    seenSunk.current = new Set(mySunk);
  }, [mySunk, state.phase]);

  const winHandled = useRef(state.done);
  useEffect(() => {
    if (!state.done) {
      winHandled.current = false;
      return;
    }
    if (!winHandled.current) {
      if (state.hits[mySeat] >= 17) playSfx("win");
      winHandled.current = true;
    }
  }, [state.done, state.hits, mySeat]);

  // ---- C5 render-FX (chỉ phục vụ vẽ canvas — không đụng logic ván) ----
  // đạn mới nhất: vòng nổ/ripple vẽ đúng 1 lần khi report về — không replay
  // khi reload (seenShots chốt số shots có sẵn ngay lúc mount)
  const lastShotFx = useRef<{
    idx: number;
    seat: number;
    hit: boolean;
    t0: number;
  } | null>(null);
  const seenShots = useRef(-1);
  const sawBattle = useRef(false);
  const phaseOutAt = useRef<number | null>(null); // lần vẽ đầu sau battle

  useEffect(() => {
    if (seenShots.current === -1) seenShots.current = state.shots.length;
  }, [state.shots]);
  useEffect(() => {
    if (state.phase === "battle") sawBattle.current = true;
  }, [state.phase]);

  /** tuổi FX (ms) của shot MỚI NHẤT do `seat` bắn — null = đã xong/đã có sẵn. */
  const fxAge = (seat: number, now: number, hit: boolean): number | null => {
    if (reducedMotion()) return null;
    // fallback: paint có thể chạy trước effect mount (child-before-parent)
    if (seenShots.current === -1) seenShots.current = state.shots.length;
    const idx = state.shots.length - 1;
    const last = state.shots[idx];
    if (!last || last.seat !== seat || last.hit === null) return null;
    if (idx < seenShots.current) return null;
    if (lastShotFx.current?.idx !== idx) {
      lastShotFx.current = { idx, seat, hit: last.hit, t0: now };
    }
    const fx = lastShotFx.current;
    return fx.hit === hit ? now - fx.t0 : null;
  };

  /** alpha tàu: battle/commit = rõ; reveal/done mờ dần về SHIP_DIM_ALPHA
   *  (t0 chốt ở lần vẽ đầu sau battle — canvas-land; reload thẳng vào
   *  reveal/done thì coi như đã mờ xong, khỏi kẹt alpha cao). */
  const shipAlpha = (now: number): number => {
    if (state.phase === "battle" || state.phase === "commit") return SHIP_ALPHA;
    if (phaseOutAt.current === null) {
      phaseOutAt.current = sawBattle.current ? now : now - SEA_FADE_MS - 1;
    }
    if (reducedMotion()) return SHIP_DIM_ALPHA;
    const k = Math.min(1, (now - phaseOutAt.current) / SEA_FADE_MS);
    return SHIP_ALPHA - (SHIP_ALPHA - SHIP_DIM_ALPHA) * easeOutCubic(k);
  };

  if (!layout) {
    return (
      <div className="flex h-40 items-center justify-center">
        <span className="animate-pulse text-3xl">🚢</span>
      </div>
    );
  }

  /* ---- setup: xem lại đội hình + commit ---- */
  if (state.phase === "commit") {
    const committed = state.commits[mySeat] !== null;
    return (
      <div className="mx-auto flex w-full max-w-[380px] flex-col items-center gap-4">
        <div className="w-full">
          <SeaCanvas
            label="🚢 Đội hình của bạn (đối thủ không thấy)"
            paint={(ctx, i, r) => {
              for (const s of myFleet) {
                if (s.cells[0] === i) drawShipShape(ctx, s, r, "setup");
              }
            }}
          />
        </div>
        {committed ? (
          <p className="rounded-2xl border border-line bg-surface px-6 py-4 text-center text-[14px] font-bold text-foreground/60">
            ✅ Đã đặt tàu — chờ bạn kia…
          </p>
        ) : (
          <div className="flex gap-3">
            <button
              type="button"
              disabled={!nonce}
              onClick={async () => {
                if (!nonce) return;
                const l = randomBattleshipLayout();
                await saveGameSecret(key, { layout: l, nonce });
                setLayout(l);
              }}
              className="flex h-12 items-center gap-2 rounded-full border border-line bg-surface-2 px-6 text-[14px] font-bold transition-all active:scale-95"
            >
              🎲 Đổi vị trí
            </button>
            <button
              type="button"
              disabled={!active || !nonce}
              onClick={() => {
                if (!nonce) return;
                onCommit(commitOf(layout.join(","), nonce));
              }}
              className="conv-own flex h-12 items-center rounded-full px-7 text-[14px] font-extrabold text-white shadow-lg transition-all active:scale-95 disabled:opacity-50"
            >
              ✔ Đặt tàu xong
            </button>
          </div>
        )}
      </div>
    );
  }

  /* ---- battle / reveal / done ---- */
  const canFire =
    active &&
    state.phase === "battle" &&
    state.awaitKind === "fire" &&
    state.awaitSeat === mySeat;

  const fire = (cell: number) => {
    if (!canFire || myShots.has(cell)) return;
    onFire(cell);
  };

  const inBattle = state.phase === "battle";

  // grid 1: hạm đội mình vẽ LIỀN (battle mờ nhẹ dưới đạn; reveal/done
  // sinking theo fade shipAlpha sẵn có, cap đầu = battle alpha để không
  // nhảy sáng lúc chuyển phase) + đạn đối thủ (FX đạn của seat đối thủ)
  const paintFleet = (ctx: CanvasRenderingContext2D, i: number, r: SeaRect) => {
    const now = performance.now();
    if (inBattle) {
      for (const s of myFleet) {
        if (s.cells[0] === i)
          drawShipShape(ctx, s, r, "battle", undefined, mySunk.has(shipKey(s)));
      }
    } else {
      const a = Math.min(shipAlpha(now), SHIP_BATTLE_ALPHA);
      for (const s of myFleet) {
        if (s.cells[0] === i)
          drawShipShape(ctx, s, r, "sinking", a, mySunk.has(shipKey(s)));
      }
    }
    const shot = oppShots.get(i);
    if (shot === true) {
      paintHitMark(ctx, r, fxAge(1 - mySeat, now, true), i);
    } else if (shot === false) {
      paintMissMark(ctx, r, fxAge(1 - mySeat, now, false));
    }
  };

  // grid 2: đạn mình bắn + hạm đội địch khi đã reveal (sinking fade 1.4s
  // của C5 — pop 0.9 rồi mờ dần như cũ)
  const paintSea = (ctx: CanvasRenderingContext2D, i: number, r: SeaRect) => {
    const now = performance.now();
    if (oppFleet) {
      const a = shipAlpha(now);
      for (const s of oppFleet) {
        if (s.cells[0] === i)
          drawShipShape(ctx, s, r, "sinking", a, oppSunk.has(shipKey(s)));
      }
    }
    const shot = myShots.get(i);
    if (shot === true) {
      paintHitMark(ctx, r, fxAge(mySeat, now, true), i);
    } else if (shot === false) {
      paintMissMark(ctx, r, fxAge(mySeat, now, false));
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3">
      <div className="flex items-center justify-center gap-3">
        <span
          className={cn(
            "rounded-full px-4 py-1.5 text-[12px] font-extrabold",
            canFire ? "bg-accent text-accent-ink" : "bg-sky-900/60 text-sky-200/60",
          )}
        >
          {canFire
            ? "🎯 Tới lượt bạn bắn!"
            : state.phase === "battle"
              ? state.awaitKind === "report" && state.awaitSeat === mySeat
                ? "💥 Đang trả lời phát bắn…"
                : "⏳ Chờ bạn kia…"
              : state.phase === "reveal"
                ? "🔍 Đang kiểm tra tàu…"
                : "🏁 Ván kết thúc"}
        </span>
      </div>

      {/* mobile: tab đổi lưới — desktop: 2 lưới cạnh nhau */}
      <div className="flex justify-center gap-2 md:hidden">
        {(
          [
            { id: "fleet", label: "🚢 Tàu mình" },
            { id: "sea", label: "🎯 Bắn địch" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              "h-11 rounded-full px-4 text-[12px] font-extrabold transition-all active:scale-95",
              tab === t.id
                ? "bg-cyan-500/80 text-white shadow-md"
                : "bg-sky-900/50 text-sky-200/50",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex gap-3 overflow-x-auto pb-1 sm:gap-5">
        <SeaCanvas
          label="🚢 Tàu mình"
          dim
          className={cn(tab !== "fleet" && "hidden md:block")}
          animated={inBattle}
          paint={paintFleet}
        />
        <SeaCanvas
          label={canFire ? "🎯 Bắn vào đây!" : "🌊 Biển địch"}
          className={cn(tab !== "sea" && "hidden md:block")}
          onTap={canFire ? fire : undefined}
          animated={inBattle}
          paint={paintSea}
        />
      </div>

      <p className="text-center text-[11px] font-semibold text-sky-200/40">
        💥 trúng · 🌊 trượt — hạ chìm cả 5 tàu đối thủ để thắng
      </p>
    </div>
  );
}
