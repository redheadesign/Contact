// Process only the user-initiated paste. Never read or persist the whole clipboard.
export function readTelegramPair(value: string) {
  if (value.length > 12000) return
  const hash = value.match(/\b(?:app[\s_-]+)?api[\s_-]*hash\s*[:=]?\s*([a-f\d]{32})\b/i)?.[1]
  const id = value.match(/\b(?:app[\s_-]+)?api[\s_-]*id\s*[:=]?\s*(\d{1,10})\b(?![.,]\d)/i)?.[1]
  const raw = value.trim().match(/^([1-9]\d{0,9})[\s,;:]+([a-f\d]{32})$/i)
  const apiId = Number(id ?? raw?.[1])
  const apiHash = hash ?? raw?.[2]
  if (apiHash && apiId > 0 && apiId <= 2147483647) return { apiId, apiHash }
}
