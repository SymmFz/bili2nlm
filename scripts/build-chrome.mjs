import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * 将 Firefox MV3 manifest 转换为干净的 Chrome MV3 manifest：
 * - background.scripts -> background.service_worker（保留 type）
 * - 移除 Firefox 专属 browser_specific_settings
 */
export function buildChromeManifest(firefoxManifest) {
  const manifest = { ...firefoxManifest };
  delete manifest.browser_specific_settings;

  const bg = firefoxManifest.background;
  if (bg && typeof bg === 'object') {
    const serviceWorker = bg.service_worker || bg.scripts?.[0];
    if (serviceWorker) {
      manifest.background = {
        service_worker: serviceWorker,
        ...(bg.type ? { type: bg.type } : {}),
      };
    }
  }

  return manifest;
}

export function prepareChromeDir({ rootDir = ROOT } = {}) {
  const srcDir = join(rootDir, 'bili2nlm');
  const outDir = join(rootDir, 'dist', 'chrome');
  const firefoxManifest = JSON.parse(readFileSync(join(srcDir, 'manifest.json'), 'utf8'));
  const chromeManifest = buildChromeManifest(firefoxManifest);

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(srcDir, outDir, { recursive: true });
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(chromeManifest, null, 2)}\n`, 'utf8');

  return { outDir, manifest: chromeManifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { outDir, manifest } = prepareChromeDir();
  console.log(`Prepared Chrome MV3 extension v${manifest.version} at ${outDir}`);
}
