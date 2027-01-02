import { Button } from '@heroui/react'
import { invoke } from '@tauri-apps/api/core'
import { ArrowUpRight, Check, Globe } from 'lucide-react'
import { useContext, useEffect, useRef, useState } from 'react'
import { Preferences } from './Analysis'
import { canonicalCompany } from './companies'

type Finding = {company:string; url:string; evidence:string}

// Keep unconfirmed web results in this card only. Native code rechecks
// the identifier against the unlocked vault before starting Codex.
export function EmployerLookup({id, query, confirm}: {id:string;query:string;confirm:(value:string)=>void}) {
  const { model, effort='auto' } = useContext(Preferences) ?? {}
  const [found,setFound] = useState<Finding>()
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const job = useRef(0)
  function stop() {
    if (!job.current) return
    job.current = 0
    void invoke('codex_cancel',{kind:'lookup'}).catch(()=>{})
  }
  useEffect(()=>stop,[])
  async function search() {
    if (job.current) return
    const n = job.current = performance.now()
    setMessage('')
    setBusy(true)
    try {
      const result = await invoke<Finding|null>('codex_lookup',{id,query,effort,...(model && {model})})
      if (job.current !== n) return
      if (result) setFound({...result,company:canonicalCompany(result.company)})
      else setMessage('Однозначного совпадения нет')
    } catch (e) {
      if (job.current === n) setMessage(typeof e === 'string' ? e : 'Поиск недоступен')
    } finally {
      if (job.current === n) {
        job.current = 0
        setBusy(false)
      }
    }
  }
  return <div className="employer-lookup" aria-live="polite">
    {found ? <>
      <strong>{found.company}</strong>
      <small>{found.evidence}</small>
      <div className="profile-decisions">
        <Button className="link" variant="ghost" aria-label={'Открыть источник ' + found.url} onPress={() => {
          void invoke('open_professional_source',{url:found.url}).catch(()=>setMessage('Не удалось открыть источник'))
        }}>{new URL(found.url).hostname}<ArrowUpRight size={14}/></Button>
        <Button className="link" variant="ghost" onPress={()=>confirm(found.company)}>
          <Check size={15}/> Подтвердить {found.company}
        </Button>
      </div>
    </> : busy ? <div className="profile-decisions">
      <small>Codex ищет компанию…</small>
      <Button className="link" variant="ghost" onPress={()=>{stop();setBusy(false)}}>Отменить</Button>
    </div> : <>
      <small>В веб-поиск Codex уйдёт только {query}</small>
      <Button className="link" variant="ghost" onPress={search}><Globe size={15}/> Найти компанию</Button>
    </>}
    {message && <small>{message}</small>}
  </div>
}
