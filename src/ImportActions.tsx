import { useState, type ReactNode } from 'react'
import { UserRoundPlus } from 'lucide-react'
import { Button } from './Kit'
import { AnalysisConsent } from './Analysis'
import './web-import.css'

export function ImportActions({ count, run, children, disabled }: {
  count?: number
  run: (cloud: boolean) => void
  children?: ReactNode
  disabled?: boolean
}) {
  const [cloud, setCloud] = useState(false)
  return (
    <div className="import-actions">
      <AnalysisConsent cloud={cloud} change={setCloud} />
      <div className="import-buttons">
        <Button variant="primary" className="primary chat-submit" isDisabled={disabled || count === 0}
          onPress={() => run(cloud)}>
          <UserRoundPlus size={17} /> Сохранить и разобрать
          {count !== undefined && count > 0 && <span>{count}</span>}
        </Button>
        {children}
      </div>
    </div>
  )
}
