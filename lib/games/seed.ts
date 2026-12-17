// seed.ts — PRNG deterministic dùng chung cho game seeded (memory deck,
// mathrace questions). session.seed trên game_sessions → cả 2 máy sinh y
// hệt không cần truyền thêm dữ liệu.

/** mulberry32 — PRNG nhỏ, đủ tốt cho shuffle/question gen. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates in-place trên bản sao — trả mảng mới. */
export function shuffled<T>(arr: readonly T[], rnd: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface MathQ {
  /** text hiển thị: "7 + 8" */
  q: string;
  a: number;
}

/** Dãy câu hỏi toán cho mathrace — độ tuổi 8–13: +/− tới 99, × tới 12,
 *  chia hết. count mặc định 10. */
export function mathQuestions(seed: number, count = 10): MathQ[] {
  const rnd = mulberry32(seed);
  const out: MathQ[] = [];
  const ops = ["+", "-", "×", "÷"] as const;
  for (let i = 0; i < count; i++) {
    const op = ops[Math.floor(rnd() * ops.length)];
    let q: string, a: number;
    const x = 1 + Math.floor(rnd() * 12);
    const y = 1 + Math.floor(rnd() * 12);
    switch (op) {
      case "+":
        a = x + y;
        q = `${x} + ${y}`;
        break;
      case "-": {
        const hi = Math.max(x, y) + Math.floor(rnd() * 20);
        const lo = Math.min(x, y);
        a = hi - lo;
        q = `${hi} − ${lo}`;
        break;
      }
      case "×":
        a = x * y;
        q = `${x} × ${y}`;
        break;
      default: {
        // chia hết: a*b ÷ b
        const b = 2 + Math.floor(rnd() * 10);
        const n = 2 + Math.floor(rnd() * 9);
        a = n;
        q = `${n * b} ÷ ${b}`;
        break;
      }
    }
    out.push({ q, a });
  }
  return out;
}
