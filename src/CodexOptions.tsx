import { Input } from '@heroui/react'
import { invoke } from '@tauri-apps/api/core'
import { X } from 'lucide-react'
import { useContext, useEffect, useId, useState } from 'react'
import { Preferences, type Tuning } from './Analysis'
import type { Effort } from './batchTypes'
import { FilterSelect } from './FilterSelect'
import { Button } from './Kit'
import './codex-options.css'

type Model = { id: string; name: string; efforts: Exclude<Effort, 'auto'>[] }
const levels: [Effort, string][] = [
  ['auto', 'Авто'], ['low', 'Низкие'], ['medium', 'Средние'], ['high', 'Высокие'], ['xhigh', 'Максимальные'],
]
const manual = ':manual'
const validId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(id) &&
  id.toLowerCase() !== 'auto' && !id.includes('..')
const supported = (model: Model | undefined, effort: Effort) =>
  !model || effort === 'auto' || model.efforts.includes(effort)

// All panels share the stable state setter of the unlocked Desk. Unlocking
// again creates a fresh setter and refreshes the native session's catalog.
const catalogs = new WeakMap<Tuning['changeEffort'], Promise<Model[]>>()
function catalog(session: Tuning['changeEffort']) {
  let pending = catalogs.get(session)
  if (!pending) {
    pending = invoke<Model[]>('codex_models')
      .then(rows => rows.filter(row => validId(row.id) && Array.isArray(row.efforts)))
      .catch(() => [])
    catalogs.set(session, pending)
  }
  return pending
}

export function CodexOptions() {
  const prefs = useContext(Preferences)
  const setEffort = prefs?.changeEffort
  const level = prefs?.effort
  const [models, setModels] = useState<Model[]>()
  const [draft, edit] = useState<string>()
  const [adjusted, setAdjusted] = useState(false)
  const selected = models?.find(row => row.id === prefs?.model)
  const errorId = useId()
  useEffect(() => {
    if (!setEffort) return
    let active = true
    void catalog(setEffort).then(rows => { if (active) setModels(rows) })
    return () => { active = false }
  }, [setEffort])
  // A stored level may also become unavailable after a CLI catalog update.
  useEffect(() => {
    if (setEffort && level && !supported(selected, level)) {
      setEffort('auto')
      setAdjusted(true)
    }
  }, [selected, level, setEffort])
  if (!prefs) return null

  const { model, changeModel, effort, changeEffort } = prefs
  const options: [string, string][] = [['auto', 'Авто']]
  if (model && !selected) options.push([model, model])
  for (const row of models ?? []) options.push([row.id, row.name])
  if (models?.length === 0) options.push([manual, 'Ввести ID…'])

  function choose(id: string) {
    if (id === manual) return edit(model)
    if (id === 'auto') id = ''
    if (id && !validId(id)) return
    edit(undefined)
    setAdjusted(false)
    changeModel(id)
  }

  const invalid = !!draft && !validId(draft)
  return (
    <div className="codex-options">
      <FilterSelect label="Модель" value={model || 'auto'} options={options} onChange={choose} />
      <FilterSelect label="Рассуждения" value={effort}
        options={levels.filter(([level]) => supported(selected, level))}
        onChange={level => { setAdjusted(false); changeEffort(level as Effort) }} />
      {adjusted && <small role="status">Модель не поддерживает прежний уровень рассуждений. Выбрано «Авто».</small>}
      {draft !== undefined && (
        <div className="codex-model-entry">
          <Input autoFocus aria-label="ID модели" placeholder="ID модели" autoComplete="off" spellCheck={false}
            aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined}
            value={draft} onChange={e => edit(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || !['Enter', 'Escape'].includes(e.key)) return
              e.preventDefault()
              e.stopPropagation()
              if (e.key === 'Escape') edit(undefined)
              else if (validId(draft)) choose(draft)
            }} />
          <Button type="button" size="sm" variant="secondary" isDisabled={!validId(draft)}
            onPress={() => choose(draft)}>Применить</Button>
          <Button type="button" size="sm" variant="ghost" isIconOnly aria-label="Отменить ввод ID"
            onPress={() => edit(undefined)}><X size={16} /></Button>
          {invalid && <span id={errorId} role="alert" className="error">Проверьте ID модели.</span>}
        </div>
      )}
    </div>
  )
}
