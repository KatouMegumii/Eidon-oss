import { AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '../controls/Button'

interface ErrorStateProps {
  title?: string
  message: string
  onRetry?: () => void
}

export function ErrorState({ title = '出现了错误', message, onRetry }: ErrorStateProps) {
  return (
    <div className="state-container">
      <AlertCircle className="state-icon state-icon--error" size={32} strokeWidth={1.5} />
      <p className="state-title">{title}</p>
      <p className="state-message state-message--error">{message}</p>
      {onRetry && (
        <Button variant="secondary" className="state-action" onClick={onRetry}>
          <RefreshCw size={14} className="btn__icon" />
          重试
        </Button>
      )}
    </div>
  )
}
