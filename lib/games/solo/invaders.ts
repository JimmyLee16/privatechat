// invaders.ts — Xâm lăng: physics thuần cho game canvas (W7-G5).
// Logical field 360×520, tick nhận dt giây. State chỉ gồm dữ liệu JSON;
// mọi ngẫu nhiên derive từ seed nên replay cùng seed cho cùng kết quả.
// Component lo render/input; file này không dùng React, DOM hay browser API.

import { mulberry32 } from "../seed";
import type { LevelDef } from "../levels";

// ── Kích thước logic ────────────────────────────────────────────────────────
export const I_W = 360;
export const I_H = 520;
export const I_SHIP_Y = 480;
export const I_SHIP_W = 30;
export const I_SHIP_H = 22;
export const I_ENEMY_W = 24;
export const I_ENEMY_H = 18;
export const I_BULLET_R = 3;
export const I_BOSS_W = 96;
export const I_BOSS_H = 54;
export const I_POWERUP_R = 13;

// ── Formation 5 cột × 3 hàng (legacy; LevelDef có thể chọn 4 hàng) ──────────
export const I_COLS = 5;
export const I_ROWS = 3;
export const I_ENEMY_X0 = 48;
export const I_ENEMY_Y0 = 64;
export const I_ENEMY_GAP_X = 66;
export const I_ENEMY_GAP_Y = 38;
export const I_EDGE_PADDING = 8;
export const I_DROP = 14;

// ── Tốc độ / nhịp bắn / power-up ─────────────────────────────────────────────
export const I_BASE_SPEED = 24;
export const I_DEATH_SPEED_FACTOR = 0.04;
export const I_LEVEL_FACTOR = 1.08;
export const I_PLAYER_BULLET_SPEED = 380;
export const I_ENEMY_BULLET_SPEED = 190;
export const I_PLAYER_FIRE_INTERVAL = 0.3;
export const I_RAPID_FIRE_INTERVAL = 0.12;
export const I_ENEMY_FIRE_INTERVAL = 1;
export const I_POWERUP_CHANCE = 0.2;
export const I_POWERUP_SPEED = 78;
export const I_RAPID_DURATION = 8;

/** Màu pastel theo hàng quái (trên → dưới), view dùng cùng palette. */
export const I_COLORS = ["#7dd3fc", "#c4b5fd", "#f9a8d4", "#fcd34d"] as const;

export type InvaderPowerUpKind = "double" | "rapid" | "shield";

export interface Invader {
  /** Tâm quái trong hệ toạ độ logic. */
  x: number;
  y: number;
  row: number;
  alive: boolean;
  id: number;
  hp: number;
  maxHp: number;
}

export interface InvadersBullet {
  x: number;
  y: number;
  /** px/giây; player âm (bay lên), enemy dương (bay xuống). */
  vy: number;
  /** Boss spread shot có thể bay chéo; đạn thường bỏ trống (=0). */
  vx?: number;
}

export interface InvadersPowerUp {
  id: number;
  kind: InvaderPowerUpKind;
  x: number;
  y: number;
  vy: number;
}

export interface InvadersBoss {
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  dir: 1 | -1;
}

export interface InvadersLevelParams {
  speedFactor: number;
  /** Số đợt bắn của enemy mỗi giây. */
  enemyFireRate: number;
  enemyBulletSpeed: number;
  boss: boolean;
  enemyHp: number;
  rows: number;
  bossHp: number;
}

export type InvadersEvent =
  | {
      type: "kill";
      x: number;
      y: number;
      row: number;
      points: number;
      boss: boolean;
    }
  | { type: "enemyHit"; x: number; y: number; row: number }
  | { type: "bossHit"; x: number; y: number; hp: number; maxHp: number }
  | { type: "playerHit"; x: number; y: number; shielded: boolean }
  | {
      type: "pickup";
      kind: InvaderPowerUpKind;
      x: number;
      y: number;
    }
  | { type: "levelComplete"; level: number; score: number };

