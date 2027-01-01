import { title, workingTitle } from './text'

// Only strip qualifiers with a known meaning, after finding the structure of
// the claim. The complete input is kept for exclusions, citations and Codex.
const months = [
  'января февраля марта апреля мая июня июля августа сентября октября ноября декабря',
  'january february march april may june july august september october november december',
].flatMap(names => names.split(' '))
const seasons = new Map([['весны',2],['лета',5],['осени',8],['зимы',11]])
const tenure = /^уже (?:\d{1,2}|первый|второй|третий|четв[её]ртый|пятый|шестой|седьмой|восьмой|девятый|десятый) (?:год[а]?|лет|месяц(?:а|ев)?)$/iu

// Scope the preposition "для" to a product's audience, not the employment
// relationship. Keep all other words, including any client or contract.
// This copy is only used for the veto, never for a citation or a model input.
const audience = /^(?:(?:малого|среднего|крупного|частного|мобильных|внешних|новых|внутренних|корпоративных) )?(?:бизнеса|предпринимателей|пользователей|покупателей|продавцов|разработчиков|дизайнеров|инженеров|аналитиков|сотрудников|логистики|команды(?: доставки|продаж|продукта|разработки|дизайна)?)(?: на (?:Go|Java|Python|Kotlin|Swift))?$/u
const task = /^(?:(?:здесь|там|сейчас) )?(?:я )?(?:проектирую|рисую|делаю|пишу|создаю|разрабатываю|веду|строю|пилю|отвечаю за|развиваю) [\p{L} -]{1,64} для /iu

export function checkAudience(text: string) {
  // A metric such as churn is not a declaration of a client.
  text = text.replace(/(отток|привлечение|удержание|лояльность) клиентов(?=$|[,;.!?\n|])/giu, '$1')
  if (!/ для /iu.test(text)) return text
  return text.replace(/[^,;.?!|•·\n]+/gu, part => {
    const match = part.trim().match(task)
    if (!match) return part
    const object = part.trim().slice(match[0].length)
    if (!audience.test(object) &&
        !(audience.test(object.split(' в ')[0]) && /, я там /iu.test(text))) return part
    return part.replace(/ для /iu, ' / ')
  })
}

function started(year: string, word = '') {
  const today = new Date()
  const date = word.toLowerCase()
  const month = date ? seasons.get(date) ?? months.indexOf(date) % 12 : 0
  return month >= 0 && (Number(year) < today.getFullYear() ||
    Number(year) === today.getFullYear() && month <= today.getMonth())
}

// Failing to understand a suffix must keep the original text. In particular
// "until", a bounded range, or "as a contractor" is never a start date.
export function workplaceDetail(text: string) {
  const since = text.match(/^(.{1,90}?)\s+(?:с|since)\s+(?:(\p{L}+)\s+)?((?:19|20)\d{2})(?:\s+года|\s*г\.?|-го)?$/iu)
  if (since) return started(since[3], since[2]) ? since[1] : ''
  const extra = text.match(/^(.{1,90}?)\s+(\([^()]+\)|[—–-] .+|(?:и|уже|on|in|над|руководителем|менеджером|лидом) .+)$/iu)
  if (!extra) return ''
  const tail = extra[2]
  if (tenure.test(tail) ||
      /^(?:руководителем|менеджером|лидом) (?:группы|команды|направления|отдела|департамента) [\p{L} -]{2,55}$/iu.test(tail) ||
      /^над [\p{L} -]{2,60}$/iu.test(tail) ||
      /^и (?:веду (?:свой |личный )?канал|пишу)(?: (?:о|про) [\p{L} -]{2,60})?$/iu.test(tail) ||
      /^(?:on|in) (?:the )?[\p{L} -]{1,60} (?:team|group|department)$/iu.test(tail) ||
      /^[—–-] (?:развиваю|отвечаю за|веду|команда|отдел|занимаюсь) [\p{L} -]{2,60}$/iu.test(tail)) return extra[1]
  const department = tail.replace(/^\(|^[—–-] /u, '').replace(/\)$/u, '')
  if (/^(?:малый бизнес|средний бизнес|финтех|дизайн|мобайл|платежи|переводы|недвижимость|b2[bc]|fintech|payments)$/iu.test(department) ||
      /^[\p{L} -]{1,55} (?:experience|tools|platform|team|design|infrastructure|engineering)$/iu.test(department)) return extra[1]
  return ''
}

