'use client'

export default function ErrorState({ reset }) {
  return <div className="container section">
    <h1>This page is temporarily unavailable</h1>
    <p>Try loading the page again.</p>
    <button className="action" type="button" onClick={reset}>Try again</button>
  </div>
}
