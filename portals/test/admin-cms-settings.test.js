import assert from 'node:assert/strict'
import test from 'node:test'
import { clearSettingsMarker, readSettingsMarker, startSettingsMarker } from '../src/features/admin/cms/settingsRecovery.js'

const owner = 'fixture-admin'
const other = 'different-admin'
const id = 'a'.repeat(24)

function memoryStorage() {
  const entries = new Map()
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  }
}

test('stores only the record and attempt IDs and keeps recovery private to the owner', () => {
  const storage = memoryStorage()
  const first = startSettingsMarker(owner, id, storage)
  assert.deepEqual(Object.keys(first).sort(), ['attempt', 'id'])
  assert.deepEqual(readSettingsMarker(owner, storage), first)
  assert.equal(readSettingsMarker(other, storage), null)
  const second = startSettingsMarker(other, id, storage)
  assert.throws(() => clearSettingsMarker(other, first, storage))
  assert.deepEqual(readSettingsMarker(other, storage), second)
  clearSettingsMarker(other, second, storage)
  assert.deepEqual(readSettingsMarker(owner, storage), first)
})

test('refuses to overwrite a pending record or clear a newer attempt for the same record', () => {
  const storage = memoryStorage()
  const original = startSettingsMarker(owner, id, storage)
  assert.throws(() => startSettingsMarker(owner, 'b'.repeat(24), storage))
  assert.deepEqual(readSettingsMarker(owner, storage), original)
  clearSettingsMarker(owner, original, storage)
  const newer = startSettingsMarker(owner, id, storage)
  assert.throws(() => clearSettingsMarker(owner, original, storage))
  assert.deepEqual(readSettingsMarker(owner, storage), newer)
})

test('fails closed when storage contains unknown fields or an invalid record or attempt ID', () => {
  for (const stored of ['invalid JSON', 'null', '{"id":1,"attempt":null}',
    '{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","attempt":"bad"}',
    '{"id":"aaaaaaaaaaaaaaaaaaaaaaaa","attempt":"10000000-0000-4000-8000-000000000001","extra":"unexpected"}']) {
    const storage = {
      getItem: () => stored,
      setItem: () => assert.fail('must not overwrite malformed storage'),
    }
    assert.throws(() => readSettingsMarker(owner, storage))
    assert.throws(() => startSettingsMarker(owner, id, storage))
  }
})

test('fails closed when storage cannot read or retain a marker', () => {
  const inaccessible = { getItem() { throw new Error('Blocked storage') } }
  assert.throws(() => readSettingsMarker(owner, inaccessible))
  assert.throws(() => startSettingsMarker(owner, id, inaccessible))
  const discardsWrites = { getItem: () => null, setItem() {} }
  assert.throws(() => startSettingsMarker(owner, id, discardsWrites))
})

test('keeps recovery unresolved when storage cannot clear the matching marker', () => {
  const storage = memoryStorage()
  const marker = startSettingsMarker(owner, id, storage)
  storage.removeItem = () => {}
  assert.throws(() => clearSettingsMarker(owner, marker, storage))
  assert.deepEqual(readSettingsMarker(owner, storage), marker)
})
