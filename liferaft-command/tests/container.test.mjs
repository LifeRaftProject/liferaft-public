// End-to-end verification of the built liferaft-command:0.2.0-alpha.1 container image using isolated temporary storage on 127.0.0.1.
// Skips gracefully when Docker or the built image is not active on the host.
import test from 'node:test'
import assert from 'node:assert/strict'
import https from 'node:https'
import net from 'node:net'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import fixture from '../../liferaft-shared/tests/tls-fixture.js'

// A container test must be explicitly enabled. Never start Docker, pull an
// image, or run against a remote Docker endpoint.
function findDocker() {
  if (process.env.LR_RUN_CONTAINER_TEST !== '1') return null
  const bin = process.env.DOCKER_BIN || 'docker'
  const opts = { encoding:'utf8', windowsHide:true, timeout:5000 }
  const context = spawnSync(bin, ['context','inspect','--format','{{.Endpoints.docker.Host}}'], opts)
  const local = endpoint => /^(?:unix:\/\/\/|npipe:\/+\.\/pipe\/)/i.test(endpoint)
  if(context.status!==0||!local(context.stdout.trim())||(process.env.DOCKER_HOST&&!local(process.env.DOCKER_HOST))) return null
  const image=spawnSync(bin,['image','inspect','liferaft-command:0.2.0-alpha.1','--format','{{.Id}}'],opts)
  return image.status===0 && image.stdout.trim().startsWith('sha256:') ? bin : null
}
const DOCKER = findDocker()
const freshTestPassphrase = () => 'Test-' + randomUUID() + '!'

