// Tải sticker pack Fluent Emoji 3D (MIT, © Microsoft) cho pack "fluent3d"
// trong lib/chat/stickers.ts → public/stickers/fluent3d/<codepoint>.png
// Chạy: npx tsx scripts/fetch-stickers.ts  (idempotent — bỏ qua file đã có)
// Nguồn CDN: microsoft/fluentui-emoji qua jsDelivr, assets/<Folder>/3D/<file>_3d.png

import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { STICKER_PACKS } from "../lib/chat/stickers";

const CDN = "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets";

/** Folder Fluent tương ứng codepoint (assets/<Folder>/3D/...). */
const FLUENT_FOLDERS: Record<string, string> = {
  "1f602": "Face with tears of joy",
  "1f923": "Rolling on the floor laughing",
  "1f606": "Grinning squinting face",
  "1f61c": "Winking face with tongue",
  "1f92a": "Zany face",
  "1f973": "Partying face",
  "1f92f": "Exploding head",
  "1f97a": "Pleading face",
  "1f929": "Star-struck",
  "1f631": "Face screaming in fear",
  "1f62d": "Loudly crying face",
  "1f914": "Thinking face",
  "1f644": "Face with rolling eyes",
  "1f971": "Yawning face",
  "1f634": "Sleeping face",
  "1f917": "Hugging face",
  "1f60e": "Smiling face with sunglasses",
  "1f921": "Clown face",
  "1f47b": "Ghost",
  "1f4a9": "Pile of poo",
};

/** "Face with tears of joy" → "face_with_tears_of_joy_3d.png" (hyphen giữ nguyên). */
const fluentFile = (folder: string) =>
  `${folder.toLowerCase().replaceAll(" ", "_")}_3d.png`;

async function main() {
  const pack = STICKER_PACKS.find((p) => p.id === "fluent3d");
  if (!pack) throw new Error("Không tìm thấy pack 'fluent3d' trong stickers.ts");

  const dir = path.join(process.cwd(), "public", "stickers", pack.id);
  await mkdir(dir, { recursive: true });

  let downloaded = 0;
  let skipped = 0;
  const failures: string[] = [];

  for (const item of pack.items) {
    const folder = FLUENT_FOLDERS[item.id];
    if (!folder) {
      failures.push(`${item.emoji} (${item.id}): thiếu mapping FLUENT_FOLDERS`);
      continue;
    }
    const dest = path.join(dir, `${item.id}.png`);
    if (existsSync(dest)) {
      skipped++;
      continue;
    }
    const url = `${CDN}/${folder}/3D/${fluentFile(folder)}`;
    const res = await fetch(url);
    if (!res.ok) {
      failures.push(`${item.emoji} (${item.id}): HTTP ${res.status} — ${url}`);
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    // PNG magic bytes + size sanity (3D render ~40-60KB, không thể < 10KB)
    if (
      buf.length < 10_000 ||
      buf.subarray(0, 4).toString("hex") !== "89504e47"
    ) {
      failures.push(
        `${item.emoji} (${item.id}): file không hợp lệ (${buf.length}B)`,
      );
      continue;
    }
    await writeFile(dest, buf);
    downloaded++;
    console.log(
      `  ✓ ${item.emoji} ${item.id} — ${(buf.length / 1024).toFixed(1)}KB`,
    );
  }

  console.log(
    `\nKết quả: ${downloaded} tải mới, ${skipped} đã có sẵn, ${failures.length} lỗi.`,
  );
  if (failures.length > 0) {
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
