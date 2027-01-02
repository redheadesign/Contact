// Conservative shape checks on the visible status frame only. The palette
// alone (a heart, star, dot, etc.) is never sufficient. Coordinates use
// CompanyLogo's 24-unit viewBox, normalized to the painted area.
function webkStatusBrand(pixels) {
  const mask = new Uint8Array(4096)
  let left = 64, top = 64, right = 0, bottom = 0
  for (let i = 0; i < mask.length; i++) {
    const r = pixels[4*i], g = pixels[4*i+1], b = pixels[4*i+2]
    if (pixels[4*i+3] < 145) continue
    const x = i % 64, y = Math.floor(i / 64)
    left = Math.min(left,x); top = Math.min(top,y)
    right = Math.max(right,x); bottom = Math.max(bottom,y)
    // At 16–24 px WebP blends white strokes with the background. Allow
    // the blend while still requiring every foreground and gap in the mark.
    mask[i] = Math.min(r,g,b) > 127 && Math.max(r,g,b) > 172 ? 1 : Math.max(r,g,b) < 119 ? 2 :
      r > 126 && g > 94 && Math.min(r,g)-b > 45 ? 3 :
      r > 152 && r - Math.max(g,b) > 70 ? 4 :
      g > 100 && g-r > 51 && g-b > 14 ? 5 : 6
  }
  const w = right-left+1, h = bottom-top+1
  if (w < 16 || h < 16) return null
  if (Math.abs(w-h) > 10) return ''
  const matches = (color, points) => {
    for (let i=0; i<points.length; i+=2) {
      const x = left + Math.floor(points[i]*w/24), y = top + Math.floor(points[i+1]*h/24)
      let n = 0
      for (let j=-1; j<=1; j++) for (let k=-1; k<=1; k++) n += mask[(y+j)*64+x+k] === color
      if (n < 4) return false
    }
    return true
  }
  if (matches(3,[5,4, 18,4, 6,12, 18,12, 8,17, 16,17]) &&
      matches(2,[6,7, 12,7, 18,7, 12,10, 12,13, 12,16])) return 'Т-Банк'
  if (matches(4,[6,8, 18,8, 12,10, 12,16, 5,11, 19,11]) &&
      matches(1,[12,5, 9.5,9, 14.5,9, 12,13, 7,15, 17,15, 8,19.5, 16,19.5])) return 'Альфа-Банк'
  const ring = [4,12, 12,4, 20,12, 12,20, 8.5,10.5, 12,13, 16,10]
  const field = [8,7.5, 14,8, 9,15, 15,15, 12,17]
  if ((matches(1,ring) && matches(5,field)) ||
      (matches(5,ring) && matches(1,field))) return 'Сбер'
  return ''
}

