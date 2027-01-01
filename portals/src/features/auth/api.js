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
    acceptInvitation: (credentials) =>
      send('/auth/accept-invitation', { method: 'POST', data: credentials, portal: true }),
    forgotPassword: (email) =>
      send('/auth/forgot-password', { method: 'POST', data: { email }, portal: true }),
    resetPassword: (credentials) =>
      send('/auth/reset-password', { method: 'POST', data: credentials, portal: true }),
    requestEmailChange: (token, credentials) =>
      send('/auth/email-change', { method: 'POST', data: credentials, token, portal: true }),
    confirmEmailChange: (token) =>
      send('/auth/confirm-email-change', { method: 'POST', data: { token }, portal: true }),
    logoutAll: (token) =>
      send('/auth/logout-all', { method: 'POST', data: {}, token, cookie: true, portal: true }),
  }
}
