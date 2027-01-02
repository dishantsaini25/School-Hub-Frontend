import assert from 'node:assert/strict'
import test from 'node:test'
import { readPublic, recoverEnquiry, submitEnquiry } from '../lib/api.js'
import { apiBaseUrl, portalLoginUrl } from '../lib/config.js'
import { isoDay, mediaUrl } from '../lib/content.js'

const baseUrl = 'https://api.example.test'
const media = { url: 'https://res.cloudinary.com/example/image/upload/v1/school.jpg' }
const entry = {
  _id: 'a'.repeat(24), title: 'School update', body: 'Published details.',
  status: 'published', updatedAt: '2026-03-05T09:00:00.000Z',
}
const event = { ...entry, date: '2026-03-05' }
const body = { name: 'Example Visitor', email: 'visitor@example.test', message: 'Please send details.' }
const ticket = { ticketId: 'b'.repeat(24) }

const json = (data, status = 200) => Response.json(data, { status })
const success = (data, status) => json({ success: true, message: 'OK', data }, status)
const options = response => ({ baseUrl, fetcher: async () => response })

test('normalizes the configured API prefix and checks portal URLs', () => {
  for (const source of [baseUrl, baseUrl + '/', baseUrl + '/api/v1/', baseUrl + '/api/v1/api/v1']) {
    assert.equal(apiBaseUrl(source), baseUrl + '/api/v1')
  }
  assert.equal(apiBaseUrl('http://localhost:5000'), 'http://localhost:5000/api/v1')
  for (const unsafe of ['', 'javascript:alert(1)', '//api.example.test', 'http://example.test', baseUrl + '/?token=secret', 'https://user:pass@example.test']) {
    assert.equal(apiBaseUrl(unsafe), null)
    assert.equal(portalLoginUrl(unsafe), null)
  }
  assert.equal(portalLoginUrl('http://localhost:5173/login'), 'http://localhost:5173/login')
})

for (const [resource, path, data] of [
  ['home', 'home', { heroes: [{ ...entry, imageId: media }], events: [event], notices: [entry] }],
  ['about', 'pages/about', { ...entry, slug: 'about' }],
  ['academics', 'pages/academics', { ...entry, slug: 'academics' }],
  ['admissions', 'pages/admissions', { ...entry, slug: 'admissions' }],
  ['events', 'events', [event]],
  ['notices', 'notices', [entry]],
  ['faqs', 'faqs', []],
  ['settings', 'settings', [entry]],
  ['gallery', 'gallery', [{ ...entry, imageId: media }]],
]) {
  test(`maps ${resource} to its fresh public read`, async () => {
    let calls = 0
    const response = await readPublic(resource, {
      baseUrl: baseUrl + '/api/v1',
      fetcher: async (url, init) => {
        calls++
        assert.equal(url, baseUrl + '/api/v1/public/' + path)
        assert.equal(init.method, 'GET')
        assert.equal(init.cache, 'no-store')
        assert.equal(init.credentials, 'omit')
        assert.equal(init.redirect, 'error')
        assert.ok(init.signal instanceof AbortSignal)
        return success(data)
      },
    })
    assert.deepEqual(response, { kind: 'ok', data })
    assert.equal(calls, 1)
  })
}

test('blocks unrecognized resources and invalid base configuration', async () => {
  const config = { baseUrl: 'invalid', fetcher: () => assert.fail('Unexpected fetch') }
  await assert.rejects(readPublic('../admin/cms/pages', config), TypeError)
  assert.deepEqual(await readPublic('home', config), { kind: 'configuration' })
})

test('distinguishes a CMS page absence from other HTTP errors', async () => {
  const missing = json({ success: false, code: 'NOT_FOUND', message: 'Page not found' }, 404)
  assert.deepEqual(await readPublic('about', options(missing)), { kind: 'missing' })
  for (const status of [404, 429, 500]) {
    assert.deepEqual(await readPublic('about', options(json({}, status))), { kind: 'http' })
  }
})

test('rejects malformed JSON, success envelopes and resource shapes', async () => {
  for (const response of [
    new Response('<html>'), json({ data: [] }), json({ success: true, data: [] }),
    success({}), success([{ ...event, date: '2026-02-31' }]),
    success([{ ...event, title: undefined }]),
  ]) {
    assert.deepEqual(await readPublic('events', options(response)), { kind: 'malformed' })
  }
  assert.deepEqual(await readPublic('about', options(success({ ...entry, slug: 'admissions' }))), { kind: 'malformed' })
})