export interface InvadersState {
  seed: number;
  /** x = tâm ship, y cố định ở I_SHIP_Y. */
  ship: { x: number; y: number };
  enemies: Invader[];
  boss: InvadersBoss | null;
  playerBullets: InvadersBullet[];
  enemyBullets: InvadersBullet[];
  powerUps: InvadersPowerUp[];
  score: number;
  lives: number;
  level: number;
  over: boolean;
  /** Chỉ true khi đã dọn xong một LevelDef; legacy endless luôn false. */
  completed: boolean;
  started: boolean;
  /** Hướng di chuyển ngang của cả wave. */
  dir: 1 | -1;
  /** Giây tích luỹ từ phát bắn player gần nhất. */
  fireAcc: number;
  /** Giây tích luỹ từ phát bắn enemy gần nhất. */
  enemyFireAcc: number;
  /** Số phát enemy đã bắn — cùng seed + số này → cùng quái được chọn. */
  enemyShots: number;
  /** Số quái đã hạ — làm nhánh deterministic cho power-up rơi. */
  kills: number;
  doubleShot: boolean;
  rapidLeft: number;
  shield: boolean;
  /** Thờ i gian của màn hiện tại, chỉ chạy khi started và chưa hoàn thành. */
  elapsed: number;
  levelStartScore: number;
  levelDef: LevelDef | null;
  params: InvadersLevelParams;
  /** Sự kiện phát sinh trong lần tick gần nhất để view phát FX/SFX. */
  events: InvadersEvent[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function formationPosition(index: number): { x: number; y: number; row: number } {
  const row = Math.floor(index / I_COLS);
  const col = index % I_COLS;
  return {
    x: I_ENEMY_X0 + col * I_ENEMY_GAP_X,
    y: I_ENEMY_Y0 + row * I_ENEMY_GAP_Y,
    row,
  };
}

function buildWave(params: InvadersLevelParams): Invader[] {
  return Array.from({ length: I_COLS * params.rows }, (_, index) => ({
    ...formationPosition(index),
    id: index,
    alive: true,
    hp: params.enemyHp,
    maxHp: params.enemyHp,
  }));
}

function buildBoss(params: InvadersLevelParams): InvadersBoss {
  return {
    x: I_W / 2,
    y: 112,
    hp: params.bossHp,
    maxHp: params.bossHp,
    dir: 1,
  };
}

/** Reset vị trí sau khi ship bị quái chạm — giữ alive/hp/score/level hiện tại. */
function resetWavePositions(enemies: Invader[]): Invader[] {
  return enemies.map((enemy, index) => ({
    ...enemy,
    ...formationPosition(index),
  }));
}

function centerShip(): { x: number; y: number } {
  return { x: I_W / 2, y: I_SHIP_Y };
}

function numberParam(
  def: LevelDef | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = def?.params?.[key];
  const value =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

/** Chuẩn hoá params một lần để physics không đọc dữ liệu ngoài không hợp lệ. */
export function invadersLevelParams(def?: LevelDef): InvadersLevelParams {
  const bossValue = def?.params?.boss;
  return {
    speedFactor: numberParam(def, "speedFactor", 1, 0.2, 4),
    enemyFireRate: numberParam(def, "enemyFireRate", 1, 0.1, 5),
    enemyBulletSpeed: numberParam(
      def,
      "enemyBulletSpeed",
      I_ENEMY_BULLET_SPEED,
      50,
      600,
    ),
    boss: bossValue === true || bossValue === 1 || bossValue === "1",
    enemyHp: Math.round(numberParam(def, "enemyHp", 1, 1, 5)),
    rows: Math.round(numberParam(def, "rows", I_ROWS, 3, 4)),
    bossHp: Math.round(numberParam(def, "bossHp", 30, 1, 500)),
  };
}

/** Tốc độ wave: tăng khi quái chết, theo màn và speedFactor của LevelDef. */
export function invadersSpeed(
  level: number,
  deadCount: number,
  speedFactor = 1,
): number {
  return (
    I_BASE_SPEED *
    (1 + Math.max(0, deadCount) * I_DEATH_SPEED_FACTOR) *
    I_LEVEL_FACTOR ** Math.max(0, level - 1) *
    Math.max(0, speedFactor)
  );
}

/**
 * Power-up rơi thuần deterministic. killIndex là số quái đã hạ TRƯỚC kill này;
 * không dùng Math.random nên smoke/replay cùng seed luôn cho cùng vật phẩm.
 */
export function rollInvaderPowerUp(
  seed: number,
  killIndex: number,
  chance = I_POWERUP_CHANCE,
): InvaderPowerUpKind | null {
  const probability = clamp(Number.isFinite(chance) ? chance : 0, 0, 1);
  const rnd = mulberry32(
    ((seed >>> 0) ^ Math.imul(Math.max(0, Math.floor(killIndex)) + 1, 0x9e3779b1)) >>>
      0,
  );
  if (rnd() >= probability) return null;
  const kinds: readonly InvaderPowerUpKind[] = ["double", "rapid", "shield"];
  return kinds[Math.floor(rnd() * kinds.length)] ?? null;
}

export function newInvaders(seed: number, def?: LevelDef): InvadersState {
  const params = invadersLevelParams(def);
  return {
    seed: seed >>> 0,
    ship: centerShip(),
    enemies: params.boss ? [] : buildWave(params),
    boss: params.boss ? buildBoss(params) : null,
    playerBullets: [],
    enemyBullets: [],
    powerUps: [],
    score: 0,
    lives: 3,
    level: Math.max(1, Math.floor(def?.id ?? 1)),
    over: false,
    completed: false,
    started: false,
    dir: 1,
    fireAcc: 0,
    enemyFireAcc: 0,
    enemyShots: 0,
    kills: 0,
    doubleShot: false,
    rapidLeft: 0,
    shield: false,
    elapsed: 0,
    levelStartScore: 0,
    levelDef: def ?? null,
    params,
    events: [],
  };
}

/** Sang màn trong cùng run: giữ score/lives/power-up, reset wave và thờ i gian màn. */
export function applyLevel(state: InvadersState, def: LevelDef): InvadersState {
  const fresh = newInvaders(state.seed, def);
  return {
    ...fresh,
    ship: { ...state.ship },
    score: state.score,
    lives: state.lives,
    over: state.lives <= 0,
    kills: state.kills,
    enemyShots: state.enemyShots,
    doubleShot: state.doubleShot,
    rapidLeft: state.rapidLeft,
    shield: state.shield,
    levelStartScore: state.score,
  };
}

/** Mở màn mà không đổi vị trí ship (tap overlay/banner). */
export function startInvaders(state: InvadersState): InvadersState {
  if (state.over || state.completed || state.started) return state;
  return { ...state, started: true };
}

/** Đặt tâm ship theo x, clamp trong field. Input đầu tiên cũng mở màn. */
export function setShip(state: InvadersState, x: number): InvadersState {
  if (state.over || state.completed) return state;
  const nextX = Number.isFinite(x)
    ? clamp(x, I_SHIP_W / 2, I_W - I_SHIP_W / 2)
    : state.ship.x;
  if (nextX === state.ship.x && state.started) return state;
  return {
    ...state,
    ship: { ...state.ship, x: nextX },
    started: true,
  };
}

function overlaps(bullet: InvadersBullet, enemy: Invader): boolean {
  return (
    bullet.x + I_BULLET_R >= enemy.x - I_ENEMY_W / 2 &&
    bullet.x - I_BULLET_R <= enemy.x + I_ENEMY_W / 2 &&
    bullet.y + I_BULLET_R >= enemy.y - I_ENEMY_H / 2 &&
    bullet.y - I_BULLET_R <= enemy.y + I_ENEMY_H / 2
  );
}

function bulletHitsBoss(bullet: InvadersBullet, boss: InvadersBoss): boolean {
  return (
    bullet.x + I_BULLET_R >= boss.x - I_BOSS_W / 2 &&
    bullet.x - I_BULLET_R <= boss.x + I_BOSS_W / 2 &&
    bullet.y + I_BULLET_R >= boss.y - I_BOSS_H / 2 &&
    bullet.y - I_BULLET_R <= boss.y + I_BOSS_H / 2
  );
}

function bulletHitsShip(
  bullet: InvadersBullet,
  ship: { x: number; y: number },
): boolean {
  return (
    bullet.x + I_BULLET_R >= ship.x - I_SHIP_W / 2 &&
    bullet.x - I_BULLET_R <= ship.x + I_SHIP_W / 2 &&
    bullet.y + I_BULLET_R >= ship.y - I_SHIP_H / 2 &&
    bullet.y - I_BULLET_R <= ship.y + I_SHIP_H / 2
  );
}

function enemyTouchesShip(
  enemy: Invader,
  ship: { x: number; y: number },
): boolean {
  return (
    enemy.x + I_ENEMY_W / 2 >= ship.x - I_SHIP_W / 2 &&
    enemy.x - I_ENEMY_W / 2 <= ship.x + I_SHIP_W / 2 &&
    enemy.y + I_ENEMY_H / 2 >= ship.y - I_SHIP_H / 2 &&
    enemy.y - I_ENEMY_H / 2 <= ship.y + I_SHIP_H / 2
  );
}

function powerUpTouchesShip(
  powerUp: InvadersPowerUp,
  ship: { x: number; y: number },
): boolean {
  return (
    powerUp.x + I_POWERUP_R >= ship.x - I_SHIP_W / 2 &&
    powerUp.x - I_POWERUP_R <= ship.x + I_SHIP_W / 2 &&
    powerUp.y + I_POWERUP_R >= ship.y - I_SHIP_H / 2 &&
    powerUp.y - I_POWERUP_R <= ship.y + I_SHIP_H / 2
  );
}

function randomAliveEnemy(
  enemies: Invader[],
  seed: number,
  shot: number,
): Invader | null {
  const alive = enemies.filter((enemy) => enemy.alive);
  if (alive.length === 0) return null;
  const rnd = mulberry32((seed ^ Math.imul(shot + 1, 0x6d2b79f5)) >>> 0);
  return alive[Math.floor(rnd() * alive.length)] ?? null;
}

function withEnemyFire(
  state: InvadersState,
  enemies: Invader[],
  boss: InvadersBoss | null,
  enemyShots: number,
): { bullets: InvadersBullet[]; enemyShots: number } {
  const speed = state.params.enemyBulletSpeed;
  if (boss) {
    const spread = [-0.3, 0, 0.3] as const;
    return {
      bullets: [
        ...state.enemyBullets,
        ...spread.map((angle) => ({
          x: boss.x,
          y: boss.y + I_BOSS_H / 2 + 4,
          vx: Math.sin(angle) * speed,
          vy: Math.cos(angle) * speed,
        })),
      ],
      enemyShots: enemyShots + 1,
    };
  }

  const shooter = randomAliveEnemy(enemies, state.seed, enemyShots);
  if (!shooter) return { bullets: state.enemyBullets, enemyShots };
  return {
    bullets: [
      ...state.enemyBullets,
      {
        x: shooter.x,
        y: shooter.y + I_ENEMY_H / 2 + 4,
        vy: speed,
      },
    ],
    enemyShots: enemyShots + 1,
  };
}

function dropForKill(
  state: InvadersState,
  kills: number,
  x: number,
  y: number,
  powerUps: InvadersPowerUp[],
): { kills: number; powerUps: InvadersPowerUp[] } {
  const kind = rollInvaderPowerUp(state.seed, kills);
  const nextKills = kills + 1;
  if (!kind) return { kills: nextKills, powerUps };
  return {
    kills: nextKills,
    powerUps: [
      ...powerUps,
      { id: nextKills, kind, x, y, vy: I_POWERUP_SPEED },
    ],
  };
}

/** Một sub-step nhỏ để đạn không xuyên qua quái/ship khi frame bị trễ. */
function stepInvaders(state: InvadersState, dt: number): InvadersState {
  let enemies = state.enemies.map((enemy) => ({ ...enemy }));
  let boss = state.boss ? { ...state.boss } : null;
  let playerBullets = state.playerBullets.map((bullet) => ({ ...bullet }));
  let enemyBullets = state.enemyBullets.map((bullet) => ({ ...bullet }));
  let powerUps = state.powerUps.map((powerUp) => ({ ...powerUp }));
  let ship = { ...state.ship };
  let dir = state.dir;
  let score = state.score;
  let lives = state.lives;
  const level = state.level;
  let fireAcc = state.fireAcc + dt;
  let enemyFireAcc = state.enemyFireAcc + dt;
  let enemyShots = state.enemyShots;
  let kills = state.kills;
  let doubleShot = state.doubleShot;
  let rapidLeft = Math.max(0, state.rapidLeft - dt);
  let shield = state.shield;
  let over = state.over;
  const events = [...state.events];

  // Player auto-fire; rapid có thờ i hạn, double-shot bắn hai nòng song song.
  const playerInterval = rapidLeft > 0 ? I_RAPID_FIRE_INTERVAL : I_PLAYER_FIRE_INTERVAL;
  while (fireAcc + 1e-9 >= playerInterval) {
    fireAcc -= playerInterval;
    const offsets = doubleShot ? [-7, 7] : [0];
    for (const offset of offsets) {
      playerBullets.push({
        x: ship.x + offset,
        y: ship.y - I_SHIP_H / 2 - 4,
        vy: -I_PLAYER_BULLET_SPEED,
      });
    }
  }
  if (Math.abs(fireAcc) < 1e-9) fireAcc = 0;

  if (boss) {
    boss.x += boss.dir * 38 * state.params.speedFactor * dt;
    const left = I_EDGE_PADDING + I_BOSS_W / 2;
    const right = I_W - I_EDGE_PADDING - I_BOSS_W / 2;
    if (boss.x <= left || boss.x >= right) {
      boss.x = clamp(boss.x, left, right);
      boss.dir = boss.dir === 1 ? -1 : 1;
    }
  } else {
    // Wave di chuyển ngang; chạm mép thì đổi hướng và cả wave xuống một bậc.
    const deadCount = enemies.reduce((n, enemy) => n + (enemy.alive ? 0 : 1), 0);
    const speed = invadersSpeed(level, deadCount, state.params.speedFactor);
    let touchedEdge = false;
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      enemy.x += dir * speed * dt;
      if (
        enemy.x - I_ENEMY_W / 2 <= I_EDGE_PADDING ||
        enemy.x + I_ENEMY_W / 2 >= I_W - I_EDGE_PADDING
      ) {
        touchedEdge = true;
      }
    }
    if (touchedEdge) {
      dir = dir === 1 ? -1 : 1;
      for (const enemy of enemies) {
        if (!enemy.alive) continue;
        enemy.x = clamp(
          enemy.x,
          I_EDGE_PADDING + I_ENEMY_W / 2,
          I_W - I_EDGE_PADDING - I_ENEMY_W / 2,
        );
        enemy.y += I_DROP;
      }
    }
  }

  // Đạn player bay lên, va quái/boss bằng AABB; một viên chỉ trúng một mục tiêu.
  const remainingPlayerBullets: InvadersBullet[] = [];
  for (const bullet of playerBullets) {
    const moved = {
      ...bullet,
      x: bullet.x + (bullet.vx ?? 0) * dt,
      y: bullet.y + (bullet.vy ?? -I_PLAYER_BULLET_SPEED) * dt,
    };
    if (
      moved.y < -I_BULLET_R ||
      moved.y > I_H + I_BULLET_R ||
      moved.x < -I_BULLET_R ||
      moved.x > I_W + I_BULLET_R
    ) {
      continue;
    }

    let bulletSpent = false;
    if (boss && bulletHitsBoss(moved, boss)) {
      bulletSpent = true;
      const hp = Math.max(0, boss.hp - 1);
      boss = { ...boss, hp };
      if (hp <= 0) {
        const points = boss.maxHp * 20;
        score += points;
        events.push({
          type: "kill",
          x: boss.x,
          y: boss.y,
          row: 0,
          points,
          boss: true,
        });
        boss = null;
      } else {
        events.push({
          type: "bossHit",
          x: moved.x,
          y: moved.y,
          hp,
          maxHp: boss.maxHp,
        });
      }
    }

    if (!bulletSpent && !state.params.boss) {
      let hit = -1;
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i]!;
        if (enemy.alive && overlaps(moved, enemy)) {
          hit = i;
          break;
        }
      }
      if (hit >= 0) {
        bulletSpent = true;
        const enemy = enemies[hit]!;
        const hp = enemy.hp - 1;
        enemies[hit] = { ...enemy, hp, alive: hp <= 0 ? false : enemy.alive };
        if (hp <= 0) {
          const points = enemy.maxHp * 10;
          score += points;
          const dropped = dropForKill(state, kills, enemy.x, enemy.y, powerUps);
          kills = dropped.kills;
          powerUps = dropped.powerUps;
          events.push({
            type: "kill",
            x: enemy.x,
            y: enemy.y,
            row: enemy.row,
            points,
            boss: false,
          });
        } else {
          events.push({ type: "enemyHit", x: moved.x, y: moved.y, row: enemy.row });
        }
      }
    }
    if (!bulletSpent) remainingPlayerBullets.push(moved);
  }
  playerBullets = remainingPlayerBullets;

