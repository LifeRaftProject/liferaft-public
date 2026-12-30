'use strict';

// Read-only local preparation. No serialized subscription state from stdin.
const { providers, browse, normalize } = require('./provider-registry');
const { fdroidVersion, githubAsset } = require('./release-metadata');
const { subscription } = require('./subscription-plan');

function check(ok) {
  if (!ok) throw Error('preparation');
}
function fields(value, keys) {
  check(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(k => keys.includes(k)));
}
const whole = n => Number.isSafeInteger(n) && n >= 0;

function budget(bytes, indexBytes, reserveBytes, availableBytes, maxBytes) {
  const total = [bytes, indexBytes, reserveBytes].every(whole) ? bytes + indexBytes + reserveBytes : null;
  const requiredBytes = whole(total) ? total : null;
  const fits = requiredBytes === null || availableBytes === null || maxBytes === null ?
    null : requiredBytes <= availableBytes && bytes <= maxBytes;
  return { bytes, indexBytes, reserveBytes, availableBytes, maxBytes, requiredBytes, fits };
}

function release(row) {
  if (row.provider === 'fdroid') {
    fields(row, ['provider', 'version']);
    return fdroidVersion(row.version);
  }
  fields(row, ['provider', 'repositoryId', 'releaseId', 'asset']);
  return githubAsset(row.repositoryId, row.releaseId, row.asset);
}

// Both source lists are explicit. App versions have no content language.
function list(input) {
  fields(input, ['rows', 'selection', 'releases', 'appSources', 'availableBytes']);
  const { rows, selection, releases = [], appSources = [], availableBytes = null } = input;
  check(availableBytes === null || whole(availableBytes));
  check(Array.isArray(appSources) && appSources.length <= 2 &&
    appSources.every(id => ['fdroid', 'github'].includes(id)));
  check(Array.isArray(releases) && releases.length <= 100);
  const resources = browse(rows, selection).map(card => ({
    card, status: 'unknown', nextCheckAt: null,
    payloadExceedsSpace: availableBytes === null || card.bytes === null ? null : card.bytes > availableBytes
  }));
  const software = releases.filter(row => appSources.includes(row?.provider)).map(release);
  return { resources, software, availableBytes };
}

// Owner-process API only. Trusted adapters supply reviewed metadata to planner.plan.
// Create a new planner here so catalog JSON cannot impersonate a verified checkpoint.
function ownerPreparation(target) {
  const planner = subscription(target);
  function inspect(row, { now, availableBytes = null, source = null }) {
    const { target: t, current, pending, policy, state, nextCheckAt, lastTime } = planner.snapshot();
    check(whole(now) && now >= lastTime && (availableBytes === null || whole(availableBytes)));
    const card = normalize(row);
    const kiwix = t.provider === 'kiwix';
    const directory = kiwix ? t.directory.split('/').at(-2) + '/' : '';
    const edition = directory + t.edition;
    const provider = t.provider === 'pmtiles' ? 'protomaps' : t.provider;
    check(['kiwix', 'protomaps', 'kolibri'].includes(provider) && card.provider === provider &&
      card.edition === edition && card.region === t.region && card.languages.includes(t.language.toLowerCase()));
    const origin = kiwix ? row.links[0].href : source;
    const matches = item => item && item.source === origin && item.version === card.version &&
      item.download_bytes === card.bytes && item.media_hash === card.sha256 &&
      (card.declaredLicense === null || item.license === card.declaredLicense);
    const live = pending && now < pending.deadline && matches(pending.item);
    const exact = matches(current);
    const fresh = exact && state === 'current' && now < nextCheckAt;
    let status = 'unknown';
    if (live) status = current ? 'update available' : 'not prepared';
    else if (fresh) status = 'private verified';
    else if (exact) status = 'last working';
    const item = live ? pending.item : exact ? current : null;
    return {
      card, status, state: pending && now >= pending.deadline ? 'expired' : state,
      lastWorkingVersion: current?.version ?? null,
      nextCheckAt: pending ? null : nextCheckAt, attemptDeadline: pending?.deadline ?? null,
      storage: budget(card.bytes, item?.indexBytes ?? null, policy.reserveBytes || null,
        availableBytes, policy.maxBytes || null)
    };
  }
  function describe(row, context) {
    const v = inspect(row, context);
    const b = v.storage;
    const lines = [v.card.title + ' · ' + v.card.edition + ' · ' + (v.card.version ?? 'version unknown'),
      'Private copy · ' + v.status, 'Plan · ' + v.state.replaceAll('-', ' ')];
    if (v.lastWorkingVersion) lines.push('Last working private version · ' + v.lastWorkingVersion);
    if (v.attemptDeadline !== null) lines.push('Attempt deadline · ' + utc(v.attemptDeadline));
    else lines.push('Next planned check · ' + (v.nextCheckAt === null ? 'none' : utc(v.nextCheckAt)));
    if (b.requiredBytes === null) lines.push('Space needed for a new copy · unknown');
    else {
      lines.push('New copy · ' + b.bytes + ' + index ' + b.indexBytes + ' + reserve ' +
        b.reserveBytes + ' = ' + b.requiredBytes + ' bytes');
      lines.push('Budget · ' + (b.fits === null ? 'unknown' : b.fits ? 'within limits' : 'insufficient'));
    }
    lines.push('Local plan only. No automatic check, reader activation or guest sharing.');
    return lines.join('\n');
  }
  return Object.freeze({ planner, inspect, describe });
}

