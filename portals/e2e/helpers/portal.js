export const portalOrigin = 'http://localhost:5173'
export const apiBase = 'http://localhost:5000/api/v1'
export const roles = ['admin', 'student', 'teacher', 'parent']

export const roleLabel = (role) => role === 'admin' ? 'Administrator' : role[0].toUpperCase() + role.slice(1)
export const dashboardHeading = (page, role) => page.getByRole('heading', { name: `${roleLabel(role)} dashboard` })
export const signInButton = (page) => page.getByRole('button', { name: 'Sign in', exact: true })

export async function fillLogin(page, email, password) {
  await page.getByLabel('Email address').fill(email)
  await page.locator('#portal-password').fill(password)
}

export async function logIn(page, email, password) {
  await fillLogin(page, email, password)
  await signInButton(page).click()
}
