"use client";
// InvadersGame — arcade canvas 2D: sprites, particles, power-ups và 10 màn.
// Physics deterministic ở lib; mọi Image/SFX/FX ở đây đều là view-only.

import {
  I_BULLET_R,
  I_BOSS_H,
  I_BOSS_W,
  I_COLORS,
  I_ENEMY_H,
  I_ENEMY_W,
  I_H,
  I_POWERUP_R,
  I_SHIP_H,
  I_SHIP_W,
  I_W,
  applyLevel,
  newInvaders,
  setShip,
  startInvaders,
  tickInvaders,
  type Invader,
  type InvaderPowerUpKind,
  type InvadersEvent,
  type InvadersPowerUp,
  type InvadersState,
} from "@/lib/games/solo/invaders";
import { assetUrl, PARTICLES } from "@/lib/games/assets";
import {
  mountGameCanvas,
  reducedMotion,
  withAlpha,
  type GameCanvas,
} from "@/lib/games/canvas";
import {
  FloatingTextManager,
  Juice,
  LevelBanner,
  ParticleSystem,
  playSfx,
} from "@/components/games/fx";
import { LevelSelect } from "@/components/games/levels/LevelSelect";
import { LevelResult } from "@/components/games/levels/LevelResult";
import {
  nextLevelId,
  useLevelProgress,
  type LevelDef,
} from "@/lib/games/levels";
import { invadersLevels } from "@/lib/games/levels/defs/invaders";
import {
  drawSpaceSprite,
  loadSpaceSprites,
  type SpaceSprites,
} from "./invaders-sprites";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as RPointerEvent,
} from "react";

const FIRST_SEED = Date.now();
const C_BG = "#090d1d";
const C_CYAN = "#22d3ee";
const C_ENEMY_BULLET = "#fb7185";
const ALIEN_SPRITES = ["alien1", "alien2", "alien3", "alien4"] as const;
const POWERUP_META: Record<
  InvaderPowerUpKind,
  { color: string; letter: string; label: string; hud: string }
> = {
  double: { color: "#67e8f9", letter: "×2", label: "ĐẠN ĐÔI", hud: "×2 Đạn đôi" },
  rapid: { color: "#fcd34d", letter: "N", label: "BẮN NHANH", hud: "N Bắn nhanh" },
  shield: { color: "#86efac", letter: "K", label: "KHIÊN", hud: "K Khiên" },
};

const STARS = Array.from({ length: 72 }, (_, i) => {
  const depth = i % 3;
  return {
    x: (i * 83 + 19) % I_W,
    y: (i * 47 + 11) % I_H,
    r: 0.45 + depth * 0.4,
    speed: [3, 8, 16][depth]!,
    alpha: 0.2 + depth * 0.18,
  };
});

interface FxTextures {
  spark: HTMLImageElement;
  smoke: HTMLImageElement;
}

interface ViewState {
  score: number;
  lives: number;
  level: number;
  doubleShot: boolean;
  rapidLeft: number;
  shield: boolean;
}

interface ResultView {
  completed: boolean;
  stars: 0 | 1 | 2 | 3;
  title: string;
  stats: { label: string; value: string }[];
}

function viewFrom(state: InvadersState): ViewState {
  return {
    score: state.score,
    lives: state.lives,
    level: state.level,
    doubleShot: state.doubleShot,
    rapidLeft: Math.ceil(state.rapidLeft),
    shield: state.shield,
  };
}

function rr(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  time: number,
  rm: boolean,
) {
  const gradient = ctx.createLinearGradient(0, 0, 0, I_H);
  gradient.addColorStop(0, "#080b1a");
  gradient.addColorStop(0.65, "#111329");
  gradient.addColorStop(1, "#181326");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, I_W, I_H);
  for (const star of STARS) {
    const y = rm ? star.y : (star.y + time * star.speed) % I_H;
    ctx.fillStyle = withAlpha(star.r > 1 ? "#c4b5fd" : "#e0f2fe", star.alpha);
    circle(ctx, star.x, y, star.r);
    if (star.r > 1.2) {
      ctx.fillRect(star.x - 2.5, y - 0.35, 5, 0.7);
      ctx.fillRect(star.x - 0.35, y - 2.5, 0.7, 5);
    }
  }
  ctx.strokeStyle = withAlpha(C_CYAN, 0.14);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(18, I_H - 20);
  ctx.lineTo(I_W - 18, I_H - 20);
  ctx.stroke();
}

