// 层序声明必须先于任何样式进页面（原因见 styles/layers.css）。
import '../styles/layers.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { registerConnectors } from './registerConnectors'

registerConnectors()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
