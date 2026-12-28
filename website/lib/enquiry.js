import { submitEnquiry } from './api.js'

export const fieldRules = {
  name: { label: 'Name', maxLength: 180, autoComplete: 'name', type: 'text' },
  email: { label: 'Email', maxLength: 160, autoComplete: 'email', type: 'email' },
  message: { label: 'Message', maxLength: 2000 },
}

export function validateEnquiry(values) {
  const body = {
    name: values.name.trim(),
    email: values.email.trim().toLowerCase(),
    message: values.message.trim(),
  }
  const errors = {}
  for (const [key, { label, maxLength }] of Object.entries(fieldRules)) {
    if (!body[key]) errors[key] = `Enter your ${label.toLowerCase()}.`
    else if (body[key].length > maxLength) errors[key] = `Use ${maxLength} characters or fewer.`
  }
  if (!errors.email && !/^(?!\.)(?!.*\.\.)([a-z0-9_'+\-.]*)[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(body.email)) {
    errors.email = 'Enter a valid email address.'
  }
  return { body, errors }
}

export function createEnquirySubmission(send = submitEnquiry) {
  let pending = false
  let unconfirmed = false

  return {
    acknowledge() { unconfirmed = false },
    async submit(values, update) {
      if (pending || unconfirmed) return
      const { body, errors } = validateEnquiry(values)
      if (Object.keys(errors).length) {
        update({ kind: 'validation', errors })
        return
      }
      pending = true
      update({ kind: 'pending' })
      try {
        const result = await send(body)
        unconfirmed = result.kind === 'uncertain'
        update(result)
      } finally {
        pending = false
      }
    },
  }
}
