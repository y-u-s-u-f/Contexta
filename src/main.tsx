import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import TranslatorApp from './translator/TranslatorApp.tsx'

// No router: /translator serves the human-translator dashboard, everything else the interpreter app.
const isTranslator = window.location.pathname.startsWith('/translator')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isTranslator ? <TranslatorApp /> : <App />}
  </StrictMode>,
)
