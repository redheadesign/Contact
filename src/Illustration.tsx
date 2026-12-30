// Local, decorative portraits for example records and the empty state.
const people = [
  { bg: '#ffdecd', shirt: '#3154dd', skin: '#ffbc8f', hair: '#512b39' },
  { bg: '#d3e2ff', shirt: '#24355c', skin: '#f5ad7f', hair: '#302835' },
  { bg: '#d4f4e3', shirt: '#118574', skin: '#ffd0a8', hair: '#292543' },
  { bg: '#ffefbf', shirt: '#d05136', skin: '#a65b3d', hair: '#2a1c29' },
  { bg: '#e8dfff', shirt: '#7546c7', skin: '#f6bc96', hair: '#221d31' },
]

export function Illustration({ id }: { id: string }) {
  const i = Number(id.slice(-1))
  const { bg, shirt, skin, hair } = people[i]
  return (
    <svg aria-hidden viewBox="0 0 64 64" fill="none">
      <circle cx="32" cy="32" r="32" fill={bg} />
      {i === 0 && <path d="M12 50l3-25C17 3 48 2 50 26l3 24Z" fill={hair} />}
      {i === 2 && <rect x="14" y="9" width="36" height="37" rx="17" fill={hair} />}
      {i === 4 && <circle cx="34" cy="12" r="10" fill={hair} />}
      <path d="M6 67c1-14 11-21 26-21s25 7 26 21" fill={shirt} />
      <path d="M26 38v10q6 9 12 0V38" fill={skin} />
      <path d="M26 41l12-3v6q-6 4-12 0" fill="#452235" opacity=".16" />
      <rect x="16" y="28" width="32" height="8" rx="4" fill={skin} />
      <rect x="19" y="13" width="26" height="30" rx="13" fill={skin} />
      <g fill={hair}>
        {i === 0 && <path d="M18 29q11-1 17-11 3 8 11 10l-2-9-9-7-11 3Z" />}
        {i === 1 && <path d="M18 29C10 9 25 7 35 10q8 2 11-2 4 6-1 10 5 4 1 11l-4-8q-8 3-19-1Z" />}
        {i === 2 && <path d="M18 26l3-11 12-4 12 8 1 9-6-4-1-6-2 7Z" />}
        {i === 3 && <path d="M18 29q-6-5-2-10-1-7 6-7 3-7 10-3 6-4 10 2 8 0 6 8 4 7-2 10l-4-9H22Z" />}
        {i === 4 && <path d="M18 29C11 4 52 3 46 29q-9-2-13-11-3 6-15 11" />}
      </g>
      <g fill="#291a27">
        <circle cx="26.5" cy="30" r="1.25" />
        <circle cx="37.5" cy="30" r="1.25" />
      </g>
      {i === 1 && (
        <g stroke={hair}>
          <circle cx="26" cy="30" r="4.6" />
          <circle cx="38" cy="30" r="4.6" />
          <path d="M31 30h2" />
        </g>
      )}
      <path d="M29 36q3 3 6 0" stroke="#632e36" strokeLinecap="round" />
    </svg>
  )
}