function runDocker(args, opts = {}) {
  const r = spawnSync(DOCKER, args[0] === 'run' ? ['run', '--pull=never', ...args.slice(1)] : args, { encoding: 'utf8', windowsHide: true, timeout: 60000, ...opts })
  if (r.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed (${r.status}): ${(r.stderr || r.stdout || '').trim()}`)
  }
  return r.stdout.trim()
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

function httpsCall(port, origin, path, { method = 'GET', body = null, cookie = '', csrf = '', idemp = null } = {}) {
  const payload = body !== null ? Buffer.from(JSON.stringify(body)) : null
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        agent: false,
        rejectUnauthorized: false,
        headers: {
          Host: `127.0.0.1:${port}`,
          Origin: origin,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
          ...(method === 'POST' ? { 'Idempotency-Key': idemp ?? randomUUID() } : {}),
          ...(payload
            ? {
                'Content-Type': 'application/json',
                'Content-Length': payload.length,
              }
            : {}),
        },
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('error', reject)
        res.on('end', () => {
          const raw = Buffer.concat(chunks)
          let json = null
          try {
            json = JSON.parse(raw.toString('utf8'))
          } catch {
            /* binary or html */
          }
          const setCookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('lr_session='))?.split(';')[0] || ''
          resolve({ status: res.statusCode, headers: res.headers, raw, json, setCookie })
        })
      }
    )
    req.setTimeout(15000, () => req.destroy(new Error(`Timeout on ${path}`)))
    req.on('error', reject)
    req.end(payload)
  })
}

test('liferaft-command:0.2.0-alpha.1 container: TLS, health, auth, RBAC, persistence across restart, and encrypted backup restore', { skip: !DOCKER && 'Opt in with LR_RUN_CONTAINER_TEST=1 and a local engine with the image already built' }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lr-cmd-container-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const dataDir = join(root, 'data')
  const importDir = join(root, 'import')
  const tlsDir = join(root, 'tls')
  for (const d of [dataDir, importDir, tlsDir]) mkdirSync(d, { recursive: true })

  const port = await getFreePort()
  const origin = `https://127.0.0.1:${port}`
  const cname = `lr-cmd-test-${randomUUID().slice(0, 8)}`

  // Fresh certificate only for this temporary container; no external tools.
  const pair=fixture.makeCertificate({name:'test.invalid',ip:'127.0.0.1'})
  writeFileSync(join(tlsDir,'key.pem'),pair.key,{mode:0o644})
  writeFileSync(join(tlsDir,'cert.pem'),pair.cert,{mode:0o644})

  // Ensure /data is writable by container user 99:100 on Docker Desktop bind mount
  runDocker(['run', '--rm', '--user', '0:0', '-v', `${dataDir}:/data`, 'liferaft-command:0.2.0-alpha.1', 'sh', '-c', 'chown -R 99:100 /data && chmod 700 /data'])

  const startContainer = () =>
    runDocker([
      'run', '-d',
      '--name', cname,
      '--user', '99:100',
      '--read-only',
      '--tmpfs', '/tmp:size=64m,mode=1777',
      '--cap-drop=ALL',
      '--security-opt', 'no-new-privileges:true',
      '--memory', '512m',
      '--cpus', '1.5',
      '--pids-limit', '128',
      '-p', `127.0.0.1:${port}:4317`,
      '-e', `LR_COMMAND_ORIGIN=${origin}`,
      '-e', 'LR_COMMAND_TLS_CERT=/tls/cert.pem',
      '-e', 'LR_COMMAND_TLS_KEY=/tls/key.pem',
      '-v', `${dataDir}:/data`,
      '-v', `${importDir}:/import:ro`,
      '-v', `${tlsDir}:/tls:ro`,
      'liferaft-command:0.2.0-alpha.1',
    ])

  try {
    startContainer()

    // 1. Wait for /healthz and first-run setup code
    let setupCode = null
    for (let i = 0; i < 25; i++) {
      await new Promise((r) => setTimeout(r, 600))
      const logs = runDocker(['logs', cname])
      const match = /Private first-run code \(keep this window private\)\s+(\S+)/.exec(logs)
      if (match) setupCode = match[1]
      try {
        const h = await httpsCall(port, origin, '/healthz')
        if (h.status === 200 && h.json?.status === 'ok' && setupCode) break
      } catch {
        /* starting */
      }
    }
    assert.ok(setupCode, 'Expected first-run setup code in container logs')

    // Verify container internal HEALTHCHECK command (`node server.mjs health`) exits 0
    runDocker(['exec', cname, 'node', 'server.mjs', 'health'])

    // Verify read-only root filesystem & non-root user 99:100 enforcement inside container
    const uidOut = runDocker(['exec', cname, 'id', '-u'])
    assert.equal(uidOut, '99')
    const roCheck = spawnSync(DOCKER, ['exec', cname, 'sh', '-c', 'touch /app/forbidden'], { encoding: 'utf8', windowsHide: true })
    assert.notEqual(roCheck.status, 0, 'Root filesystem inside container must be read-only')

    // 2. Unauthenticated check -> 401
    const unauth = await httpsCall(port, origin, '/api/v1/readiness')
    assert.equal(unauth.status, 401)

    // 3. Complete first-run Owner setup
    const ownerPass = freshTestPassphrase()
    const setupRes = await httpsCall(port, origin, '/api/v1/setup', {
      method: 'POST',
      body: { code: setupCode, name: 'TestOwner', password: ownerPass },
    })
    assert.equal(setupRes.status, 200)
    assert.equal(setupRes.json.authenticated, true)
    assert.equal(setupRes.json.role, 'admin')
    assert.equal(setupRes.json.recovery_codes.length, 8)
    let adminCookie = setupRes.setCookie
    let adminCsrf = setupRes.json.csrf
    assert.ok(adminCookie && adminCsrf)

    // Verify missing CSRF is rejected
    const noCsrf = await httpsCall(port, origin, '/api/v1/settings/save', {
      method: 'POST',
      cookie: adminCookie,
      body: { idle_minutes: 20, site_name: 'Bad CSRF' },
    })
    assert.equal(noCsrf.status, 403)

    // 4. Create persistent state (settings, group, supply, household user)
    const saveSettings = await httpsCall(port, origin, '/api/v1/settings/save', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { idle_minutes: 20, site_name: 'Isolated Container Household' },
    })
    assert.equal(saveSettings.status, 200)

    const saveGroup = await httpsCall(port, origin, '/api/v1/groups/save', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { name: 'Home Base', about: 'Primary shelter devices' },
    })
    assert.equal(saveGroup.status, 200)
    const groupId = saveGroup.json.id

    const saveItem = await httpsCall(port, origin, '/api/v1/inventory/save', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { name: 'Stored Drinking Water', category: 'Water', location: 'Pantry', quantity: 24, unit: 'gallons', least: 14, expires: null, notes: 'Synthetic test record' },
    })
    assert.equal(saveItem.status, 200)

    const memberPass = freshTestPassphrase()
    const addMember = await httpsCall(port, origin, '/api/v1/users/add', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { name: 'HouseholdMember', role: 'household', password: memberPass, all_groups: true, groups: [] },
    })
    assert.equal(addMember.status, 201)

    // 5. Verify forced password change on first login + RBAC enforcement for household user
    const firstMemberLogin = await httpsCall(port, origin, '/api/v1/login', {
      method: 'POST',
      body: { name: 'HouseholdMember', password: memberPass },
    })
    assert.equal(firstMemberLogin.status, 200)
    assert.equal(firstMemberLogin.json.must_change, true)
    const blockedBeforeChange = await httpsCall(port, origin, '/api/v1/readiness', { cookie: firstMemberLogin.setCookie })
    assert.equal(blockedBeforeChange.status, 403)

    const memberPermanentPass = freshTestPassphrase()
    const changedPass = await httpsCall(port, origin, '/api/v1/account/password', {
      method: 'POST',
      cookie: firstMemberLogin.setCookie,
      csrf: firstMemberLogin.json.csrf,
      body: { password: memberPass, new_password: memberPermanentPass },
    })
    assert.equal(changedPass.status, 200)

    const memberLogin = await httpsCall(port, origin, '/api/v1/login', {
      method: 'POST',
      body: { name: 'HouseholdMember', password: memberPermanentPass },
    })
    assert.equal(memberLogin.status, 200)
    assert.equal(memberLogin.json.role, 'household')
    assert.equal(memberLogin.json.must_change, false)
    const memberRead = await httpsCall(port, origin, '/api/v1/readiness', { cookie: memberLogin.setCookie })
    assert.equal(memberRead.status, 200)
    const memberDenied = await httpsCall(port, origin, '/api/v1/backups/make', {
      method: 'POST',
      cookie: memberLogin.setCookie,
      csrf: memberLogin.json.csrf,
      body: { passphrase: freshTestPassphrase() },
    })
    assert.equal(memberDenied.status, 403)

    // 6. Restart container and verify persistent storage
    runDocker(['restart', cname])
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 600))
      try {
        const h = await httpsCall(port, origin, '/healthz')
        if (h.status === 200) break
      } catch {
        /* restarting */
      }
    }
    assert.ok(existsSync(join(dataDir, 'command.sqlite')), 'command.sqlite persisted on volume')
    assert.ok(existsSync(join(dataDir, 'server-key.pem')), 'server-key.pem persisted on volume')
    assert.ok(existsSync(join(dataDir, 'secrets.key')), 'secrets.key persisted on volume')

    const relogin = await httpsCall(port, origin, '/api/v1/login', {
      method: 'POST',
      body: { name: 'TestOwner', password: ownerPass },
    })
    assert.equal(relogin.status, 200)
    adminCookie = relogin.setCookie
    adminCsrf = relogin.json.csrf

    const afterSettings = await httpsCall(port, origin, '/api/v1/settings', { cookie: adminCookie })
    assert.equal(afterSettings.json.site_name, 'Isolated Container Household')
    const afterGroups = await httpsCall(port, origin, '/api/v1/groups', { cookie: adminCookie })
    assert.equal(afterGroups.json.items.some((g) => g.id === groupId && g.name === 'Home Base'), true)
    const afterInv = await httpsCall(port, origin, '/api/v1/inventory', { cookie: adminCookie })
    assert.equal(afterInv.json.items.length, 1)

    // 7. Create & verify encrypted backup, mutate data, stop container, restore backup, and verify rollback state
    const backupPhrase = freshTestPassphrase()
    const madeBackup = await httpsCall(port, origin, '/api/v1/backups/make', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { passphrase: backupPhrase },
    })
    assert.equal(madeBackup.status, 201)
    const checkedBackup = await httpsCall(port, origin, '/api/v1/backups/verify', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { id: madeBackup.json.id, passphrase: backupPhrase },
    })
    assert.equal(checkedBackup.status, 200)
    assert.equal(checkedBackup.json.result, 'good')

    // Mutate site_name after the backup so we prove restore rolls back to the backup snapshot
    const mutated = await httpsCall(port, origin, '/api/v1/settings/save', {
      method: 'POST',
      cookie: adminCookie,
      csrf: adminCsrf,
      body: { idle_minutes: 45, site_name: 'Mutated After Backup' },
    })
    assert.equal(mutated.status, 200)

    runDocker(['rm', '-f', cname])

    const restoreProc = spawnSync(
      DOCKER,
      [
        'run', '--pull=never', '--rm', '-i',
        '--user', '99:100',
        '-v', `${dataDir}:/data`,
        'liferaft-command:0.2.0-alpha.1',
        'node', 'server.mjs', 'restore', `/data/backups/${madeBackup.json.file}`,
      ],
      { input: `${backupPhrase}\n`, encoding: 'utf8', windowsHide: true, timeout: 30000 }
    )
    assert.equal(restoreProc.status, 0, `Container restore failed: ${restoreProc.stderr || restoreProc.stdout}`)
    assert.match(restoreProc.stdout, /Restored:\s+2 people/)
    assert.equal(readdirSync(dataDir).some((n) => n.startsWith('before-restore-')), true, 'Expected before-restore-* safety snapshot')

    // Start container again and confirm site_name reverted to 'Isolated Container Household'
    startContainer()
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 600))
      try {
        const h = await httpsCall(port, origin, '/healthz')
        if (h.status === 200) break
      } catch {
        /* starting */
      }
    }
    const restoredLogin = await httpsCall(port, origin, '/api/v1/login', {
      method: 'POST',
      body: { name: 'TestOwner', password: ownerPass },
    })
    assert.equal(restoredLogin.status, 200)
    const restoredSettings = await httpsCall(port, origin, '/api/v1/settings', { cookie: restoredLogin.setCookie })
    assert.equal(restoredSettings.json.site_name, 'Isolated Container Household')
    assert.equal(restoredSettings.json.idle_minutes, 20)
  } finally {
    spawnSync(DOCKER, ['rm', '-f', cname], { stdio: 'ignore', windowsHide: true })
    rmSync(root, { recursive: true, force: true })
  }
})
