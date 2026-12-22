'use strict';

const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

for (const directory of ['dist', 'types']) {
  fs.rmSync(path.join(root, directory), { recursive: true, force: true });
}

const webDirectory = path.join(root, 'web');
for (const entry of fs.readdirSync(webDirectory, { withFileTypes: true })) {
  if (entry.isFile() && /^(?:(?:vendors-)?node_modules_.*\.ros\.js(?:\.map)?|ros\.js(?:\.map|\.LICENSE\.txt)?)$/.test(entry.name)) {
    fs.unlinkSync(path.join(webDirectory, entry.name));
  }
}
