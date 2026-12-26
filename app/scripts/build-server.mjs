import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appDir = path.resolve(__dirname, '..');
const outdir = path.join(appDir, 'dist-server');

fs.rmSync(outdir, { recursive: true, force: true });

await build({
  entryPoints: [
    path.join(appDir, 'server/index.ts'),
    path.join(appDir, 'server/aiWorker.ts'),
    path.join(appDir, 'server/mediaWorker.ts'),
    path.join(appDir, 'server/siglip2Worker.ts'),
    path.join(appDir, 'server/wdTaggerWorker.ts'),
  ],
  outdir,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  sourcemap: true,
  logLevel: 'info',
});