// One authorized profile per job. Use only Web K's rendered profile pane and,
// when separately allowed, its own PersonalChannel row (peerProfile.tsx).
// Opening #peer may mark that dialog read. Never inspect a user's chat body.
// A native poll can advance a suspended read and collect its result in
// the same synchronous WebView callback. Yield only a local wake hint.
// All readiness, stability and identity checks remain inside this reader.
function* webkProfileSteps(id, channel, stop, retry = true, metrics, packs = false) {
  const isHandle = value => typeof value === 'string' && /^@[a-z][a-z0-9_]{2,31}$/i.test(value)
  if (typeof id !== 'string' || !/^[1-9]\d{0,15}$/.test(id) || Number(id) >= 2 ** 52 ||
      !(channel === null || channel === 'linked' || webkGroupId(channel) || isHandle(channel)))
    return { status: 'unavailable' }

  const clean = (text, max) => Array.from(text
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()).slice(0, max).join('')
  const visible = el => webkGroupVisible(el) && !el.closest('.hide, .search-super, .search-super-ghost')
  // Rows below the fold are still rendered by the profile scroller. The
  // pane and its matching header must both be on screen first.
  const rendered = el => !!el?.getClientRects().length && getComputedStyle(el).visibility === 'visible' &&
    !el.closest('[hidden], [inert], [aria-hidden=true], .hide, .search-super, .search-super-ghost')
  const blocked = () => stop() ? 'cancelled' : webkBlocker(metrics)
  const same = (el, peer) => visible(el) && el.dataset.peerId === peer &&
    (!el.dataset.threadId || el.dataset.threadId === '0')
  const header = peer => {
    const titles = document.querySelectorAll('#column-center .chat.active .topbar .chat-info .user-title .peer-title[data-peer-id]')
    return titles.length === 1 && same(titles[0], peer) ? titles[0] : null
  }
  const profile = peer => {
    if (!document.body.classList.contains('is-right-column-shown')) return
    const panes = document.querySelectorAll('#column-right .shared-media-container.active')
    if (panes.length !== 1 || !visible(panes[0])) return
    // Hidden transition clones can coexist with the active profile in Web K.
    // Two rendered identities, even if only one fits the viewport, are ambiguous.
    const names = Array.from(panes[0].querySelectorAll('.profile-content .profile-name .peer-title[data-peer-id]')).filter(rendered)
    if (names.length === 1 && same(names[0], peer)) return names[0].closest('.profile-content')
  }
  const row = (pane, selector) => Array.from(pane.querySelectorAll(selector)).find(el => {
    if (!rendered(el) || el.closest('.profile-unofficial-warning, .chatlist, .personal-channel')) return false
    const owner = el.closest('[data-peer-id]')
    return !owner || owner.dataset.peerId === pane.querySelector('.profile-name .peer-title').dataset.peerId
  })
  const bio = pane => clean(row(pane, '.row.row-with-icon:has(.row-subtitle) .row-title.pre-wrap:not(:has(.spoiler-text))')?.innerText || '', 256)
  const linked = pane => {
    const rows = pane.querySelectorAll('.personal-channel[data-peer-id]')
    if (rows.length !== 1 || !visible(rows[0])) return
    const peer = rows[0].dataset.peerId
    const name = rows[0].querySelector('.user-title .peer-title[data-peer-id]')
    if (!webkGroupId(peer) || !same(name, peer) || rows[0].hasAttribute('data-thread-id')) return
    const title = clean((name.querySelector('.peer-title-inner') || name).innerText, 128)
    if (title) return { channelId: peer, channelTitle: title, linked: true }
  }
  const profileHandle = pane => {
    // A public username is the short title of the user's own QR row.
    // The bio, phone, shared members, linked channel and suggestions may
    // all contain other people's usernames. Never search free-form text.
    const found = []
    for (const el of pane.querySelectorAll('.row.row-with-icon:has(.row-right button, .row-right .btn-icon):has(.row-subtitle) .row-title:not(.pre-wrap)')) {
      if (!rendered(el) || el.closest('.profile-unofficial-warning, .chatlist, .personal-channel, .row-subtitle')) continue
      const owner = el.closest('[data-peer-id]')
      if (owner && owner.dataset.peerId !== id) continue
      const match = el.innerText.trim().match(/^@?([a-z][a-z0-9_]{2,31})$/i)
      if (match) found.push('@' + match[1])
    }
    return found.length === 1 ? found[0] : undefined
  }
  const publicHandle = pane => {
    // The channel's public link has a QR button. Never copy invite links.
    const title = row(pane, '.row.row-with-icon:has(.row-right) .row-title:not(.pre-wrap)')
    const match = title?.innerText.trim().match(/^t\.me\/([a-z][a-z0-9_]{2,31})$/i)
    return match && '@' + match[1]
  }
  // Only the rendered end of this exact broadcast. A message on a long
  // card can start above the window even when its footer is on screen.
  // Never scroll history, inspect a DM, or use a transition clone.
  const broadcast = chat => {
    const feeds = Array.from(chat.querySelectorAll('.bubbles .bubbles-inner.is-broadcast:not(.bubbles-remover)'))
      .filter(el => visible(el) && el.closest('.chat') === chat)
    if (feeds.length === 1) return feeds[0]
  }
  const shown = el => rendered(el) && !el.closest('.bubbles-remover,.bubble.is-hidden,.no-forwards,.is-ephemeral') &&
    (el.checkVisibility?.({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}) ?? true)
  const tailOf = (area, peer) => {
    if (!area?.closest('.bubbles.scrolled-down')) return []
    return Array.from(area.querySelectorAll('.bubble.channel-post[data-peer-id][data-mid][data-timestamp]'))
      .filter(el => el.dataset.peerId === peer && el.closest('.bubbles-inner') === area &&
        !el.parentElement.closest('.bubble') && (!el.dataset.threadId || el.dataset.threadId === '0') &&
        !el.matches('.forwarded,.is-sponsored,.service,.is-reply,.is-ephemeral,.no-forwards,[data-saved-from]') &&
        !el.querySelector('.bubble-name-forwarded,.reply,.spoiler,.spoiler-text,.is-spoiler,.bubble-sponsored-buttons') &&
        shown(el)).slice(-12)
  }
  const messageBody = el => el.querySelector(':scope > .bubble-content-wrapper > .bubble-content')
  const messageNode = body => body?.querySelector(':scope > .message')
  const picture = (root, selector, peer, inspect) => {
    if (!root || !shown(root)) return
    for (const media of root.querySelectorAll(selector)) {
      if (media.closest('[data-peer-id]')?.dataset.peerId !== peer || !shown(media) ||
          inspect && root.dataset.docId && media.closest('[data-doc-id]') !== root ||
          media.closest('.reply,.webpage,.reactions,.spoiler,.avatar-photo-thumbnail') ||
          !inspect && media.closest('.emoji-status')) continue
      const jpeg = webkPreview(media, inspect)
      if (jpeg) return jpeg
    }
  }
  const avatarSelector = 'img.avatar-photo,canvas.avatar-photo'
  const attachment = ':scope > .attachment:not(.is-spoiler):not(.document-container) :is(img.media-photo,canvas.media-photo,video.media-video,img.media-video),:scope > .attachment:is(img.media-photo,video.media-video)'
  const plain = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue
    if (node.nodeType !== Node.ELEMENT_NODE ||
        node.matches('.time,.reactions,.webpage,.attachment,.reply,.hide,[hidden],[inert],[aria-hidden=true]')) return ''
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return ''
    if (node.tagName === 'BR') return '\n'
    return Array.from(node.childNodes, plain).join('')
  }
  // A bubble shell, a time stamp or a media placeholder does not prove
  // that the post is ready. Track late text in the last three bubbles.
  const signature = (bubble, allowed) => {
    const body = messageBody(bubble)
    const node = messageNode(body)
    const canRead = allowed && node && shown(node) && !body.querySelector(':scope > .name:not([data-peer-id])')
    const stamp = Number(bubble.dataset.timestamp)
    const dated = Number.isSafeInteger(stamp) && stamp > 0 && stamp * 1000 <= Date.now()
    // Equal-length edits can arrive as the bubble is hydrated. Compare the
    // text locally; never include a snapshot in the metrics or timing hint.
    return [bubble.dataset.mid, canRead && dated ? clean(plain(node), 500) : '',
      !!bubble.querySelector('[aria-busy=true],.skeleton,.preloader-container'), dated ? stamp : 0]
  }
  const open = function* (peer) {
    const issue = blocked()
    if (issue) return { status: issue }
    if (!document.getElementById('column-center')) return { status: 'unsupported' }
    if (!header(peer)) location.hash = '#' + peer
    const started = Date.now()
    const end = started + 12000
    let clicked, pressed, ready, pane, previous, stableSince, titleAt, reopened
    let seen = false
    while (Date.now() < end) {
      const error = blocked()
      if (error) return { status: error }
      const title = header(peer)
      let nextCheck = Date.now() - started < 350 ? 67 : 85
      if (metrics && title && !seen) metrics[peer === id ? 'header' : 'feedHeader'] = Date.now() - started
      if (metrics && peer === id && !title) {
        const old = document.querySelectorAll('#column-center .chat.active .topbar .chat-info .user-title .peer-title[data-peer-id]')
        metrics.oldHeader = old.length === 1 && old[0].dataset.peerId !== peer
        metrics.wrongRoute = location.hash !== '#' + peer
      }
      if (title) {
        seen = true
        titleAt ??= Date.now()
      } else {
        titleAt = undefined
      }
      // Share the original 12s missing-header budget between both passes.
      // A visible header or a linked channel always gets the full window.
      if (peer === id && !seen && Date.now() - started >= (retry ? 9800 : 2200))
        return retry ? { status: 'unavailable', issue: 'peer' } : { status: 'deferred' }
      const current = title && profile(peer)
      if ((pane && current !== pane) || ((clicked || reopened) && !title)) return { status: 'unavailable', issue: 'changed' }
      if (current) {
        pane = current
        const now = Date.now()
        if (metrics && ready === undefined) {
          const prior = metrics[peer === id ? 'header' : 'feedHeader'] ?? 0
          metrics[peer === id ? 'panel' : 'feedPanel'] = Math.max(0, now - started - prior)
        }
        ready ??= now
        const chat = title.closest('.chat.active')
        const about = bio(pane)
        const link = peer === id && linked(pane)
        // Check only the linked broadcast for rendered posts. Never use
        // the conversation itself as a readiness signal for a person.
        const tail = peer !== id && broadcast(chat)
        const feedReady = !!tail && !!tail.closest('.bubbles.scrolled-down')
        const handleMatch = !isHandle(channel) || publicHandle(pane)?.toLowerCase() === channel.toLowerCase()
        const posts = feedReady ? tailOf(tail,peer).slice(-3).map(b=>signature(b, handleMatch)) : []
        // Web K's ContactActions renders this row only after the full
        // stranger profile has resolved. Test presence, never click or
        // read it. A username alone is available much earlier.
        const complete = peer === id && !!row(pane,
          '.row.row-with-icon.hover-danger-effect:has(.row-icon) .row-title.danger')
        const channelPending = peer === id && !link &&
          !!pane.querySelector('.personal-channel, .personal-channel-name')
        const incomplete = peer !== id && (!feedReady || !posts.length || posts.some(([,text,loading])=>!text || loading))
        if (metrics && incomplete) metrics.feedIncomplete = true
        const snapshot = JSON.stringify([about, link?.channelId, link?.channelTitle, complete, channelPending, feedReady, posts])
        const busy = pane.querySelector('.profile-name[aria-busy="true"], .personal-channel[aria-busy="true"]')
        if (previous !== snapshot || busy) {
          previous = snapshot
          stableSince = now
        }
        // An unconfirmed empty pane or incomplete channel keeps the long
        // grace period. A late transition must settle independently.
        let delay = 900
        if (peer === id) {
          if (channelPending) delay = 4200
          else if (complete) delay = about || link ? 240 : 420
          else if (!link && !about) delay = 4200
          else delay = about && link ? 550 : 700
        } else if (incomplete) delay = 3200
        else if (about) delay = posts.length === 3 ? 360 : 670
        else delay = 1300
        const quiet = complete && (about || link) ? 215 : peer === id ? 250 : 320
        if (!busy && now - ready >= delay && now - stableSince >= quiet) {
          if (metrics && complete && !channelPending) metrics.complete = true
          if (metrics && peer !== id && !incomplete) metrics.feedSettled = true
          if (metrics) metrics[peer === id ? 'settle' : 'feedSettle'] = now - ready
          return { pane, chat }
        }
        // Avoid sleeping an entire extra frame when the earliest possible
        // completion is close. An edit, a missing field or a spinner can
        // move this deadline later on any subsequent check.
        nextCheck = busy ? 85 : Math.min(85, Math.max(24, ready + delay - now, stableSince + quiet - now))
      } else if (title && document.body.classList.contains('is-right-column-shown')) {
        // A group roster can leave the right sidebar open with stale
        // content. Only use the exact verified topbar, once. Never read
        // an unrelated profile, or change a pane once accepted.
        if (Date.now() - titleAt >= 1200 && !reopened) {
          const names = document.querySelectorAll('#column-right .shared-media-container.active .profile-content .profile-name .peer-title[data-peer-id]')
          if (metrics && peer === id) {
            const scope = '#column-right .shared-media-container.active'
            metrics.noActive = !document.querySelector(scope)
            metrics.noProfile = !document.querySelector(scope + ' .profile-content')
            metrics.selfPanel = !!document.querySelector(scope + ' .profile-content.is-me')
            metrics.multipleNames = names.length > 1
            metrics.noIdentity = names.length === 0
            metrics.missingName = names.length !== 1
            metrics.wrongPane = names.length === 1 && names[0].dataset.peerId !== peer
            metrics.clipped = names.length === 1 && names[0].dataset.peerId === peer && !visible(names[0])
            metrics.reopened = true
          }
          reopened = true
          clicked = pressed = undefined
          if (names.length === 1 && names[0].dataset.peerId === peer && rendered(names[0]) && !visible(names[0])) {
            names[0].scrollIntoView({block:'nearest',behavior:'instant'})
          } else {
            title.closest('.chat-info').click()
          }
        }
      } else if (title) {
        const info = title.closest('.chat-info')
        if (!clicked) {
          clicked = Date.now()
          info.click()
          continue
        } else if (!pressed && Date.now() - clicked > 1200) {
          // Web K's touch layout listens to mousedown on the same header.
          pressed = true
          info.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
          info.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
        }
      }
      yield nextCheck
    }
    const issueAtEnd = blocked()
    return issueAtEnd ? { status: issueAtEnd } : { status: 'unavailable', issue: seen ? 'panel' : 'peer' }
  }

  // Web K exposes the set title in the status heading. The fallback emoji,
  // a Premium star and a collectible gift do not identify a sticker set.
  function* readPack(status, doc, pane, capture) {
    const title = value => {
      const name = value?.replace(/\s+/g,' ').trim()
      return name && clean(name,96) === name ? name : undefined
    }
    const inline = title(status.dataset.stickerSetTitle || status.dataset.emojiPackTitle)
    if (inline || !packs || pane.classList.contains('is-me') ||
        !status.matches('.emoji-status.clickable') || !visible(status) || blocked() ||
        document.querySelector('.popup.active, .popup-container')) return inline
    const hash = location.hash
    // Web K can replace a numeric profile URL with its own public handle
    // while rendering the dialog. Only allow the exact pair read from
    // this profile's username row, never a link from its description.
    const sameRoute = () => {
      if (hash === location.hash) return true
      if (!username || profileHandle(pane) !== username) return false
      const routes = ['#' + id, '#' + username.toLowerCase()]
      return routes.includes(hash.toLowerCase()) && routes.includes(location.hash.toLowerCase())
    }
    const current = () => sameRoute() && header(id) && profile(id) === pane &&
      pane.contains(status) && status.dataset.docId === doc &&
      status.closest('[data-peer-id]')?.dataset.peerId === id
    const until = Date.now() + 4800
    if (metrics) metrics.packStep = 'noDialog'
    status.click()
    while (Date.now() < until) {
      yield 85
      const issue = blocked()
      if (issue && issue !== 'dialog' || !sameRoute()) break
      // The exact heading can be temporarily hidden by the transition.
      // Wait inside the original deadline. Do not click until it matches.
      if (!current()) continue
      const dialogs = document.querySelectorAll('.popup-container')
      if (!dialogs.length) continue
      if (metrics) metrics.packStep = 'blocked'
      if (dialogs.length !== 1) break
      const box = dialogs[0]
      const popup = box.closest('.popup.active:not(.hiding)')
      if (!popup) continue
      let button, name, giftMatched = false
      if (popup.matches('.popup-premium')) {
        const tab = box.querySelector('.premium-promo-tab')
        const image = tab?.querySelector('.popup-premium-header-image-container.is-emoji-status')
        const heading = tab?.querySelector('.popup-premium-heading-text-container')
        const line = heading?.querySelector('[data-popup-title]') || heading?.firstElementChild
        const owners = line?.querySelectorAll('.peer-title[data-peer-id]')
        if (metrics) metrics.packStep = !image?.dataset.docId ? 'noImage' : 'noOwner'
        if (!image?.dataset.docId || !owners?.length || !rendered(line)) continue
        if (metrics) metrics.packStep = 'mismatch'
        if (image.dataset.docId !== doc || owners.length !== 1 || owners[0].dataset.peerId !== id) break
        // A hidden profile may have a blank first animation frame. A
        // larger frame is safe only within this exact verified heading.
        capture(image)
        const links = line.querySelectorAll('a')
        if (links.length === 1 && links[0].getAttribute('href') === '#' &&
            !links[0].closest('.peer-title') && rendered(links[0])) name = title(links[0].innerText)
        button = tab.querySelector(':scope > .popup-header > button.popup-close')
        if (metrics && button) metrics.packStep = 'unlinked'
      } else if (popup.matches('.popup-star-gift-info')) {
        const gift = box.querySelector('.popup-star-gift-info-container.is-collectible')
        const icons = gift?.querySelectorAll('.popup-star-gift-info-header [data-doc-id]')
        const icon = icons && Array.from(icons).find(icon=>icon.dataset.docId === doc)
        if (!icon) continue
        capture(icon)
        giftMatched = true
        button = gift.querySelector('button.popup-star-gift-info-close')
        if (metrics && button) metrics.packStep = 'gift'
      } else break
      // Only dismiss the matching detail view we opened in a hidden reader.
      // Never follow the set link, use Escape or interact with other dialogs.
      if (!button || button.disabled) break
      button.click()
      const closing = Date.now() + 1500
      while (box.isConnected && Date.now() < closing && !stop()) yield 85
      if (!blocked() && current()) {
        if (giftMatched) result.statusGift = true
        return name
      }
      break
    }
  }

  const user = yield* open(id)
  if (user.status) return user
  if (!header(id) || profile(id) !== user.pane) return { status: 'unavailable' }
  const username = profileHandle(user.pane)
  if (metrics) metrics.hasUsername = !!username
  const link = linked(user.pane)
  const about = bio(user.pane)
  // An empty/incomplete Web K panel does not prove that the profile
  // is blank. Keep it out of automatic archival until confirmed.
  const result = { status: 'ok', id, bio: about, ...(username ? { username } : {}), ...link,
    channelState: link ? 'available' : !about || user.pane.querySelector('.personal-channel') ? 'unknown' : 'none' }
  // Web K renders AddContact for a regular user outside the address book.
  // Absence of that row (including while loading) proves nothing. Read
  // positive membership separately in the owner's actual Contacts list.
  if (row(user.pane,'.row .tgico-addmember_filled') && !user.pane.classList.contains('is-me'))
    result.telegramContact = false
  const status = user.pane.querySelector('.profile-name .peer-title .emoji-status')
  if (status && shown(status) && status.closest('[data-peer-id]')?.dataset.peerId === id) {
    let brand
    const inspect = frame => {
      brand = webkStatusBrand(frame)
      return brand !== null
    }
    const frame = (root, peer) => picture(root,'canvas, img, video',peer,inspect)
    let icon = frame(status,id)
    const doc = status.dataset.docId
    if (/^[1-9]\d{0,19}$/.test(doc)) {
      result.statusDocId = doc
      const packStart = Date.now()
      if (metrics) metrics.packStep = 'skipped'
      const pack = yield* readPack(status, doc, user.pane, image => { icon ||= frame(image,undefined) })
      if (metrics) {
        if (pack) metrics.packStep = 'found'
        if (metrics.packStep !== 'skipped') metrics.packMs = Date.now() - packStart
      }
      // Check the original row again after the popup has settled. Only a
      // missing frame pays for up to two extra polls.
      for (let attempt=0; ;attempt++) {
        const issue = blocked()
        if (issue) return {status:issue}
        if (!header(id) || profile(id) !== user.pane || !user.pane.contains(status) ||
            status.closest('[data-peer-id]')?.dataset.peerId !== id || status.dataset.docId !== doc)
          return {status:'unavailable', issue:'changed'}
        icon ||= frame(status,id)
        if (icon || attempt >= 2 || !packs) break
        yield 85
      }
      if (pack) result.statusPackTitle = pack
    }
    if (icon) result.statusIcon = icon
    const label = clean(icon && brand || status.getAttribute('aria-label') || status.title ||
      status.querySelector('img[alt]')?.alt || status.dataset.stickerEmoji || '', 48)
    if (label) result.statusLabel = label
  }
  if (!link || channel === null || (webkGroupId(channel) && channel !== link.channelId)) return result
  const target = link.channelId
  const channelAvatar = picture(user.pane.querySelector('.personal-channel'), avatarSelector, target)
  const feedStarted = Date.now()
  const feed = yield* open(target)
  if (metrics) metrics.channel = Date.now() - feedStarted
  if (feed.status) return feed.status === 'unavailable' ? { ...result, channelState: 'unknown' } : feed
  const valid = () => header(target)?.closest('.chat.active') === feed.chat && profile(target) === feed.pane
  if (!valid()) return { status: 'unavailable' }
  const handle = publicHandle(feed.pane)
  if (isHandle(channel) && handle?.toLowerCase() !== channel.toLowerCase()) return result
  const area = broadcast(feed.chat)
  if (!area) return { ...result, channelState: 'unknown' }
  if (handle) result.channel = handle
  const avatar = channelAvatar || picture(header(target)?.closest('.chat-info'), avatarSelector, target)
  if (avatar) result.channelAvatar = avatar
  result.channelBio = bio(feed.pane)

  // Only the already rendered tail of this broadcast. No scrolling through
  // history, following links, revealing spoilers, copying protected posts or
  // reading a private conversation, discussion thread or quoted message.
  const posts = new Map()
  if (area.closest('.bubbles.scrolled-down')) {
    for (const bubble of tailOf(area,target)) {
      const stamp = Number(bubble.dataset.timestamp)
      if (!Number.isSafeInteger(stamp) || stamp <= 0 || stamp * 1000 > Date.now()) continue
      const body = messageBody(bubble)
      const message = messageNode(body)
      if (!body || message && !shown(message)) continue
      // Some forwarded-as-channel posts have a name but no sender peer ID.
      if (body.querySelector(':scope > .name:not([data-peer-id])')) continue
      const raw = message ? plain(message).trim() : ''
      const text = clean(raw, 500)
      const thumbnail = picture(body, attachment, target)
      if (!text && !thumbnail) continue
      // The channel owner and the author are different concepts. Anonymous
      // posts and truncated text are previews only, never employment evidence.
      const author = body.querySelector(':scope > .name[data-peer-id]')
      const authored = !!text && same(author, id) && same(author.querySelector('.peer-title'), id) && text === raw
      // Web K represents regular channel messages as 2^32 + server ID.
      // Keep fractional, temporary, ephemeral and unrecognised IDs unlinked.
      const mid = bubble.dataset.mid
      const serverId = Number(mid) - 0x100000000
      const exact = /^[1-9]\d{9}$/.test(mid) && serverId > 0 && serverId <= 0x7fffffff
      posts.set(mid, { text, date: new Date(stamp * 1000).toISOString(), authored,
        ...(thumbnail ? {thumbnail} : {}),
        ...(exact ? { serverId } : {}) })
    }
  }
  result.channelPosts = [...posts.values()].sort((a, b) => b.date.localeCompare(a.date) ||
    (b.serverId ?? 0) - (a.serverId ?? 0)).slice(0, 3)
  const error = blocked()
  return error || !valid() ? { status: error || 'unavailable' } : result
}
