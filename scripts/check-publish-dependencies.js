'use strict';

const { dependencies } = require('../package.json');

for (const [name, specifier] of Object.entries(dependencies)) {
  if (/^(file|link|workspace):/.test(specifier)) {
    throw new Error(`Cannot publish with local dependency ${name} (${specifier}). Publish the dependency and install its registry version first.`);
  }
}
