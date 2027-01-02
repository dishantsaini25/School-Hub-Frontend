import { ApiError } from '../../shared/api/errors.js'

const anonymousText = 'Use a general policy question without personal details or student records.'
const noAnswer = 'No verified information. Please contact the school office.'
const prohibitedText = /@|\d{8}|\b(marks|attendance|roll no|payment id|student id)\b/i
const docIdPattern = /^[a-f0-9]{24}$/

export function validatePolicyQuestion(value) {
  const question = typeof value === 'string' ? value.trim() : ''
  if (question.length < 3 || question.length > 500) {
    throw new ApiError('INVALID', { fieldErrors: { question: 'Enter a question between 3 and 500 characters.' } })
  }
  // Mirror the current server screen for immediate feedback. The server still enforces it.
  if (prohibitedText.test(question.replace(/\s+/g, ' '))) {
    throw new ApiError('INVALID', { fieldErrors: { question: anonymousText } })
  }
  return question
}

function hasFields(value, fields) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field))
}

export function parsePolicyResponse(data) {
  if (!hasFields(data, ['answer', 'grounded', 'sources']) || typeof data.answer !== 'string' ||
      typeof data.grounded !== 'boolean' || !Array.isArray(data.sources)) throw new ApiError('INVALID_RESPONSE')

  if (!data.grounded) {
    if (data.answer !== noAnswer || data.sources.length !== 0) throw new ApiError('INVALID_RESPONSE')
    return data
  }

  const [source] = data.sources
  if (data.answer.length < 4 || data.answer.trim() !== data.answer || data.sources.length !== 1 ||
      !hasFields(source, ['title', 'docId', 'excerpt']) || typeof source.title !== 'string' || !source.title.trim() ||
      typeof source.docId !== 'string' || !docIdPattern.test(source.docId) || source.excerpt !== data.answer) {
    throw new ApiError('INVALID_RESPONSE')
  }
  return data
}
