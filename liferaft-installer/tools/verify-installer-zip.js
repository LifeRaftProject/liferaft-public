'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

// Capture before the smoke launch, including SHA256SUMS.txt itself.
function inventory(root) {
  const files = new Map();
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) {
        const key = path.relative(root, file).split(path.sep).join('/');
        files.set(key, createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
      } else throw Error('Unexpected non-file in installer tree');
    }
  }
  visit(root);
  return files;
}

function checkCopy(copy, expected) {
  const actual = inventory(copy);
  if (actual.size !== expected.size || [...expected].some(([key, digest]) => actual.get(key) !== digest))
    throw Error('Installer smoke copy differs from the package folder');
}

// The caller takes responsibility for cleanup only after staging succeeds.
function stageSmokeCopy(out, expected, tempRoot) {
  const work = fs.mkdtempSync(path.join(tempRoot, 'Life Raft test '));
  const copy = path.join(work, 'copy');
  try {
    fs.cpSync(out, copy, { recursive: true });
    checkCopy(copy, expected);
    return { work, copy };
  } catch (error) {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    throw error;
  }
}

// Windows PowerShell and .NET read the builder's own ZIP without extracting it.
// Names and paths are data on stdin, never interpolated into the command.
const verify = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$data = ConvertFrom-Json -InputObject $reader.ReadToEnd()
$expected = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
$names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$dirs = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$seenDirs = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
foreach ($row in $data.files) {
  $parts = $row.key.Split('/')
  $prefix = ''
  for ($i = 0; $i -lt $parts.Length; $i++) {
    $part = $parts[$i]
    if (!$part -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) {
      throw 'Ambiguous installer path'
    }
    if ($i -eq $parts.Length - 1) { break }
    $prefix += $part
    if ($dirs.Add($prefix) -and !$names.Add($prefix)) { throw 'Ambiguous installer path' }
    $prefix += '/'
  }
  if (!$names.Add($row.key)) { throw 'Ambiguous installer path' }
  $expected.Add($row.key, $row.digest)
}
$archive = [IO.Compression.ZipFile]::OpenRead($data.zip)
$sha = [Security.Cryptography.SHA256]::Create()
try {
  foreach ($entry in $archive.Entries) {
    $key = $entry.FullName
    if ($key.EndsWith('/')) {
      if ($entry.Length -ne 0 -or !$dirs.Contains($key.Substring(0, $key.Length - 1)) -or !$seenDirs.Add($key)) {
        throw 'Unexpected or duplicate ZIP directory'
      }
      continue
    }
    if (!$expected.ContainsKey($key)) { throw 'Unexpected or duplicate ZIP file' }
    $stream = $entry.Open()
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose() }
    if ($digest -ne $expected[$key]) { throw 'ZIP content differs' }
    [void]$expected.Remove($key)
  }
  if ($expected.Count) { throw 'Missing ZIP file' }
} finally { $sha.Dispose(); $archive.Dispose() }
[Console]::Write('verified')
`;

function checkZip(zip, name, expected) {
  const files = [...expected].map(([key, digest]) => ({ key: name + '/' + key, digest }));
  const shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', verify], {
    input: JSON.stringify({ zip: path.resolve(zip), files }), encoding: 'utf8', windowsHide: true
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || result.stdout !== 'verified')
    throw Error('Installer ZIP verification failed: ' + result.stderr.trim());
}

function packVerified(base, name, expected) {
  const work = fs.mkdtempSync(path.join(base, '.installer-zip-'));
  const temp = path.join(work, 'candidate.zip');
  const zip = path.join(base, name + '.zip');
  try {
    const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe');
    const result = spawnSync(tar, ['-a', '-cf', temp, '-C', base, name], { windowsHide: true });
    if (result.status !== 0) throw Error('the ZIP file could not be made');
    checkZip(temp, name, expected);
    // Exclusive publication on the same volume. Never fall back to replacing
    // a concurrent builder's ZIP if the filesystem cannot create hard links.
    fs.linkSync(temp, zip);
    return zip;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { inventory, checkCopy, stageSmokeCopy, checkZip, packVerified };
