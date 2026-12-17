/* eslint-disable @typescript-eslint/no-require-imports */
// Tô màu .mmd: flowchart → classDef + class theo loại node;
// sequenceDiagram/stateDiagram → inject themeVariables.
// Dùng: node scripts/colorize-mermaid.cjs
const fs = require("fs");
const path = require("path");
const DIR = "docs/flows";

const PALETTE = [
  ["c0", "#a5d8ff", "#4a9eed"], // blue
  ["c1", "#d0bfff", "#8b5cf6"], // purple
  ["c2", "#c3fae8", "#0ca678"], // teal
  ["c3", "#ffd8a8", "#e8590c"], // orange
  ["c4", "#eebefa", "#be4bdb"], // pink
  ["c5", "#99e9f2", "#1098ad"], // cyan
];
const GREEN = ["ok", "#b2f2bb", "#2f9e44"];
const RED = ["err", "#ffc9c9", "#e03131"];
const YEL = ["dec", "#fff3bf", "#f08c00"];

const defs =
  "\n" +
  [...PALETTE, GREEN, RED, YEL]
    .map(
      ([n, f, s]) =>
        `    classDef ${n} fill:${f},stroke:${s},color:#1a1a2e,stroke-width:2px`,
    )
    .join("\n") +
  "\n";

function colorizeFlow(src) {
  const ids = new Set();
  const kinds = new Map(); // id -> 'dec' | 'ok' | 'err' | 'norm'
  const re = /^\s*([A-Za-z_][\w]*)\s*([\[\{\(])/gm;
  let m;
  while ((m = re.exec(src))) {
    const [, id, br] = m;
    if (["subgraph", "end", "style", "class", "classDef", "direction"].includes(id)) continue;
    ids.add(id);
    const rest = src.slice(m.index, m.index + 300).split("\n")[0];
    const txt = rest.toLowerCase();
    let k = "norm";
    if (br === "{") k = "dec";
    else if (/fail|err|lỗi|reject|denied|invalid|mismatch|parked|bypass|expired|cancel/.test(txt)) k = "err";
    else if (/\bok\b|done|sent|approved|active ngay|joined|finish|success|xong/.test(txt)) k = "ok";
    kinds.set(id, k);
  }
  // subgraphs → zone fills
  const subs = [...src.matchAll(/subgraph\s+([A-Za-z_][\w]*)/g)].map((s) => s[1]);
  const zone = subs
    .map(
      (s, i) =>
        `    style ${s} fill:${PALETTE[i % PALETTE.length][1]}22,stroke:${PALETTE[i % PALETTE.length][1]},color:#1a1a2e`,
    )
    .join("\n");
  const byKind = { dec: [], ok: [], err: [], norm: [] };
  for (const id of ids) byKind[kinds.get(id)].push(id);
  const cls = [];
  if (byKind.dec.length) cls.push(`    class ${byKind.dec.join(",")} ${YEL[0]}`);
  if (byKind.ok.length) cls.push(`    class ${byKind.ok.join(",")} ${GREEN[0]}`);
  if (byKind.err.length) cls.push(`    class ${byKind.err.join(",")} ${RED[0]}`);
  const chunks = [];
  const n = byKind.norm;
  for (let i = 0; i < n.length; i += 6) chunks.push(n.slice(i, i + 6));
  chunks.forEach((c, i) => cls.push(`    class ${c.join(",")} ${PALETTE[i % PALETTE.length][0]}`));
  return src + defs + (zone ? zone + "\n" : "") + cls.join("\n") + "\n";
}

const SEQ_INIT = `%%{init: {'theme':'base','themeVariables':{
'actorBkg':'#a5d8ff','actorBorder':'#4a9eed','actorTextColor':'#0b1526','actorLineColor':'#8b5cf6',
'signalColor':'#4a9eed','signalTextColor':'#1a1a2e','noteBkg':'#fff3bf','noteBorder':'#f08c00',
'noteTextColor':'#331a00','activationBkg':'#c3fae8','activationBorder':'#0ca678',
'loopTextColor':'#8b5cf6','labelTextColor':'#1a1a2e','sequenceNumberColor':'#fff'}}}%%\n`;

const STATE_INIT = `%%{init: {'theme':'base','themeVariables':{
'stateBkg':'#a5d8ff','stateBorder':'#4a9eed','stateTextColor':'#0b1526',
'transitionColor':'#8b5cf6','transitionLabelColor':'#160d33',
'noteBkg':'#fff3bf','noteBorder':'#f08c00'}}}%%\n`;

for (const f of fs.readdirSync(DIR)) {
  if (!f.endsWith(".mmd")) continue;
  const p = path.join(DIR, f);
  let src = fs.readFileSync(p, "utf8");
  if (src.includes("classDef") || src.includes("%%{init")) continue; // đã tô
  if (/^\s*sequenceDiagram/m.test(src)) src = SEQ_INIT + src;
  else if (/^\s*stateDiagram/m.test(src)) src = STATE_INIT + src;
  else if (/^\s*flowchart|^\s*graph/m.test(src)) src = colorizeFlow(src);
  fs.writeFileSync(p, src);
  console.log("colored", f);
}
