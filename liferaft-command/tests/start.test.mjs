// The program as it runs on a server: encrypted, health, stop, restore. Makes a new in-memory test certificate.
import test from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const file = new URL('../server.mjs', import.meta.url), path = decodeURIComponent(file.pathname.replace(/^\/(\w:)/, '$1'))
import fixture from '../../liferaft-shared/tests/tls-fixture.js'
test('starts encrypted, answers only its own address, and stops cleanly', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lr-start-')); t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const pair=fixture.makeCertificate({name:'command.test'});writeFileSync(join(dir,'k.pem'),pair.key,{mode:0o600});writeFileSync(join(dir,'c.pem'),pair.cert)
  const env = { ...process.env, LR_COMMAND_HOST: '127.0.0.1', LR_COMMAND_PORT: '24317', LR_COMMAND_DATA: join(dir, 'data'), LR_COMMAND_ORIGIN: 'https://command.test:24317', LR_COMMAND_TLS_CERT: join(dir, 'c.pem'), LR_COMMAND_TLS_KEY: join(dir, 'k.pem') }, run = (...a) => spawnSync(process.execPath, [path, ...a], { env, encoding: 'utf8', input: 'a wrong phrase\n' })
  assert.equal(run('health').status, 1)
  const p = spawn(process.execPath, [path], { env }); let text = ''; p.stdout.on('data', d => { text += d }); t.after(() => p.kill()); for (let i = 0; i < 100 && !text.includes('first-run code'); i++) await new Promise(r => setTimeout(r, 50)); assert.match(text, /https:\/\/command\.test:24317\//)
  const get = (host, path = '/') => new Promise((ok, no) => https.get({ host: '127.0.0.1', port: 24317, path, rejectUnauthorized: false, headers: { Host: host } }, r => { r.resume(); ok(r) }).on('error', no))
  const page = await get('command.test:24317'); assert.equal(page.statusCode, 200); assert.match(page.headers['strict-transport-security'], /max-age/); assert.equal((await get('elsewhere.test')).statusCode, 403)
  assert.equal(run('health').status, 0); const second = run(); assert.equal(second.status, 1); assert.match(second.stderr, /already running/)
  writeFileSync(join(dir, 'x'), 'not a backup'.repeat(20)); p.kill(); await new Promise(r => p.exitCode === null && p.signalCode === null ? p.once('exit', r) : r()); const no = run('restore', join(dir, 'x')); assert.equal(no.status, 1); assert.match(no.stderr, /not a backup/); assert.ok(existsSync(join(dir, 'data', 'command.sqlite')))
})
test('the container gets only the program', () => {
  const ignore = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8').trim().split(/\r?\n/), docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8')
  assert.equal(ignore[0], '*'); assert.deepEqual(ignore.slice(1).sort(), ['!package.json', '!server.mjs', '!src', '!web']); assert.match(docker, /^USER 99:100$/m); assert.ok(!/npm|curl|ADD /.test(docker))
})
