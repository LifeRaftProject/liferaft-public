'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fdroidVersion, githubAsset } = require('./release-metadata');
const pkg = { packageName: 'org.example.demo', versionCode: 7, versionName: '2.0' };
const asset = { id: 31, name: 'demo.apk', size: 42, state: 'uploaded' };

test('F-Droid version listing carries no artifact evidence', () => {
  const row = fdroidVersion(pkg);
  assert.equal(row.versionCode, 7);
  assert.equal(row.bytes, null);
  assert.equal(row.sha256, null);
  for (const change of [{ packageName: '../demo' }, { versionCode: 0 }, { suggestedVersionCode: 9 }])
    assert.throws(() => fdroidVersion({ ...pkg, ...change }));
});

test('declared GitHub digest never establishes signer or installation trust', () => {
  const digest = 'sha256:' + 'b'.repeat(64);
  const row = githubAsset(11, 22, { ...asset, digest });
  assert.equal(row.sha256, digest.slice(7));
  assert.equal(githubAsset(11, 22, asset).sha256, null);
  assert.notDeepEqual(row, githubAsset(12, 22, { ...asset, digest }));
  for (const c of [row, fdroidVersion(pkg)]) {
    assert.ok(Object.isFrozen(c));
    assert.equal(c.signerVerified || c.digestVerified || c.canDownload || c.canInstall || c.canPublish, false);
    assert.equal(c.rights, 'review-required');
  }
});

test('incomplete, malformed or authority-bearing asset inputs rejected', () => {
  assert.throws(() => githubAsset(0, 22, asset));
  for (const change of [{ id: null }, { size: -1 }, { state: 'starter' }, { name: '../demo.apk' },
    { name: 'demo.exe' }, { digest: 'unknown' }, { browser_download_url: 'https://example.invalid/' },
    { canInstall: true }]) assert.throws(() => githubAsset(11, 22, { ...asset, ...change }));
});
