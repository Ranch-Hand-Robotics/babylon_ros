/** @jest-environment node */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createRequire } = require('module');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');
let tempRoot;
let packageRoot;
let consumerRequire;
let manifest;

beforeAll(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'babylon-packed-'));
  packageRoot = path.join(tempRoot, 'node_modules', '@ranchhandrobotics', 'babylon_ros');
  fs.mkdirSync(packageRoot, { recursive: true });
  const args = ['pack', '--ignore-scripts', '--pack-destination', tempRoot];
  if (process.env.npm_execpath) {
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd: repoRoot, stdio: 'pipe'
    });
  } else if (process.platform === 'win32') {
    execFileSync(process.env.ComSpec, [
      '/d', '/s', '/c', `npm pack --ignore-scripts --pack-destination "${tempRoot}"`
    ], { cwd: repoRoot, stdio: 'pipe', windowsVerbatimArguments: true });
  } else {
    execFileSync('npm', args, { cwd: repoRoot, stdio: 'pipe' });
  }
  const archive = fs.readdirSync(tempRoot).find(file => file.endsWith('.tgz'));
  execFileSync('tar', [
    '-xzf', path.join(tempRoot, archive), '-C', packageRoot, '--strip-components=1'
  ]);
  manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  consumerRequire = createRequire(path.join(tempRoot, 'consumer.js'));
}, 60000);

afterAll(() => {
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('all public exports resolve from the packed package, including the utility alias', () => {
  for (const subpath of Object.keys(manifest.exports)) {
    const specifier = manifest.name + (subpath === '.' ? '' : subpath.slice(1));
    expect(fs.existsSync(consumerRequire.resolve(specifier))).toBe(true);
  }
  expect(consumerRequire(manifest.name + '/openscadUtils'))
    .toBe(consumerRequire(manifest.name + '/openscad'));
});

test('TypeScript resolves declarations for every public entrypoint', () => {
  expect(fs.existsSync(path.join(packageRoot, manifest.types))).toBe(true);
  for (const subpath of Object.keys(manifest.exports)) {
    const specifier = manifest.name + (subpath === '.' ? '' : subpath.slice(1));
    const result = ts.resolveModuleName(specifier, path.join(tempRoot, 'consumer.ts'), {
      module: ts.ModuleKind.Node16,
      moduleResolution: ts.ModuleResolutionKind.Node16,
    }, ts.sys);
    expect(result.resolvedModule?.resolvedFileName)
      .toBe(path.join(packageRoot, manifest.exports[subpath].types).replace(/\\/g, '/'));
  }
});

test('the isolated packed runtime supports direct validation and worker conversion', () => {
  const input = path.join(tempRoot, 'cube.scad');
  fs.writeFileSync(input, 'cube(1);');
  const script = `
    const fs = require('fs');
    const path = require('path');
    const { createRequire } = require('module');
    const api = createRequire(path.join(process.cwd(), 'consumer.js'))(
      '@ranchhandrobotics/babylon_ros/openscad'
    );
    (async () => {
      const validation = await api.validateOpenSCAD(process.argv[1]);
      if (!validation.valid) throw new Error(JSON.stringify(validation));
      const output = await api.convertOpenSCADWithNodeWorker(process.argv[1], undefined, {
        timeout: 30000, outputFormat: 'stl'
      });
      if (!output || fs.statSync(output).size <= 0) throw new Error('Worker conversion failed');
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  execFileSync(process.execPath, ['-e', script, input], {
    cwd: tempRoot,
    stdio: 'pipe',
    timeout: 60000,
  });
}, 60000);
