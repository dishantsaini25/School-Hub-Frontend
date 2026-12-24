import assert from 'node:assert/strict'
import test from 'node:test'
import { validateAdminDashboard } from './api.js'
import { ApiError } from '../../../shared/api/errors.js'

const activity = {
  _id: '000000000000000000000002',
  actorId: '000000000000000000000010',
  actorLabel: 'Synthetic administrator',
  action: 'POST /admin/users',
  target: '000000000000000000000020',
  createdAt: '2026-12-15T10:00:00.000Z',
}
const dashboard = { students: 12, pending: 2, unpaid: 5, recent: [activity] }

function assertInvalid(payload) {
  assert.throws(() => validateAdminDashboard(payload),
    (error) => error instanceof ApiError && error.code === 'INVALID_RESPONSE')
}

test('projects only the fields used by the dashboard', () => {
  assert.deepEqual(validateAdminDashboard({
    ...dashboard,
    extra: 'ignored',
    recent: [{ ...activity, reason: 'discard', before: 'discard' }],
  }), {
    students: 12,
    pending: 2,
    unpaid: 5,
    recent: [{
      _id: activity._id,
      actorLabel: activity.actorLabel,
      action: activity.action,
      target: activity.target,
      createdAt: activity.createdAt,
    }],
  })
})

test('preserves independent zero counts and accepts empty recent activity', () => {
  for (const field of ['students', 'pending', 'unpaid']) {
    const payload = { ...dashboard, [field]: 0, recent: [] }
    assert.deepEqual(validateAdminDashboard(payload), payload)
  }
})

test('keeps five entries in server order and accepts nullable actor and target', () => {
  const recent = ['3', '1', '5', '2', '4'].map((id) => ({
    ...activity,
    _id: id,
    actorId: null,
    actorLabel: 'Anonymous / System',
    target: null,
  }))
  const result = validateAdminDashboard({ ...dashboard, recent }).recent
  assert.deepEqual(result.map(({ _id, actorLabel, target }) => [_id, actorLabel, target]),
    recent.map(({ _id, actorLabel, target }) => [_id, actorLabel, target]))
})

test('rejects missing, negative, fractional, or otherwise invalid counts', () => {
  for (const field of ['students', 'pending', 'unpaid']) {
    const missing = { ...dashboard }
    delete missing[field]
    assertInvalid(missing)
    for (const value of [-1, 1.5, '2', null, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      assertInvalid({ ...dashboard, [field]: value })
    }
  }
})

test('rejects malformed dashboard data and invalid activity collections', () => {
  for (const payload of [null, [], {}, { success: true }, { ...dashboard, recent: null },
    { ...dashboard, recent: [null] }, { ...dashboard, recent: [activity, activity] },
    { ...dashboard, recent: Array.from({ length: 6 }, (_, index) => ({ ...activity, _id: String(index) })) }]) {
    assertInvalid(payload)
  }
})

test('requires every activity field and rejects incorrect types', () => {
  for (const field of Object.keys(activity)) {
    const missing = { ...activity }
    delete missing[field]
    assertInvalid({ ...dashboard, recent: [missing] })
  }
  for (const change of [{ _id: '' }, { actorId: {} }, { actorLabel: false }, { action: null }, { target: 8 }]) {
    assertInvalid({ ...dashboard, recent: [{ ...activity, ...change }] })
  }
})

test('rejects invalid or normalized timestamps', () => {
  for (const createdAt of ['yesterday', '2026-02-30T10:00:00.000Z', '2026-12-15', 1, null]) {
    assertInvalid({ ...dashboard, recent: [{ ...activity, createdAt }] })
  }
})
