import { Loader2 } from 'lucide-react'

interface LoadingStateProps {
  message?: string
}

export function LoadingState({ message = '加载中…' }: LoadingStateProps) {
  return (
    <div className="state-container">
      <Loader2 className="state-icon state-icon--spin" size={32} strokeWidth={1.5} />
      <p className="state-message">{message}</p>
    </div>
  )
}
