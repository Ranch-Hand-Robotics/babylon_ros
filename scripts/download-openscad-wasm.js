#!/usr/bin/env node

/**
 * Download the latest openscad-wasm release from GitHub
 * This script fetches prebuilt WASM binaries from:
 * https://github.com/Ranch-Hand-Robotics/openscad-wasm/releases
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const OWNER = 'Ranch-Hand-Robotics';
const REPO = 'openscad-wasm';
const OUTPUT_DIR = path.join(__dirname, '..', 'openscad-wasm-build');

// Files to download from the release
const FILES_TO_DOWNLOAD = [
  'openscad.js',
  'openscad.wasm.js',
  'openscad.wasm',
  'openscad.fonts.js'
];

async function fetchBuffer(url, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'babylon_ros-downloader' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects === 0) {
          reject(new Error(`Too many redirects: ${url}`));
        } else {
          fetchBuffer(new URL(res.headers.location, url).href, redirects - 1)
            .then(resolve, reject);
        }
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}: ${url}`));
        return;
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(Buffer.from(chunk)));
      res.on('error', reject);
      res.on('aborted', () => reject(new Error(`Download interrupted: ${url}`)));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    }).on('error', reject);
  });
}

async function fetchJSON(url) {
  return JSON.parse((await fetchBuffer(url)).toString('utf8'));
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function findZipEntryPath(entries, fileName) {
  const normalized = fileName.toLowerCase();
  const candidates = entries
    .map((entry) => entry.entryName)
    .filter((entryName) => {
      const lower = entryName.toLowerCase();
      return (
        lower === normalized ||
        lower.endsWith(`/${normalized}`) ||
        lower.endsWith(`/build/${normalized}`) ||
        lower.endsWith(`/dist/${normalized}`)
      );
    });

  if (candidates.length === 0) {
    return null;
  }

  candidates.sort((a, b) => a.length - b.length);
  return candidates[0];
}

function extractCollateralZip(zipPath, buildDir) {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();

  if (!entries || entries.length === 0) {
    throw new Error('Collateral ZIP is empty');
  }

  ensureDir(buildDir);
  const extracted = [];
  const pending = [];

  for (const file of FILES_TO_DOWNLOAD) {
    const entryPath = findZipEntryPath(entries, file);
    if (!entryPath) {
      throw new Error(`Required runtime file not found in collateral ZIP: ${file}`);
    }

    const entry = zip.getEntry(entryPath);
    if (!entry) {
      throw new Error(`Failed to resolve ZIP entry for ${file}`);
    }

    const data = entry.getData();
    const size = data.length;

    if (size <= 0) {
      throw new Error(`Extracted ${file} is empty`);
    }

    extracted.push({ file, size, source: entryPath });
    pending.push({ file, data });
  }

  for (const { file, data } of pending) {
    fs.writeFileSync(path.join(buildDir, file), data);
  }

  return extracted;
}

async function main({
  outputDir = OUTPUT_DIR,
  tag = process.env.OPENSCAD_WASM_TAG || '',
  force = process.argv.includes('--force')
} = {}) {
  const tmpZipPath = path.join(outputDir, 'collateral.zip');
  try {
    // Skip download if all required files already exist
    const buildDir = path.join(outputDir, 'build');
    const allFilesPresent = FILES_TO_DOWNLOAD.every(f =>
      fs.existsSync(path.join(buildDir, f)) &&
      fs.statSync(path.join(buildDir, f)).size > 0
    );
    const versionFile = path.join(outputDir, 'version.json');
    const version = fs.existsSync(versionFile)
      ? JSON.parse(fs.readFileSync(versionFile, 'utf8')).version
      : 'unknown';

    if (!force && allFilesPresent && (!tag || version === tag)) {
      console.log(`openscad-wasm already present (${version}). Skipping download.`);
      console.log(`Run "npm run download-openscad -- --force" to re-download.`);
      return;
    }

    console.log(`Fetching ${tag || 'latest'} release from ${OWNER}/${REPO}...`);

    // Get latest release metadata
    const release = await fetchJSON(
      `https://api.github.com/repos/${OWNER}/${REPO}/releases/${tag ? `tags/${encodeURIComponent(tag)}` : 'latest'}`
    );

    if (!release || !release.tag_name) {
      throw new Error(`No latest release found for ${OWNER}/${REPO}`);
    }

    const releaseVersion = release.tag_name;

    console.log(`Release version: ${releaseVersion}`);
    console.log(`Release: ${release.name}`);
    console.log(`URL: ${release.html_url}`);

    // Find collateral ZIP asset
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const collateralZipAsset = assets.find((asset) =>
      typeof asset?.name === 'string' && /openscad-wasm-collateral-.*\.zip$/i.test(asset.name)
    );

    if (!collateralZipAsset?.browser_download_url) {
      throw new Error('Could not find collateral ZIP asset in latest release');
    }
    const checksumAsset = assets.find(asset =>
      asset.name === collateralZipAsset.name.replace(/\.zip$/i, '.sha256')
    );
    if (!checksumAsset?.browser_download_url) {
      throw new Error('Could not find collateral SHA256 asset in release');
    }

    console.log(`Collateral asset: ${collateralZipAsset.name}`);
    console.log(`\nDownloading and extracting artifacts...`);

    ensureDir(outputDir);

    console.log(`  Downloading ${collateralZipAsset.name}...`);
    const zipData = await fetchBuffer(collateralZipAsset.browser_download_url);
    const checksum = (await fetchBuffer(checksumAsset.browser_download_url))
      .toString('utf8').trim().split(/\s+/)[0];
    const actualChecksum = crypto.createHash('sha256').update(zipData).digest('hex');
    if (!/^[a-f0-9]{64}$/i.test(checksum) || checksum.toLowerCase() !== actualChecksum) {
      throw new Error('Collateral ZIP SHA256 checksum mismatch');
    }
    fs.writeFileSync(tmpZipPath, zipData);

    const zipSize = zipData.length;
    if (zipSize <= 0) {
      throw new Error('Downloaded collateral ZIP is empty');
    }

    console.log(`    ✓ ${collateralZipAsset.name} (${zipSize} bytes)`);

    const extracted = extractCollateralZip(tmpZipPath, buildDir);
    for (const item of extracted) {
      console.log(`    ✓ ${item.file} (${item.size} bytes) ← ${item.source}`);
    }

    // Cleanup temporary ZIP
    if (fs.existsSync(tmpZipPath)) {
      fs.unlinkSync(tmpZipPath);
    }

    // Write version info
    fs.writeFileSync(versionFile, JSON.stringify({
      version: releaseVersion,
      downloadedAt: new Date().toISOString(),
      releaseUrl: release.html_url,
      repo: `${OWNER}/${REPO}`,
      collateralAsset: collateralZipAsset.name,
      sha256: actualChecksum
    }, null, 2));

    console.log(`\n✓ Download complete!`);
    console.log(`  Artifacts saved to: ${outputDir}`);
    console.log(`  Version: ${releaseVersion}`);

  } catch (error) {
    if (fs.existsSync(tmpZipPath)) {
      try {
        fs.unlinkSync(tmpZipPath);
      } catch {
        // Best-effort cleanup only
      }
    }

    throw error;
  }
}

module.exports = { main };

if (require.main === module) {
  main().catch(error => {
    console.error(`\n✗ Error: ${error.message}`);
    process.exitCode = 1;
  });
}
