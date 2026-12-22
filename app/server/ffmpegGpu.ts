import { execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface FfmpegGpuCapabilities {
  cudaDecode: boolean;
  h264Nvenc: boolean;
}

let cachedCapabilities: FfmpegGpuCapabilities | null = null;
let detectingPromise: Promise<FfmpegGpuCapabilities> | null = null;

/**
 * FFmpeg の CUDA デコード (NVDEC) および NVENC エンコード対応状況を 1 度だけ検出してキャッシュする
 */
export async function getFfmpegGpuCapabilities(): Promise<FfmpegGpuCapabilities> {
  if (cachedCapabilities) return cachedCapabilities;
  if (detectingPromise) return detectingPromise;

  detectingPromise = (async () => {
    let cudaDecode = false;
    let h264Nvenc = false;

    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-hwaccels'], {
        timeout: 5000,
        windowsHide: true,
      });
      cudaDecode = /\bcuda\b/i.test(stdout);
    } catch {
      cudaDecode = false;
    }

    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-encoders'], {
        timeout: 5000,
        windowsHide: true,
      });
      h264Nvenc = /\bh264_nvenc\b/i.test(stdout);
    } catch {
      h264Nvenc = false;
    }

    cachedCapabilities = { cudaDecode, h264Nvenc };
    console.log(
      `[FFmpeg GPU] Capabilities detected: cudaDecode=${cudaDecode}, h264Nvenc=${h264Nvenc}`
    );
    return cachedCapabilities;
  })().finally(() => {
    detectingPromise = null;
  });

  return detectingPromise;
}

async function unlinkTempQuietly(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch {}
}

/**
 * 一時ファイルへ書き出してから原子リネームする FFmpeg 実行ヘルパー（GPU/CPU 共通）
 */
export async function runFfmpegAtomic(
  argsWithoutOutput: string[],
  destPath: string,
  timeoutMs = 30000
): Promise<void> {
  const parsed = path.parse(destPath);
  const ext = parsed.ext || '.tmp';
  const rand = Math.random().toString(36).slice(2, 8);
  const tmpPath = path.join(parsed.dir, `${parsed.name}.tmp_${process.pid}_${Date.now()}_${rand}${ext}`);

  try {
    await execFileAsync('ffmpeg', [...argsWithoutOutput, tmpPath], {
      timeout: timeoutMs,
      windowsHide: true,
    });
    const st = await fs.promises.stat(tmpPath).catch(() => null);
    if (!st || st.size <= 0) {
      throw new Error(`ffmpeg produced empty output for ${destPath}`);
    }
    await fs.promises.rename(tmpPath, destPath);
  } finally {
    await unlinkTempQuietly(tmpPath);
  }
}

/**
 * CUDA デコード (-hwaccel cuda) を優先実行し、非対応コーデック等で失敗した場合は
 * 自動的に CPU デコードへフォールバックする
 */
