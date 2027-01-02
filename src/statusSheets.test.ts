import { describe, expect, it } from 'vitest'
import { empty, type Contact } from './model'
import { applyFindings, currentFinding, findings, sheetSize, statusTiles, titleForSheet } from './statusSheets'
import { analyzeContact, companyBadge, labelCompany, makeBatch } from './evidence'
import { portable } from './transfer'

const icon='data:image/jpeg;base64,/9j/AAAA'
const card=(doc:string,extra:Partial<Contact>={}):Contact=>({...empty(),statusDocId:doc,
  statusIcon:icon,statusPackTitle:'Team',...extra})
const mark={n:1,company:'Т-Банк',basis:'icon' as const}

describe('status contact sheets',()=>{
  it('only deduplicates an exact emoji and title pair, never an entire multibrand pack',()=>{
    const cards=[card('9'),card('9'),card('8'),card('9',{statusPackTitle:'Other'}),card('7',{statusGift:true}),
      card('0'),card('1',{statusIcon:'https://example.test/x'}),card('2',{statusIcon:undefined})]
    const {tiles}=statusTiles(cards)
    expect(tiles).toHaveLength(3)
    const at=tiles.findIndex(t=>t.doc==='9'&&t.title==='Team')
    expect(tiles[at].ids).toEqual(cards.slice(0,2).map(c=>c.id))
    const result=findings(tiles,{checked:3,matches:[{...mark,n:at+1}]})
    const after=applyFindings(cards,result)
    expect(after.map(c=>currentFinding(c)?.company)).toEqual(['Т-Банк','Т-Банк',undefined,undefined,undefined,undefined,undefined,undefined])
    expect(statusTiles(after).tiles).toHaveLength(0)
    const other=card('9')
    const {reuse}=statusTiles([...after,other])
    expect(reuse.get(other.id)).toEqual(after[0].statusFinding)
    expect(currentFinding({...after[0],statusDocId:'4'})).toBeUndefined()
    expect(currentFinding({...after[0],statusPackTitle:'Edited'})).toBeUndefined()
    expect(currentFinding({...after[0],statusGift:true})).toBeUndefined()
    expect(currentFinding({...after[0],statusIcon:undefined})).toBeUndefined()
    expect(applyFindings([{...cards[0],statusDocId:'3'}],result)[0].statusFinding).toBeUndefined()
  })

  it('strips attribution and tracking material before numbering the sheet',()=>{
    expect(titleForSheet('Team by @test_user')).toBe('Team')
    expect(titleForSheet('Set — @secret https://example.test 1234567')).toBe('Set —')
    expect(titleForSheet('😀\u202e \nt.me/private 8(999)123-45-67')).toBe('😀')
    expect(Array.from(titleForSheet('Ж'.repeat(500)))).toHaveLength(128)
    expect(sheetSize).toBe(144)
  })

  it('does not silently treat shortened or ambiguous replies as completed',()=>{
    const {tiles}=statusTiles([card('4',{statusPackTitle:undefined})])
    expect(()=>findings(tiles,{checked:0,matches:[]})).toThrow()
    expect(()=>findings(tiles,{checked:1,matches:[mark,mark]})).toThrow()
    expect(()=>findings(tiles,{checked:1,matches:[{...mark,n:2}]})).toThrow()
    expect(()=>findings(tiles,{checked:1,matches:[{...mark,basis:'title'}]})).toThrow()
    expect(()=>findings(tiles,{checked:1,matches:[{...mark,company:'https://example.test'}]})).toThrow()
    expect(()=>findings(tiles,{checked:1,matches:[{...mark,company:'a1234567'}]})).toThrow()
    expect(findings(tiles,{checked:1,matches:[{...mark,company:'Т‑Банк'}]}).size).toBe(1)
    expect(findings(tiles,{checked:1,matches:[mark]}).size).toBe(1)
  })
})

describe('saved labels and visual evidence',()=>{
  it('distinguishes known organizations from consumer products and design tools',()=>{
    const row=card('1')
    const hint=(company:string)=>companyBadge(analyzeContact({...row,statusFinding:{
      v:1,doc:row.statusDocId!,title:row.statusPackTitle||'',company,basis:'both',
    }}))
    expect(hint('Райффайзен Банк')).toBe('Райффайзенбанк')
    expect(hint('Gazprombank')).toBe('Газпромбанк')
    expect(hint('МегаФон')).toBe('МегаФон')
    for (const brand of ['Coca-Cola','Telegram','YouTube','Figma','Сетка'])expect(hint(brand)).toBeFalsy()
  })
  const base=card('111',{name:'Тест Т-Банк Продуктовый middle',telegramContact:true,source:'Telegram Web'})
  const saved={...base,statusFinding:{v:1 as const,doc:'111',title:'Team',company:'T-Bank',basis:'icon' as const}}
  const badge=(c:Contact)=>companyBadge(analyzeContact(c))
  it('uses the owner’s address-book label as a hint without exporting a job claim',()=>{
    expect(labelCompany({...base,telegramContact:undefined})).toBe('')
    expect(labelCompany({...base,telegramContact:false})).toBe('')
    expect(labelCompany(base)).toBe('Т-Банк')
    expect(analyzeContact(base)).toMatchObject({badgeSource:'saved',company:'',suggestion:'Т-Банк'})
    expect(analyzeContact(saved)).toMatchObject({badgeSource:'combined',company:'',confidence:'medium',review:true})
    expect(badge({...saved,telegramContact:false})).toBe('Т-Банк')
    expect(badge({...saved,manual:['company'],company:''})).toBe('')
    expect(badge({...saved,manual:['company'],company:'Сбер'})).toBe('Сбер')
    expect(labelCompany({...base,name:'Тест экс Т-Банк'})).toBe('')
    expect(labelCompany({...base,name:'Тест в Сбере и Т-Банк'})).toBe('')
    expect(labelCompany({...base,name:'Тест для Т-Банка'})).toBe('')
    expect(labelCompany({...base,name:'Тест Т'})).toBe('')
    expect(labelCompany({...base,name:'Тест @tbank'})).toBe('')
    expect(labelCompany({...base,name:'Тест дизайнер'})).toBe('')
    expect(badge({...saved,statusFinding:{...saved.statusFinding,company:'Сбер'}})).toBe('')
    expect(badge({...saved,proof:{relation:2}})).toBe('')
    expect(badge({...saved,proof:{relation:6}})).toBe('')
  })
  it('does not submit raw address-book text, pack title, ID or image in a person batch',()=>{
    const batch=makeBatch([{...saved,name:'Пример Т-Банк',telegram:'@unseen',tgId:'1111111',extendedEvidence:true}],true)
    const json=JSON.stringify(batch)
    expect(json).not.toMatch(/Пример|Team|unseen|1111111|base64/)
    expect(batch.companies).toEqual(['Т-Банк'])
    const snapshot=portable({...saved,extendedEvidence:true})
    for (const key of ['statusDocId','statusIcon','statusPackTitle','statusFinding','telegramContact','extendedEvidence'])
      expect(snapshot).not.toHaveProperty(key)
  })
})
