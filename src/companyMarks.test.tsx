import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CompanyLogo, CompanyLogos } from './CompanyLogo'
import { canonicalCompany, companyBrand } from './companies'
import { localMarks } from './companyMarks'

describe('offline vector logos',()=>{
  it('uses the same local paths for an alias, a filter and the header',()=>{
    for (const name of ['T–Bank','Сбербанке','VTB','Яндекс Алисе','Яндекс Еде B2B','Яндекс Такси',
      'Рокетбанке','Альфа Инвестициях','РСХБ','Raiffeisen','МТС','Ozon Bank ATM','Vkusvill','GPN',
      'Kokoc Group','LB Group','Aide','Brand Analytics','Sputnik8','Wildberries','JAMI LUP','Tabby',
      'Cloud.ru','Газпромбанк','Beeline','МегаФон','Т-Ж','Золотая Корона','Битрикс24','Ipoteka Bank',
      'Дзен','Золотое Яблоко','Дом.РФ','Ситилинк','Контур','Сетка','Ренессанс Страхование',
      'X5 Tech','Tele2','ПСБ','Ростелеком','СОГАЗ','СберЗдоровье','ВБ Банк','Mercuryo','Purrweb',
      'Selectel','Timeweb Cloud','MWS','Ucell','aaa.design','Webest','YCLIENTS','Keys.so','KVADRA','Краснодаргоргаз',
      'Navio','HeadHunter','Авито','VK','Хабр','Amazon','Blue Ant','Магнит','Microsoft']) {
      const header=renderToStaticMarkup(<CompanyLogo company={name}/>)
      const chip=renderToStaticMarkup(<CompanyLogo company={canonicalCompany(name)} decorative/>)
      const slug=companyBrand(name).slug
      expect(header,name).toContain('data-brand="'+slug+'"')
      expect(header,name).toContain('<svg')
      expect(header,name).not.toMatch(/<img|<text|https?:|href=|data-brand="initial"/)
      expect(chip.slice(chip.indexOf('<svg')),name).toBe(header.slice(header.indexOf('<svg')))
    }
    expect(localMarks.size).toBeGreaterThan(15)
  })
  it('preserves locally chosen logos and does not infer a bank from one letter',()=>{
    const custom=renderToStaticMarkup(<CompanyLogos.Provider value={{'logo:тинькофф':'data:image/png;base64,QQ=='}}>
      <CompanyLogo company="Т-Банк"/>
    </CompanyLogos.Provider>)
    expect(custom).toContain('data-brand="custom"')
    expect(companyBrand('Т').mark).toBeUndefined()
    expect(companyBrand('Т-Банк клиент').mark).toBeUndefined()
  })
})
