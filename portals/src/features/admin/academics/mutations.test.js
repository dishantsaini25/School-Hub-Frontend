import assert from 'node:assert/strict'
import test from 'node:test'
import { masterMutationContext, validateMasterMutation } from './api.js'
import { beginMasterMutation, finishMasterMutation, getMasterMutations, relatedMasterMutations, updateMasterMutation } from './mutations.js'

const id = 'a'.repeat(24)
const otherId = 'b'.repeat(24)
const row = { _id: id, name: 'Grade 7', archived: false }
const create = masterMutationContext('classes', 'create', null, { name: 'Grade 7' })
const edit = masterMutationContext('classes', 'edit', row, { name: 'Grade 8' })
const archive = masterMutationContext('classes', 'archive', row, { reason: 'Retired' })

test('validates identity, submitted fields and archive state for each mutation', () => {
  assert.equal(validateMasterMutation('classes', row, { mode: 'create', changes: create.changes }), row)
  assert.equal(validateMasterMutation('classes', { ...row, name: 'Grade 8' }, {
    mode: 'edit', id, changes: edit.changes,
  }).name, 'Grade 8')
  assert.equal(validateMasterMutation('classes', { ...row, archived: true, archiveReason: 'Retired' }, {
    mode: 'archive', id, changes: { archiveReason: 'Retired' },
  }).archived, true)
  for (const [value, operation] of [
    [{ ...row, name: 'Other' }, { mode: 'create', changes: create.changes }],
    [{ ...row, _id: otherId, name: 'Grade 8' }, { mode: 'edit', id, changes: edit.changes }],
    [{ ...row, name: 'Wrong' }, { mode: 'edit', id, changes: edit.changes }],
    [{ ...row, archiveReason: 'Retired' }, { mode: 'archive', id, changes: { archiveReason: 'Retired' } }],
    [{ ...row, archived: true, archiveReason: 'Other' }, { mode: 'archive', id, changes: { archiveReason: 'Retired' } }],
  ]) assert.throws(() => validateMasterMutation('classes', value, operation), { code: 'INVALID_RESPONSE' })
})

test('blocks synchronous duplicate dispatch and retains uncertainty across forms and resources', () => {
  const owner = 'test-owner'
  const operation = beginMasterMutation(owner, create)
  assert.ok(operation)
  assert.equal(beginMasterMutation(owner, create), null)
  assert.equal(beginMasterMutation(owner, create, [operation.operationId]), null)
  updateMasterMutation(owner, operation.operationId, { status: 'uncertain', finding: 'Unconfirmed' })
  assert.equal(beginMasterMutation(owner, create), null)
  assert.equal(relatedMasterMutations(getMasterMutations(owner), { ...edit, record: row }).length, 1)
  const retry = beginMasterMutation(owner, create, [operation.operationId])
  assert.ok(retry)
  assert.equal(getMasterMutations(owner).length, 2)
  finishMasterMutation(owner, retry.operationId)
  assert.deepEqual(getMasterMutations(owner).map(({ operationId, status }) => ({ operationId, status })), [
    { operationId: operation.operationId, status: 'uncertain' },
  ])
  assert.equal(beginMasterMutation(owner, create), null)
  finishMasterMutation(owner, operation.operationId)
  assert.deepEqual(getMasterMutations(owner), [])
})

test('edit and archive uncertainty follows the record identity', () => {
  const owner = 'test-record-owner'
  const operation = beginMasterMutation(owner, edit)
  updateMasterMutation(owner, operation.operationId, { status: 'uncertain' })
  assert.equal(beginMasterMutation(owner, archive), null)
  assert.equal(relatedMasterMutations(getMasterMutations(owner), { ...archive, id: otherId, record: { _id: otherId, name: 'Other' } }).length, 0)
  finishMasterMutation(owner, operation.operationId)
})
