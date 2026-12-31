import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Outlet, Route, Routes } from 'react-router-dom'
import AppProviders from '../../../app/providers.jsx'
import { authService } from '../../../app/store.js'
import RoleRoute from '../../../shared/components/common/RoleRoute.jsx'
import ParentLayout from '../../../layouts/ParentLayout.jsx'
import FeesPage from '../pages/FeesPage.jsx'
import '../../../index.css'

const mode = new URL(globalThis.location.href).searchParams.get('outcome')
const adapter = {
  available: () => mode !== 'unavailable',
  async launch(order, { signal }) {
    if (mode === 'hold') await new Promise((resolve) => {
      signal.addEventListener('abort', resolve, { once: true })
      globalThis.addEventListener('release-test-checkout', resolve, { once: true, signal })
    })
    if (mode === 'cancelled' || mode === 'failed' || mode === 'unknown') return { kind: mode }
    return { kind: 'completed', proof: {
      razorpay_order_id: mode === 'wrong-proof' ? 'order_wrong' : order.orderId,
      razorpay_payment_id: 'pay_synthetic', razorpay_signature: 'a'.repeat(64),
    } }
  },
}

createRoot(globalThis.document.getElementById('root')).render(
  createElement(AppProviders, null, createElement(BrowserRouter, null, createElement(Routes, null,
    createElement(Route, { element: createElement(Outlet, { context: authService.initialize }) },
      createElement(Route, { element: createElement(RoleRoute, { role: 'parent' }, createElement(ParentLayout)) },
        createElement(Route, { path: '/parent/checkout-test', element: createElement(FeesPage, { checkoutAdapter: adapter }) }),
      ),
    ),
  ))),
)
