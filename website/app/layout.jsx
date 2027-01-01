import { Suspense } from 'react'
import { Header } from '../components/header.jsx'
import { Footer, OfficeLink, OfficeNote } from '../components/shell.jsx'
import { canonicalOrigin, portalLoginUrl } from '../lib/config.js'
import './globals.css'

export const metadata = {
  ...(canonicalOrigin() && { metadataBase: new URL(canonicalOrigin()) }),
  title: { default: 'SchoolHub', template: '%s | SchoolHub' },
  description: 'Explore school information, admissions and campus updates from SchoolHub.',
}

export default function RootLayout({ children }) {
  const portal = portalLoginUrl()
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- The App Router root layout serves this stylesheet on every route. */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@500;600;700&display=swap" />
      </head>
      <body>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <Header portal={portal}><Suspense fallback={null}><OfficeLink /></Suspense></Header>
        <main id="main-content" tabIndex={-1}>{children}</main>
        <Footer portal={portal} office={<Suspense fallback={null}><OfficeNote /></Suspense>} />
      </body>
    </html>
  )
}