export async function runFfmpegVideoWithCudaFallback(
  buildArgs: (useCuda: boolean) => string[],
  destPath: string,
  timeoutMs = 30000
): Promise<void> {
  const { cudaDecode } = await getFfmpegGpuCapabilities();

  if (cudaDecode) {
    try {
      await runFfmpegAtomic(buildArgs(true), destPath, timeoutMs);
      return;
    } catch (err) {
      console.warn(
        `[FFmpeg GPU] CUDA decode failed for ${path.basename(destPath)}, falling back to CPU:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  await runFfmpegAtomic(buildArgs(false), destPath, timeoutMs);
}

/**
 * spawn ベースで一時ファイルへ生成し原子リネームする（タイムアウト強制終了対応）
 */
function spawnFfmpegAtomic(
  argsWithoutOutput: string[],
  destPath: string,
  timeoutMs: number
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const parsed = path.parse(destPath);
    const ext = parsed.ext || '.webp';
    const rand = Math.random().toString(36).slice(2, 8);
    const tmpPath = path.join(
      parsed.dir,
      `${parsed.name}_tmp_${process.pid}_${Date.now()}_${rand}${ext}`
    );

    const ff = spawn('ffmpeg', [...argsWithoutOutput, tmpPath], { windowsHide: true });
    let settled = false;
    let renamed = false;

    const killTimer = setTimeout(() => {
      try {
        ff.kill('SIGKILL');
      } catch {}
      finish(false);
    }, timeoutMs);

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (ok) {
        try {
          if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
            fs.renameSync(tmpPath, destPath);
            renamed = true;
            resolve(true);
            return;
          }
        } catch {}
      }
      void unlinkTempQuietly(tmpPath);
      resolve(false);
    };

    ff.on('close', (code) => {
      if (settled) {
        if (!renamed) {
          void unlinkTempQuietly(tmpPath);
        }
        return;
      }
      finish(code === 0);
    });
    ff.on('error', () => finish(false));
  });
}

/**
 * 動画ダイジェスト WebP 等を CUDA デコード優先で spawn 生成し、失敗時は CPU フォールバックする
 */
export async function spawnFfmpegVideoWithCudaFallback(
  buildArgs: (useCuda: boolean) => string[],
  destPath: string,
  timeoutMs = 25000
): Promise<boolean> {
  const { cudaDecode } = await getFfmpegGpuCapabilities();

  if (cudaDecode) {
    const ok = await spawnFfmpegAtomic(buildArgs(true), destPath, timeoutMs);
    if (ok) return true;
    console.warn(
      `[FFmpeg GPU] CUDA animated-preview failed for ${path.basename(destPath)}, falling back to CPU`
    );
  }

  return spawnFfmpegAtomic(buildArgs(false), destPath, timeoutMs);
}

const inflightTranscodes = new Map<string, Promise<string | null>>();

/**
 * iPad / Safari 互換 H.264/AAC MP4 へ GPU (NVDEC + h264_nvenc) で高速トランスコードしてキャッシュする
 * すでにキャッシュ済みの場合は即座にパスを返す。同時リクエストはデデュープされる。
 */
export async function ensureH264Transcode(
  inputPath: string,
  previewsDir: string,
  cacheKey: string
): Promise<string | null> {
  const outPath = path.join(previewsDir, `${cacheKey}_h264.mp4`);

  try {
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
      return outPath;
    }
  } catch {}

  const existing = inflightTranscodes.get(outPath);
  if (existing) return existing;

  const job = (async (): Promise<string | null> => {
    const { cudaDecode, h264Nvenc } = await getFfmpegGpuCapabilities();

    const buildTranscodeArgs = (useCudaDecode: boolean, useNvenc: boolean): string[] => {
      const args: string[] = ['-y'];
      if (useCudaDecode) {
        args.push('-hwaccel', 'cuda');
      }
      args.push(
        '-i',
        inputPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-sn'
      );

      if (useNvenc) {
        args.push(
          '-c:v',
          'h264_nvenc',
          '-preset',
          'p4',
          '-cq',
          '23',
          '-profile:v',
          'high',
          '-level',
          '4.1',
          '-pix_fmt',
          'yuv420p'
        );
      } else {
        args.push(
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '23',
          '-profile:v',
          'high',
          '-level',
          '4.1',
          '-pix_fmt',
          'yuv420p'
        );
      }

      args.push(
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-max_muxing_queue_size',
        '1024'
      );
      return args;
    };

    const isImageAnimInput = /\.(webp|gif|apng)$/i.test(inputPath);
    const attempts: Array<{ cuda: boolean; nvenc: boolean; label: string }> = [];
    if (cudaDecode && h264Nvenc && !isImageAnimInput) {
      attempts.push({ cuda: true, nvenc: true, label: 'CUDA+NVENC' });
    }
    if (h264Nvenc) {
      attempts.push({ cuda: false, nvenc: true, label: 'CPU+NVENC' });
    }
    attempts.push({ cuda: false, nvenc: false, label: 'CPU+libx264' });

    for (const attempt of attempts) {
      const ok = await spawnFfmpegAtomic(
        buildTranscodeArgs(attempt.cuda, attempt.nvenc),
        outPath,
        180000
      );
      if (ok && fs.existsSync(outPath)) {
        console.log(
          `[Transcode] Ready (${attempt.label}): ${path.basename(inputPath)} -> ${path.basename(outPath)}`
        );
        return outPath;
      }
      console.warn(
        `[Transcode] ${attempt.label} failed for ${path.basename(inputPath)}, trying next fallback...`
      );
    }

    return null;
  })().finally(() => {
    inflightTranscodes.delete(outPath);
  });

  inflightTranscodes.set(outPath, job);
  return job;
}
