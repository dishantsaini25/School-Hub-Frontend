import { cache } from 'react'
import { connection } from 'next/server'
import { readPublic } from './api.js'

export const getPublicContent = cache(async resource => {
  await connection()
  return readPublic(resource)
})
