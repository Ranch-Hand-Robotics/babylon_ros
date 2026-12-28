/** @jest-environment node */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const AdmZip = require('adm-zip');
const { main } = require('../scripts/download-openscad-wasm');

const files = ['openscad.js', 'openscad.wasm.js', 'openscad.wasm', 'openscad.fonts.js'];
const api = 'https://api.github.com/repos/Ranch-Hand-Robotics/openscad-wasm/releases/';
const zipUrl = 'https://github.com/test/collateral.zip';
const checksumUrl = 'https://github.com/test/collateral.sha256';
let outputDir;
let responses;
let requests;

function release(tag = 'v1', omittedFile) {
  const zip = new AdmZip();
  for (const file of files.filter(file => file !== omittedFile)) {
    zip.addFile(`collateral/${file}`, Buffer.from(`runtime:${file}`));
  }
  const data = zip.toBuffer();
  responses.set(`${api}latest`, {
    body: JSON.stringify({
      tag_name: tag,
      assets: [
        { name: `openscad-wasm-collateral-${tag}.zip`, browser_download_url: zipUrl },
        { name: `openscad-wasm-collateral-${tag}.sha256`, browser_download_url: checksumUrl }
      ]
    })
  });
  responses.set(`${api}tags/${tag}`, responses.get(`${api}latest`));
  responses.set(zipUrl, { body: data });
  responses.set(checksumUrl, {
    body: crypto.createHash('sha256').update(data).digest('hex') + '  collateral.zip'
  });
}

beforeEach(() => {
  outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'babylon-openscad-download-'));
  responses = new Map();
  requests = [];
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(https, 'get').mockImplementation((url, options, callback) => {
    requests.push(url);
    const request = new EventEmitter();
    process.nextTick(() => {
      const response = responses.get(url);
      if (!response) {
        request.emit('error', new Error(`Unexpected request: ${url}`));
        return;
      }
      const res = new EventEmitter();
      res.statusCode = response.status || 200;
      res.headers = response.headers || {};
      res.resume = () => {};
      callback(res);
      if (response.body !== undefined) {
        res.emit('data', Buffer.from(response.body));
      }
      res.emit('end');
    });
    return request;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(outputDir, { recursive: true, force: true });
});

test('downloads, follows redirects, verifies checksum and reuses complete artifacts', async () => {
  release();
  responses.set('https://github.com/test/redirected.zip', responses.get(zipUrl));
  responses.set(zipUrl, { status: 302, headers: { location: '/test/redirected.zip' } });
  await main({ outputDir });
  for (const file of files) {
    expect(fs.readFileSync(path.join(outputDir, 'build', file), 'utf8')).toBe(`runtime:${file}`);
  }
  expect(JSON.parse(fs.readFileSync(path.join(outputDir, 'version.json'))).version).toBe('v1');
  expect(fs.existsSync(path.join(outputDir, 'collateral.zip'))).toBe(false);
  const count = requests.length;
  await main({ outputDir });
  expect(requests).toHaveLength(count);
  await main({ outputDir, force: true });
  expect(requests.length).toBeGreaterThan(count);
});

test('fetches a selected tag rather than reusing a different version', async () => {
  release('v1');
  await main({ outputDir, tag: 'v1' });
  release('v2');
  await main({ outputDir, tag: 'v2' });
  expect(requests).toContain(`${api}tags/v2`);
  expect(JSON.parse(fs.readFileSync(path.join(outputDir, 'version.json'))).version).toBe('v2');
});

test('does not reuse empty artifacts', async () => {
  release();
  await main({ outputDir });
  fs.writeFileSync(path.join(outputDir, 'build', 'openscad.wasm'), '');
  const count = requests.length;
  await main({ outputDir });
  expect(requests.length).toBeGreaterThan(count);
  expect(fs.statSync(path.join(outputDir, 'build', 'openscad.wasm')).size).toBeGreaterThan(0);
});

test('rejects corrupt binaries before extracting them', async () => {
  release();
  responses.set(checksumUrl, { body: '0'.repeat(64) });
  await expect(main({ outputDir })).rejects.toThrow('SHA256 checksum mismatch');
  expect(fs.existsSync(path.join(outputDir, 'build'))).toBe(false);
});

test('rejects incomplete archives without writing partial runtime files', async () => {
  release('v1', 'openscad.fonts.js');
  await expect(main({ outputDir })).rejects.toThrow('Required runtime file not found');
  expect(fs.readdirSync(path.join(outputDir, 'build'))).toEqual([]);
  expect(fs.existsSync(path.join(outputDir, 'collateral.zip'))).toBe(false);
});

test('reports HTTP failures', async () => {
  responses.set(`${api}latest`, { status: 404 });
  await expect(main({ outputDir })).rejects.toThrow('HTTP 404');
});

test('bounds redirect loops', async () => {
  responses.set(`${api}latest`, { status: 302, headers: { location: `${api}latest` } });
  await expect(main({ outputDir })).rejects.toThrow('Too many redirects');
});
