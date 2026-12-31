'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const {Script} = require('node:vm')
const {createHash} = require('node:crypto')
const assemble = require('./build.cjs')

test('offline bundle is deterministic, self-contained and permits only its embedded scripts', () => {
  const html = assemble()
  assert.equal(html, assemble())
  assert.ok(html.includes("connect-src 'none'"))
  assert.ok(!/<script[^>]+src=|<iframe|<link |@import|\burl\(/i.test(html))
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  assert.ok(scripts.length > 1)
  const hashes = scripts.map(([,code]) => {
    new Script(code)
    return "'sha256-"+createHash('sha256').update(code).digest('base64')+"'"
  })
  assert.equal(html.match(/script-src ([^;]+)/)[1], hashes.join(' '))
})
