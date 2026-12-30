// Normalize only a single public profile link. Never accept invites, message links or login URLs.
export function profileInput(value: string) {
  const match = /^(?:https:\/\/)?(?:t\.me|telegram\.me)\/([a-z][a-z0-9_]{2,31})\/?$/i.exec(
    value.trim(),
  )
  if (
    !match ||
    /^(?:login|joinchat|proxy|socks|share|addstickers|addemoji|confirmphone|invoice|boost|giftcode|contact|setlanguage|addlist|addtheme|resolve)$/i.test(
      match[1],
    )
  )
    return value
  return '@' + match[1]
}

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
