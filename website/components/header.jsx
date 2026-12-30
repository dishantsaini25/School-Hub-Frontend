'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { campusLinks, contactLink, primaryLinks } from '../lib/navigation.js'
import { Brand } from './brand.jsx'

function NavLink({ link, pathname, ...props }) {
  const current = link.href === pathname ? 'page' :
    link.href === '/admissions' && pathname?.startsWith('/admissions/') ? 'location' : undefined
  return <Link href={link.href} aria-current={current} {...props}>{link.label}</Link>
}

function PortalLink({ href }) {
  return href && <a className="portal-link" href={href}>Portal login <span aria-hidden="true">↗</span></a>
}

function MobileMenu({ pathname, portal }) {
  const dialog = useRef(null)
  const opener = useRef(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1021px)')
    const menu = dialog.current
    const closeOnDesktop = event => {
      if (event.matches && menu.open) {
        menu.close()
        document.querySelector('.desktop-nav a')?.focus()
      }
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  return (
    <div className="mobile-menu">
      <PortalLink href={portal} />
      <button ref={opener} type="button" className="menu-button" aria-haspopup="dialog" aria-controls="mobile-navigation"
        aria-expanded={open} onClick={() => { dialog.current.showModal(); setOpen(true) }}>
        <span className="menu-bars" aria-hidden="true" /> Menu
      </button>
      <dialog ref={dialog} id="mobile-navigation" aria-labelledby="mobile-title"
        onClose={() => {
          setOpen(false)
          if (opener.current?.offsetWidth) opener.current.focus()
        }}
        onClick={event => {
          if (event.target === event.currentTarget) dialog.current.close()
        }}>
        <div className="drawer">
          <div className="drawer-title">
            <h2 id="mobile-title">Explore SchoolHub</h2>
            <button type="button" autoFocus className="menu-button" aria-label="Close menu"
              onClick={() => dialog.current.close()}>×</button>
          </div>
          <nav aria-label="Mobile navigation">
            {[...primaryLinks, ...campusLinks, contactLink].map(link => (
              <NavLink key={link.href} link={link} pathname={pathname} onClick={() => dialog.current.close()} />
            ))}
          </nav>
          <PortalLink href={portal} />
        </div>
      </dialog>
    </div>
  )
}

export function Header({ portal, children }) {
  const pathname = usePathname()
  const sentinel = useRef(null)
  const campus = useRef(null)
  const campusToggle = useRef(null)
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    if (!('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting))
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    function dismiss(event) {
      if (!campus.current.contains(event.target)) campus.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])

  const onCampusPage = campusLinks.some(link => link.href === pathname)
  return (
    <>
      <div ref={sentinel} className="header-sentinel" aria-hidden="true" />
      <header className="site-header" data-scrolled={scrolled}>
        <div className="utility">
          <div className="container utility-inner">
            <span>SchoolHub <span className="utility-divider" aria-hidden="true" /> School information</span>
            <div>{children}<PortalLink href={portal} /></div>
          </div>
        </div>
        <div className="container header-inner">
          <Brand />
          <nav className="desktop-nav" aria-label="Main navigation">
            {primaryLinks.filter(link => link.href !== '/admissions').map(link => <NavLink key={link.href} link={link} pathname={pathname} />)}
            <details ref={campus} className="campus-menu" data-active={onCampusPage}
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && campus.current.open) {
                  event.preventDefault()
                  campus.current.open = false
                  campusToggle.current.focus()
                }
              }}>
              <summary ref={campusToggle}>Campus life <span className="nav-chevron" aria-hidden="true" /></summary>
              <div className="campus-panel">
                {campusLinks.map(link => <NavLink key={link.href} link={link} pathname={pathname}
                  onClick={() => { campus.current.open = false }} />)}
              </div>
            </details>
            <NavLink link={contactLink} pathname={pathname} />
            <NavLink link={primaryLinks.find(link => link.href === '/admissions')} pathname={pathname} className="header-admissions" />
          </nav>
          <MobileMenu key={pathname} pathname={pathname} portal={portal} />
        </div>
      </header>
    </>
  )
}
