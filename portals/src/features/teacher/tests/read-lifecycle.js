import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useTeacherRead } from '../useTeacherRead.js'

export async function mountDeferredTeacherRead(container, { scopeChange = false } = {}) {
  const requests = [Promise.withResolvers(), Promise.withResolvers()]
  let started = 0

  function read(signal) {
    const request = requests[started++]
    request.signal = signal
    // The reader intentionally continues after abort, as some asynchronous readers can.
    return request.promise
  }

  function ReadProbe() {
    const result = useTeacherRead(read)
    return createElement('div', null,
      createElement('output', { 'aria-label': 'Teacher read result' }, result.status === 'ready' ? result.data : result.status),
      createElement('button', { type: 'button', onClick: result.retry }, 'Supersede teacher read'),
    )
  }

  const root = createRoot(container)
  let scope = 0
  const render = () => root.render(createElement(ReadProbe, { key: scope }))
  await act(async () => render())

  return {
    signals: () => requests.map(({ signal }) => signal?.aborted ?? null),
    retry: () => act(async () => {
      if (scopeChange) {
        scope += 1
        render()
      } else container.querySelector('button').click()
    }),
    async settle(index, value) {
      const request = requests[index]
      if (!request.signal) throw new Error('Cannot settle a teacher read that has not started')
      await act(async () => {
        request.resolve(value)
        await request.promise
      })
    },
    unmount: () => act(async () => root.unmount()),
  }
}
