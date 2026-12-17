import { assetUrl, SPACE } from "@/lib/games/assets";

export type SpaceSpriteName = keyof typeof SPACE;
export type SpaceSprites = Partial<Record<SpaceSpriteName, HTMLImageElement>>;

/** Tải một lần khi mount; canvas tự dùng shape fallback tới khi ảnh sẵn sàng. */
export function loadSpaceSprites(): SpaceSprites {
  const sprites: SpaceSprites = {};
  if (typeof Image === "undefined") return sprites;
  for (const [name, path] of Object.entries(SPACE) as [SpaceSpriteName, string][]) {
    const image = new Image();
    image.decoding = "async";
    image.src = assetUrl(path);
    sprites[name] = image;
  }
  return sprites;
}

/** Vẽ sprite quanh tâm; false nghĩa là ảnh chưa tải/lỗi và caller cần fallback. */
export function drawSpaceSprite(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
  rotation = 0,
): boolean {
  if (!image?.complete || image.naturalWidth <= 0) return false;
  ctx.save();
  ctx.translate(x, y);
  if (rotation !== 0) ctx.rotate(rotation);
  ctx.drawImage(image, -width / 2, -height / 2, width, height);
  ctx.restore();
  return true;
}
