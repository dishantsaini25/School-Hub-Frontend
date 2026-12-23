export function createAuthApi(send) {
  return {
    login: (credentials, signal) =>
      send('/auth/login', { method: 'POST', data: credentials, cookie: true, signal }),
    refresh: () =>
      send('/auth/refresh', { method: 'POST', data: {}, cookie: true, portal: true }),
    me: (token, signal) => send('/auth/me', { method: 'GET', token, cookie: true, signal }),
    logout: (token) =>
      send('/auth/logout', { method: 'POST', data: {}, token, cookie: true }),
  }
}
