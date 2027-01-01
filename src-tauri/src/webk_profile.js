// One authorized profile per job. Use only Web K's rendered profile pane and,
// when separately allowed, its own PersonalChannel row (peerProfile.tsx).
// Opening #peer may mark that dialog read. Never inspect a user's chat body.
async function webkProfile(id, channel, stop, wait = () => new Promise(resolve => setTimeout(resolve, 120)), retry = true, metrics) {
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
  const open = async peer => {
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
        const tail = peer !== id && chat.querySelector(
          '.bubbles.scrolled-down .bubbles-inner.is-broadcast:not(.bubbles-remover)')
        const feedReady = !!tail && visible(tail)
        const posts = feedReady
          ? tail.querySelectorAll('.bubble.channel-post[data-peer-id][data-mid][data-timestamp]') : []
        // Web K's ContactActions renders this row only after the full
        // stranger profile has resolved. Test presence, never click or
        // read it. A username alone is available much earlier.
        const complete = peer === id && !!row(pane,
          '.row.row-with-icon.hover-danger-effect:has(.row-icon) .row-title.danger')
        const channelPending = peer === id && !link &&
          !!pane.querySelector('.personal-channel, .personal-channel-name')
        const lastMessage = !!posts.length && !!posts[posts.length - 1].querySelector('.message')
        const snapshot = JSON.stringify([about, link?.channelId, link?.channelTitle, complete, channelPending, feedReady, lastMessage,
          posts.length, posts[posts.length - 1]?.dataset.mid])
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
          else if (complete) delay = 420
          else if (!link && !about) delay = 4200
          else delay = about && link ? 550 : 700
        } else if (!feedReady || !posts.length) delay = 3200
        else if (lastMessage && about) delay = 350
        if (!busy && now - ready >= delay && now - stableSince >= 250) {
          if (metrics && complete && !channelPending) metrics.complete = true
          if (metrics) metrics[peer === id ? 'settle' : 'feedSettle'] = now - ready
          return { pane, chat }
        }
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
      await wait()
    }
    const issueAtEnd = blocked()
    return issueAtEnd ? { status: issueAtEnd } : { status: 'unavailable', issue: seen ? 'panel' : 'peer' }
  }

  const user = await open(id)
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
  if (!link || channel === null || (webkGroupId(channel) && channel !== link.channelId)) return result
  const target = link.channelId
  const feedStarted = Date.now()
  const feed = await open(target)
  if (metrics) metrics.channel = Date.now() - feedStarted
  if (feed.status) return feed.status === 'unavailable' ? { ...result, channelState: 'unknown' } : feed
  const valid = () => header(target)?.closest('.chat.active') === feed.chat && profile(target) === feed.pane
  if (!valid()) return { status: 'unavailable' }
  const handle = publicHandle(feed.pane)
  if (isHandle(channel) && handle?.toLowerCase() !== channel.toLowerCase()) return result
  const area = feed.chat.querySelector('.bubbles .bubbles-inner.is-broadcast:not(.bubbles-remover)')
  if (!visible(area)) return { ...result, channelState: 'unknown' }
  if (handle) result.channel = handle
  result.channelBio = bio(feed.pane)

  // Only the already rendered tail of this broadcast. No scrolling through
  // history, following links, revealing spoilers, copying protected posts or
  // reading a private conversation, discussion thread or quoted message.
  const posts = new Map()
  if (area.closest('.bubbles.scrolled-down')) {
    for (const bubble of area.querySelectorAll('.bubble.channel-post[data-peer-id][data-mid][data-timestamp]')) {
      if (bubble.dataset.peerId !== target || !visible(bubble) ||
          bubble.matches('.forwarded,.is-sponsored,.service,.is-reply,.is-ephemeral,.no-forwards,[data-saved-from]') ||
          bubble.querySelector('.bubble-name-forwarded,.reply,.spoiler,.spoiler-text,.is-spoiler,.bubble-sponsored-buttons')) continue
      const stamp = Number(bubble.dataset.timestamp)
      if (!Number.isSafeInteger(stamp) || stamp <= 0 || stamp * 1000 > Date.now()) continue
      const body = bubble.querySelector(':scope > .bubble-content-wrapper > .bubble-content')
      const message = body?.querySelector(':scope > .message')
      if (!visible(message)) continue
      // Some forwarded-as-channel posts have a name but no sender peer ID.
      if (body.querySelector(':scope > .name:not([data-peer-id])')) continue
      const plain = node => {
        if (node.nodeType === Node.TEXT_NODE) return node.nodeValue
        if (node.nodeType !== Node.ELEMENT_NODE ||
            node.matches('.time,.reactions,.webpage,.attachment,.reply,.hide,[hidden],[inert],[aria-hidden=true]')) return ''
        const style = getComputedStyle(node)
        if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0') return ''
        if (node.tagName === 'BR') return '\n'
        return Array.from(node.childNodes, plain).join('')
      }
      const raw = plain(message).trim()
      const text = clean(raw, 500)
      if (!text) continue
      // The channel owner and the author are different concepts. Anonymous
      // posts and truncated text are previews only, never employment evidence.
      const author = body.querySelector(':scope > .name[data-peer-id]')
      const authored = same(author, id) && same(author.querySelector('.peer-title'), id) && text === raw
      // Web K represents regular channel messages as 2^32 + server ID.
      // Keep fractional, temporary, ephemeral and unrecognised IDs unlinked.
      const mid = bubble.dataset.mid
      const serverId = Number(mid) - 0x100000000
      const exact = /^[1-9]\d{9}$/.test(mid) && serverId > 0 && serverId <= 0x7fffffff
      posts.set(mid, { text, date: new Date(stamp * 1000).toISOString(), authored,
        ...(exact ? { serverId } : {}) })
    }
  }
  result.channelPosts = [...posts.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3)
  const error = blocked()
  return error || !valid() ? { status: error || 'unavailable' } : result
}