function drawFallbackEnemy(
  ctx: CanvasRenderingContext2D,
  enemy: Invader,
  rm: boolean,
) {
  const color = I_COLORS[enemy.row % I_COLORS.length]!;
  ctx.save();
  ctx.translate(enemy.x, enemy.y);
  ctx.shadowColor = color;
  ctx.shadowBlur = rm ? 0 : 9;
  ctx.fillStyle = color;
  rr(ctx, -I_ENEMY_W / 2, -I_ENEMY_H / 2 + 2, I_ENEMY_W, I_ENEMY_H - 4, 4);
  ctx.fill();
  ctx.fillRect(-I_ENEMY_W / 2 - 3, -2, 4, 7);
  ctx.fillRect(I_ENEMY_W / 2 - 1, -2, 4, 7);
  ctx.fillRect(-I_ENEMY_W / 2 + 2, I_ENEMY_H / 2 - 1, 5, 4);
  ctx.fillRect(I_ENEMY_W / 2 - 7, I_ENEMY_H / 2 - 1, 5, 4);
  ctx.shadowBlur = 0;
  ctx.fillStyle = C_BG;
  circle(ctx, -5, -1, 2);
  circle(ctx, 5, -1, 2);
  ctx.restore();
}

function drawEnemy(
  ctx: CanvasRenderingContext2D,
  enemy: Invader,
  sprites: SpaceSprites,
  rm: boolean,
) {
  const spriteName = ALIEN_SPRITES[enemy.row % ALIEN_SPRITES.length]!;
  if (!drawSpaceSprite(ctx, sprites[spriteName], enemy.x, enemy.y, 30, 26)) {
    drawFallbackEnemy(ctx, enemy, rm);
  }
  if (enemy.maxHp > 1) {
    const width = 22;
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(enemy.x - width / 2, enemy.y + 15, width, 3);
    ctx.fillStyle = I_COLORS[enemy.row % I_COLORS.length]!;
    ctx.fillRect(
      enemy.x - width / 2,
      enemy.y + 15,
      width * (enemy.hp / enemy.maxHp),
      3,
    );
  }
}

function drawBoss(
  ctx: CanvasRenderingContext2D,
  state: InvadersState,
  sprites: SpaceSprites,
  rm: boolean,
) {
  const boss = state.boss;
  if (!boss) return;
  ctx.save();
  ctx.shadowColor = "#c084fc";
  ctx.shadowBlur = rm ? 0 : 22;
  if (!drawSpaceSprite(ctx, sprites.boss, boss.x, boss.y, 116, 72)) {
    ctx.fillStyle = "#7c3aed";
    rr(ctx, boss.x - I_BOSS_W / 2, boss.y - I_BOSS_H / 2, I_BOSS_W, I_BOSS_H, 18);
    ctx.fill();
    ctx.fillStyle = "#f0abfc";
    rr(ctx, boss.x - 22, boss.y - 14, 44, 28, 10);
    ctx.fill();
  }
  ctx.restore();

  const barW = 150;
  const barY = boss.y - I_BOSS_H / 2 - 24;
  ctx.fillStyle = "rgba(0,0,0,0.7)";
  rr(ctx, boss.x - barW / 2 - 2, barY - 2, barW + 4, 12, 6);
  ctx.fill();
  const hpGradient = ctx.createLinearGradient(boss.x - barW / 2, 0, boss.x + barW / 2, 0);
  hpGradient.addColorStop(0, "#fb7185");
  hpGradient.addColorStop(1, "#c084fc");
  ctx.fillStyle = hpGradient;
  rr(ctx, boss.x - barW / 2, barY, barW * (boss.hp / boss.maxHp), 8, 4);
  ctx.fill();
  ctx.fillStyle = "#fdf4ff";
  ctx.font = "800 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`BOSS ${boss.hp}/${boss.maxHp}`, boss.x, barY - 5);
}

