import sharp from 'sharp';
import fs from 'node:fs';

// Windows 環境での libvips ファイルハンドル保持（EPERM / EBUSY）を完全遮断
sharp.cache(false);

// 32x32 DCTベースの知覚ハッシュ (64bit = 16文字hex) 算出
export async function computeImagePHash(filePath: string): Promise<string | null> {
  try {
    if (!fs.existsSync(filePath)) return null;

    // ファイルを一度メモリバッファへ読み込んでから sharp へ渡すことでディスクロックを防止
    const inputBuffer = await fs.promises.readFile(filePath);

    // 32x32 のグレースケールRAWピクセルを取得（EXIF Orientation自動補正つき）
    const { data } = await sharp(inputBuffer, { failOn: 'none' })
      .rotate()
      .resize(32, 32, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // 32x32 の2次元配列へ変換
    const matrix: number[][] = [];
    for (let y = 0; y < 32; y++) {
      const row: number[] = [];
      for (let x = 0; x < 32; x++) {
        row.push(data[y * 32 + x]);
      }
      matrix.push(row);
    }

    // 1次元離散コサイン変換 (DCT-II)
    function applyDCT1D(vector: number[]): number[] {
      const N = vector.length;
      const result = new Array<number>(N).fill(0);
      for (let u = 0; u < N; u++) {
        let sum = 0;
        for (let x = 0; x < N; x++) {
          sum += vector[x] * Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
        }
        const alpha = u === 0 ? 1 / Math.sqrt(2) : 1;
        result[u] = sum * alpha * Math.sqrt(2 / N);
      }
      return result;
    }

    // 行方向DCT -> 列方向DCT
    const rowDct: number[][] = matrix.map((row) => applyDCT1D(row));
    const dct: number[][] = Array.from({ length: 32 }, () => new Array<number>(32).fill(0));
    for (let x = 0; x < 32; x++) {
      const col = rowDct.map((r) => r[x]);
      const transformedCol = applyDCT1D(col);
      for (let y = 0; y < 32; y++) {
        dct[y][x] = transformedCol[y];
      }
    }

    // 低周波領域 8x8（左上、DC成分 [0][0] は平均輝度のため除外した63個のAC成分から中央値を算出）
    const acValues: number[] = [];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        if (y === 0 && x === 0) continue;
        acValues.push(dct[y][x]);
      }
    }

    // 外れ値に強い中央値（Median）を閾値として採用
    const sortedAc = [...acValues].sort((a, b) => a - b);
    const median = sortedAc[Math.floor(sortedAc.length / 2)];

    // 64bit ハッシュを構築（[0][0] は常に 1 にならないよう dct[1][1] と median の比較または 0 固定ではなく median 基準で安定化）
    let hashHex = '';
    let currentByte = 0;
    let bitCount = 0;

    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const val = y === 0 && x === 0 ? median : dct[y][x];
        const bit = val > median ? 1 : 0;
        currentByte = (currentByte << 1) | bit;
        bitCount++;
        if (bitCount === 8) {
          hashHex += currentByte.toString(16).padStart(2, '0');
          currentByte = 0;
          bitCount = 0;
        }
      }
    }

    return hashHex;
  } catch {
    return null;
  }
}