export function profileNote(part: string, followsClaim: boolean) {
  // Don't exempt a recruiting headline from the usual vacancy checks.
  if (!followsClaim) return false
  // Match a whole, separate networking note. A job search or a client
  // qualifier in the same clause must still veto automatic attribution.
  if (/^(?:ищу (?:новые знакомства|единомышленников)|открыт[аы]? (?:к (?:общению|знакомствам|новым знакомствам|нетворкингу)|для (?:общения|(?:новых )?знакомств|нетворкинга))|(?:open (?:to|for)|looking for) (?:networking|new connections))[.!]?$/iu.test(part)) return true
  if (/^(?:ищу|(?:мы )?(?:ищем|нанимаем)) [\p{L} -]{2,50} в (?:(?:нашу|свою) )?команду(?: [\p{L} -]{1,45})?[.!]?$/iu.test(part) &&
      !/(?:работу|позицию|место|вакансию|клиент|подряд|аутсорс|агентств)/iu.test(part)) return true
  if (/^(?:we(?:'re| are) )?hiring for (?:our|my) [\p{L} -]{0,40}team(?:[ ,.].*)?$/iu.test(part) &&
      !/(?:contract|client|not |agency|freelanc)/iu.test(part)) return true
  if (/(?:не |работ|подряд|клиент|агентств|договор|консультант|фриланс|отказ)/iu.test(part)) return false
  return /^для связи(?:\s|:|$)/iu.test(part) ||
    /(?:^| )запись на консультаци[юи](?:[ :]|$)/iu.test(part)
}

export function continuedEmployment(text: string) {
  const place = text.match(/^(?:мо[её] (?:основное )?место работы|my employer)\s*(?:[:—–-]|is)\s*(.+)$/iu)
  if (place) return 'работаю в ' + place[1]
  const prefix = text.match(/^(уже .{3,32}) ((?:я )?работаю .+)$/iu)
  if (prefix && tenure.test(prefix[1])) return prefix[2]
  const start = text.match(/^с (\p{L}+)(?: ((?:19|20)\d{2})(?: года)?)? ((?:я )?работаю .+)$/iu)
  if (start && (months.includes(start[1].toLowerCase()) || seasons.has(start[1].toLowerCase())) &&
      (!start[2] || started(start[2], start[1]))) return start[3]
  const employer = text.match(/^(.{1,90}?) (?:[—–-] |это )?мой работодатель((?: с .+)?)$/iu)
  if (employer) return 'работаю в ' + employer[1] + employer[2]
  const joined = text.match(/^i joined (.{1,90}?) in ((?:19|20)\d{2}) and (?:i )?still work there((?: as .+)?)$/iu)
  return joined && started(joined[2]) ? 'I work at ' + joined[1] + joined[3] : text
}

// A model may resolve an explicit first-person job claim with an unfamiliar
// title. A local pass alone never promotes this hint. Capture the name at the
// predicate, not an arbitrary brand found elsewhere in the fragment.
// Capture the employer next to a first-person predicate. The caller must
// verify an exact, known organization, matching source and explicit model vote.
// Don't bind a company elsewhere in a sentence to an unrelated project.
const discipline = /(?:^| )(?:команд|групп|отдел|направлени|разработк|данны|аналитик|продукт|дизайн|маркетинг|исследовани|антифрод|инфраструктур|тестировани|платформ|рекомендаци|платеж|интерфейс|фронтенд|б[эе]кенд)\p{L}*(?= |$)/iu

function personalJob(input: string) {
  const clause = continuedEmployment(input)
  const leading = clause.match(/^(?:теперь )?в (.{1,70}?) (?:я )?(?:руковожу|возглавляю|веду|занимаюсь|развиваю|отвечаю за|разрабатываю|проектирую) ([\p{L} -]{2,65})$/iu)
  if (leading && discipline.test(leading[2])) return leading[1]
  const trailing = clause.match(/^(?:я )?(?:руковожу|возглавляю|веду|отвечаю за|занимаюсь|работаю с) ([\p{L} -]{2,65}) в (.{1,70})$/iu)
  if (trailing && discipline.test(trailing[1])) return trailing[2]
  const job = clause.match(/^(?:я )?работаю в (.{1,70}?) (?:инженером|разработчиком|дизайнером|специалистом|аналитиком|менеджером) по [\p{L} -]{2,55}$/iu)
  const position = clause.match(/^(?:(?:я|теперь) в (.{1,70}?) (?:на (?:позиции|должности)|в роли)|(?:я )?недавно (?:переш[её]л|перешла|устроил(?:ся|ась)) в (.{1,70}?) на (?:позицию|должность|роль)) [\p{L} -]{2,60}$/iu)
  const own = clause.match(/^у меня в (.{1,70}?) (?:команда|отдел) (?:из [\p{L} -]{1,14} )?(?:аналитиков|разработчиков|инженеров|дизайнеров|разработки|дизайна|аналитики|продаж|маркетинга)$/iu)
  return job?.[1] || position?.[1] || position?.[2] || own?.[1] || ''
}

// A bio may introduce the affiliation in one clause and explain the person's
// own role in the next. "Из X" alone, or a team seeking staff, isn't enough.
function personalIntroduction(line: string) {
  const [context, claim] = line.split(/,\s*/, 2)
  if (!claim) return ''
  const role = claim.match(/^(?:я )?работаю (.{2,48}?)(?: в (?:команде|отделе|группе) .+)?$/iu)
  if (role && workingTitle(role[1])) {
    const from = context.match(/^(?:\p{Lu}\p{Ll}{1,23} )?из (.{1,70})$/u)
    if (from) return from[1]
  }
  const there = claim.match(/^я там (.{2,48})$/iu)
  if (!there || !title.test(there[1])) return ''
  return context.match(/^(?:я )?(?:делаю|проектирую|разрабатываю|развиваю|создаю) [\p{L} -]{2,65} в (.{1,70})$/iu)?.[1] || ''
}

export function claimedWorkplace(text: string, profile = false) {
  if (/(?:^|[^\p{L}])(?:друг|подруга|коллега|знакомый|муж|жена|мой клиент|говорит|цитата|собеседуюсь|мечтаю|если|хотел[аи]? бы|пригласили|больше не|quoted|she|he|wife|husband|interview|ваканс\p{L}*|курс\p{L}*|хакатон\p{L}*|митап\p{L}*|стажиров\p{L}*|волонт[её]р\p{L}*|учебн\p{L}*|тендер\p{L}*)(?!\p{L})/iu.test(text)) return ''
  for (const sentence of text.split(/[.!?;|\n]+/)) {
    const line = sentence.trim()
    if (profile) {
      const introduction = personalIntroduction(line)
      if (introduction) return introduction
    }
    // Both halves of a team claim must come from the same statement.
    const team = line.match(/^(?:с [\p{L}\d -]{2,20} )?я (?:из|в команде|в штате) ([^,]{1,70}), (?:я )?(?:руковожу|веду команду|отвечаю за|развиваю|разрабатываю|проектирую) .+$/iu)
    if (team) return team[1]
    const entry = line.match(/^(?:я )?(?:(?:полгода|год|неделю|месяц) как |недавно )устроил(?:ся|ась) в ([^,]{1,70}), (?:сейчас |теперь )?(?:работаю|отвечаю за|развиваю|веду|разрабатываю|проектирую) .+$/iu)
    if (entry) return entry[1]
    const joined = line.match(/^(?:i )?joined (.{1,70}?) (?:last (?:spring|summer|autumn|fall|winter|year)|in (?:19|20)\d{2}) and (?:i )?still work (?:here|there)(?: as .+)?$/iu)
    if (joined) return joined[1]
    for (const clause of line.split(',')) {
      const place = personalJob(clause.trim())
      if (place) return place
    }
  }
  return ''
}

// A responsibility can identify the employer without establishing the
// person's actual title. Only first-person predicates are allowed here.
export function responsibility(text: string) {
  const team = text.match(/^в (.{1,90}?) отвечаю за (?:дизайн|продукт|аналитику|разработку|платежи|маркетинг)$/iu)
  if (team) return team[1]
  return text.match(/^(?:веду|строю|развиваю|разрабатываю) (?:продуктовую аналитику|разработку|маркетинг|дизайн(?:[- ]систему)?|продукт|интерфейсы)(?: [\p{L}-]{2,24})? в (.{1,90})$/iu)?.[1]
}
