// Minimal zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, EC Level M, Versions 1–10).
// Used locally for TOTP otpauth:// URIs — zero external QR services or network requests.

// GF(256) exp/log tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGf() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Version specs for EC Level M (ISO/IEC 18004 Table 9):
// [version, dataCodewords, ecPerBlock, blocksGroup1, dataPerBlock1, blocksGroup2, dataPerBlock2, alignmentCenters]
const VERSIONS_M = [
  null,
  { v: 1, totalData: 16, ec: 10, b1: 1, d1: 16, b2: 0, d2: 0, align: [] },
  { v: 2, totalData: 28, ec: 16, b1: 1, d1: 28, b2: 0, d2: 0, align: [6, 18] },
  { v: 3, totalData: 44, ec: 26, b1: 1, d1: 44, b2: 0, d2: 0, align: [6, 22] },
  { v: 4, totalData: 64, ec: 18, b1: 2, d1: 32, b2: 0, d2: 0, align: [6, 26] },
  { v: 5, totalData: 86, ec: 24, b1: 2, d1: 43, b2: 0, d2: 0, align: [6, 30] },
  { v: 6, totalData: 108, ec: 16, b1: 4, d1: 27, b2: 0, d2: 0, align: [6, 34] },
  { v: 7, totalData: 124, ec: 18, b1: 4, d1: 31, b2: 0, d2: 0, align: [6, 22, 38] },
  { v: 8, totalData: 154, ec: 22, b1: 2, d1: 38, b2: 2, d2: 39, align: [6, 24, 42] },
  { v: 9, totalData: 182, ec: 22, b1: 3, d1: 36, b2: 2, d2: 37, align: [6, 26, 46] },
  { v: 10, totalData: 216, ec: 26, b1: 4, d1: 43, b2: 1, d2: 44, align: [6, 28, 50] },
];

function selectVersion(byteLen) {
  for (let v = 1; v < VERSIONS_M.length; v++) {
    const spec = VERSIONS_M[v];
    const lenBits = v <= 9 ? 8 : 16;
    const capBytes = Math.floor((spec.totalData * 8 - 4 - lenBits) / 8);
    if (byteLen <= capBytes) return spec;
  }
  throw new Error("QR payload too long for versions 1-10");
}

function encodeDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(bytes.length, spec.v <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
  const maxBits = spec.totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  const pads = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < spec.totalData) {
    codewords.push(pads[pi & 1]);
    pi++;
  }
  return Uint8Array.from(codewords);
}

function buildFinalCodewords(data, spec) {
  const blocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < spec.b1; i++) {
    const blk = data.slice(offset, offset + spec.d1);
    offset += spec.d1;
    blocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ec));
  }
  for (let i = 0; i < spec.b2; i++) {
    const blk = data.slice(offset, offset + spec.d2);
    offset += spec.d2;
    blocks.push(blk);
    ecBlocks.push(rsEncode(blk, spec.ec));
  }
  const out = [];
  const maxDataLen = Math.max(spec.d1, spec.d2 || 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < blocks.length; b++) {
      if (i < blocks[b].length) out.push(blocks[b][i]);
    }
  }
  for (let i = 0; i < spec.ec; i++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      out.push(ecBlocks[b][i]);
    }
  }
  return out;
}

function bchFormatInfo(ecLevelBits, maskId) {
  const data = (ecLevelBits << 3) | maskId;
  let d = data << 10;
  const g = 0b10100110111;
  for (let i = 4; i >= 0; i--) {
    if (d & (1 << (i + 10))) d ^= g << i;
  }
  return ((data << 10) | d) ^ 0b101010000010010;
}

function bchVersionInfo(version) {
  let d = version << 12;
  const g = 0b1111100100101;
  for (let i = 5; i >= 0; i--) {
    if (d & (1 << (i + 12))) d ^= g << i;
  }
  return (version << 12) | d;
}

