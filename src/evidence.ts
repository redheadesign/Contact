import { canonicalCompany, companyBrand, companyKey, companySearchTerms, knownCompanies } from './companies'
import { normalize, title, workContext, workingTitle } from './text'
import { checkAudience, claimedWorkplace, continuedEmployment, profileNote, responsibility, workplaceDetail } from './workplaceDetails'
import type { Batch, Fragment, Row } from './batchTypes'
import type { Contact } from './model'
import { currentFinding } from './statusSheets'

export type Confidence = 'manual' | 'high' | 'medium' | 'low' | 'conflict' | 'unknown'
export type Insight = {
  company: string
  role: string
  confidence: Confidence
  reason: string
  suggestion: string
  badgeSource?: 'bio' | 'status' | 'pack' | 'saved' | 'combined' | 'packModel'
  roleSuggestion?: string
  review: boolean
}
// A badge can help find someone without making a tentative workplace a
// fact in JSON, the battery, a recommendation or a future model request.
export function companyBadge(row: Insight) {
  return row.company || (row.confidence === 'medium' ? row.suggestion : '')
}
type Finding = { value: string; grounds: Fragment[] }
export type Proof = {
  relation: number
  company?: Finding
  role?: Finding
  review?: string
  // A negative judgment is valid only for this exact set of sanitized inputs.
  basis?: Fragment[]
}

const past = /(?:^|[^\p{L}])(?:ex|former(?:ly)?|previously|left|quit|worked|used to|no longer|before (?:this|that) i was|до этого|бывш\p{L}*|экс|уш[её]л\p{L}*|ушл[аи]|увол\p{L}*|покинул[аи]?|был[аи]?|работал[аи]?|раньше|ранее|уход\p{L}*|не работаю|больше не|уже не|прошл\p{L}*)(?!\p{L})/iu
function former(text: string) {
  const until = text.match(/(?:до\s+|until\s+|(?:19|20)\d\d\s*[-–—]\s*)((?:19|20)\d\d)(?!\d)/iu)
  return past.test(text) || !!until && Number(until[1]) <= new Date().getFullYear()
}
const thirdParty = /(?:^|[^\p{L}])(?:looking|hiring|job|vacanc\p{L}*|internships?|interview\p{L}*|customer|client|contract(?:or)?|freelanc\p{L}*|consultant|agency|partner|repost|forwarded|ищу|ищем|нужен|нужна|требуется|ваканси\p{L}*|нанима\p{L}*|найм\p{L}*|клиент\p{L}*|подряд\p{L}*|внештатн\p{L}*|самозанят\p{L}*|договор\p{L}*|контракт\p{L}*|аутстафф\p{L}*|аутсорс\p{L}*|агентств\p{L}*|консульт\p{L}*|партн[её]р\p{L}*|для|репост|переслан\p{L}*|реклам\p{L}*|фриланс\p{L}*|собеседовани\p{L}*|проект с|совместно с|мечтаю|хочу|не|not|never)(?!\p{L})/iu
const ambiguous = /^(?:альф[аеыу]|alpha|alfa|москв[аые]|спб|санкт-петербург\p{L}*|росси[ия]|казан[ьи]|moscow|london|remote|IT|ИТ|fintech|банке|финтехе|команде|компании|офисе)$/iu
const employerSlugs = new Set(['alfa','tbank','sber','yandex','ozon','wb','avito','mts','kaspersky','vk','headhunter','google','microsoft','jetbrains','revolut','amazon'])
for (const slug of ['vtb','raiffeisen','rocketbank','magnit','gpn','tabby','blueant','brandanalytics',
  'vkusvill','navio','jamilup','sputnik8','alice','habr','maildotru','kokoc','rshb',
  'cloudru','gpb','beeline','megafon','koronapay','ipoteka','goldapple','domrf','citilink','kontur',
  'renins','huawei','x5tech','t2','psb','rt','sogaz','mercuryo','purrweb','selectel','timewebcloud',
  'mws','ucell','aaadesign','webest','yclients','keysso','kvadra','krasgorgaz']) employerSlugs.add(slug)
const tool = /^(?:figma|фигм[ае]|telegram|телеграмм?е?|notion|jira|slack|photoshop|illustrator|miro|excel|powerpoint|blender)$/iu

function employer(input: string, context: 'label' | 'in' | 'claim') {
  const name = input.trim().replace(/\.$/, '')
  if ([...name].length < 2 || name.length > 90 || ambiguous.test(name) || past.test(name) || thirdParty.test(name) ||
      context === 'in' && tool.test(name)) return ''
  const brand = companyBrand(name)
  if (context === 'label') return (brand.mark || brand.icon) && employerSlugs.has(brand.slug) ? canonicalCompany(name) : ''
  if (brand.mark || brand.icon) return canonicalCompany(name)
  return /^[«“"]?\p{Lu}[\p{L}\d&’'+-]*(?:\s+\p{Lu}[\p{L}\d&’'+-]*){0,3}[»”"]?$/u.test(name)
    ? canonicalCompany(name) : ''
}

// Pack titles are user-authored. Only a single complete catalog name
// plus neutral pack descriptors can suggest a badge. No substring matches.
function packCompany(title?:string) {
  if (!title || title.length > 192 || /[❌🚫]|https?:/iu.test(title)) return ''
  // Attribution is not a workplace. Match only the text before an
  // explicit author suffix and keep the original title for the owner.
  const credit = title.match(/\s+(?:by\s+|от\s+|[•·|—–-]\s*)@([a-z][a-z0-9_]{2,31})$/iu)
  const subject = credit ? title.slice(0,credit.index) : title
  if (subject.includes('@')) return ''
  const words = companyKey(subject).replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(' ')
  const neutral = /^(?:emojis?|stickers?|statuses|status|team|design|official|pack|эмодз[иы]|эмоджи|стикер(?:ы|пак)?|статус(?:ы)?|команд[аы]|дизайн|набор|пак|официальный|\d{1,4})$/iu
  const key = words.filter(w=>!neutral.test(w)).join(' ')
  const name = knownCompanies.get(key)
  if (!name) return ''
  const other = credit && knownCompanies.get(companyKey(credit[1].replace(/_/g,' ')))
  return other && other !== name ? '' : employer(name, 'label')
}

function unique(values: string[]) {
  return Array.from(new Map(values.filter(Boolean).map(s => [normalize(s), s])).values())
}

