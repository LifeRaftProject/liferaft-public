import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { command } from './pretend.mjs'

const item = (id, quantity, category = 'water') => ({ id, name: 'Synthetic supply', quantity, category })
const prefix = 'x'.repeat(80)
for (const [label, invalid] of [
  ['duplicate ID', [item('1', 2), item('1', 3)]],
  ['numeric/string collision across categories', [item(1, 2), item('1', 3, 'fuel')]],
  ['long shared prefix', [item(prefix + 'a', 2), item(prefix + 'b', 3)]],
  ['empty ID', [item(' ', 2)]],
  ['unsafe numeric ID', [item(Number.MAX_SAFE_INTEGER + 1, 2)]],
  ['null item', [null]]
]) {
  test('Ferret rejects ' + label + ' without changing the last imported snapshot', async t => {
    const c = await command(t, { time: Date.parse('2026-12-28T00:00:00Z') })
    const dir = join(c.dir, 'import', 'ferret')
    mkdirSync(dir)
    const put = (items, exported_at) => writeFileSync(join(dir, 'inventory.json'), JSON.stringify({ items, exported_at }))
    await c.owner.post('integrations/ferret', { enabled: true, categories: ['water'] })
    put([item(1, 12)], '2026-12-20T00:00:00Z')
    await c.owner.post('integrations/import', {})
    const before = await c.owner.get('inventory')
    const state = async () => (await c.owner.get('integrations')).items.find(i => i.id === 'ferret')
    const prior = await state()
    put([item('new', 5), ...invalid], '2026-12-27T00:00:00Z')
    // Exercise both paths even if preview incorrectly accepts an invalid snapshot.
    const previewError = await c.owner.post('integrations/read', { id: 'ferret' }, 409).catch(e => e)
    const importError = await c.owner.post('integrations/import', {}, 409).catch(e => e)
    assert.deepEqual([previewError?.error?.code, importError?.error?.code], ['answer_not_understood', 'answer_not_understood'])
    assert.deepEqual(await c.owner.get('inventory'), before)
    const failed = await state()
    assert.equal(failed.snapshot_at, prior.snapshot_at)
    assert.equal(failed.imported_at, prior.imported_at)
    assert.equal(failed.result, 'answer_not_understood')
    c.advance(1000)
    put([item('1', 8), item(prefix, 5), item('fuel', 2, 'fuel')], '2026-12-27T00:00:00Z')
    const preview = await c.owner.post('integrations/read', { id: 'ferret' })
    assert.equal(preview.count, 2)
    const imported = await c.owner.post('integrations/import', {})
    assert.equal(imported.changed, 1)
    assert.equal(imported.added, 1)
    const after = (await c.owner.get('inventory')).items
    assert.equal(after.length, 2)
    assert.equal(after.find(i => i.external === '1').quantity, 8)
    assert.equal(after.find(i => i.external === prefix).quantity, 5)
    assert.equal((await state()).snapshot_at, Date.parse('2026-12-27T00:00:00Z'))
    assert.ok((await state()).imported_at > prior.imported_at)
  })
}
