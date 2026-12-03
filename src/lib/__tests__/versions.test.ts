import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..', '..', '..');
const json = (f: string) => JSON.parse(readFileSync(join(root, f), 'utf8'));

test('the app version is the same in package.json, app.json and the lockfile', () => {
  const pkg = json('package.json').version;
  assert.equal(json('app.json').expo.version, pkg, 'app.json');
  assert.equal(json('package-lock.json').version, pkg, 'package-lock.json');
  assert.match(pkg, /^\d+\.\d+\.\d+$/);
});

test('the changelog describes the current version', () => {
  const pkg = json('package.json').version;
  assert.ok(readFileSync(join(root, 'CHANGELOG.md'), 'utf8').includes(`## [${pkg}]`), `CHANGELOG.md has no entry for ${pkg}`);
});
