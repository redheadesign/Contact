// Runs only after the user chose this group. Web K's profile pairs a localized
// tab strip with ordered panes (sharedMedia.tsx, appSearchSuper.ts). Never click
// a member: that would open a private conversation, not just a profile.
async function webkRoster(id, cancelled, idsOnly = false, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const people = new Map()
  const rows = new WeakMap()
  let photoBudget = 16 * 1024 * 1024
  let avatarsLimited = false
  const finish = (status) => ({
    status,
    members: status === 'ok' || status === 'partial' ? [...people.values()] : [],
    ...(avatarsLimited && (status === 'ok' || status === 'partial') ? { avatarsLimited: true } : {}),
  })
  if (!/^-[1-9]\d{0,15}$/.test(id)) return finish('unavailable')
  const start = Date.now()
  const visible = (el) =>
    !!el?.getClientRects().length &&
    !el.closest('[hidden],[inert],[aria-hidden="true"],.hide,.search-super-ghost') &&
    getComputedStyle(el).visibility === 'visible'
  const profile = () => {
    if (!document.body?.classList.contains('is-right-column-shown') ||
      document.body.matches('.has-auth-pages,.deactivated') ||
      document.querySelector('.passcode-lock-screen:not(.passcode-lock-screen--hidden)')) return
    const panes = document.querySelectorAll('#column-right .shared-media-container.active')
    if (panes.length !== 1 || !visible(panes[0])) return
    const title = panes[0].querySelector('.profile-name .peer-title[data-peer-id]')
    if (title?.dataset.peerId !== id || Number(title.dataset.threadId)) return
    return panes[0]
  }
  const pair = (pane) => {
    const group = pane.querySelector('.search-super')
    const nav = group?.querySelector('.search-super-tabs')
    const pages = group?.querySelector('.search-super-tabs-container')
    if (!nav || !pages || nav.childElementCount !== pages.childElementCount) return
    const panel = pages.querySelector(':scope > .search-super-container-members')
    if (!panel) return
    const tab = nav.children[Array.prototype.indexOf.call(pages.children, panel)]
    if (!tab?.matches('.menu-horizontal-div-item,[role="tab"]')) return
    return { tab, panel }
  }

  let pane, target, clicked, hiddenSince
  for (;;) {
    if (cancelled()) return finish('cancelled')
    const current = profile()
    if (pane && current !== pane) return finish('unavailable')
    pane = current
    target = pane && pair(pane)
    if (target) {
      const { tab, panel } = target
      if (tab.matches('.hide,[hidden],[aria-disabled="true"]')) {
        hiddenSince ??= Date.now()
        if (Date.now() - hiddenSince > 1200) return finish('hidden')
      } else {
        hiddenSince = undefined
        if (panel.matches('.active') && visible(panel) && !panel.matches('.is-holding')) break
        if (!clicked && !tab.matches('.active') && visible(tab)) {
          // Wait for Web K to select its default tab before moving off it.
          if (tab.parentElement.querySelector(':scope > .active')) {
            tab.click()
            clicked = Date.now()
          }
        } else if (clicked && !tab.matches('.active') && visible(tab) && Date.now() - clicked > 850) {
          // Touch builds listen on mousedown instead of click.
          tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
          clicked = Infinity
        }
      }
    }
    if (Date.now() - start > 7000) return finish(pane ? 'unsupported' : 'unavailable')
    await wait(120)
  }

  const { tab, panel } = target
  const scroll = panel.closest('.scrollable-y')
  if (!scroll || !pane.contains(scroll)) return finish('unsupported')
  const count = () => {
    const text = pane.querySelector('.profile-subtitle-status')?.textContent || ''
    const match = text.match(/^\s*([\d\s,.'’]+)\s+(?:members?\b|участник(?:а|ов)?(?=\s|,|$))/i)
    return match && Number(match[1].replace(/\D/g, ''))
  }
  const readRows = (list) => {
    for (const row of list.querySelectorAll('.chatlist-chat[data-peer-id]')) {
      const uid = row.dataset.peerId
      // The ID-only preparation revisits a growing list as Web K appends
      // pages. Don't force layout on thousands of already verified rows.
      // A recycled node with a new ID must still pass every identity check.
      if (idsOnly && people.has(uid)) continue
      const current = rows.get(row)
      // Some builds render the username or a labelled bio after the name.
      if (current?.id === uid && (current.username || !row.querySelector('.dialog-subtitle .username')) &&
          (current.bio || !row.querySelector('.dialog-subtitle .bio, .dialog-subtitle .user-bio'))) continue
      if (!/^[1-9]\d{0,15}$/.test(uid) || Number(uid) >= 2 ** 52 || !visible(row)) continue
      const title = row.querySelector('.dialog-title .peer-title, .user-title .peer-title')
      if (!visible(title) || (title.dataset.peerId && title.dataset.peerId !== uid)) continue
      if (idsOnly) {
        people.set(uid, {id: uid})
        if (people.size >= 10000) break
        continue
      }
      const label = title.querySelector('.peer-title-inner') || title
      const name = label.innerText.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .replace(/\s+/g, ' ').trim()
      if (!name) continue
      const member = people.get(uid) || { id: uid, name: Array.from(name).slice(0, 128).join('') }
      const subtitle = row.querySelector('.dialog-subtitle')
      const own = (node) => visible(node) && node.closest('.chatlist-chat') === row &&
        node.closest('[data-peer-id]')?.dataset.peerId === uid
      const bio = subtitle?.querySelector('.bio, .user-bio')
      if (own(bio)) {
        const text = bio.innerText.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()
        if (text) member.bio = Array.from(text).slice(0, 256).join('')
      }
      const sub = subtitle?.querySelector('.username') || (!bio && subtitle)
      const handle = sub && own(sub) && !sub.closest('.bio, .user-bio') &&
        sub.innerText.trim().match(/^@([a-z][a-z0-9_]{2,31})$/i)
      if (handle) member.username = handle[1]
      people.set(uid, member)
      rows.set(row, member)
      if (people.size >= 10000) break
    }
  }

  // Web K loads photos lazily. Revisit rendered photos even after a row's
  // title was indexed. Never fetch a URL, open a user, or copy a story ring,
  // stripped preview, initials, badges, message images or the original file.
  const canvas = document.createElement('canvas')
  canvas.height = 64
  const unavailable = new WeakSet()
  let lastPhoto = 0
  const readPhotos = (list) => {
    const root = '.dialog-avatar[data-peer-id]'
    for (const media of list.querySelectorAll(
      root + ' img.avatar-photo:not(.avatar-photo-thumbnail), ' +
      root + ' canvas.avatar-photo:not(.avatar-photo-thumbnail)',
    )) {
      const row = media.closest('.chatlist-chat')
      const member = rows.get(row)
      if (!member || member.avatar || unavailable.has(media) || row.dataset.peerId !== member.id ||
          media.closest(root).dataset.peerId !== member.id || !visible(media) ||
          getComputedStyle(media).opacity === '0') continue
      if (photoBudget <= 0) { avatarsLimited = true; break }
      try {
        let w = media.width, h = media.height
        if (media instanceof HTMLImageElement) {
          if (!media.complete || !media.currentSrc) continue
          const src = media.currentSrc
          if (!/^data:image\/(?:jpeg|webp|png);base64,/i.test(src)) {
            const url = new URL(src)
            if (!['https:', 'blob:'].includes(url.protocol) || url.origin !== 'https://web.telegram.org')
              continue
          }
          w = media.naturalWidth
          h = media.naturalHeight
        }
        const side = Math.min(w, h)
        if (side < 16 || Math.max(w, h) > 8192) continue
        // Reset the canvas before every draw, including after a tainted image.
        canvas.width = 64
        const ctx = canvas.getContext('2d', { alpha: false })
        ctx.drawImage(media, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 64, 64)
        let data = canvas.toDataURL('image/jpeg', 0.74)
        if (data.length > 4096) data = canvas.toDataURL('image/jpeg', 0.45)
        if (!data.startsWith('data:image/jpeg;base64,') || data.length > 4096 ||
            data.length > photoBudget) {
          unavailable.add(media)
          avatarsLimited = true
          continue
        }
        member.avatar = data
        photoBudget -= data.length
        lastPhoto = Date.now()
      } catch {
        // Some renderers disallow reading a cross-origin canvas. Keep the name.
        unavailable.add(media)
        avatarsLimited = true
      }
    }
  }

  let lastProgress = Date.now()
  let expected = 0
  let previousTop = -1
  while (Date.now() - start < 60000) {
    if (cancelled()) return finish('cancelled')
    if (profile() !== pane || !panel.isConnected || !panel.matches('.active') || !visible(panel))
      return finish('unavailable')
    if (tab.matches('.hide,[hidden],[aria-disabled="true"]')) return finish('hidden')
    expected = Math.max(expected, count() || 0)
    const list = [...panel.querySelectorAll('.search-super-content-members .chatlist')].find(visible)
    if (list) {
      const size = people.size
      if (previousTop === -1) {
        // A previously opened virtual list may start half-way down.
        scroll.scrollTop = 0
      }
      readRows(list)
      if (!idsOnly) readPhotos(list)
      if (people.size >= 10000) return finish('partial')
      if (size !== people.size || previousTop !== scroll.scrollTop) lastProgress = Date.now()
      previousTop = scroll.scrollTop
      const bottom = scroll.scrollHeight - scroll.clientHeight
      const idle = Date.now() - lastProgress
      const lazyPhotos = !idsOnly && !!list.querySelector('.dialog-avatar[data-peer-id]')
      if (bottom - scroll.scrollTop > 2) {
        // SortedUserList keeps rendered rows. For a virtualized variant step
        // through overlapping viewports so no recycled entries are lost.
        const virtual = list.closest('.virtual-chatlist') || list.querySelector('.virtual-chatlist')
        // Pass through each viewport so Web K itself can render the photos.
        // Preserve enough time at the end for the rest of a long member list.
        const stepPhotos = lazyPhotos && Date.now() - start < 45000 && photoBudget > 0
        if (lazyPhotos && !stepPhotos) avatarsLimited = true
        scroll.scrollTop = virtual || stepPhotos
          ? scroll.scrollTop + Math.max(1, scroll.clientHeight * 0.8) : bottom
      } else if (people.size && idle >= (lazyPhotos ? 950 : 450) && expected &&
                 people.size === expected && (Date.now() - lastPhoto >= 600 || idle >= 4000)) {
        return finish('ok')
      }
    }
    // Neither a stable bottom nor a tab label proves that Telegram exposed
    // everyone. Return a partial list when the count is missing or larger.
    if (Date.now() - lastProgress > (people.size ? 4000 : 7000))
      return finish(people.size ? 'partial' : 'unavailable')
    await wait(100)
  }
  return finish(people.size ? 'partial' : 'unavailable')
}
