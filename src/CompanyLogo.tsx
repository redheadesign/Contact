import { createContext, useContext, useRef, useState } from 'react'
import { Button, Input } from '@heroui/react'
import { X } from 'lucide-react'
import { companyBrand, companyKey, companyLogoKey } from './companies'
import { shieldPath, letterPath } from './statusMark'
import { localMarks } from './companyMarks'
import './company.css'

export const CompanyLogos = createContext<Record<string, string>>({})
const examples = new Map([
  ['flow', ['#00a888', 'M3 13q4-8 9-4t9-1v4q-4 8-9 4t-9 1z']],
  ['forma', ['#7050ff', 'M5 5h15l-4 5H5zm0 7h10L5 22z']],
  [
    'orbit',
    ['#fa653e', 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18m-5 14a7 3 -45 1 1 10-10 7 3 -45 1 1-10 10'],
  ],
])
export function CompanyLogo({
  company,
  preview,
  demo,
  decorative = false,
}: {
  company: string
  preview?: string | null
  demo?: boolean
  decorative?: boolean
}) {
  const library = useContext(CompanyLogos)
  const key = companyKey(company)
  if (!key) return null
  const { icon, slug, mark } = companyBrand(company)
  const logo = preview === undefined ? library[companyLogoKey(company, library)] : preview
  const custom = typeof logo === 'string' && logo.startsWith('data:image/png;base64,') ? logo : ''
  const title = 'Компания ' + company
  const first = [...key][0].toUpperCase()
  const hue = [...key].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 360, 50)
  const example = demo ? examples.get(key) : undefined
  const bg = example?.[0] ?? mark?.[0] ?? (icon ? '#' + icon.hex : 'hsl(' + hue + ' 55% 43%)')
  const ink = [
    '#ffdd2d',
    '#ffe01b',
    '#ffd02f',
    '#ffff00',
    '#ffffff',
    '#00c7b7',
    '#1ed760',
    '#00c300',
  ].includes(bg.toLowerCase())
    ? '#141414'
    : 'white'
  const dots = slug === 'avito'
  return (
    <span
      className="company-logo"
      title={title}
      aria-label={decorative ? undefined : title}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      data-brand={custom ? 'custom' : icon || mark || example ? slug : 'initial'}
      style={{ background: custom ? 'white' : slug === 'tbank' ? 'transparent' : bg, color: ink }}
    >
      {custom ? (
        <img src={custom} alt="" />
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden>
          {example ? (
            <path fill="white" fillRule="evenodd" d={example[1]} />
          ) : mark && slug === 'alfa' ? (
            <path
              fill="#fff"
              fillRule="evenodd"
              d="M5.2 16.4 9.6 5.2C10 4 10.8 3.5 12 3.5s2 .5 2.4 1.7l4.4 11.2h-3.5l-.8-2.4h-5l-.8 2.4zm5.2-5h3.2L12 6.7zM5 18.3h14v2.5H5z"
            />
          ) : mark && slug === 'tbank' ? (
            <>
              <path fill={bg} d={shieldPath} />
              <path fill="#171717" d={letterPath} />
            </>
          ) : slug === 'sber' ? (
            <>
              <path fill="none" stroke="white" strokeWidth="2" d="M20 10a8.3 8.3 0 1 1-4-5.3" />
              <path fill="white" d="M7.5 8.6 12 11.4 19.5 6l1 1.5-8.5 6.7-4.5-2.8z" />
            </>
          ) : mark && localMarks.has(slug) ? (
            localMarks.get(slug)
          ) : icon ? (
            <path fill="currentColor" transform="translate(4 4) scale(.6667)" d={icon.path} />
          ) : dots ? (
            <>
              <circle cx="7" cy="12" r="4" fill="#04e061" />
              <circle cx="16" cy="8" r="5" fill="#00aaff" />
              <circle cx="14.5" cy="17" r="3.2" fill="#ff4053" />
              <circle cx="8" cy="5" r="2" fill="#965eeb" />
            </>
          ) : slug === 'microsoft' ? (
            ['#f25022', '#7fba00', '#00a4ef', '#ffb900'].map((fill, i) => (
              <rect
                key={fill}
                x={4 + (i % 2) * 8.5}
                y={4 + Math.floor(i / 2) * 8.5}
                width="7.5"
                height="7.5"
                fill={fill}
              />
            ))
          ) : (
            <text
              x="12"
              y="12.8"
              dominantBaseline="central"
              textAnchor="middle"
              fill="currentColor"
              fontWeight={slug === 'yandex' ? 550 : 750}
              fontSize={
                mark?.[1].length === 3 ? 9 : mark?.[1].length === 2 ? 12 : slug === 'yandex' ? 19 : 15
              }
            >
              {mark?.[1] || first}
            </text>
          )}
        </svg>
      )}
    </span>
  )
}

export type LogoChange = { key: string; image: string | null }
export function LogoField({
  company,
  value,
  onChange,
  onBusy,
  demo,
}: {
  company: string
  value?: LogoChange
  onChange: (logo: LogoChange) => void
  onBusy: (busy: boolean) => void
  demo: boolean
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const library = useContext(CompanyLogos)
  const [error, setError] = useState('')
  const [busy, wait] = useState(false)
  const key = companyLogoKey(company, library)
  const image = value?.key === key ? value.image : library[key]
  async function choose(files: FileList | null) {
    const file = files?.[0]
    if (!file) return
    setError('')
    wait(true)
    onBusy(true)
    try {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024)
        throw Error()
      const bitmap = await createImageBitmap(file)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 64
        const scale = 64 / Math.max(bitmap.width, bitmap.height)
        const w = bitmap.width * scale,
          h = bitmap.height * scale
        const context = canvas.getContext('2d')
        if (!context || w < 1 || h < 1) throw Error()
        context.drawImage(bitmap, (64 - w) / 2, (64 - h) / 2, w, h)
        const data = canvas.toDataURL('image/png')
        if (!data.startsWith('data:image/png;base64,') || data.length > 32768) throw Error()
        onChange({ key, image: data })
      } finally {
        bitmap.close()
      }
    } catch {
      setError('Выберите PNG, JPG или WebP до 2 МБ.')
    } finally {
      wait(false)
      onBusy(false)
    }
  }
  if (!companyKey(company)) return null
  return (
    <div>
      <div className="logo-editor">
        <CompanyLogo company={company} preview={image} demo={demo} />
        <Input
          ref={fileInput}
          style={{ display: 'none' }}
          aria-label="Файл логотипа"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            void choose(event.currentTarget.files)
            event.currentTarget.value = ''
          }}
        />
        <Button
          type="button"
          className="link"
          isDisabled={busy}
          variant="ghost"
          onPress={() => fileInput.current?.click()}
        >
          {image ? 'Заменить логотип' : 'Загрузить логотип'}
        </Button>
        {image && (
          <Button
            isIconOnly
            variant="ghost"
            type="button"
            size="sm"
            isDisabled={busy}
            aria-label="Сбросить логотип"
            onPress={() => onChange({ key, image: null })}
          >
            <X size={14} />
          </Button>
        )}
      </div>
      {error && (
        <small role="alert" className="error">
          {error}
        </small>
      )}
      {value?.key === key && <small>Для всех контактов этой компании на этом устройстве</small>}
    </div>
  )
}