  const waveCleared = state.params.boss
    ? boss === null
    : !enemies.some((enemy) => enemy.alive);
  if (waveCleared) {
    if (state.levelDef) {
      events.push({ type: "levelComplete", level, score });
      return {
        ...state,
        ship,
        enemies,
        boss: null,
        playerBullets: [],
        enemyBullets: [],
        powerUps: [],
        score,
        lives,
        completed: true,
        over: lives <= 0,
        fireAcc: 0,
        enemyFireAcc: 0,
        enemyShots,
        kills,
        doubleShot,
        rapidLeft,
        shield,
        elapsed: state.elapsed + dt,
        events,
      };
    }

    // Legacy endless: giữ nguyên hành vi cũ, wave đầy lại và tăng level.
    return {
      ...state,
      enemies: buildWave(invadersLevelParams()),
      playerBullets: [],
      enemyBullets: [],
      powerUps,
      score,
      lives,
      level: level + 1,
      dir: 1,
      fireAcc: 0,
      enemyFireAcc: 0,
      enemyShots,
      kills,
      doubleShot,
      rapidLeft,
      shield,
      elapsed: state.elapsed + dt,
      over: lives <= 0,
      events,
    };
  }

  // Vật phẩm rơi xuống; nhặt bằng thân tàu, bỏ qua khi ra khỏi field.
  const remainingPowerUps: InvadersPowerUp[] = [];
  for (const powerUp of powerUps) {
    const moved = { ...powerUp, y: powerUp.y + powerUp.vy * dt };
    if (moved.y - I_POWERUP_R > I_H) continue;
    if (powerUpTouchesShip(moved, ship)) {
      if (moved.kind === "double") doubleShot = true;
      if (moved.kind === "rapid") rapidLeft = I_RAPID_DURATION;
      if (moved.kind === "shield") shield = true;
      events.push({
        type: "pickup",
        kind: moved.kind,
        x: moved.x,
        y: moved.y,
      });
      continue;
    }
    remainingPowerUps.push(moved);
  }
  powerUps = remainingPowerUps;