function drawPowerUp(
  ctx: CanvasRenderingContext2D,
  powerUp: InvadersPowerUp,
  time: number,
  rm: boolean,
) {
  const meta = POWERUP_META[powerUp.kind];
  const pulse = rm ? 1 : 1 + Math.sin(time * 7 + powerUp.id) * 0.06;
  ctx.save();
  ctx.translate(powerUp.x, powerUp.y);
  ctx.scale(pulse, pulse);
  ctx.shadowColor = meta.color;
  ctx.shadowBlur = rm ? 5 : 16;
  ctx.fillStyle = "rgba(15,23,42,0.94)";
  rr(ctx, -I_POWERUP_R, -I_POWERUP_R, I_POWERUP_R * 2, I_POWERUP_R * 2, 9);
  ctx.fill();
  ctx.strokeStyle = meta.color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = meta.color;
  ctx.font = `900 ${powerUp.kind === "double" ? 11 : 14}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(meta.letter, 0, 0.5);
  ctx.restore();
}

function drawFrame(
  gc: GameCanvas,
  cv: HTMLCanvasElement,
  state: InvadersState,
  time: number,
  rm: boolean,
  sprites: SpaceSprites,
  particles: ParticleSystem,
  texts: FloatingTextManager,
  juice: Juice,
) {
  const width = cv.clientWidth;
  const height = cv.clientHeight;
  if (width < 10 || height < 10) return;
  const ctx = gc.ctx;
  ctx.save();
  ctx.scale(width / I_W, height / I_H);
  drawBackground(ctx, time, rm);

  ctx.save();
  juice.applyShake(ctx);
  for (const enemy of state.enemies) {
    if (enemy.alive) drawEnemy(ctx, enemy, sprites, rm);
  }
  drawBoss(ctx, state, sprites, rm);

  for (const bullet of state.playerBullets) {
    if (!drawSpaceSprite(ctx, sprites.laserBlue, bullet.x, bullet.y, 7, 19)) {
      ctx.fillStyle = "#bae6fd";
      ctx.shadowColor = C_CYAN;
      ctx.shadowBlur = rm ? 0 : 9;
      rr(ctx, bullet.x - 2, bullet.y - 8, 4, 16, 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
  for (const bullet of state.enemyBullets) {
    const rotation = -Math.atan2(bullet.vx ?? 0, bullet.vy);
    if (
      !drawSpaceSprite(
        ctx,
        sprites.laserRed,
        bullet.x,
        bullet.y,
        7,
        18,
        rotation,
      )
    ) {
      ctx.fillStyle = C_ENEMY_BULLET;
      ctx.shadowColor = C_ENEMY_BULLET;
      ctx.shadowBlur = rm ? 0 : 9;
      circle(ctx, bullet.x, bullet.y, I_BULLET_R + 0.5);
      ctx.shadowBlur = 0;
    }
  }
  for (const powerUp of state.powerUps) drawPowerUp(ctx, powerUp, time, rm);

  // Engine glow + ship sprite; glow tĩnh vẫn hiển thị ở reduced-motion.
  const { x, y } = state.ship;
  const glow = ctx.createRadialGradient(x, y + 17, 1, x, y + 17, 27);
  glow.addColorStop(0, "rgba(251,146,60,0.72)");
  glow.addColorStop(0.35, "rgba(34,211,238,0.28)");
  glow.addColorStop(1, "rgba(34,211,238,0)");
  ctx.fillStyle = glow;
  circle(ctx, x, y + 17, 27);
  if (!drawSpaceSprite(ctx, sprites.player, x, y, 43, 40)) {
    ctx.fillStyle = C_CYAN;
    ctx.shadowColor = C_CYAN;
    ctx.shadowBlur = rm ? 0 : 14;
    ctx.beginPath();
    ctx.moveTo(x, y - I_SHIP_H / 2 - 3);
    ctx.lineTo(x - I_SHIP_W / 2, y + I_SHIP_H / 2);
    ctx.lineTo(x + I_SHIP_W / 2, y + I_SHIP_H / 2);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ecfeff";
    ctx.beginPath();
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x - 4, y + 4);
    ctx.lineTo(x + 4, y + 4);
    ctx.closePath();
    ctx.fill();
  }
  if (state.shield) {
    ctx.strokeStyle = "rgba(134,239,172,0.85)";
    ctx.lineWidth = 2;
    ctx.shadowColor = "#86efac";
    ctx.shadowBlur = rm ? 0 : 12;
    ctx.beginPath();
    ctx.arc(x, y, 27, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  particles.render(ctx);
  texts.render(ctx);
  ctx.restore();
  juice.renderFlash(ctx, I_W, I_H);
  ctx.restore();
}

function emitFx(
  events: InvadersEvent[],
  particles: ParticleSystem,
  texts: FloatingTextManager,
  juice: Juice,
  textures: FxTextures | null,
) {
  for (const event of events) {
    if (event.type === "kill") {
      const color = event.boss
        ? "#f0abfc"
        : I_COLORS[event.row % I_COLORS.length]!;
      particles.burst(event.x, event.y, {
        count: event.boss ? 48 : 17,
        speed: event.boss ? 230 : 145,
        life: event.boss ? 0.85 : 0.5,
        size: event.boss ? 7 : 4,
        color: [color, "#fef3c7", "#ffffff"],
        gravity: 170,
        drag: 0.95,
        texture: textures?.spark,
        shape: "spark",
      });
      particles.burst(event.x, event.y, {
        count: event.boss ? 12 : 4,
        speed: event.boss ? 80 : 42,
        life: event.boss ? 1 : 0.6,
        size: event.boss ? 13 : 7,
        color: "#94a3b8",
        gravity: -24,
        drag: 0.94,
        texture: textures?.smoke,
      });
      texts.add(String(event.points), event.x, event.y - 10, {
        prefix: "+",
        color,
        size: event.boss ? 24 : 14,
        life: event.boss ? 1.3 : 0.8,
      });
      juice.shake(event.boss ? 8 : 1.4);
      playSfx("explosion");
      navigator.vibrate?.(event.boss ? [50, 30, 70] : 6);
    } else if (event.type === "enemyHit" || event.type === "bossHit") {
      particles.burst(event.x, event.y, {
        count: 4,
        speed: 65,
        life: 0.2,
        size: 2.5,
        color: event.type === "bossHit" ? "#f0abfc" : "#fef3c7",
        gravity: 80,
        texture: textures?.spark,
        shape: "spark",
      });
    } else if (event.type === "playerHit") {
      juice.shake(event.shielded ? 3 : 7);
      juice.flash(event.shielded ? 0.16 : 0.28, event.shielded ? "#86efac" : "#fb7185");
      texts.add(event.shielded ? "KHIÊN CHẶN!" : "-1 MẠNG", event.x, event.y - 28, {
        color: event.shielded ? "#86efac" : "#fda4af",
        size: 13,
      });
      playSfx("hit");
      navigator.vibrate?.(event.shielded ? 20 : 45);
    } else if (event.type === "pickup") {
      const meta = POWERUP_META[event.kind];
      particles.burst(event.x, event.y, {
        count: 14,
        speed: 90,
        life: 0.45,
        size: 4,
        color: meta.color,
        gravity: -30,
        texture: textures?.spark,
      });
      texts.add(meta.label, event.x, event.y - 20, {
        color: meta.color,
        size: 14,
      });
      playSfx("pickup");
      navigator.vibrate?.(12);
    }
  }
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function InvadersGame({
  onOver,
}: {
  onOver: (score: number, detail?: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<InvadersState>(newInvaders(FIRST_SEED, invadersLevels[0]));
  const defRef = useRef<LevelDef>(invadersLevels[0]);
  const reported = useRef(false);
  const runId = useRef(0);
  const dragId = useRef<number | null>(null);
  const pausedRef = useRef(false);
  const bannerRef = useRef(false);
  const spritesRef = useRef<SpaceSprites>({});
  const texturesRef = useRef<FxTextures | null>(null);
  const particlesRef = useRef<ParticleSystem | null>(null);
  const textsRef = useRef<FloatingTextManager | null>(null);
  const juiceRef = useRef<Juice | null>(null);
  particlesRef.current ??= new ParticleSystem();
  textsRef.current ??= new FloatingTextManager();
  juiceRef.current ??= new Juice();

  const [phase, setPhase] = useState<"select" | "playing" | "result">("select");
  const [currentDef, setCurrentDef] = useState<LevelDef>(invadersLevels[0]);
  const [view, setView] = useState<ViewState>({
    score: 0,
    lives: 3,
    level: 1,
    doubleShot: false,
    rapidLeft: 0,
    shield: false,
  });
  const [paused, setPaused] = useState(false);
  const [banner, setBanner] = useState(false);
  const [result, setResult] = useState<ResultView | null>(null);
  const { progress, saveResult } = useLevelProgress("local", "invaders");

  const sync = useCallback((state: InvadersState) => {
    setView((current) => {
      const next = viewFrom(state);
      return current.score === next.score &&
        current.lives === next.lives &&
        current.level === next.level &&
        current.doubleShot === next.doubleShot &&
        current.rapidLeft === next.rapidLeft &&
        current.shield === next.shield
        ? current
        : next;
    });
  }, []);

  const beginLevel = useCallback(
    (def: LevelDef, carry?: InvadersState) => {
      runId.current += 1;
      reported.current = false;
      dragId.current = null;
      const base = carry?.completed
        ? applyLevel(carry, def)
        : newInvaders(Date.now(), def);
      sim.current = startInvaders(base);
      defRef.current = def;
      setCurrentDef(def);
      setView(viewFrom(sim.current));
      setResult(null);
      particlesRef.current?.clear();
      textsRef.current?.clear();
      juiceRef.current = new Juice();
      pausedRef.current = false;
      bannerRef.current = true;
      setPaused(false);
      setBanner(true);
      setPhase("playing");
      playSfx("levelup");
    },
    [],
  );

  const finishRun = useCallback(
    (state: InvadersState) => {
      const def = defRef.current;
      const thisRun = runId.current;
      const completed = state.completed && !state.over;
      const levelScore = Math.max(0, state.score - state.levelStartScore);
      const timeMs = Math.round(state.elapsed * 1000);
      onOver(
        state.score,
        `${completed ? "Hoàn thành" : "Dừng ở"} màn ${def.id}: ${def.name}`,
      );
      playSfx(completed ? "win" : "lose");
      void saveResult(def, { completed, score: levelScore, timeMs }).then(
        (saved) => {
          if (thisRun !== runId.current) return;
          setResult({
            completed,
            stars: saved.stars,
            title: completed ? "Dọn xong không gian!" : "Tàu bị hạ!",
            stats: [
              { label: "Điểm màn", value: String(levelScore) },
              { label: "Thờ i gian", value: formatTime(state.elapsed) },
              { label: "Mạng còn", value: String(state.lives) },
              { label: "Tổng điểm", value: String(state.score) },
            ],
          });
          setPhase("result");
        },
        () => {
          if (thisRun !== runId.current) return;
          setResult({
            completed,
            stars: completed ? 1 : 0,
            title: completed ? "Dọn xong không gian!" : "Tàu bị hạ!",
            stats: [
              { label: "Điểm màn", value: String(levelScore) },
              { label: "Thờ i gian", value: formatTime(state.elapsed) },
            ],
          });
          setPhase("result");
        },
      );
    },
    [onOver, saveResult],
  );
  const finishRef = useRef(finishRun);
  useEffect(() => {
    finishRef.current = finishRun;
  }, [finishRun]);

  const exitToSelect = useCallback(() => {
    runId.current += 1;
    pausedRef.current = false;
    bannerRef.current = false;
    setPaused(false);
    setBanner(false);
    setResult(null);
    setPhase("select");
  }, []);

  const togglePause = useCallback(() => {
    if (bannerRef.current || sim.current.over || sim.current.completed) return;
    setPaused((current) => {
      const next = !current;
      pausedRef.current = next;
      return next;
    });
    playSfx("tap");
  }, []);

  const dismissBanner = useCallback(() => {
    bannerRef.current = false;
    setBanner(false);
  }, []);

  useEffect(() => {
    spritesRef.current = loadSpaceSprites();
    texturesRef.current = {
      spark: ParticleSystem.loadTexture(assetUrl(PARTICLES.spark)),
      smoke: ParticleSystem.loadTexture(assetUrl(PARTICLES.smoke)),
    };
  }, []);

  const toLogicalX = useCallback((clientX: number): number => {
    const el = canvasRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return ((clientX - rect.left) / Math.max(1, rect.width)) * I_W;
  }, []);

  const moveShip = useCallback(
    (clientX: number) => {
      if (pausedRef.current || bannerRef.current || phase !== "playing") return;
      const prev = sim.current;
      if (prev.over || prev.completed) return;
      const next = setShip(prev, toLogicalX(clientX));
      sim.current = next;
      sync(next);
    },
    [phase, sync, toLogicalX],
  );

  const nudgeShip = useCallback(
    (delta: number) => {
      if (pausedRef.current || bannerRef.current || sim.current.over || sim.current.completed) {
        return;
      }
      const next = setShip(sim.current, sim.current.ship.x + delta);
      sim.current = next;
      sync(next);
    },
    [sync],
  );

  useEffect(() => {
    if (phase !== "playing") return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        nudgeShip(event.key === "ArrowLeft" ? -24 : 24);
      } else if (event.key === "Escape" || event.key.toLowerCase() === "p") {
        event.preventDefault();
        togglePause();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [nudgeShip, phase, togglePause]);

  const handlePointerDown = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      if (pausedRef.current || bannerRef.current) return;
      dragId.current = event.pointerId;
      moveShip(event.clientX);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer đã rời — vẫn giữ thao tác tap.
      }
    },
    [moveShip],
  );

  const handlePointerMove = useCallback(
    (event: RPointerEvent<HTMLDivElement>) => {
      if (dragId.current !== event.pointerId) return;
      moveShip(event.clientX);
    },
    [moveShip],
  );

  const endDrag = useCallback((event: RPointerEvent<HTMLDivElement>) => {
    if (dragId.current === event.pointerId) dragId.current = null;
  }, []);

  // mountGameCanvas lo DPR + pause khi ẩn tab; loop dừng khi rờ i màn chơi.
  useEffect(() => {
    if (phase !== "playing") return;
    const cv = canvasRef.current;
    if (!cv || !cv.getContext("2d")) return;
    const gc = mountGameCanvas(cv);
    const rm = reducedMotion();
    let starTime = 0;
    gc.start((dt) => {
      const particles = particlesRef.current!;
      const texts = textsRef.current!;
      const juice = juiceRef.current!;
      const effectiveDt = juice.update(dt);
      const waiting = pausedRef.current || bannerRef.current;
      const prev = sim.current;
      const next = waiting ? prev : tickInvaders(prev, effectiveDt);
      sim.current = next;
      if (next !== prev) {
        sync(next);
        emitFx(next.events, particles, texts, juice, texturesRef.current);
      }
      particles.update(dt);
      texts.update(dt);
      if (!rm && !waiting) starTime += dt;
      drawFrame(
        gc,
        cv,
        next,
        starTime,
        rm,
        spritesRef.current,
        particles,
        texts,
        juice,
      );
      if ((next.completed || next.over) && !reported.current) {
        reported.current = true;
        finishRef.current(next);
      }
    });
    return () => gc.stop();
  }, [phase, sync]);

  const upcomingId = nextLevelId(invadersLevels, currentDef.id);
  const upcomingDef = result?.completed
    ? invadersLevels.find((level) => level.id === upcomingId)
    : undefined;

  return (
    <div className="w-full text-foreground">
      {phase === "select" ? (
        <LevelSelect
          title="Xâm lăng"
          subtitle="10 màn arcade • Boss ở màn 5 và 10"
          levels={invadersLevels}
          progress={progress}
          onSelect={(id) => {
            const def = invadersLevels.find((level) => level.id === id);
            if (def) beginLevel(def);
          }}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-[440px] flex-col items-center gap-3 px-4">
          <div className="flex min-h-11 w-full items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="rounded-full bg-surface px-3 py-1.5 text-[13px] font-extrabold text-foreground/80">
                Điểm <span className="text-cyan-300">{view.score}</span>
              </span>
              <span
                aria-label={`Còn ${view.lives} mạng`}
                className="rounded-full bg-surface px-2.5 py-1.5 text-[12px] font-extrabold"
              >
                {view.lives > 0 ? "❤️".repeat(view.lives) : "🖤"}
              </span>
              <span className="rounded-full bg-surface px-2.5 py-1.5 text-[13px] font-extrabold text-foreground/80">
                Màn <span className="text-amber-300">{view.level}</span>
              </span>
            </div>
            <button
              type="button"
              aria-label={paused ? "Tiếp tục" : "Tạm dừng"}
              onClick={togglePause}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-cyan-300/20 bg-surface text-[18px] font-black text-cyan-200 transition-colors hover:bg-surface-2 motion-reduce:transition-none"
            >
              {paused ? "▶" : "Ⅱ"}
            </button>
          </div>

          <div className="flex min-h-7 flex-wrap items-center justify-center gap-1.5 text-[11px] font-extrabold">
            {view.doubleShot ? (
              <span className="rounded-full border border-cyan-300/25 bg-cyan-400/10 px-2.5 py-1 text-cyan-200">
                ×2 Đạn đôi
              </span>
            ) : null}
            {view.rapidLeft > 0 ? (
              <span className="rounded-full border border-amber-300/25 bg-amber-400/10 px-2.5 py-1 text-amber-200">
                N Bắn nhanh {view.rapidLeft}s
              </span>
            ) : null}
            {view.shield ? (
              <span className="rounded-full border border-green-300/25 bg-green-400/10 px-2.5 py-1 text-green-200">
                K Khiên
              </span>
            ) : null}
          </div>

          <div
            className="relative w-full touch-none select-none overflow-hidden rounded-3xl border border-cyan-500/25 bg-[#090d1d] shadow-2xl shadow-cyan-950/20"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <canvas
              ref={canvasRef}
              aria-label={`Bàn Xâm lăng, màn ${currentDef.id}`}
              className="block w-full"
              style={{ aspectRatio: `${I_W} / ${I_H}` }}
            />
            {paused ? (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-[#090d1d]/80 p-6 text-center backdrop-blur-sm">
                <span className="text-3xl font-black tracking-wide">TẠM DỪNG</span>
                <button
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={togglePause}
                  className="min-h-11 rounded-full bg-cyan-400 px-8 text-[15px] font-extrabold text-slate-950 shadow-lg transition-all active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100"
                >
                  ▶ Tiếp tục
                </button>
                <button
                  type="button"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={exitToSelect}
                  className="min-h-11 rounded-full border border-white/15 px-6 text-[14px] font-bold text-white/70 transition-colors hover:bg-white/10 motion-reduce:transition-none"
                >
                  Chọn màn khác
                </button>
              </div>
            ) : null}
          </div>

          <p className="text-center text-[12px] leading-relaxed font-semibold text-foreground/45">
            Kéo tàu hoặc dùng ← →, P để tạm dừng. Nhặt ×2 (đạn đôi), N (bắn
            nhanh), K (khiên chặn 1 hit).
          </p>
        </div>
      )}

      <LevelBanner
        level={currentDef.id}
        title={currentDef.name}
        show={phase === "playing" && banner}
        onDone={dismissBanner}
      />
      <LevelResult
        open={phase === "result" && result !== null}
        stars={result?.stars ?? 0}
        title={result?.title ?? ""}
        stats={result?.stats}
        hasNext={upcomingDef !== undefined}
        onReplay={() => beginLevel(currentDef)}
        onNext={() => {
          if (upcomingDef) beginLevel(upcomingDef, sim.current);
        }}
        onExit={exitToSelect}
      />
    </div>
  );
}