test('rejects a draft leaked into a publication-only response', async () => {
  const response = success([{ ...event, status: 'draft' }])
  assert.deepEqual(await readPublic('events', options(response)), { kind: 'malformed' })
})

test('handles network failure and bounded timeout before or during JSON read', async () => {
  assert.deepEqual(await readPublic('home', {
    baseUrl, fetcher: async () => { throw new TypeError('Offline') },
  }), { kind: 'network' })
  for (const duringBody of [false, true]) {
    const fetcher = (_url, { signal }) => {
      const wait = () => new Promise((_, reject) => {
        const keepAlive = setTimeout(() => reject(new Error('Timeout signal did not fire')), 1000)
        signal.addEventListener('abort', () => {
          clearTimeout(keepAlive)
          reject(signal.reason)
        }, { once: true })
      })
      return duringBody ? { json: wait } : wait()
    }
    assert.deepEqual(await readPublic('home', { baseUrl, timeout: 5, fetcher }), { kind: 'timeout' })
  }
})

test('tolerates missing media and allows only supported Cloudinary raster URLs', async () => {
  assert.equal(mediaUrl(media), media.url)
  for (const url of [null, 'http://res.cloudinary.com/demo/image/upload/x.jpg',
    'https://res.cloudinary.com.demo.test/demo/image/upload/x.jpg',
    'https://res.cloudinary.com/demo/image/fetch/x.jpg',
    'https://res.cloudinary.com/demo/image/upload/x.svg',
    'https://res.cloudinary.com/demo/image/upload/x.jpg?url=untrusted']) {
    assert.equal(mediaUrl({ url }), null)
  }
  const data = [{ ...entry, imageId: null }]
  assert.deepEqual(await readPublic('gallery', options(success(data))), { kind: 'ok', data })
  assert.equal(isoDay('2024-02-29'), true)
  assert.equal(isoDay('2026-02-29'), false)
})

test('confirms a legacy enquiry only from a valid 201 ticket and omits browser credentials', async () => {
  let calls = 0
  const result = await submitEnquiry(body, {
    baseUrl, fetcher: async (url, init) => {
      calls++
      assert.equal(url, baseUrl + '/api/v1/public/enquiries')
      assert.equal(init.method, 'POST')
      assert.equal(init.credentials, 'omit')
      assert.equal(init.headers['Content-Type'], 'application/json')
      assert.deepEqual(JSON.parse(init.body), body)
      return success(ticket, 201)
    },
  })
  assert.deepEqual(result, { kind: 'success', ...ticket })
  assert.equal(calls, 1)
})

test('maps server validation to safe field names, rate limits and origin denial', async () => {
  const rejected = json({ success: false, code: 'INVALID', fieldErrors: { name: 'Private details', unknown: 'Ignore' } }, 400)
  assert.deepEqual(await submitEnquiry(body, options(rejected)), { kind: 'invalid', fields: ['name'] })
  assert.deepEqual(await submitEnquiry(body, options(json({ success: false, code: 'LIMIT' }, 429))), { kind: 'rate-limit' })
  assert.deepEqual(await submitEnquiry(body, options(json({ success: false, code: 'FORBIDDEN' }, 403))), { kind: 'unavailable' })
})

test('proof-bound submission accepts an identical replay and recovers the ticket with a read', async () => {
  const proof = { key: 'b'.repeat(64), token: 'c'.repeat(64) }
  const fetcher = async (url, init) => {
    assert.equal(init.headers['Idempotency-Key'], proof.key)
    assert.equal(init.headers['X-Enquiry-Token'], proof.token)
    assert.equal(init.referrerPolicy, 'no-referrer')
    if (url.endsWith('/recovery')) {
      assert.equal(init.method, 'GET')
      assert.equal(init.body, undefined)
    } else assert.equal(init.method, 'POST')
    return success(ticket, 200)
  }
  assert.deepEqual(await submitEnquiry(body, { baseUrl, proof, fetcher }), { kind: 'success', ...ticket })
  assert.deepEqual(await recoverEnquiry(proof, { baseUrl, fetcher }), { kind: 'success', ...ticket })
})

test('treats malformed success, 5xx, and network errors as uncertain without a retry', async () => {
  for (const response of [success(ticket, 200), success({ ticketId: 'invalid' }, 201), json({}, 500), json({}, 429), json({}, 403), null]) {
    let calls = 0
    const result = await submitEnquiry(body, {
      baseUrl, fetcher: async () => {
        calls++
        if (!response) throw new TypeError('Network failure')
        return response
      },
    })
    assert.deepEqual(result, { kind: 'uncertain' })
    assert.equal(calls, 1)
  }
})
