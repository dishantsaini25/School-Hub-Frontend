import { submissionPayload } from './assignmentContract.js'

const idle = { status: 'idle' }
const recoverable = new Set(['failed', 'unavailable'])

export function createAssignmentWorkflow({ read, post }) {
  const states = new Map()
  const listeners = new Set()
  const key = ({ studentId, assignmentId }) => `${studentId}/${assignmentId}`
  const get = (scope) => states.get(key(scope)) ?? idle
  function set(scope, state) {
    states.set(key(scope), state)
    listeners.forEach((listener) => listener())
  }

  async function reconcile(scope, text) {
    set(scope, { status: 'checking' })
    try {
      const assignments = await read(scope.studentId)
      const assignment = assignments.find(({ _id }) => _id === scope.assignmentId)
      if (!assignment) set(scope, { status: 'unavailable', text })
      else if (assignment.submission) {
        set(scope, {
          status: 'confirmed',
          submission: assignment.submission,
          differentText: assignment.submission.text !== text,
        })
      } else set(scope, { status: 'unsubmitted' })
    } catch {
      set(scope, { status: 'failed', text })
    }
  }

  return {
    get,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async submit(scope, input) {
      if (!['idle', 'rejected', 'unsubmitted'].includes(get(scope).status)) return
      const { text } = submissionPayload(scope.assignmentId, scope.studentId, input)
      set(scope, { status: 'pending' })
      try {
        const submission = await post(scope, text)
        set(scope, { status: 'confirmed', submission })
      } catch (error) {
        if (error?.status === 409 || !error?.definitive) await reconcile(scope, text)
        else set(scope, { status: 'rejected', error })
      }
    },
    async check(scope) {
      const state = get(scope)
      if (recoverable.has(state.status)) await reconcile(scope, state.text)
    },
  }
}