// Saved ≠ renamed. A match from an address-book label is useful for
// discovery, but is never a workplace fact or a role declaration.
export function labelCompany(c:Contact) {
  if ((!c.telegramContact && !c.manual.includes('name')) || !c.name || c.name.length > 200 ||
      thirdParty.test(c.name) || past.test(c.name) || veto(c.name) || /[@#]|https?:/iu.test(c.name)) return ''
  const found:string[]=[]
  safeText(c.name,found,[])
  const brands = unique(found.filter(n=>!!employer(n,'label') && !tool.test(n)))
  return brands.length===1 ? brands[0] : ''
}

export function statusCompany(c:Contact) {
  if (c.statusGift) return ''
  const result=currentFinding(c)
  // Only public organizations in our local catalog can be attached. A
  // model string is never itself an employer, asset path, URL or SVG.
  return result?.company ? employer(result.company,'label') : ''
}

const clauses = /[\n;|!?•·,]+|\.\s+/
// Decorative profession icons are common in profile headlines. Stay
// conservative: never discard general emoji (e.g. ❌, 🚫 or 🤖), words,
// qualifiers, punctuation inside the claim, or the end of a long bio.
const icon = /(?:💼|🎨|💻|🖌|📐|[👩👨🧑][🏻-🏿]?\u200d[💻🎨])\ufe0f?/u.source
const professionIcon = new RegExp('^(?:' + icon + '\\s*){1,2}|(?:\\s*' + icon + '){1,2}$', 'gu')
// A trailing attribution or an explicitly finished project can change what
// looked like a declaration of employment. Do not recover it from a shorter
// role + brand prefix or from a model vote for the same fragment.
const attributed = /(?:^|[\n,;|•·.!?–—])\s*(?:это (?:про )?(?:(?:мой|моя|мою|моего) )?(?:друг(?:а)?|подруг[ау]|коллег[ау]|мужа?|жен[ау]|брат[а]?|сестр[ау]|ментор[а]?)|(?:that(?:['’]s| is)|this is) my (?:friend|colleague|mentor|partner))(?!\p{L})/iu
const finishedProject = /(?:^|[\n,;|•·.!?–—])\s*(?:проект (?:уже )?(?:заверш[её]н|завершился|закончился|закончен|закрыт)|(?:the )?project (?:has |is )?(?:ended|finished|completed|over))(?=$|[\s,;|•·.!?])/iu
const veto = (text: string) => /[❌🚫]/u.test(text) || attributed.test(text) || finishedProject.test(text)
const move = /(?:^|[;.!?|\n]\s*)(?:я )?(?:переш[её]л|перешла|перехожу)\s+(?:из [^,;.\n]+? )?в (.+)$/iu
const now = /(?:^|[,;.!?|\n]\s*)(?:а )?(я )?(?:теперь|сейчас|ныне|now|currently)\s+/iu
const projectUpdate = /^(?:я )?(?:leading|building|working on|работаю над|развива(?:ю|ем)|занимаюсь|занимаемся|переводим|созда[её]м|делаем|разрабатываем|здесь|отвечаю за|проектирую|веду|пишу|руковожу) /iu
const oldJob = /^(?:ex|экс|former(?:ly)?|previously|before (?:this|that) i was|до этого|ранее|раньше|работал[аи]?|(?:i )?worked)[-‑–—\s]/iu

// Only drop a separate historical clause if it names a different employer.
// A date range, anonymous departure or denial still invalidates the claim.
function separateHistory(text: string) {
  const parts = text.split(clauses).map(s => s.trim())
  const old = parts.filter(s => oldJob.test(s))
  if (!old.length) return text
  const active = parts.filter(s => !oldJob.test(s)).join(' | ')
  const currentNames: string[] = []
  safeText(active, currentNames, [])
  if (!currentNames.length) return text
  for (const previous of old) {
    const names: string[] = []
    safeText(previous, names, [])
    // A previous activity without an employer ("used to make games") does
    // not contradict the separate present-tense job. Never ignore an exit.
    const activity = previous.match(/^(?:раньше|ранее|до этого) (?:я )?(?:занимал(?:ся|ась)|делал[аи]?|разрабатывал[аи]?) ([\p{L} -]{1,60})\.?$/iu)
    if (!names.length && activity && !past.test(activity[1]) && !thirdParty.test(activity[1])) continue
    if (!names.length || names.some(name => currentNames.includes(name))) return text
  }
  return active
}

function current(input: string) {
  // A later departure invalidates the entire earlier job, including its title.
  let text = input.trim().replace(/[^\S\n]+/g, ' ')
    // A personal job description is distinct from a request for a job.
    .replace(/^my (?:day )?job is (?=(?:building|designing|leading|developing) )/iu, 'I am ')
    // Let separateHistory check that the former employer is actually different.
    .replace(/\s+\(((?:ex|экс|formerly)[-‑–—\s][^()\n]{1,90})\)\.?$/iu, ' | $1')
  const moved = text.match(move)
  if (moved) text = 'теперь в ' + moved[1]
  const tenure = text.match(/^после [\p{L}\d -]{1,24} (?:лет|года|месяцев) в (.{1,70}?) (?:я )?переш(?:ла|[её]л) в (.+)$/iu)
  if (tenure && employer(tenure[1], 'label')) text = 'теперь в ' + tenure[2]
  const parts = text.split(now)
  if (parts.length > 1) {
    const latest = parts.at(-1)!
    // Keep an earlier job alongside an update about an ongoing project.
    // If the update names an employer, the more recent clause takes priority.
    if (projectUpdate.test(latest)) {
      const names: string[] = []
      safeText(latest, names, [])
      if (!names.length) return past.test(text) && clauses.test(text) ? separateHistory(text) : text
    }
    // Don't detach a job from a third-person subject before a comma.
    const subject = parts.at(-3) ?? ''
    if (!parts.at(-2) && !/^(?:я |i |работаю )/iu.test(parts.at(-1)!) &&
        /(?:^|\s)(?:друг|подруга|коллега|брат|сестра|сын|дочь|муж|жена|он|она|he|she|friend|colleague)$/iu.test(subject.trim())) return ''
    // Keep an explicit «я» in authored posts. The captured subject is the
    // penultimate split item, and may be absent.
    text = /^(?:я )?в /i.test(latest) ? 'теперь ' + latest.replace(/^я /i, '') : (parts.at(-2) || '') + latest
  }
  const separate = text.split(/[,;.]\s+(?=(?:я )?работаю в |i work at )/i)
  if (separate.length > 1 && past.test(separate[0])) return separate.at(-1)!
  return past.test(text) && clauses.test(text) ? separateHistory(text) : text
}

// A standalone contact line or a clearly separate recruiting note can follow
// a bio. Never shorten the quoted fragment or silence a denial or departure.
// A named client must not become the author's employer in the same statement.
function profileClauses(text: string, clients: Set<string>) {
  const parts = text.split(/[\n;|•·]+|[.!?]\s+/).map(s => s.trim()).filter(Boolean)
  if (parts.length < 2) return text
  return parts.filter((part, i) => {
    if (profileNote(part, i > 0)) return false
    // "I build a tool for developers" is about the audience, not a second
    // employment relationship. A named client or contractor still blocks it.
    if (i > 0 && /^(?:делаю|разрабатываю|пилю|строю|создаю) [\p{L} -]{1,50} для (?:[\p{L}-]+ )?(?:разработчиков|дизайнеров|инженеров|пользователей|аналитиков)\.?$/iu.test(part) &&
        !thirdParty.test(part.replace(/ для /iu,' '))) {
      const mentions: string[] = []
      safeText(part, mentions, [])
      if (!mentions.length) return false
    }
    const client = part.match(/^(?:клиент|client)\s*[:—–-]\s*(.+)$/iu)
    if (!client) return true
    const name = employer(client[1], 'label')
    if (!name) return true
    clients.add(name)
    return false
  }).join(' | ')
}

// Limit extra detail to a known employer and a bounded qualifier. Don't turn
// arbitrary text after a brand into proof of employment or infer a job title
// from an area of responsibility.
function workplace(input: string, context: 'label' | 'in' | 'claim') {
  // A decorative suffix follows the employer, not the job title. Only
  // strip it for a known brand and never ignore words or a denial.
  const plain = input.replace(/(?:\s*(?:💚|💛|❤️|🚀|✨|⭐|⚡|🔥|\uFFFC|…))+$/gu, '').trim()
  if (plain !== input && employer(plain, 'label')) return employer(plain, 'label')
  const base = workplaceDetail(input)
  if (!base) return employer(input, context)
  const key = companyKey(base).replace(/[‑–]/g, '-')
  return knownCompanies.has(key) ? employer(base, context) : ''
}

// A headline may add a specialty, team, link or icon after a known
// employer. A prefix is useful for filtering but is not an exportable fact.
function headlineBrand(input: string) {
  let active = current(input)
  const history: string[] = []
  if (former(active)) {
    // A separate "ex-…" clause need not name a company in our dictionary.
    // Keep this fallback display-only, and never ignore an exit or a denial.
    active = active.replace(/(^|[\s,;|•·])(ex|экс)\.\s+/giu,'$1$2 ').split(clauses).filter(raw => {
      const part = raw.trim()
      if (!/^(?:ex|экс|former(?:ly)?|previously|ранее|раньше)(?!\p{L}).*\p{L}/iu.test(part)) return true
      history.push(part)
      return false
    }).join(' | ')
  }
  if (!active || former(active) || veto(active) || thirdParty.test(checkAudience(active)) ||
      /(?:^|[^\p{L}])(?:гость|стажировк\p{L}*|уч[её]ба|курс\p{L}*|друг|подруга|коллега|он|она|she|he|wife|husband|volunteer|мечтаю|если)(?!\p{L})/iu.test(active)) return ''
  const names: string[] = []
  for (const part of active.split(clauses)) {
    const line = part.trim().replace(/^[^\p{L}\p{N}]+/u,'').replace(/^(?:я|i am)\s+(?:[—-]\s*)?/iu,'')
    const pair = line.match(/^(.{1,62}?)(?:\s+(?:в|at)\s+|\s*@\s*)(.+)$/iu)
    if (!pair || !title.test(pair[1]) && !/^(?:работаю|i work|working)$/iu.test(pair[1])) continue
    const words = pair[2].match(/^[\p{L}\d‑–-]+(?: [\p{L}\d‑–-]+){0,2}/u)?.[0].split(' ') || []
    for (let n = words.length; n; n--) {
      const start = words.slice(0,n).join(' ')
      const brand = employer(start, 'label')
      if (!brand || /^[\p{L}\d_.@-]/u.test(pair[2].slice(start.length))) continue
      names.push(brand)
      break
    }
  }
  const choices = unique(names)
  if (choices.length !== 1) return ''
  for (const previous of history) {
    const names: string[] = []
    safeText(previous, names, [])
    if (names.includes(choices[0]) || normalize(previous).includes(normalize(choices[0]))) return ''
  }
  return choices[0]
}

function declarations(active: string, message = false) {
  const companies: string[] = [], roles: string[] = []
  if (former(active) || veto(active)) return {companies, roles}
  const clients = new Set<string>()
  if (thirdParty.test(checkAudience(active))) {
    if (message) return {companies, roles}
    active = profileClauses(active, clients)
    if (thirdParty.test(checkAudience(active))) return {companies, roles}
  }
  const parts = active.replace(/\([^()\n]{1,80}\)/gu, note => note.replace(/,\s*/g,' ')).split(clauses)
  for (const raw of parts) {
    const phrase = continuedEmployment(raw.trim().replace(professionIcon, '').replace(/^привет[!. ,]+/i, '').replace(/\.$/, '')
      .replace(/^i (?:currently|now|still) (?=work at )/i, 'I '))
    const self = /^(?:я|i(?: am|['’]m)(?: an?)?)\s*[—,:-]?\s+/i
    if (message && !self.test(phrase) && !/^(?:работаю|i work at|теперь в) /i.test(phrase)) continue
    const line = phrase.replace(self, '')
    const payroll = line.match(/^(?:работаю |теперь )?в штате (.{1,90})$/iu)
    if (payroll) {
      companies.push(employer(payroll[1], 'label'))
      continue
    }
    const team = responsibility(line) ||
      (self.test(phrase) && line.match(/^(?:building|designing|leading|developing) [\p{L} -]{2,45} at (.{1,90})$/iu)?.[1])
    if (team) {
      companies.push(employer(team, 'label'))
      continue
    }
    const statement = line.match(/^(?:работаю (?:в (?:(?:компании|команде) )?|на )|теперь в |(?:i )?work(?:ing)? (?:at|for) |employed by |(?:компания|employer|company)\s*[:=]\s*)(.+)$/i)
    if (statement) {
      let organization = statement[1]
      const position = organization.match(/^(.{1,90}?) as (?:an? )?([\p{L} /-]{2,60}?)(?: on [\p{L} -]{1,50} team)?$/iu)
      if (position && title.test(position[2]) && /^(?:(?:i )?work(?:ing)? (?:at|for)|employed by) /i.test(line)) {
        organization = position[1]
        roles.push(position[2])
      }
      if (/^работаю /i.test(line)) {
        const words = organization.split(' ')
        for (const size of [2, 1]) {
          if (words.length <= size) continue
          const role = workingTitle(words.slice(-size).join(' '))
          if (!role) continue
          roles.push(role)
          organization = words.slice(0, -size).join(' ')
          break
        }
      }
      const bareIn = /^(?:работаю|теперь) в (?!компании |команде )/i.test(line)
      companies.push(workplace(organization, bareIn ? 'in' : 'claim'))
      continue
    }
    const pair = line.replace(/^теперь |^работаю /i, '')
      .match(/^(.{1,70}?)(\s+(?:в компании|в штате|в|из|at|from|—)\s+|\s*@\s*)(.{1,90})$/i)
    const rawRole = pair ? pair[1] : line.replace(/^(?:теперь|работаю) /i, '').replace(/\s*\([^()]+\)$/, '')
    const role = /^работаю /i.test(line) ? workingTitle(rawRole) || rawRole : rawRole
    if (!title.test(role)) continue
    roles.push(role)
    if (pair) {
      const link = normalize(pair[2])
      companies.push(workplace(pair[3], link === 'из' || link === 'from' ? 'label' : link === 'в' ? 'in' : 'claim'))
    }
  }
  if (companies.some(name => clients.has(name))) return {companies: [], roles: []}
  return {companies: unique(companies), roles: unique(roles)}
}
export function identify(text: string, fromMessage = false) {
  const {companies, roles} = declarations(current(text), fromMessage)
  return {company: companies.length === 1 ? companies[0] : '', role: roles.length === 1 ? roles[0] : ''}
}

// A work cue can occur before a focus change ("now speaking at …") or
// inside a longer job title. Only surface these as review candidates. The
// underlying fragments and the list of people eligible for Codex stay intact.
function freeformEmployment(text: string) {
  if (former(text) || veto(text) || thirdParty.test(checkAudience(text))) return false
  if (/(?:^|[^\p{L}])(?:друг|подруга|коллега|он|она|he|she|friend|colleague|муж|жена|брат|сестра)(?!\p{L})/iu.test(text)) return false
  const plain = text.replace(/(?:\S+@\S+\.\S+|(?:https?:\/\/|www\.|t\.me\/)\S+)/giu, ' ')
  const cue = plain.match(/(?:^|[^\p{L}])(?:работаю (?:в|на) |i work (?:at|for) |(?:дизайнер|разработчик|аналитик|designer|manager|engineer)(?:\s+(?:at|в)\s+|\s*@\s*))([^\n|•·,;.!?]+)/iu)
  const target = cue?.[1].trim()
  return !!target && /\p{L}/u.test(target) && !ambiguous.test(target) && !tool.test(target)
}

// A job statement with an unrecognised ending can survive the local pass
// without a dictionary entry. Flag it for review, never invent a company.
export function employmentCue(text: string): 'absent' | 'past' | 'other' | 'context' | 'review' {
  if (!text || text.length > 4096) return 'absent'
  let active = current(text)
  if (former(active)) return 'past'
  if (attributed.test(active) || /[❌🚫]/u.test(active)) return 'other'
  if (thirdParty.test(checkAudience(active))) {
    // Drop only the same standalone contact/networking notes allowed for
    // direct claims. Do not ignore a client relationship to recover a hint.
    const clients = new Set<string>()
    active = profileClauses(active, clients)
    if (clients.size || thirdParty.test(checkAudience(active))) return 'other'
  }
  let contextual = false
  for (const part of active.split(clauses)) {
    const line = part.trim().replace(professionIcon, '').replace(/^(?:я|i am)\s+(?:[—-]\s*)?/iu,'')
    // Extra context, emojis and unfamiliar title modifiers should not make
    // a first-person statement disappear. This path can only request review.
    const explicit = line.match(/(?:^|[^\p{L}@./])(?:работаю (?:в|на)|i work (?:at|for))\s+(.+)$/iu)
    const pair = line.match(/^(.{1,70}?)(?:\s+(?:в|at)\s+|\s+@\s+)(.+)$/iu)
    const profession = pair && (title.test(pair[1]) ||
      /(?:^|[^\p{L}])(?:дизайнер|разработчик|аналитик|designer|manager|engineer)$/iu.test(pair[1]))
    const target = (explicit?.[1] || (pair && profession && pair[2]) || '').trim().replace(/\.$/, '')
    if (!target) continue
    if (ambiguous.test(target) || tool.test(target) || /^[@#]|^(?:себя|фрилансе|удал[её]нке|дому|найме|свободное время|выходных)$/iu.test(target)) {
      contextual = true
      continue
    }
    if (!/^(?:в |у )?(?:мо[йя]|друг|подруга|коллега|он|она|he|she|friend|colleague)\s/iu.test(line)) return 'review'
  }
  if (contextual) return 'context'
  return freeformEmployment(text) ? 'review' : 'absent'
}

type Signal = {
  // Kept out of the Fragment that is sent to Codex.
  target?: string
  modelClaim?: string
  fragment: Fragment
  companies: string[]
  roles: string[]
  direct: ReturnType<typeof declarations>
  team: boolean
  work: boolean
  ended: boolean
  blocked: boolean
  label: boolean
}
const team = /(?:^|[^\p{L}])(?:мы в|у нас в|наш[аиу]? команд\p{L}*|мо[яйе] команд\p{L}*|я в команде|в нашей команде|своей командой|мы с командой|наши коллеги|мои коллеги|our team|my team|we at|i am on the team)(?!\p{L})/iu
const work = /(?:^|[^\p{L}])(?:работаем|делаю|делаем|разрабатыва\p{L}*|запустил[аи]?|выпустил[аи]?|развива\p{L}*|отвечаю|проектиру\p{L}*|дизайн\p{L}*|внедрил[аи]?|руковожу|созда[её]м|создаю|my work|we launched|our product|we built)(?!\p{L})/iu

function safeText(input: string, companies: string[], roles: string[]) {
  // Don't clip out a trailing denial or a change of employer.
  if (!input.trim() || input.length > 4096) return ''
  const tokens = input.replace(/(?:\S+@\S+|@\S+|(?:https?:\/\/|www\.|t\.me\/)\S+|\S+\.\p{L}{2,}\S*)/giu, ' … ')
    .replace(/(?<!\p{L})(ex|экс)[-‑–]/giu, '$1 ')
    .replace(/[\d_]+/g, n => /^20[012]\d$/.test(n) ? n : ' … ').replace(/[\r\n]/g, ' | ')
    .match(/[\p{L}][\p{L}\-‑–/]*|20[012]\d|[.,!?:;|…()❌🚫]/gu) ?? []
  const out: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    let found = ''
    for (let n = Math.min(4, tokens.length - i); n > 0; n--) {
      const phrase = tokens.slice(i, i + n).join(' ')
      const role = title.test(phrase) ? phrase : n <= 2 && workingTitle(phrase)
      if (role) {
        roles.push(role)
        found = phrase
      } else if (n <= 3) {
        found = knownCompanies.get(phrase.toLowerCase().replace(/[‑–]/g, '-')) || ''
        if (found) companies.push(found)
      }
      if (found) {
        i += n - 1
        break
      }
    }
    const token = tokens[i]
    out.push(found || (workContext.test(token) || /^[.,!?:;|()❌🚫]$/u.test(token) ? token : '…'))
  }
  return out.join(' ').replace(/…(?: …)+/g, '…').replace(/ +([.,!?:;])/g, '$1')
    .replace(/^[….,!?:;| ]+|[….,!?:;| ]+$/g, '')
}

function recent(date: string) {
  if (!/^\d{4}-\d\d-\d\d(?:T.+)?$/.test(date)) return false
  const age = Date.now() - Date.parse(date)
  return age >= 0 && age < 180 * 86400000
}

export function recentOriginalPost(post: NonNullable<Contact['channelPosts']>[number]) {
  return post.authored === true && !post.forwarded && recent(post.date)
}

export function introduction(text: string) {
  if (past.test(text) && /(?:^|[\s,])(?:я|уш[её]л|ушла|переш[её]л|перешла|не работаю)\s+/iu.test(text)) {
    const safe = safeText(text, [], [])
    if (safe && safe.length <= 240) return safe
  }
  const {company, role} = identify(text, true)
  if (role || company) return ['Я', role || 'работаю', company && 'в', company].filter(Boolean).join(' ')
  if (!team.test(text) && !work.test(text) || thirdParty.test(text) || past.test(text)) return
  const companies: string[] = []
  const safe = safeText(text, companies, [])
  if ((companies.length || team.test(safe) && work.test(safe)) && safe.length <= 240) return safe
}

// Recheck dates and authorship on every read. Only reuse the costly text
// analysis if the ordered eligible evidence on this exact card is unchanged.
const texts = new WeakMap<Contact, {input: (string | undefined)[]; signals: Signal[]}>()
function signals(c: Contact) {
  const channelVisible = c.channelState !== 'unknown' && c.channelState !== 'none'
  const posts: NonNullable<Contact['channelPosts']> = channelVisible
    ? (c.channelPosts ?? []).filter(recentOriginalPost) : []
  if (c.intro && c.introDate && recent(c.introDate)) posts.push({text: c.intro, date: c.introDate, target: 'intro'})
  const input = [c.bio, c.intro, c.introDate, c.channelBio, c.channelTitle, c.channel, c.channelState, c.name]
  if (c.extendedEvidence) {
    input.push('extended',String(c.telegramContact),statusCompany(c),c.statusBrand)
    if (channelVisible) for (const p of c.channelPosts ?? [])
      if (!p.authored && !p.forwarded && recent(p.date)) input.push(p.text,p.date,p.target)
  }
  for (const p of posts) input.push(p.text, p.date, p.target)
  const cached = texts.get(c)
  if (cached && input.length === cached.input.length &&
      input.every((value, i) => value === cached.input[i])) return cached.signals
  const list: Signal[] = []
  const seen = new Map<string, number>()
  function add(source: string, raw?: string, date?: string, label = false, target?: string) {
    if (!raw?.trim() || list.length >= 8) return
    const companies: string[] = [], roles: string[] = []
    const masked = safeText(raw, companies, roles)
    const text = masked && label && source === 'channel' ? 'Название канала: ' + masked : masked
    const active = current(raw)
    const ended = former(active), blocked = veto(active) || thirdParty.test(checkAudience(active))
    if (!text || text.length > 240 ||
        !companies.length && !roles.length && !ended && !team.test(active) && !work.test(active)) return
    const key = normalize(masked.replace(/[^\p{L}❌🚫]+/gu, ' '))
    // A channel title can repeat a real author statement. Prefer the actual
    // evidence but keep one citation so copies cannot corroborate each other.
    const previous = seen.get(key)
    if (previous !== undefined && (!list[previous].label || label)) return
    const index = previous ?? list.length
    seen.set(key, index)
    const fragment: Fragment = { id: index + 1, source, text, ...(date ? { date } : {}) }
    const direct = label ? {companies: [], roles: []} : declarations(active, source !== 'bio')
    const names = unique(companies)
    let modelClaim: string | undefined
    if (!label && !blocked && !ended && names.length && !direct.companies.length && (source !== 'intro' || date)) {
      const claim = employer(claimedWorkplace(active, source === 'bio'), 'label')
      if (claim && names.includes(claim)) {
        // Keep the full masked text on the wire, but an explicitly separated
        // former employer must never receive credit for the current claim.
        const activeNames: string[] = []
        if (names.length > 1 && raw !== active) safeText(active, activeNames, [])
        if (names.length === 1 || activeNames.length && activeNames.every(n => n === claim)) modelClaim = claim
      }
    }
    list[index] = {fragment, target, companies: names, roles: unique(roles), direct, modelClaim,
      team: team.test(active), work: work.test(active), ended, blocked, label}
  }
  add('bio', c.bio)
  if (!c.introDate) add('intro', c.intro)
  if (channelVisible) add('channel', c.channelBio || c.channelTitle || (!c.channel.startsWith('@') && c.channel || undefined),
    undefined, !c.channelBio)
  posts.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const ids = new Set<string>()
  for (const p of posts) {
    if (p.target && ids.has(p.target)) continue
    if (p.target) ids.add(p.target)
    add(p.target === 'intro' ? 'intro' : 'post', p.text, p.date.slice(0, 10), false, p.target)
    // Older posts or introductions can only describe the previous job.
    if (past.test(p.text) || move.test(p.text) || /(?:^|[,;.!?|\n]\s*)(?:я )?теперь в /iu.test(p.text)) break
  }
  const name = c.name.match(/(?:[|·,;(]|\s+[—–/-]\s+|\s+(?:из|@)\s+)(.+)$/i)?.[1] ||
    c.name.match(/\s((?:альфа|alfa|[тt])[- ‑–]?(?:банк|bank)(?:\s.*|$))/i)?.[1]
  if (name && !thirdParty.test(c.name) && !past.test(c.name)) add('name', name, undefined, true)
  // Only for the owner's explicit second pass. Keep the original ranking and
  // citation positions. A channel preview with unverified authorship and a
  // public logo are hints, never declarations made by this person.
  if (c.extendedEvidence) {
    const label=labelCompany(c)
    if (label) add('name',label,undefined,true)
    // A display name without a separator can still contain professional
    // keywords. Only dictionary terms leave the device, never the name.
    if (!name && !label && !thirdParty.test(c.name) && !past.test(c.name)) {
      const brands:string[]=[], roles:string[]=[]
      safeText(c.name,brands,roles)
      if (brands.length || roles.length) add('name',[...brands,...roles].join(' '),undefined,true)
    }
    const status=statusCompany(c) || (!c.statusGift && c.statusBrand && employer(c.statusBrand,'label'))
    if (status) {
      add('hint',status,undefined,true)
      // Some public company names include a domain or a number. The
      // free-text mask correctly removes both. A catalog match is already
      // normalized and can be encoded directly as a weak hint.
      if (list.length<8 && !list.some(s=>s.companies.includes(status))) list.push({
        fragment:{id:list.length+1,source:'hint',text:status},
        companies:[status],roles:[],direct:{companies:[],roles:[]},
        team:false,work:false,ended:false,blocked:false,label:true,
      })
    }
    if (channelVisible) {
      if (c.channelTitle && c.channelBio) add('channel',c.channelTitle,undefined,true)
      for (const post of (c.channelPosts ?? []).slice(0,3)) {
        if (!post.forwarded && !post.authored && recent(post.date))
          add('hint',post.text,post.date.slice(0,10),true,post.target)
      }
    }
    if (!list.some(meaningful)) {
      // Only broad, pre-approved professional terms can supplement a sparse
      // profile. Do not forward arbitrary words, personal details or links.
      const recentPosts=channelVisible ? (c.channelPosts ?? []).slice(0,3)
        .filter(p=>!p.forwarded && recent(p.date)).map(p=>p.text) : []
      const topics=topicHints([c.bio,c.name, ...(channelVisible ? [c.channelTitle,c.channelBio] : []),...recentPosts])
      if (topics && list.length<8) list.push({
        fragment:{id:list.length+1,source:'hint',text:topics},
        companies:[],roles:[],direct:{companies:[],roles:[]},
        team:false,work:false,ended:false,blocked:false,label:true,
      })
    }
  }
  texts.set(c, {input, signals: list})
  return list
}

const topicPatterns: [string, RegExp][] = [
  ['продуктовый дизайн',/(?:продуктов(?:ый|ого|ом|ым) дизайн|product design)/iu],
  ['дизайн',/дизайн(?:ер(?:ск\p{L}*|[а-яё]{0,4})|[аеу]|ом|систем\p{L}*)?|design(?:ing|s|ers?)?|дизайню|дизайним|моушн|motion|креатив\p{L}*|анимаци\p{L}*|иллюстрац\p{L}*|типографик\p{L}*|лого(?:тип\p{L}*)?|вебдизайн|брендинг|графическ\p{L}*|проектир\p{L}*|шрифт\p{L}*|прототип\p{L}*|макет\p{L}*|фотограф\p{L}*|дизайн систем\p{L}*|figma|фигм[аеыу]|creative|редизайн\p{L}*|арт директ\p{L}*/iu],
  ['продукт',/продукт(?:а|ы|ов|ом|ов\p{L}*|ами)?|products?|продакт\p{L}*|стартап\p{L}*|startups?|фаундер\p{L}*|кофаундер\p{L}*|основател\p{L}*|founders?|cofounder|мобильн\p{L}* приложени\p{L}*|saas|сервис[аеыу]?|онлайн сервис\p{L}*/iu],
  ['интерфейсы',/интерфейс\p{L}*|ui|ux|uxui|uiux|юикс|interfaces?|юзабилити|usability|кастдев\p{L}*/iu],
  ['исследования',/исследовани\p{L}*|исследовател\p{L}*|research\p{L}*|респонден\p{L}*/iu],
  ['разработка',/разраб\p{L}*|development|developers?|frontend|backend|fullstack|б[еэ]кенд\p{L}*|фронтенд\p{L}*|программи\p{L}*|кодер\p{L}*|архитектор\p{L}*|architects?|тестиров\p{L}*|кодинг|devops|инженер\p{L}*|engineer\p{L}*|software|верстк\p{L}*|архитектур[аые] по/iu],
  ['аналитика',/аналитик\p{L}*|метрик\p{L}*|analytics|анализ данных|data (?:science|analysis)|machine learning|машинно\p{L}* обучени\p{L}*/iu],
  ['маркетинг',/маркетинг[аеу]?|marketing|диджитал|продюсер\p{L}*|digital|копирайт\p{L}*|редактор\p{L}*|seo|smm|реклам\p{L}*|бренд\p{L}*|коммуникаци\p{L}*|контент\p{L}*|продвижени\p{L}*|продаж\p{L}*/iu],
  ['финтех',/финтех[ае]?|fintech|банк(?:а|е|и|ов|овск\p{L}*)?|финанс\p{L}*|banking|bank/iu],
  ['искусственный интеллект',/ai|ии|llms?|gpt|искусственн\p{L}* интеллект\p{L}*|нейросет\p{L}*|нейронн\p{L}* сет\p{L}*/iu],
  ['найм',/найм[ае]?|нанима\p{L}*|hiring|recruitment|рекрут\p{L}*|ваканси\p{L}*|ищу работу|открыт[а]? к предложениям/iu],
  ['управление',/менедж\p{L}*|managers?|management|руковод\p{L}*|руковож\p{L}*|управлен\p{L}*|бизнес\p{L}*|entrepreneur\p{L}*|управляю|предпринимател\p{L}*/iu],
  ['портфолио',/портфолио|portfolio/iu],
  ['работа',/в работе|с командой|моя команда|в команде|в нашей команде|работаю|работаем|проекты|наши проекты|мои работы|запустили|студи[ияю]|консалтинг|фриланс\p{L}*|ментор\p{L}*|карьер\p{L}*/iu],
]
const topics = topicPatterns.map(([label, pattern]) =>
  [label, new RegExp('(?:^| )(?:' + pattern.source + ')(?= |$)', 'iu')] as const)
function topicHints(texts:(string|undefined)[]) {
  const words=texts.map(t=>(t??'').slice(0,4096)).join(' ')
    .replace(/\S*(?:@|:\/\/|t\.me\/|www\.)\S*/giu,' ').replace(/[^\p{L}]+/gu,' ')
  const hits:string[]=[]
  for (const [label,pattern] of topics) {
    if (pattern.test(words)) hits.push(label)
  }
  return hits.length ? 'Темы: '+hits.slice(0,10).join(', ') : ''
}
const meaningful = (s: Signal) => !!(s.companies.length || s.roles.length ||
  s.fragment.source==='hint' && s.fragment.text.startsWith('Темы: '))
export function hasCodexEvidence(contact: Contact) {
  return signals(contact).some(meaningful)
}

export function makeBatch(contacts: Contact[], citeCodes = false): Batch {
  const people: Batch['people'] = [], companies: string[] = [], roles: string[] = []
  contacts.forEach((c, i) => {
    const list = signals(c)
    if (!list.some(meaningful)) return
    people.push({id: i + 1, fragments: list.map(s => ({...s.fragment}))})
    for (const signal of list) {
      companies.push(...signal.companies)
      roles.push(...signal.roles)
    }
  })
  const batch: Batch = {people, companies: unique(companies), roles: unique(roles)}
  if (citeCodes && people.length && people.length <= 64) {
    // Rebuild after every split. Using a code from the parent batch may
    // silently refer to a different employer in a smaller dictionary.
    const codesFor = (labels: string[]) => {
      const byName = new Map(labels.map((label,i)=>[normalize(label),i+1]))
      return (values: string[]) => unique(values).map(v=>byName.get(normalize(v))!)
    }
    const companyCode = codesFor(batch.companies)
    const roleCode = codesFor(batch.roles)
    batch.codes = people.map(({id})=>signals(contacts[id-1]).map(s=>[
      companyCode(s.companies), roleCode(s.roles),
    ]))
  }
  return batch
}

const same = (a: string, b: string) => normalize(a) === normalize(b)
// Compare translations only when checking for contradictions. Keep the exact
// title and citation from each source in the model's dictionary and response.
const translatedRoles = new Map([
  ['product designer', 'продуктовый дизайнер'], ['designer', 'дизайнер'],
  ['ux/ui designer', 'ux/ui дизайнер'], ['ui/ux designer', 'ux/ui дизайнер'],
  ['ui/ux дизайнер', 'ux/ui дизайнер'], ['product manager', 'менеджер продукта'],
  ['продакт-менеджер', 'менеджер продукта'], ['analyst', 'аналитик'],
  ['product analyst', 'продуктовый аналитик'], ['recruiter', 'рекрутер'],
  ['developer', 'разработчик'], ['engineer', 'инженер'],
])
export function roleKey(role: string) {
  const key = normalize(role)
  return translatedRoles.get(key) || key
}
const has = (values: string[], value: string) => values.some(v => same(v, value))
const sameFragment = (a: Fragment, b: Fragment) =>
  a.text === b.text && a.source === b.source && a.date === b.date

// Only an original first-person statement qualifies. The same text copied to
// a channel, or two excerpts from a single post, are one piece of evidence.
function corroborates(parts: Signal[], value: string, field: 'companies' | 'roles') {
  if (!value || parts.length < 2) return false
  const sources = new Set<string>()
  const named = parts.filter(s => has(s[field], value))
  if (!named.length) return false
  const topics = (s: Signal) => normalize(s.fragment.text).match(/платеж\p{L}*|перевод\p{L}*|кредит\p{L}*|карт\p{L}*|интерфейс\p{L}*|payments/gu) || []
  for (const s of parts) {
    if (s.blocked || s.ended || s.label || !s.team && !s.work || s[field].some(v => !same(v, value))) return false
    if (s.fragment.source === 'intro' && !s.fragment.date) return false
    if (!s[field].length && (field === 'roles' || !s.work || !s.team ||
        !named.some(n => topics(n).some(t => has(topics(s), t))))) return false
    if (field === 'roles' && !/(?:^| )(?:я|i|моя роль|в роли|как)(?= |$)/iu.test(s.fragment.text)) return false
    sources.add(s.fragment.source + (s.fragment.date ?? ''))
  }
  return sources.size >= 2 && parts.some(s => s.team)
}
function supported(parts: Signal[], value: string, field: 'companies' | 'roles', relation: number) {
  if (field === 'companies' && relation === 1 && parts.some(s => s.modelClaim === value)) return true
  const direct = parts.some(s => has(s.direct[field], value))
  return field === 'companies' && relation === 7 ? corroborates(parts, value, field) :
    direct || (field === 'roles' && corroborates(parts, value, field))
}
function confirmedBy(c: Contact, s: Signal, name: string) {
  return has(s.direct.companies, name) || (s.modelClaim === name && c.proof?.relation === 1 &&
    c.proof.company?.value === name && c.proof.company.grounds.some(g => sameFragment(g,s.fragment)))
}
function live(list: Signal[], finding: Finding | undefined, field: 'companies' | 'roles', relation: number) {
  if (!finding?.grounds.length) return ''
  const parts = list.filter(s => finding.grounds.some(g => sameFragment(s.fragment, g)))
  return parts.length === finding.grounds.length && supported(parts, finding.value, field, relation)
    ? finding.value : ''
}

const sourceLabels: Record<string, string> = {
  bio: 'Описание профиля', intro: 'Представление', channel: 'Описание личного канала',
  hint: 'Косвенный признак',
  name: 'Профессиональная пометка в имени', post: 'Публикация автора',
}
const reviewLabels = [
  'Недостаточно данных для вывода.', 'Проверьте, где человек работает сейчас.',
  'Есть сведения о прежнем месте работы.', 'Возможна работа по договору или через агентство.',
  'Возможно, речь о подборе персонала.', 'Упоминание не подтверждает место работы.',
  'Сведения противоречат друг другу.', 'Независимых подтверждений недостаточно.',
]

export function analyzeContact(c: Contact): Insight {
  return evaluate(c, signals(c))
}

function evaluate(c: Contact, list: Signal[]): Insight {
  const basis = c.proof?.basis
  const proof = !basis || list.length === basis.length &&
    list.every((s, i) => sameFragment(s.fragment, basis[i])) ? c.proof : undefined
  const saved = c.source === 'Пример' || c.source === 'Вручную' && !c.tgId && !proof
  const companyManual = c.manual.includes('company') || saved && !!c.company.trim()
  const roleManual = c.manual.includes('role') || saved && !!c.role.trim()
  const manualValue = canonicalCompany(c.company)
  const bio = list.find(s => s.fragment.source === 'bio')
  const active = bio?.direct || declarations(current(c.bio))
  const companies = unique([...active.companies, ...list.flatMap(s => s.direct.companies),
    live(list, proof?.company, 'companies', proof?.relation ?? 0)])
  const roles = unique([...active.roles, ...list.flatMap(s => s.direct.roles),
    live(list, proof?.role, 'roles', proof?.relation ?? 0)])
  const hints = unique(list.filter(s => !s.blocked && !s.ended &&
    (s.fragment.source === 'name' || s.team && !s.direct.companies.length)).flatMap(s => s.companies))
  const ended = (bio?.ended ?? former(current(c.bio))) || list.some(s => s.fragment.source!=='hint' && s.ended &&
    (!s.companies.length || s.companies.some(v => has(companies, v))))
  const options = unique([...companies, ...hints])
  const conflict = options.length > 1 || !!companies.length && ended || proof?.relation === 6
  const titleConflict = roles.length > 1 && roles.some(v => roleKey(v) !== roleKey(roles[0]))
  const role = roleManual ? c.role.trim() : !titleConflict && (!ended || !!active.roles.length && !active.companies.length) &&
    (!proof?.basis || proof.role) ? roles[0] || '' : ''
  const nameRoles = list.find(s => s.fragment.source === 'name')?.roles
  const roleSuggestion = !role && !roleManual && !ended && !titleConflict
    ? (nameRoles?.length === 1 ? nameRoles[0] : proof?.review && roles[0]) || '' : ''
  const roleChanged = roleManual && role && roles.some(v => roleKey(v) !== roleKey(role))
  const answer = (confidence: Confidence, reason: string, company = '', suggestion = '', review = false): Insight => ({
    role, company, confidence, reason, suggestion,
    ...(roleSuggestion ? {roleSuggestion} : {}),
    review: review || !!roleSuggestion || !!roleChanged || !roleManual && titleConflict,
  })

  if (companyManual) {
    const changed = !!manualValue && companies.some(v => !same(v, manualValue))
    if (changed || !!manualValue && ended) return answer('manual',
      'Сохранена ручная правка. В профиле есть противоречащие сведения.', manualValue, '', true)
    if (manualValue) return answer('manual', 'Компания указана вручную.', manualValue)
    return answer('unknown', 'Поле компании очищено вручную.')
  }
  if (conflict) return answer('conflict', 'Сведения расходятся. Проверьте ' +
    (options.join(', ') || 'место работы') + '.', '', '', true)
  const stated = active.companies.length === 1 && employer(active.companies[0], 'label')
  // Old rejected answers retain the fragments but not the proposed ID.
  // Recover a positive vote only when there was exactly one possible match.
  const soleVote = proof?.relation === 1 && !!stated && bio?.companies.includes(stated) &&
    list.every(s => s.companies.every(name => name === stated))
  const company = !ended && (!proof?.basis || proof.company || soleVote) && companies[0] || ''
  const reason = roleManual && !list.some(s => s.companies.length) ? undefined :
    proof?.review === 'Прямое подтверждение не найдено.' ? reviewLabels[1] : proof?.review
  if (company) {
    const direct = list.find(s => confirmedBy(c, s, company))
    const based = direct && direct.fragment.source !== 'bio'
      ? sourceLabels[direct.fragment.source] + ' содержит прямое указание места работы.'
      : proof?.relation === 7 && !active.companies.length
        ? 'Связь с командой подтверждают независимые источники.'
        : 'Место работы указано в описании.'
    const unresolvedRole = !!reason && !roleManual && (!soleVote || !proof?.role && !!roles.length)
    return answer('high', based, company, '', unresolvedRole)
  }
  // A saved refusal by the owner or evidence of a past job, client,
  // recruiter or conflict takes precedence over any badge.
  if (!proof || [0,1,5,7].includes(proof.relation)) {
    const logo = !c.statusGift && c.statusBrand && employer(c.statusBrand, 'label')
    const pack = !c.statusGift && packCompany(c.statusPackTitle)
    const visual = statusCompany(c)
    const savedLabel = labelCompany(c)
    const candidates = unique([logo || '',pack || '',visual,savedLabel])
    const status = candidates.length === 1 ? candidates[0] : ''
    const direct = !ended && active.companies.length === 1 ? active.companies[0] : ''
    let badge = direct || (bio?.companies.length && !bio.blocked &&
      !list.some(s => s !== bio && s.ended) ? headlineBrand(c.bio) : '')
    if (badge && /^alice$/iu.test(badge) && /(?:яндекс|yandex)[\s.]+alice/iu.test(c.bio)) badge='Яндекс Алиса'
    // Older model answers sometimes recognized the current team but could
    // not map its full name to a catalog entry. An explicit opening claim
    // plus that vote can supply a badge when separate ex-roles follow it.
    if (!badge && proof?.relation === 1 && bio && !bio.blocked && !list.some(s=>s!==bio && s.ended)) {
      const [lead, ...rest] = c.bio.split(clauses).map(s=>s.trim()).filter(Boolean)
      const name = lead && headlineBrand(lead)
      if (name && bio.companies.includes(name) && rest.length && rest.every(s=>
        /^(?:экс|ex|ранее|раньше)(?!\p{L})/iu.test(s) && !normalize(s).includes(normalize(name)) &&
        !companySearchTerms(name).split(' ').filter(a=>a.length>3).some(a=>normalize(s).includes(a)))) badge=name
    }
    if (badge && !tool.test(badge) && !options.some(v => v !== badge))
      return {...answer('medium', 'Компания указана в профиле. Уточните место работы.', '', badge, true), badgeSource:'bio'}
    if (!ended && !bio?.blocked && (candidates.length > 1 || status && options.some(v=>v!==status)))
      return answer('conflict','В имени, профиле и статусе разные компании.', '', '', true)
    if (!ended && status && !bio?.blocked && !options.some(v => v !== status)) {
      if (savedLabel && (visual || logo || pack))
        return {...answer('medium','Компания совпадает в сохранённом имени и статусе.', '',status,true),badgeSource:'combined'}
      if (savedLabel)
        return {...answer('medium','Компания есть в сохранённом имени.', '',status,true),badgeSource:'saved'}
      if (visual && !pack && !logo)
        return {...answer('medium','Codex распознал компанию в статусе.', '',status,true),badgeSource:'packModel'}
      if (!logo) return {...answer('medium', 'Название набора указывает на компанию. Место работы не подтверждено.',
        '', status, true), badgeSource:'pack'}
      return {...answer('medium', 'В статусе Premium есть логотип. Место работы не подтверждено.', '', status, true), badgeSource:'status'}
    }
  }
  const token = c.telegram.match(/(?:^@?|_)(alfa_?bank|t_?bank|tinkoff|sberbank|sbertech|yandex|ozon|avito|wildberries|jetbrains)(?=_|$)/i)
  const handleHint = token && employer(token[1].replace('_', ' '), 'label')
  // A manually stored label may still warrant review when Telegram reports
  // no linked channel. Do not recover a stale channel bio or posts from it.
  const channelHint = c.channelState !== 'unknown' &&
    employer(c.channelState === 'none' ? c.channel : c.channelTitle || c.channel, 'label')
  const suggestion = !ended && (!proof || proof.relation === 5 || proof.relation === 7) &&
    (hints[0] || handleHint || channelHint) || ''
  const weak = list.some(s => !s.ended && !s.blocked && (s.roles.length && !roleManual && !role || s.team))
  // Relation 0 can confirm a role alone. It leaves the employer unknown.
  // Keep the unresolved profile cue visible without creating a brand or
  // overriding a manual correction, former job, client or hiring verdict.
  const roleOnly = proof?.relation === 0 && !!proof.role && !proof.company && !!role
  const uncertain = !ended && (!proof || roleOnly) && employmentCue(c.bio) === 'review'
  if (suggestion || weak || reason || uncertain) {
    const why = roleOnly && uncertain ? 'В описании указана работа. Уточните компанию.' :
      list.some(s => s.fragment.source === 'name') ? 'Метка в имени требует проверки.' :
      handleHint && !hints.length ? 'Сходство с ником требует проверки.' :
      channelHint && !hints.length ? 'Упоминание в названии канала не подтверждает место работы.' :
      'Недостаточно сведений, чтобы подтвердить должность или место работы.'
    return answer('low', reason || why, '', suggestion, true)
  }
  return answer('unknown', ended ? 'Есть сведения о прежнем месте работы.' : c.conferences.length
    ? 'Участие в чате не подтверждает место работы.' : 'В карточке нет сведений о компании.')
}

export function needsReview(c: Contact) {
  return analyzeContact(c).review
}

// Treat every model field as untrusted. Resolve IDs only inside this person,
// re-check that the submitted snapshot still matches, then validate each claim.
export function acceptRow(contact: Contact, batch: Batch, row: Row): Contact | null {
  if (!Array.isArray(row) || row.length !== 6) return null
  const [id, relation, ci, ri, companyRefs, roleRefs] = row
  if (![id, relation, ci, ri].every(n => Number.isSafeInteger(n) && n >= 0) ||
      id < 1 || relation > 7 || ci > batch.companies.length || ri > batch.roles.length) return null
  const person = batch.people.find(p => p.id === id)
  const list = signals(contact)
  if (!person || !list.length || list.length !== person.fragments.length ||
      list.some((s, i) => s.fragment.id !== person.fragments[i].id || !sameFragment(s.fragment, person.fragments[i]))) return null
  function select(index: number, refs: number[]) {
    if (!Array.isArray(refs) || !!index !== !!refs.length || refs.length !== new Set(refs).size ||
      !refs.every(n => Number.isSafeInteger(n) && n > 0 && n <= list.length)) return null
    return refs.map(n => list[n - 1])
  }
  const cs = select(ci, companyRefs), rs = select(ri, roleRefs)
  if (!cs || !rs || relation === 0 && ci || [1, 7].includes(relation) && !ci) return null
  const company = batch.companies[ci - 1], role = batch.roles[ri - 1]
  if (ci && (!cs.some(s => has(s.companies, company)) ||
      cs.some(s => !has(s.companies, company) && (relation !== 7 || s.companies.length))) ||
      ri && !rs.every(s => has(s.roles, role))) return null
  const proof: Proof = {relation:list.every(s=>s.label) && list.some(s=>s.fragment.source==='hint') ? 5 : relation}
  if (!contact.manual.includes('company') && ci && [1, 7].includes(relation) &&
      supported(cs, company, 'companies', relation)) {
    proof.company = {value: company, grounds: cs.map(s => ({...s.fragment}))}
  }
  if (!contact.manual.includes('role') && ri && supported(rs, role, 'roles', relation)) {
    proof.role = {value: role, grounds: rs.map(s => ({...s.fragment}))}
  }
  const local = evaluate({...contact, proof: undefined}, list)
  const rejectedCompany = !proof.company && !contact.manual.includes('company') && (ci || local.company)
  const rejectedRole = !proof.role && !contact.manual.includes('role') && (ri || local.role)
  if (rejectedCompany || rejectedRole || !ci && !ri || relation === 6) {
    proof.review = rejectedRole && !rejectedCompany ? 'Должность требует проверки.' : reviewLabels[relation]
    proof.basis = list.map(s => ({...s.fragment}))
  }
  const next = {...contact, proof}
  const insight = evaluate(next, list)
  if (!contact.manual.includes('company')) next.company = insight.company
  if (!contact.manual.includes('role')) next.role = insight.role
  if (next.company !== contact.company || next.role !== contact.role || JSON.stringify(proof) !== JSON.stringify(contact.proof))
    next.updatedAt = new Date().toISOString()
  return next
}

export function evidenceDetails(c: Contact, field: 'company' | 'role' = 'company') {
  const list = signals(c)
  const row = evaluate(c, list)
  const manual = c.manual.includes(field) || (field === 'company' ? row.confidence === 'manual' :
    c.source === 'Пример' || c.source === 'Вручную' && !c.tgId && !!c.role)
  const key = field === 'company' ? 'companies' : 'roles'
  const value = row[field]
  const direct = list.find(s => field === 'company' ? confirmedBy(c, s, value) : has(s.direct.roles, value))
  const indirect = !direct && !!value && c.proof?.[field]?.value === value
  const origin = direct?.fragment.source
  const explicit = origin === 'post' ? 'В публикации' : origin === 'channel' ? 'В описании канала' :
    origin === 'intro' ? 'В представлении' : 'Указано в профиле'
  const probable = field === 'company' && row.confidence === 'medium'
  const label = manual ? 'Подтверждено вами' : probable
    ? row.badgeSource === 'combined' ? 'Совпали имя и статус' :
      row.badgeSource === 'saved' ? 'В сохранённом имени' :
      row.badgeSource === 'packModel' ? 'По статусу в Telegram' :
      row.badgeSource === 'pack' ? 'Вероятно, по набору эмодзи' :
      row.badgeSource === 'status' ? 'Вероятно, по статусу' : 'Вероятно, по описанию'
    : value
    ? indirect ? 'По косвенным данным' : explicit
    : row.review ? 'Нужно проверить' : 'Мало данных'
  const lines: {text:string; source?:string; target?:string}[] = []
  if (!probable && (!direct || manual || row.review)) lines.push({text:field === 'company' ? row.reason :
    manual ? 'Должность указана вручную.' : !value ? 'Должность не подтверждена.' :
    indirect ? 'Должность подтверждают независимые источники.' : 'Автор сам указал должность.'})
  if (!manual) {
    if (field==='company' && ['saved','combined'].includes(row.badgeSource || ''))
      lines.push({text:c.manual.includes('name') ? 'Имя изменено вами в Contact' : 'В ваших контактах Telegram'})
    if (field==='company' && statusCompany(c) && statusCompany(c)===companyBadge(row) && !c.statusBrand) {
      const finding=currentFinding(c)
      if (finding?.basis!=='title') lines.push({text:'Значок статуса — '+companyBadge(row)})
      if (finding?.basis!=='icon' && c.statusPackTitle && !packCompany(c.statusPackTitle))
        lines.push({text:'Набор эмодзи «'+c.statusPackTitle+'»'})
    }
    if (field === 'company' && c.statusBrand && employer(c.statusBrand, 'label') === companyBadge(row))
      lines.push({text:'Статус Premium — ' + companyBadge(row)})
    if (field === 'company' && c.statusPackTitle && companyBadge(row) && packCompany(c.statusPackTitle) === companyBadge(row))
      lines.push({text:'Набор эмодзи «' + c.statusPackTitle + '»'})
    for (const s of list) {
      const {source, date, text} = s.fragment
      if (probable && !has(s.companies, row.suggestion)) continue
      if (!value && field === 'company' && !s.companies.length) continue
      if (value && !has(s.direct[key], value) &&
          !c.proof?.[field]?.grounds.some(g => sameFragment(g, s.fragment))) continue
      if (!value && field === 'role' && !s.roles.length) continue
      lines.push({text:[sourceLabels[source], date].filter(Boolean).join(', ') + ' — «' + text + '»',
        source, target:s.target})
    }
  }
  return {label, lines}
}