function makeMatrix(spec) {
  const size = spec.v * 4 + 17;
  const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setMod = (r, c, val, lock = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mat[r][c] = val ? 1 : 0;
    if (lock) reserved[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setMod(r, c, inOuter && (onBorder || inCenter), true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setMod(6, i, i % 2 === 0, true);
    setMod(i, 6, i % 2 === 0, true);
  }

  // Alignment patterns
  const centers = spec.align;
  for (const cr of centers) {
    for (const cc of centers) {
      if (reserved[cr][cc]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setMod(cr + dr, cc + dc, dist === 0 || dist === 2, true);
        }
      }
    }
  }

  // Dark module
  setMod(size - 8, 8, 1, true);

  // Reserve format info areas
  for (let i = 0; i <= 8; i++) {
    if (!reserved[8][i]) setMod(8, i, 0, true);
    if (!reserved[i][8]) setMod(i, 8, 0, true);
  }
  for (let i = 0; i < 8; i++) {
    setMod(8, size - 1 - i, 0, true);
  }
  for (let i = 0; i < 7; i++) {
    setMod(size - 1 - i, 8, 0, true);
  }

  // Version info for v >= 7
  if (spec.v >= 7) {
    const vInfo = bchVersionInfo(spec.v);
    for (let i = 0; i < 18; i++) {
      const bit = (vInfo >>> i) & 1;
      const r = Math.floor(i / 3);
      const c = size - 11 + (i % 3);
      setMod(r, c, bit, true);
      setMod(c, r, bit, true);
    }
  }

  return { size, mat, reserved };
}

function maskFn(maskId, r, c) {
  switch (maskId) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function writeFormatInfo(mat, size, ecLevelBits, maskId) {
  const fmt = bchFormatInfo(ecLevelBits, maskId);
  for (let i = 0; i <= 5; i++) mat[8][i] = (fmt >>> i) & 1;
  mat[8][7] = (fmt >>> 6) & 1;
  mat[8][8] = (fmt >>> 7) & 1;
  mat[7][8] = (fmt >>> 8) & 1;
  for (let i = 9; i < 15; i++) mat[14 - i][8] = (fmt >>> i) & 1;

  for (let i = 0; i < 8; i++) mat[size - 1 - i][8] = (fmt >>> i) & 1;
  for (let i = 8; i < 15; i++) mat[8][size - 15 + i] = (fmt >>> i) & 1;
}

function penaltyScore(mat, size) {
  let score = 0;
  // Rule 1: runs of 5+
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (mat[r][c] === mat[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (mat[r][c] === mat[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mat[r][c];
      if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) score += 3;
    }
  }
  // Rule 4: dark ratio
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (mat[r][c]) dark++;
  }
  const pct = (dark * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  score += k * 10;
  return score;
}

function generateQrMatrix(text) {
  const bytes = Buffer.from(String(text || ""), "utf8");
  const spec = selectVersion(bytes.length);
  const data = encodeDataCodewords(bytes, spec);
  const stream = buildFinalCodewords(data, spec);
  const bits = [];
  for (const byte of stream) {
    for (let i = 7; i >= 0; i--) bits.push((byte >>> i) & 1);
  }

  let bestMat = null;
  let bestScore = Infinity;
  // EC level M indicator bits = 00
  const EC_M = 0b00;

  for (let maskId = 0; maskId < 8; maskId++) {
    const { size, mat, reserved } = makeMatrix(spec);
    let bi = 0;
    let upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = upward ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (reserved[r][c]) continue;
          const bit = bi < bits.length ? bits[bi++] : 0;
          mat[r][c] = maskFn(maskId, r, c) ? bit ^ 1 : bit;
        }
      }
      upward = !upward;
    }
    writeFormatInfo(mat, size, EC_M, maskId);
    const sc = penaltyScore(mat, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMat = { mat, size };
    }
  }
  return bestMat;
}

function renderQrSvg(text, opts) {
  const o = opts || {};
  const margin = Number.isInteger(o.margin) ? o.margin : 4;
  const pxSize = Number(o.size) || 200;
  const { mat, size } = generateQrMatrix(text);
  const viewSize = size + margin * 2;
  let d = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (mat[r][c]) d += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" width="${pxSize}" height="${pxSize}" role="img" aria-label="Authenticator 2FA QR code" shape-rendering="crispEdges">` +
    `<rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/>` +
    `<path d="${d}" fill="#161614"/>` +
    `</svg>`
  );
}

module.exports = { generateQrMatrix, renderQrSvg };
