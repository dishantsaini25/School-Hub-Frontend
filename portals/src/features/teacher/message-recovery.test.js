import test from 'node:test'
import assert from 'node:assert/strict'
import { clearMessageRecovery, messageRecoveryKey, ownsMessageRecovery, readMessageRecovery, startMessageRecovery } from './message-recovery.js'

const actor = 'a'.repeat(24)
const otherActor = 'b'.repeat(24)
const conversation = 'c'.repeat(24)
const otherConversation = 'd'.repeat(24)
const first = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'

function memory() {
  const values = new Map()
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key) }
}

test('message recovery stores the exact metadata shape and isolates actor and conversation', () => {
  const storage = memory()
  const marker = startMessageRecovery(actor, conversation, first, storage)
  assert.deepEqual(JSON.parse(storage.getItem(messageRecoveryKey(actor, conversation))), {
    version: 1, actorId: actor, conversationId: conversation, clientMsgId: first,
  })
  assert.deepEqual(readMessageRecovery(actor, conversation, storage), { kind: 'pending', marker })
  assert.deepEqual(readMessageRecovery(otherActor, conversation, storage), { kind: 'empty' })
  assert.deepEqual(readMessageRecovery(actor, otherConversation, storage), { kind: 'empty' })
  assert.equal(startMessageRecovery(actor, conversation, second, storage), null)
})

test('an obsolete completion cannot clear a newer message recovery marker', () => {
  const storage = memory()
  const original = startMessageRecovery(actor, conversation, first, storage)
  assert.deepEqual(clearMessageRecovery(original, storage), { kind: 'empty' })
  const replacement = startMessageRecovery(actor, conversation, second, storage)
  assert.deepEqual(clearMessageRecovery(original, storage), { kind: 'pending', marker: replacement })
  assert.equal(ownsMessageRecovery(replacement, storage), true)
})

test('message cleanup verifies a removal and can retry when verification temporarily fails', () => {
  const storage = memory()
  const marker = startMessageRecovery(actor, conversation, first, storage)
  const unrelated = startMessageRecovery(otherActor, conversation, first, storage)
  const otherThread = startMessageRecovery(actor, otherConversation, first, storage)
  let failRead = false
  const intermittent = {
    ...storage,
    removeItem(key) { storage.removeItem(key); failRead = true },
    getItem(key) {
      if (failRead) { failRead = false; throw Error('unavailable') }
      return storage.getItem(key)
    },
  }
  assert.deepEqual(clearMessageRecovery(marker, intermittent), { kind: 'blocked' })
  assert.deepEqual(readMessageRecovery(actor, conversation, storage), { kind: 'empty' })
  assert.deepEqual(clearMessageRecovery(marker, intermittent), { kind: 'empty' })
  assert.equal(ownsMessageRecovery(unrelated, storage), true)
  assert.equal(ownsMessageRecovery(otherThread, storage), true)
})

test('failed marker removal preserves recovery for a later cleanup', () => {
  const storage = memory()
  const marker = startMessageRecovery(actor, conversation, first, storage)
  const blocked = { ...storage, removeItem() { throw Error('unavailable') } }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.deepEqual(clearMessageRecovery(marker, blocked), { kind: 'blocked' })
    assert.equal(ownsMessageRecovery(marker, storage), true)
  }
  assert.deepEqual(clearMessageRecovery(marker, storage), { kind: 'empty' })
})

test('rejects silent storage loss, exceptions, malformed markers and additional fields', () => {
  assert.equal(startMessageRecovery(actor, conversation, first, { ...memory(), setItem() {} }), null)
  assert.equal(startMessageRecovery(actor, conversation, first, { ...memory(), setItem() { throw Error('full') } }), null)
  assert.deepEqual(readMessageRecovery(actor, conversation, { getItem() { throw Error('unavailable') } }), { kind: 'blocked' })
  const storage = memory()
  const key = messageRecoveryKey(actor, conversation)
  for (const raw of ['{', JSON.stringify({ version: 1, actorId: actor, conversationId: conversation, clientMsgId: first, text: 'extra' })]) {
    storage.setItem(key, raw)
    assert.deepEqual(readMessageRecovery(actor, conversation, storage), { kind: 'blocked' })
    assert.equal(startMessageRecovery(actor, conversation, second, storage), null)
    assert.equal(storage.getItem(key), raw)
  }
})
