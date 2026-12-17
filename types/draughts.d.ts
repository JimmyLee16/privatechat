// Type shim cho package `draughts` (JS + JSDoc, không ship .d.ts).
// API chess.js-style — xem node_modules/draughts/draughts.js Object.assign block.
declare module "draughts" {
  export interface DraughtsMove {
    from: number;
    to: number;
    /** chuỗi ô ăn trên đường đi (jump) — lib có thể kèm thêm field */
    captures?: number[];
    flags?: string;
    piece?: string;
  }

  export class Draughts {
    constructor(fen?: string);
    load(fen: string): boolean;
    reset(): void;
    clear(): void;
    /** legal moves toàn cụm (hoặc theo options) */
    moves(options?: { square?: number }): DraughtsMove[];
    getMoves(square?: number): DraughtsMove[];
    /** nước đi hợp lệ TỪ 1 ô — board dùng để highlight đích */
    getLegalMoves(square: number): DraughtsMove[];
    captures(): DraughtsMove[];
    gameOver(): boolean;
    inDraw(): boolean;
    /** 'w' | 'b' — bên tới lượt */
    turn(): string;
    /** thực hiện nước đi; false nếu không hợp lệ */
    move(moveObj: { from: number; to: number }): DraughtsMove | false;
    undo(): DraughtsMove | null;
    get(square: number): { type: string; color: string } | null;
    put(piece: { type: string; color: string }, square: number): boolean;
    remove(square: number): { type: string; color: string } | null;
    position(): Record<string, { type: string; color: string }>;
    /** 'W:W31-50:B1-20' style */
    fen(): string;
    ascii(): string;
  }

  export default Draughts;
}