  // Đạn enemy bay xuống/chéo. Shield chặn đúng một hit trước khi trừ mạng.
  const remainingEnemyBullets: InvadersBullet[] = [];
  for (const bullet of enemyBullets) {
    const moved = {
      ...bullet,
      x: bullet.x + (bullet.vx ?? 0) * dt,
      y: bullet.y + (bullet.vy ?? state.params.enemyBulletSpeed) * dt,
    };
    if (
      moved.y < -I_BULLET_R ||
      moved.y > I_H + I_BULLET_R ||
      moved.x < -I_BULLET_R ||
      moved.x > I_W + I_BULLET_R
    ) {
      continue;
    }
    if (bulletHitsShip(moved, ship)) {
      const shielded = shield;
      if (shield) shield = false;
      else lives = Math.max(0, lives - 1);
      events.push({ type: "playerHit", x: ship.x, y: ship.y, shielded });
      ship = centerShip();
      over = lives <= 0;
      continue;
    }
    remainingEnemyBullets.push(moved);
  }
  enemyBullets = remainingEnemyBullets;

  // Quái chạm ship cũng tiêu shield trước, sau đó reset vị trí wave.
  if (
    !over &&
    lives > 0 &&
    enemies.some((enemy) => enemy.alive && enemyTouchesShip(enemy, ship))
  ) {
    const shielded = shield;
    if (shield) shield = false;
    else lives = Math.max(0, lives - 1);
    events.push({ type: "playerHit", x: ship.x, y: ship.y, shielded });
    ship = centerShip();
    enemies = resetWavePositions(enemies);
    dir = 1;
    over = lives <= 0;
  }

