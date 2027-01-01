import {afterEach, describe, expect, it, vi} from 'vitest'
import {watchResume} from './debugResume'
import type {ProfileRun} from './profileQueue'

const queue:ProfileRun={id:'test',instruction:'',effort:'auto',items:
  (['ready','queued','queued'] as const).map((state,i)=>({state,id:String(i),tgId:String(i+1),updatedAt:''}))}
afterEach(()=>{vi.useRealTimers()})

describe('одноразовое продолжение в Debug',()=>{
  it('не запускается от таймера и принимает только одну команду для ожидающих профилей',async()=>{
    vi.useFakeTimers()
    const resume=vi.fn()
    const take=vi.fn(async()=>false).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    watchResume(queue,take,resume)
    await vi.advanceTimersByTimeAsync(2000)
    expect(resume).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(30000)
    expect(take).toHaveBeenCalledWith('test',2)
    expect(take).toHaveBeenCalledTimes(2)
    expect(resume).toHaveBeenCalledOnce()
  })
  it('отбрасывает запоздалый сигнал после отзыва разрешения, смены экрана или блокировки',async()=>{
    vi.useFakeTimers()
    const resume=vi.fn()
    let finish!:(value:boolean)=>void
    const take=vi.fn(()=>new Promise<boolean>(resolve=>{finish=resolve}))
    const stop=watchResume(queue,take,resume)
    await vi.advanceTimersByTimeAsync(8500)
    expect(take).toHaveBeenCalledTimes(1)
    stop?.()
    finish(true)
    await vi.advanceTimersByTimeAsync(20000)
    expect(resume).not.toHaveBeenCalled()
    expect(take).toHaveBeenCalledTimes(1)
  })
  it('не принимает команды без ожидающих профилей',()=>{
    vi.useFakeTimers()
    watchResume({...queue,items:[]},vi.fn(),vi.fn())
    expect(vi.getTimerCount()).toBe(0)
  })
})
