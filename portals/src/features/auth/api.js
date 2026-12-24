export function passwordPolicyError(password) {
  return password.length < 12 || new globalThis.TextEncoder().encode(password).length > 72
    ? 'Enter at least 12 characters and no more than 72 UTF-8 bytes.'
    : undefined
}

export function newPasswordErrors(newPassword, confirmation) {
  return {
    newPassword: passwordPolicyError(newPassword),
    confirmation: newPassword !== confirmation ? 'New passwords must match.' : undefined,
  }
}

export function createAuthApi(send) {
  return {
    login: (credentials, signal) =>
      send('/auth/login', { method: 'POST', data: credentials, cookie: true, signal }),
    refresh: () =>
      send('/auth/refresh', { method: 'POST', data: {}, cookie: true, portal: true }),
    me: (token, signal) => send('/auth/me', { method: 'GET', token, cookie: true, signal }),
    logout: (token) =>
      send('/auth/logout', { method: 'POST', data: {}, token, cookie: true }),
    changePassword: (token, credentials) =>
      send('/auth/password', { method: 'PATCH', data: credentials, token, cookie: true }),
  }
}
