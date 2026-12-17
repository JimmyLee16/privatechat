export type Slide15Skin = "wood" | "metal";

const cache = new Map<string, string>();

function grainLines(value: number, skin: Slide15Skin): string {
  if (skin === "metal") {
    return Array.from({ length: 28 }, (_, index) => {
      const y = 9 + index * 4;
      const opacity = 0.035 + ((value + index * 3) % 5) * 0.012;
      return `<path d="M8 ${y} H120" stroke="${index % 2 ? "#fff" : "#172033"}" stroke-opacity="${opacity}" stroke-width="${index % 3 === 0 ? 1.2 : 0.65}"/>`;
    }).join("");
  }

  return Array.from({ length: 12 }, (_, index) => {
    const y = 12 + index * 9;
    const drift = ((value * 17 + index * 13) % 11) - 5;
    return `<path d="M7 ${y} C32 ${y + drift} 73 ${y - drift} 121 ${y + drift / 2}" fill="none" stroke="${index % 3 === 0 ? "#ffe0a3" : "#51240f"}" stroke-opacity="${index % 3 === 0 ? 0.16 : 0.2}" stroke-width="${index % 4 === 0 ? 1.8 : 1}" stroke-linecap="round"/>`;
  }).join("");
}

/** SVG dựng sẵn và cache theo số/theme; sắc nét ở mọi kích thước bàn. */
export function slide15TileSprite(value: number, skin: Slide15Skin): string {
  const key = `${skin}:${value}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const wood = skin === "wood";
  const label = Number.isInteger(value) ? String(value) : "";
  const fontSize = value > 9 ? 51 : 61;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<defs>
  <linearGradient id="face" x1="0" y1="0" x2="1" y2="1">
    ${wood ? '<stop stop-color="#f7d89a"/><stop offset=".38" stop-color="#d99a50"/><stop offset=".72" stop-color="#ad642f"/><stop offset="1" stop-color="#743719"/>' : '<stop stop-color="#f8fbff"/><stop offset=".28" stop-color="#cbd5df"/><stop offset=".62" stop-color="#8998a9"/><stop offset="1" stop-color="#4b5a6c"/>'}
  </linearGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
    ${wood ? '<stop stop-color="#ffe8b8"/><stop offset=".45" stop-color="#9b5227"/><stop offset="1" stop-color="#48200f"/>' : '<stop stop-color="#fff"/><stop offset=".45" stop-color="#8291a2"/><stop offset="1" stop-color="#344153"/>'}
  </linearGradient>
  <filter id="shadow" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="4" stdDeviation="3" flood-color="#08090d" flood-opacity=".5"/></filter>
  <filter id="engrave" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="2" stdDeviation="1.1" flood-color="${wood ? "#2b1208" : "#eef6ff"}" flood-opacity=".8"/></filter>
  <clipPath id="clip"><rect x="6" y="5" width="116" height="114" rx="20"/></clipPath>
</defs>
<rect x="5" y="4" width="118" height="117" rx="22" fill="url(#rim)" filter="url(#shadow)"/>
<rect x="7" y="6" width="114" height="112" rx="19" fill="url(#face)"/>
<g clip-path="url(#clip)">${grainLines(value, skin)}</g>
<path d="M18 10 H105 Q116 10 116 22" fill="none" stroke="#fff" stroke-opacity="${wood ? 0.36 : 0.58}" stroke-width="2.2" stroke-linecap="round"/>
<rect x="9" y="8" width="110" height="108" rx="17" fill="none" stroke="${wood ? "#5c2b13" : "#354457"}" stroke-opacity=".3" stroke-width="1.4"/>
<text x="64" y="67" text-anchor="middle" dominant-baseline="middle" font-family="Arial,Helvetica,sans-serif" font-size="${fontSize}" font-weight="900" fill="${wood ? "#ffe8b5" : "#f4f8fc"}" fill-opacity=".48" transform="translate(0 1.6)">${label}</text>
<text x="64" y="66" text-anchor="middle" dominant-baseline="middle" font-family="Arial,Helvetica,sans-serif" font-size="${fontSize}" font-weight="900" fill="${wood ? "#3c1b0b" : "#172536"}" stroke="${wood ? "#5c2a11" : "#607286"}" stroke-width=".45" paint-order="stroke" filter="url(#engrave)">${label}</text>
</svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  cache.set(key, uri);
  return uri;
}
