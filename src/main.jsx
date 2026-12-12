import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './styles.css'
import '@fontsource/manrope/latin-400.css'
import '@fontsource/manrope/latin-600.css'
import '@fontsource/manrope/latin-700.css'
import '@fontsource/manrope/cyrillic-400.css'
import '@fontsource/manrope/cyrillic-600.css'
import '@fontsource/manrope/cyrillic-700.css'

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' }).then((registration) => {
      const notify = () => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          window.dispatchEvent(new CustomEvent('storage-update-ready', { detail: registration.waiting }))
        }
      }
      notify()
      navigator.serviceWorker.ready.then(() => {
        const warmData = () => window.dispatchEvent(new Event('storage-cache-ready'))
        if (navigator.serviceWorker.controller) warmData()
        else navigator.serviceWorker.addEventListener('controllerchange', warmData, { once: true })
      })
      registration.addEventListener('updatefound', () => {
        registration.installing?.addEventListener('statechange', notify)
      })
      window.addEventListener('online', () => registration.update().catch(() => {}))
    }).catch(() => {})
  })
}
