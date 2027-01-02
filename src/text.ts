export const normalize = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim().replace(/\s+/g, ' ')

const exact = (parts: string[]) => new RegExp('^(?:' + parts.join('|') + ')$', 'iu')

export const title = exact([
  'CTO|CEO|CFO|CMO|COO|CPO|CIO|CISO|CDO|HRBP|HR BP|HRD?|PR|PO|PM|QA|co-?founder|founder',
  'head of (?:product design|product|design|growth|marketing|sales|engineering)',
  '(?:senior |lead |junior |staff |principal )?(?:(?:IT|product|project|engineering|growth|marketing|sales|ux|ui|ui/ux|ux/ui|frontend|backend|fullstack|software|data|devops|web|ios|android|design|tech|team) )?(?:designer|manager|developer|engineer|scientist|analyst|lead|recruiter|researcher|owner)',
  'talent acquisition(?: manager)?|security researcher|cloud architect|технический директор|генеральный директор',
  'б[эе]кендер|фронтендер|инженер данных|системный аналитик',
  'директор по маркетингу|основатель|сооснователь',
  '(?:старший |ведущий )?(?:продуктовый |(?:UX[ /]UI|UI[ /]UX)[ ‑–-])?дизайнер',
  '(?:frontend|backend|ios|android|web|java|python)[ -]разработчик|разработчик|инженер',
  'продуктовый аналитик|аналитик|менеджер продукта|руководитель продукта|предприниматель',
  'продакт(?:-менеджер)?|рекрутер|тимлид|техлид|проджект|дизайн-лид|лид дизайна',
  'руководитель дизайна|(?:старший |ведущий )?UX[ -](?:исследователь|редактор)',
  '(?:арт|креативный|дизайн)[ ‑-]директор|креатор|иллюстратор|копирайтер|редактор|маркетолог|дизайнер интерфейсов',
  'графический дизайнер|веб[ -]дизайнер|моушн[ -]дизайнер|дизайнер продукта|менеджер проектов',
  'art director|creative director|design director|design manager|illustrator|copywriter|ux writer|motion designer|graphic designer',
])

// Keep the remote dictionary and local checks on the same form of a job title.
// Only known titles may be recovered, never an arbitrary name ending in «ом».
const workingTitles = new Map([
  ['дизайнером', 'дизайнер'], ['продуктовым дизайнером', 'продуктовый дизайнер'],
  ['аналитиком', 'аналитик'], ['продуктовым аналитиком', 'продуктовый аналитик'],
  ['разработчиком', 'разработчик'], ['инженером', 'инженер'], ['рекрутером', 'рекрутер'],
  ['менеджером продукта', 'менеджер продукта'], ['продактом', 'продакт'],
  ['продакт-менеджером', 'продакт-менеджер'], ['тимлидом', 'тимлид'], ['техлидом', 'техлид'],
  ['ux-редактором', 'UX-редактор'], ['ux-исследователем', 'UX-исследователь'],
])
export const workingTitle = (phrase: string) => workingTitles.get(phrase.toLowerCase())

// Only these words, recognized job titles and public organization names
// may appear in a remote fragment. Keep denials, chronology and qualifiers.
export const workContext = exact([
  'я|мы|в|на|с|от|к|из|о|у|про|до|по|за|после|почти|мои|мой|моя|моей|нас|своей|наш[аиу]?',
  'нашей|это|уже|больше|там|тут|и|но|а|ни|никогда|не|теперь|сейчас|ныне|команд[аыеу]|командой',
  'коллеги|только|работаю|работать|компании|компания|переш[её]л|перешла|перехожу|работа',
  'это|про|мой|моя|мою|моего|друга|подругу|коллегу|ментор[а]?|that|this|mentor',
  'заверш[её]н|завершился|закончился|закончен|закрыт|project|ended|finished|completed|over',
  'знакомств[а]?|нетворкинг[ау]|единомышленников|открыт[аы]?|новые|open|networking|connections',
  'друг|подруга|коллега|он|она|he|she|friend|colleague',
  'должность|продукт[аеы]?|новый|приложени[ея]|проект[аеы]?|сервис[аеы]?|релиз[аеы]?',
  'интерфейс[аые]?|платеж[аи]|разработка|маркетинг|дизайн|сотрудник|i|am|at|as|from|work',
  'working|for|company|no|longer|our|my|we|team|launched|built|product|now|currently|used|to',
  'employed|by|joined|still|there|before|was|contract|freelance|веду|договору|контракту',
  'работодатель|employer|строю|дизайн-систему|building|designing|leading|developing|day',
  'мо[её]|основное|место|работы|штате|руковожу|возглавляю|групп(?:у|ой)|антифрод|here',
  'позици[ию]|должности|роль|роли|устроил(?:ся|ась)|недавно|данными|занимаюсь|меня|полгода',
  'продакта|исследовани[яй]|рекомендациями|разработки|тестированию|фронтенда|б[эе]кенда|аналитиков',
  'пользователей|предпринимателей|продавцов|покупателей|бизнеса|отток|удержание|привлечение',
  'is|the|of|on|in|a|спустя|год[ау]?|лет|месяц[ае]?|сегодня|вчера|прежде|внутри|задач[иа]',
  'аналитик[ау]|разработк[уе]|отдел[ае]?|последн[ийя]+|плат[её]ж[иай]|карты|перевод[ыа]?',
  'банк[ае]?|кредит[ыа]?|мобильн[а-я]+|помогаю|вместе|как|вместо|продуктов[а-я]+|нашими',
  'выпуск|запуск|pay|payments|since|until|20[012]\\d',
  'ex|former(?:ly)?|previously|left|quit|worked|looking|hiring|job|vacanc(?:y|ies)|internships?',
  'customer|client|contractor|consultant|agency|partner|repost|forwarded|not|never',
  'бывш(?:ий|ая|его|ей)|экс|уш[её]л|ушл[аи]|уволил[аи]?с[ья]|покинул[аи]?|был[аи]?',
  'работал[аи]?|раньше|ранее|уход|ищу|ищем|нужен|нужна|требуется|ваканси[яию]|нанима(?:ю|ем)',
  'найм[ае]?|клиент[аыу]?|подряд(?:чик[аи]?|а|у)?|аутсорс(?:инг)?|агентств[оае]|консультант',
  'партн[её]р[аы]?|для|репост|переслано|реклам[аые]|фриланс(?:ер)?|собеседование|совместно',
  'мечтаю|хочу|работаем|делаю|делаем|разрабатыва(?:ю|ем)|запустил[аи]?|выпустил[аи]?',
  'развива(?:ю|ем)|отвечаю|проектиру(?:ю|ем)|внедрил[аи]?|руковожу|созда[её]м|создаю',
])
