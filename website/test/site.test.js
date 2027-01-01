import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import test from 'node:test'
import { campusLinks, contactLink, informationLinks, primaryLinks } from '../lib/navigation.js'
import { canonicalOrigin } from '../lib/config.js'
import cloudinaryImage from '../lib/cloudinary-image.js'
import { editorialPhotos, excerpt } from '../lib/content.js'

test('navigation covers the nine explicit public routes', async () => {
  const paths = [...primaryLinks, ...campusLinks, contactLink].map(({ href }) => href)
  assert.deepEqual(paths.toSorted(), ['/', '/about', '/academics', '/admissions', '/contact', '/events', '/faqs', '/gallery', '/notices'])
  await Promise.all(paths.map(path => access(new URL('../app' + path + (path === '/' ? '' : '/') + 'page.jsx', import.meta.url))))
})

test('site CSS disables nonessential motion and smooth scrolling for the reduced-motion preference', async () => {
  const styles = await readFile(new URL('../app/globals.css', import.meta.url), 'utf8')
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*scroll-behavior: auto/)
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation: none/)
})

test('public policy routes exist and canonical URLs exclude credentials, paths and insecure origins', async () => {
  assert.deepEqual(informationLinks.map(({ href }) => href), ['/privacy', '/policies', '/disclosures'])
  await Promise.all(informationLinks.map(({ href }) => access(new URL('../app' + href + '/page.jsx', import.meta.url))))
  assert.equal(canonicalOrigin('https://school.example.test'), 'https://school.example.test')
  for (const unsafe of ['https://school.example.test/', 'http://school.example.test',
    'https://user@school.example.test', 'https://school.example.test/privacy'])
    assert.equal(canonicalOrigin(unsafe), null)
})

test('generates responsive URLs only for approved Cloudinary image delivery', () => {
  const src = 'https://res.cloudinary.com/school/image/upload/v1/campus.jpg'
  assert.equal(cloudinaryImage({ src, width: 640 }),
    'https://res.cloudinary.com/school/image/upload/f_auto,q_auto,c_limit,w_640/v1/campus.jpg')
  assert.throws(() => cloudinaryImage({ src: 'https://external.test/image.jpg', width: 640 }), TypeError)
  assert.throws(() => cloudinaryImage({ src, width: 5000 }), TypeError)
})

test('uses valid published gallery images in creation order for editorial page photography', () => {
  const photo = (_id, createdAt) => ({
    _id, createdAt, imageId: { url: 'https://res.cloudinary.com/school/image/upload/v1/' + _id + '.jpg' },
  })
  const campus = photo('a', '2026-12-24')
  const classroom = photo('b', '2026-12-25')
  const admissions = photo('c', '2026-12-26')
  assert.deepEqual(editorialPhotos([admissions, { _id: 'invalid' }, classroom, campus]),
    { about: campus, academics: classroom, admissions })
  const legacyPhoto = photo('d', { invalid: 'timestamp' })
  assert.deepEqual(editorialPhotos([legacyPhoto, campus, classroom]),
    { about: campus, academics: classroom, admissions: legacyPhoto })
  assert.deepEqual(editorialPhotos(), { about: undefined, academics: undefined, admissions: undefined })
  assert.equal(excerpt('A short introduction.'), 'A short introduction.')
})
