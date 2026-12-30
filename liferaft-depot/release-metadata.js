'use strict';

// Local projections from the documented package and release APIs.
// Deliberately independent of content browsing, staging and installation.
const positive = n => Number.isSafeInteger(n) && n > 0;
function demand(ok) {
  if (!ok) throw Error('release-metadata');
}
function fields(row, allowed) {
  demand(row && Object.getPrototypeOf(row) === Object.prototype &&
    Object.keys(row).every(k => allowed.includes(k)));
}
function card(provider, details) {
  return Object.freeze({ schema: 'liferaft.release-metadata/1', provider, ...details,
    trust: 'metadata-only', signerVerified: false, digestVerified: false,
    rights: 'review-required', canDownload: false, canInstall: false, canPublish: false });
}

// https://f-droid.org/docs/All_our_APIs/ — one packages[] entry with its packageName.
function fdroidVersion(row) {
  fields(row, ['packageName', 'versionCode', 'versionName']);
  demand(typeof row.packageName === 'string' && row.packageName.length <= 200 &&
    /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(row.packageName) &&
    positive(row.versionCode) && typeof row.versionName === 'string' &&
    row.versionName.length <= 80 && row.versionName.trim() && !/[\p{C}\p{Zl}\p{Zp}]/u.test(row.versionName));
  return card('fdroid', { packageName: row.packageName, versionCode: row.versionCode,
    versionName: row.versionName, bytes: null, sha256: null });
}

// https://docs.github.com/en/rest/releases/assets — selected asset fields only.
// Repository and release IDs come from the owner's separately pinned context.
function githubAsset(repositoryId, releaseId, asset) {
  fields(asset, ['id', 'state', 'name', 'size', 'digest']);
  demand(positive(repositoryId) && positive(releaseId) && positive(asset.id) &&
    asset.state === 'uploaded' && positive(asset.size) && typeof asset.name === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,179}\.apk$/.test(asset.name));
  demand(asset.digest == null || (typeof asset.digest === 'string' &&
    /^sha256:[a-f0-9]{64}$/.test(asset.digest)));
  return card('github', { repositoryId, releaseId, assetId: asset.id, name: asset.name,
    bytes: asset.size, sha256: asset.digest?.slice(7) ?? null });
}

module.exports = { fdroidVersion, githubAsset };
