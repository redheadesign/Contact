// Runs only after the user chose this group. Web K's profile pairs a localized
// tab strip with ordered panes (sharedMedia.tsx, appSearchSuper.ts). Never click
// a member: that would open a private conversation, not just a profile.
async function webkRoster(id, cancelled) {
  const people = new Map()
  const finish = (status) => ({
    status,
    members: status === 'ok' || status === 'partial' ? [...people.values()] : [],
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
    await new Promise((resolve) => setTimeout(resolve, 120))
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
      if (!/^[1-9]\d{0,15}$/.test(uid) || Number(uid) >= 2 ** 52 || people.has(uid) || !visible(row)) continue
      const title = row.querySelector('.dialog-title .peer-title, .user-title .peer-title')
      if (!visible(title) || (title.dataset.peerId && title.dataset.peerId !== uid)) continue
      const label = title.querySelector('.peer-title-inner') || title
      const name = label.innerText.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .replace(/\s+/g, ' ').trim()
      if (!name) continue
      const member = { id: uid, name: Array.from(name).slice(0, 128).join('') }
      const sub = row.querySelector('.dialog-subtitle .username') || row.querySelector('.dialog-subtitle')
      const handle = visible(sub) && sub.innerText.trim().match(/^@([a-z][a-z0-9_]{0,31})$/i)
      if (handle) member.username = handle[1]
      people.set(uid, member)
      if (people.size >= 10000) break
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
      if (people.size >= 10000) return finish('partial')
      if (size !== people.size || previousTop !== scroll.scrollTop) lastProgress = Date.now()
      previousTop = scroll.scrollTop
      const bottom = scroll.scrollHeight - scroll.clientHeight
      const idle = Date.now() - lastProgress
      if (bottom - scroll.scrollTop > 2) {
        // SortedUserList keeps rendered rows. For a virtualized variant step
        // through overlapping viewports so no recycled entries are lost.
        const virtual = list.closest('.virtual-chatlist') || list.querySelector('.virtual-chatlist')
        scroll.scrollTop = virtual ? scroll.scrollTop + Math.max(1, scroll.clientHeight * 0.8) : bottom
      } else if (people.size && idle >= 450 && expected && people.size === expected) {
        return finish('ok')
      }
    }
    // Neither a stable bottom nor a tab label proves that Telegram exposed
    // everyone. Return a partial list when the count is missing or larger.
    if (Date.now() - lastProgress > (people.size ? 4000 : 7000))
      return finish(people.size ? 'partial' : 'unavailable')
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return finish(people.size ? 'partial' : 'unavailable')
}