  // Enemy bắn theo enemyFireRate; boss bắn quạt 3 tia, wave chọn shooter seeded.
  if (!over && lives > 0) {
    const interval = 1 / state.params.enemyFireRate;
    while (enemyFireAcc + 1e-9 >= interval) {
      enemyFireAcc -= interval;
      const fired = withEnemyFire(
        { ...state, enemyBullets },
        enemies,
        boss,
        enemyShots,
      );
      enemyBullets = fired.bullets;
      enemyShots = fired.enemyShots;
    }
    if (Math.abs(enemyFireAcc) < 1e-9) enemyFireAcc = 0;
  }

  return {
    ...state,
    ship,
    enemies,
    boss,
    playerBullets,
    enemyBullets,
    powerUps,
    score,
    lives,
    level,
    over,
    dir,
    fireAcc,
    enemyFireAcc,
    enemyShots,
    kills,
    doubleShot,
    rapidLeft,
    shield,
    elapsed: state.elapsed + dt,
    events,
  };
}

/**
 * Tiến physics theo dt giây. Chưa start/đã over/đã clear → no-op. Chia sub-step
 * 25ms để giữ va chạm ổn định, nhưng vẫn tiêu thụ toàn bộ dt. Immutable:
 * không sửa state/đối tượng con của caller; events chỉ thuộc tick hiện tại.
 */
export function tickInvaders(state: InvadersState, dt: number): InvadersState {
  if (state.over || state.completed) return state;
  if (state.lives <= 0) return { ...state, over: true };
  if (!state.started || !Number.isFinite(dt) || dt <= 0) return state;

  const steps = Math.max(1, Math.ceil(dt / 0.025));
  const stepDt = dt / steps;
  let next: InvadersState = { ...state, events: [] };
  for (let i = 0; i < steps && !next.over && !next.completed; i++) {
    next = stepInvaders(next, stepDt);
  }
  return next;
}