// 32bit SWAR ビットカウント（1命令級で高速にビット数をカウント）
export function popcnt32(v: number): number {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

const BIT_COUNT_TABLE = [
  0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4,
];

// 2つの64bitハッシュ（16文字hex）間のハミング距離（0〜64）を計算
export function getHammingDistance(hashA: string, hashB: string): number {
  if (!hashA || !hashB || hashA.length !== hashB.length) return 64;
  if (hashA === hashB) return 0;
  if (hashA.length === 16) {
    const hiA = parseInt(hashA.slice(0, 8), 16) >>> 0;
    const loA = parseInt(hashA.slice(8, 16), 16) >>> 0;
    const hiB = parseInt(hashB.slice(0, 8), 16) >>> 0;
    const loB = parseInt(hashB.slice(8, 16), 16) >>> 0;
    return popcnt32(hiA ^ hiB) + popcnt32(loA ^ loB);
  }
  let distance = 0;
  for (let i = 0; i < hashA.length; i++) {
    const valA = parseInt(hashA[i], 16);
    const valB = parseInt(hashB[i], 16);
    if (isNaN(valA) || isNaN(valB)) return 64;
    const xor = valA ^ valB;
    distance += BIT_COUNT_TABLE[xor & 0x0f];
  }
  return distance;
}

export interface PhashCandidateInput {
  phash: string;
  aspectRatio: number;
  initiallyPaired?: boolean;
}

/**
 * Finds non-overlapping duplicate/similar 64-bit pHash pairs within `maxThreshold` Hamming bits
 * and `aspectRatioTolerance`. Uses exact 4x16-bit Multi-Index Hashing (MIH) for thresholds <= 7
 * (Pigeonhole Principle: <=3 allows >=1 exact 16-bit chunk; <=7 allows >=1 chunk with <=1 flip)
 * and cache-aligned flat TypedArrays with popcount triangle-inequality pruning for >= 8.
 */
export function findSimilarPhashPairs(
  items: PhashCandidateInput[],
  maxThreshold: number,
  aspectRatioTolerance: number,
  maxPairs: number,
  onCandidateMatch: (indexA: number, indexB: number, distance: number) => boolean
): number {
  const N = items.length;
  if (N < 2 || maxThreshold < 0 || maxPairs <= 0) return 0;

  const hi = new Uint32Array(N);
  const lo = new Uint32Array(N);
  const ar = new Float32Array(N);
  const paired = new Uint8Array(N);

  for (let i = 0; i < N; i++) {
    const item = items[i];
    if (item.initiallyPaired || !item.phash || item.phash.length !== 16) {
      paired[i] = 1;
      continue;
    }
    const hHi = parseInt(item.phash.slice(0, 8), 16);
    const hLo = parseInt(item.phash.slice(8, 16), 16);
    if (Number.isNaN(hHi) || Number.isNaN(hLo)) {
      paired[i] = 1;
      continue;
    }
    hi[i] = hHi >>> 0;
    lo[i] = hLo >>> 0;
    ar[i] = Number.isFinite(item.aspectRatio) && item.aspectRatio > 0 ? item.aspectRatio : 1;
  }

  let matchedPairs = 0;

  if (maxThreshold <= 7) {
    const counts0 = new Int32Array(65536);
    const counts1 = new Int32Array(65536);
    const counts2 = new Int32Array(65536);
    const counts3 = new Int32Array(65536);

    for (let i = 0; i < N; i++) {
      if (paired[i]) continue;
      const hHi = hi[i];
      const hLo = lo[i];
      counts0[hHi >>> 16]++;
      counts1[hHi & 0xffff]++;
      counts2[hLo >>> 16]++;
      counts3[hLo & 0xffff]++;
    }

    const buildOffsets = (counts: Int32Array) => {
      const off = new Int32Array(65537);
      for (let b = 0; b < 65536; b++) {
        off[b + 1] = off[b] + counts[b];
      }
      return off;
    };

    const off0 = buildOffsets(counts0);
    const off1 = buildOffsets(counts1);
    const off2 = buildOffsets(counts2);
    const off3 = buildOffsets(counts3);

    const cur0 = off0.slice(0, 65536);
    const cur1 = off1.slice(0, 65536);
    const cur2 = off2.slice(0, 65536);
    const cur3 = off3.slice(0, 65536);

    const idx0 = new Int32Array(N);
    const idx1 = new Int32Array(N);
    const idx2 = new Int32Array(N);
    const idx3 = new Int32Array(N);

    for (let i = 0; i < N; i++) {
      if (paired[i]) continue;
      const hHi = hi[i];
      const hLo = lo[i];
      idx0[cur0[hHi >>> 16]++] = i;
      idx1[cur1[hHi & 0xffff]++] = i;
      idx2[cur2[hLo >>> 16]++] = i;
      idx3[cur3[hLo & 0xffff]++] = i;
    }

    const tables: Array<[Int32Array, Int32Array]> = [
      [off0, idx0],
      [off1, idx1],
      [off2, idx2],
      [off3, idx3],
    ];
    const allowOneBitFlip = maxThreshold >= 4;
    const seenStamp = new Uint32Array(N);

    const probeBucket = (
      i: number,
      stamp: number,
      hiA: number,
      loA: number,
      arA: number,
      off: Int32Array,
      idx: Int32Array,
      key: number
    ): boolean => {
      const start = off[key];
      const end = off[key + 1];
      for (let p = start; p < end; p++) {
        const j = idx[p];
        if (j <= i || paired[j] || seenStamp[j] === stamp) continue;
        seenStamp[j] = stamp;
        if (Math.abs(ar[j] - arA) > aspectRatioTolerance) continue;
        const dHi = popcnt32(hiA ^ hi[j]);
        if (dHi > maxThreshold) continue;
        const dist = dHi + popcnt32(loA ^ lo[j]);
        if (dist <= maxThreshold && onCandidateMatch(i, j, dist)) {
          paired[i] = 1;
          paired[j] = 1;
          matchedPairs++;
          return true;
        }
      }
      return false;
    };

    for (let i = 0; i < N; i++) {
      if (paired[i]) continue;
      if (matchedPairs >= maxPairs) break;
      const hiA = hi[i];
      const loA = lo[i];
      const arA = ar[i];
      const stamp = i + 1;
      const keys = [hiA >>> 16, hiA & 0xffff, loA >>> 16, loA & 0xffff];

      let matched = false;
      for (let t = 0; t < 4 && !matched; t++) {
        const [off, idx] = tables[t];
        const baseKey = keys[t];
        if (probeBucket(i, stamp, hiA, loA, arA, off, idx, baseKey)) {
          matched = true;
          break;
        }
        if (allowOneBitFlip) {
          for (let bit = 0; bit < 16; bit++) {
            if (probeBucket(i, stamp, hiA, loA, arA, off, idx, baseKey ^ (1 << bit))) {
              matched = true;
              break;
            }
          }
        }
      }
    }

    return matchedPairs;
  }

  // Fallback for wide thresholds (>= 8): aspect-ratio-sorted flat TypedArrays + popcount pruning
  const order = new Int32Array(N);
  let validCount = 0;
  for (let i = 0; i < N; i++) {
    if (!paired[i]) {
      order[validCount++] = i;
    }
  }
  const activeOrder = order.subarray(0, validCount);
  activeOrder.sort((a, b) => ar[a] - ar[b]);

  const sAr = new Float32Array(validCount);
  const sHi = new Uint32Array(validCount);
  const sLo = new Uint32Array(validCount);
  const sPop = new Uint8Array(validCount);
  const sPaired = new Uint8Array(validCount);

  for (let ii = 0; ii < validCount; ii++) {
    const origIdx = activeOrder[ii];
    const hHi = hi[origIdx];
    const hLo = lo[origIdx];
    sAr[ii] = ar[origIdx];
    sHi[ii] = hHi;
    sLo[ii] = hLo;
    sPop[ii] = popcnt32(hHi) + popcnt32(hLo);
  }

  for (let ii = 0; ii < validCount; ii++) {
    if (sPaired[ii]) continue;
    if (matchedPairs >= maxPairs) break;

    const origI = activeOrder[ii];
    const arLimit = sAr[ii] + aspectRatioTolerance;
    const hiA = sHi[ii];
    const loA = sLo[ii];
    const popA = sPop[ii];
    const popMin = popA - maxThreshold;
    const popMax = popA + maxThreshold;

    for (let jj = ii + 1; jj < validCount; jj++) {
      if (sAr[jj] > arLimit) break;
      if (sPaired[jj]) continue;
      const pB = sPop[jj];
      if (pB < popMin || pB > popMax) continue;

      const dHi = popcnt32(hiA ^ sHi[jj]);
      if (dHi > maxThreshold) continue;
      const dist = dHi + popcnt32(loA ^ sLo[jj]);
      if (dist <= maxThreshold) {
        const origJ = activeOrder[jj];
        if (onCandidateMatch(origI, origJ, dist)) {
          sPaired[ii] = 1;
          sPaired[jj] = 1;
          matchedPairs++;
          break;
        }
      }
    }
  }

  return matchedPairs;
}
