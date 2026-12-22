module.exports = {
  ...require('./jest.config'),
  testMatch: ['<rootDir>/test/openscad.worker.spec.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
};
