// Sticker packs — assets bundle sẵn trong public/stickers/<pack>/<id>.png
// Pack feelings/love/life: Noto Emoji 2D 128px (OFL).
// Pack fluent3d: Fluent Emoji 3D — © Microsoft, MIT license
// (https://github.com/microsoft/fluentui-emoji, tải qua scripts/fetch-stickers.ts).
// Gửi = {pack,id} trong ciphertext — cả hai đầu đều có assets → không cần
// upload, offline OK, E2EE sạch.

export interface StickerItem {
  /** Tên file (không đuôi): hex codepoint — cũng là id gửi trong payload. */
  id: string;
  /** Emoji tương ứng — alt text / preview. */
  emoji: string;
  /** Nhãn tiếng Việt cho aria-label + search. */
  label: string;
}

export interface StickerPack {
  id: string;
  name: string;
  /** Emoji đại diện pack trên tab bar. */
  icon: string;
  items: StickerItem[];
}

const it = (id: string, emoji: string, label: string): StickerItem => ({
  id,
  emoji,
  label,
});

export const STICKER_PACKS: StickerPack[] = [
  {
    id: "feelings",
    name: "Cảm xúc",
    icon: "😂",
    items: [
      it("1f602", "😂", "cười"),
      it("1f970", "🥰", "yêu thương"),
      it("1f60d", "😍", "mê"),
      it("1f929", "🤩", "choáng"),
      it("1f61c", "😜", "lè lưỡi"),
      it("1f917", "🤗", "ôm"),
      it("1f618", "😘", "hôn gió"),
      it("1f634", "😴", "ngủ"),
      it("1f60e", "😎", "ngầu"),
      it("1f973", "🥳", "tiệc"),
      it("1f62d", "😭", "khóc"),
      it("1f621", "😡", "giận"),
      it("1f92f", "🤯", "nổ não"),
      it("1f631", "😱", "sốc"),
      it("1f914", "🤔", "suy nghĩ"),
      it("1f644", "🙄", "đuối"),
      it("1f607", "😇", "thiên thần"),
      it("1f92d", "🤭", "cười khẩy"),
      it("1f97a", "🥺", "nài"),
      it("1f605", "😅", "mồ hôi"),
    ],
  },
  {
    id: "love",
    name: "Yêu thương",
    icon: "❤️",
    items: [
      it("2764", "❤️", "tim đỏ"),
      it("1f9e1", "🧡", "tim cam"),
      it("1f49b", "💛", "tim vàng"),
      it("1f49a", "💚", "tim xanh lá"),
      it("1f499", "💙", "tim xanh dương"),
      it("1f49c", "💜", "tim tím"),
      it("1f496", "💖", "tim lấp lánh"),
      it("1f495", "💕", "hai tim"),
      it("1f497", "💗", "tim lớn dần"),
      it("1f49d", "💝", "tim ruy băng"),
      it("1f498", "💘", "tim mũi tên"),
      it("1f49f", "💟", "tim trang trí"),
      it("1f494", "💔", "tim vỡ"),
      it("1f48b", "💋", "nụ hôn"),
      it("1f44d", "👍", "thích"),
      it("1f64f", "🙏", "cầu nguyện"),
      it("1f91d", "🤝", "bắt tay"),
      it("1f970", "🥰", "cười mắt cười"),
      it("1f618", "😘", "hôn gió"),
      it("1f60d", "😍", "mắt tim"),
    ],
  },
  {
    id: "life",
    name: "Đời thường",
    icon: "🎉",
    items: [
      it("1f389", "🎉", "pháo giấy"),
      it("1f382", "🎂", "sinh nhật"),
      it("1f381", "🎁", "quà"),
      it("1f388", "🎈", "bóng bay"),
      it("1f3c6", "🏆", "cúp"),
      it("26bd", "⚽", "bóng đá"),
      it("1f355", "🍕", "pizza"),
      it("1f366", "🍦", "kem"),
      it("2615", "☕", "cà phê"),
      it("1f308", "🌈", "cầu vồng"),
      it("2b50", "⭐", "sao"),
      it("1f319", "🌙", "trăng"),
      it("2600", "☀️", "mặt trời"),
      it("1f338", "🌸", "hoa anh đào"),
      it("1f431", "🐱", "mèo"),
      it("1f436", "🐶", "chó"),
      it("1f430", "🐰", "thỏ"),
      it("1f984", "🦄", "kỳ lân"),
      it("1f41d", "🐝", "ong"),
      it("1f98b", "🦋", "bướm"),
    ],
  },
  {
    id: "fluent3d",
    name: "3D Hài hước",
    icon: "🤣",
    items: [
      it("1f602", "😂", "cười ra nước mắt"),
      it("1f923", "🤣", "lăn lộn cười"),
      it("1f606", "😆", "cười nhắm mắt"),
      it("1f61c", "😜", "nháy mắt lè lưỡi"),
      it("1f92a", "🤪", "điên điên"),
      it("1f973", "🥳", "tiệc tùng"),
      it("1f92f", "🤯", "nổ tung não"),
      it("1f97a", "🥺", "nài nỉ"),
      it("1f929", "🤩", "mê say"),
      it("1f631", "😱", "hét kinh hoàng"),
      it("1f62d", "😭", "khóc to"),
      it("1f914", "🤔", "suy tư"),
      it("1f644", "🙄", "đảo mắt"),
      it("1f971", "🥱", "ngáp"),
      it("1f634", "😴", "ngủ say"),
      it("1f917", "🤗", "ôm"),
      it("1f60e", "😎", "ngầu"),
      it("1f921", "🤡", "chú hề"),
      it("1f47b", "👻", "con ma"),
      it("1f4a9", "💩", "cục bùm"),
    ],
  },
];

export interface StickerRef {
  pack: string;
  id: string;
}

export function stickerUrl(s: StickerRef): string {
  return `/stickers/${s.pack}/${s.id}.png`;
}

export function findSticker(s: StickerRef): StickerItem | undefined {
  return STICKER_PACKS.find((p) => p.id === s.pack)?.items.find(
    (i) => i.id === s.id,
  );
}
