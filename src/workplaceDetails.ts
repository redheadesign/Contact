// Only strip qualifiers with a known meaning, after finding the structure of
// the claim. The complete input is kept for exclusions, citations and Codex.
const months = [
  'января февраля марта апреля мая июня июля августа сентября октября ноября декабря',
  'january february march april may june july august september october november december',
].flatMap(names => names.split(' '))
const seasons = new Map([['весны',2],['лета',5],['осени',8],['зимы',11]])
const tenure = /^уже (?:\d{1,2}|первый|второй|третий|четв[её]ртый|пятый|шестой|седьмой|восьмой|девятый|десятый) (?:год[а]?|лет|месяц(?:а|ев)?)$/iu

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
  const employer = text.match(/^(.{1,90}?) (?:[—–-] |это )?мой работодатель((?: с .+)?)$/iu)
  if (employer) return 'работаю в ' + employer[1] + employer[2]
  const joined = text.match(/^i joined (.{1,90}?) in ((?:19|20)\d{2}) and (?:i )?still work there((?: as .+)?)$/iu)
  return joined && started(joined[2]) ? 'I work at ' + joined[1] + joined[3] : text
}

// A model may resolve an explicit first-person job claim with an unfamiliar
// title. A local pass alone never promotes this hint. Capture the name at the
// predicate, not an arbitrary brand found elsewhere in the fragment.
export function claimedWorkplace(text: string) {
  if (/(?:^|[^\p{L}])(?:друг|подруга|коллега|знакомый|муж|жена|мой клиент|говорит|цитата|собеседуюсь|мечтаю|если бы|пригласили|больше не|quoted|she|he|wife|husband|interview)(?!\p{L})/iu.test(text)) return ''
  for (const sentence of text.split(/[.!?;|\n]+/)) {
    const line = sentence.trim()
    // Both halves of a team claim must come from the same statement.
    const team = line.match(/^(?:с [\p{L}\d -]{2,20} )?я (?:из|в команде|в штате) ([^,]{1,70}), (?:я )?(?:руковожу|веду команду|отвечаю за|развиваю|разрабатываю|проектирую) .+$/iu)
    if (team) return team[1]
    const joined = line.match(/^(?:i )?joined (.{1,70}?) (?:last (?:spring|summer|autumn|fall|winter|year)|in (?:19|20)\d{2}) and (?:i )?still work (?:here|there)(?: as .+)?$/iu)
    if (joined) return joined[1]
    for (const clause of line.split(',')) {
      const part = clause.trim()
      const lead = part.match(/^(?:я )?(?:руковожу|возглавляю|веду) (?:группой|командой|отделом|группу|команду|отдел|направление)(?: [\p{L} -]{1,55})? в (.{1,70})$/iu)
      const job = part.match(/^(?:я )?работаю в (.{1,70}?) (?:инженером|разработчиком|дизайнером|специалистом|аналитиком|менеджером) по [\p{L} -]{2,55}$/iu)
      const owner = part.match(/^в (.{1,70}?) я отвечаю за (?:антифрод|разработку|платформу|дизайн|продукт|аналитику|инфраструктуру|тестирование)(?: [\p{L} -]{1,50})?$/iu)
      if (lead || job || owner) return (lead ?? job ?? owner)![1]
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