function utc(time) {
  return time <= 8640000000000000 ? new Date(time).toISOString() : 'invalid time';
}

const guidance = {
  kiwix: 'Check the edition and a compatible ZIM reader.',
  kolibri: 'Review lessons separately in Kolibri.',
  protomaps: 'Check the map viewer, tile type and style.',
  geofabrik: 'Convert the raw map data before viewing.',
  gutenberg: 'Review edition rights in your jurisdiction.',
  wikisource: 'Review the revision and contributor rights.',
  openstax: 'Check edition terms and attribution.',
  phet: 'Check simulation rights and runtime safety separately.'
};

function render({ resources, software, availableBytes }) {
  const lines = ['Local review only. Nothing downloaded, installed or shared.',
    'Review rights and source for every edition. Listed checksums are unverified.'];
  if (availableBytes !== null) lines.push('Available space · ' + availableBytes + ' bytes');
  if (!resources.length && !software.length) lines.push('No matching selections.');
  for (const { card: c, status, payloadExceedsSpace } of resources) {
    lines.push('', providers[c.provider].name + ' · ' + c.title + ' · ' + c.subject,
      [c.format, c.edition, c.version ? 'version ' + c.version : 'version unknown', c.languages.join(', ') || 'language unknown',
        c.region ?? 'region unknown'].join(' · '),
      c.channelBytes !== null ? 'Whole channel · ' + c.channelBytes + ' bytes' :
        c.bytes === null ? 'Size unknown' : c.bytes + ' bytes' +
          (payloadExceedsSpace ? ' · exceeds available space' : ' · allow extra space for indexing'),
      'Local status · ' + status + ' · ' + (guidance[c.provider] ?? 'Review format compatibility.'),
      c.sha256 ? 'Declared SHA-256 · ' + c.sha256 : 'No file checksum');
  }
  for (const r of software) {
    lines.push('', r.provider === 'fdroid' ? 'F-Droid · ' + r.packageName + ' · ' + r.versionName +
      ' · version code ' + r.versionCode : 'GitHub · repository ' + r.repositoryId + ' · release ' +
      r.releaseId + ' · asset ' + r.assetId + ' · ' + r.name + ' · ' + r.bytes + ' bytes',
    'Software metadata only. Signer unverified. No installation.');
  }
  return lines.join('\n');
}

async function main() {
  check(process.argv.length === 2);
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= 256 * 1024);
    chunks.push(chunk);
  }
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
  console.log(render(list(JSON.parse(raw))));
}

if (require.main === module) main().catch(() => {
  console.error('Check the selected sources and metadata. Use UTF-8 JSON up to 256 KiB.');
  process.exitCode = 1;
});

module.exports = { list, render, ownerPreparation };
