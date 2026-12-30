import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'
import { registerServiceWorker } from './lib/pwa'
import { startAuth } from './stores/auth'

startAuth()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
void registerServiceWorker()
