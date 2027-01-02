// Runs in a short-lived closure in the Web K window. Only dialog titles and
// their rendered avatars in the active folder, plus the selected header.
// Web K renders negative chat peer IDs and positive user IDs (dialogElement.ts).
function webkGroupId(id) {
  return typeof id === 'string' && /^-[1-9]\d{0,15}$/.test(id) && Number(id) > -(2 ** 52)
}

function webkGroupsLocked() {
  return !document.body || document.body.matches('.has-auth-pages, .deactivated') ||
    !!document.querySelector('.passcode-lock-screen:not(.passcode-lock-screen--hidden)')
}

function webkGroupVisible(element) {
  if (!element || element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0 &&
    rect.left < innerWidth && rect.right > 0 && getComputedStyle(element).visibility === 'visible'
}

// Shared by the profile reader and the short-lived source preparation.
// Never dismiss a blocker or continue after a rate limit.
function webkBlocker(metrics) {
  if (webkGroupsLocked()) return 'login'
  const alert = document.querySelector('.toasts-container .toast.is-visible, .popup-container .popup-description')
  if (webkGroupVisible(alert)) {
    if (metrics) metrics.toast = true
    if (/flood[_\s-]*wait|too (?:many|often)|try again (?:later|in)|слишком (?:много|часто)|повторите (?:попытку )?(?:позже|через)/i.test(alert.innerText))
      return 'limited'
  }
  if (navigator.onLine === false && location.origin === 'https://web.telegram.org') return 'offline'
  if (webkGroupVisible(document.querySelector('.popup-container'))) return 'dialog'
}

function webkGroupFolder() {
  const left = document.getElementById('column-left')
  if (!left) return
  // The Archive has its own scrollable. Never scan global search results,
  // hidden folders, the topics view, or the right-hand sidebar as dialogs.
  const candidates = left.querySelectorAll(
    '.sidebar-slider-item.active [data-filter-id="1"], #chatlist-container.active #folders-container > .folders-scrollable.active',
  )
  return Array.from(candidates).find(folder => {
    if (!webkGroupVisible(folder) || folder.closest('.sidebar-slider-item:not(.active)')) return false
    const r = folder.getBoundingClientRect()
    return folder.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  })
}

// A virtual row may still display the previous dialog's image. Check both
// owners and the title. Never follow an image URL or read a message preview.
function webkGroupPhoto(row, id) {
  const root = row.querySelector('.dialog-avatar[data-peer-id="' + id + '"],.avatar[data-peer-id="' + id + '"]')
  const media = root?.querySelector('img.avatar-photo:not(.avatar-photo-thumbnail), canvas.avatar-photo:not(.avatar-photo-thumbnail)')
  if (!media || media.closest('.chatlist-chat') !== row ||
      media.closest('[data-peer-id]')?.dataset.peerId !== id ||
      !webkGroupVisible(media) || getComputedStyle(media).opacity === '0') return
  return webkPreview(media)
}

function webkGroupPortrait(id) {
  const top = document.querySelectorAll('#column-center .chat.active .topbar .chat-info')
  if (top.length !== 1 || !webkGroupVisible(top[0]) ||
      top[0].querySelector('.user-title .peer-title[data-peer-id]')?.dataset.peerId !== id) return
  for (const media of top[0].querySelectorAll('img.avatar-photo,canvas.avatar-photo')) {
    if (!webkGroupVisible(media) || media.matches('.avatar-photo-thumbnail') ||
        media.closest('[data-peer-id]')?.dataset.peerId !== id || getComputedStyle(media).opacity === '0') continue
    const preview=webkPreview(media)
    if (preview) return preview
  }
}

// Scan only Web K's own Contacts tab. Do not select contacts, read captions,
// request phone numbers or interpret a missing virtual row as a negative.
async function webkAddressBook(cancelled,wait) {
  const ids=new Set()
  let stage=0, panel, menu
  const finish=()=>({status:stage===6?'ok':'partial',stage,saved:[...ids]})
  const single=(root,sel)=>{
    const matches=Array.from(root.querySelectorAll(sel)).filter(webkGroupVisible)
    if (matches.length===1) return matches[0]
  }
  const left=document.getElementById('column-left')
  if (!left || cancelled() || webkBlocker() || left.querySelector('#contacts-container.active') ||
      document.querySelector('.btn-menu.active')) return finish()
  const toggle=single(left,'.sidebar-tools-button.btn-menu-toggle')
  if (!toggle) return finish()
  const until=async (read,press,unchanged)=>{
    if(press) press.click()
    for(let i=0;i<40&&!cancelled()&&!webkBlocker();i++){
      const value=read()
      if (value) return value
      // Touch builds may listen on mousedown. Never press a second time
      // once the original control or its menu has started transitioning.
      if(i===12 && press && webkGroupVisible(press) && unchanged())
        press.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0}))
      await wait(96)
    }
  }
  const opened=()=>toggle.classList.contains('menu-open') || toggle.querySelector('.btn-menu.active') ||
    toggle.classList.contains('active') || toggle.getAttribute('aria-expanded')==='true'
  const bookEntry=item=>{
    if(!webkGroupVisible(item) || item.closest('.btn-menu')!==menu ||
       item.matches('.disabled,.hide,[aria-disabled="true"],[aria-haspopup]'))return false
    // Recent Web K draws icon glyphs as text, with no tgico-user class.
    // A bot, account or arbitrary label called "Contacts" is not this action.
    const icon=item.querySelector(':scope > .btn-menu-item-icon.tgico-user, :scope > .btn-menu-item-icon.tgico')
    if(!icon || icon.children.length || icon.matches('.is-external,.btn-menu-item-icon-right,.btn-menu-item-avatar'))return false
    const label=item.querySelector(':scope > .btn-menu-item-text')?.textContent?.trim()
    if(!label)return icon.classList.contains('tgico-user')
    return /^(?:контакты|contacts|kontakte|contactos|contatti|контакти|контактілер|kişiler|contatos|联系人|聯絡人|連絡先|연락처|جهات الاتصال)$/iu.test(label)
  }
  try {
    stage=1
    const target=await until(()=>{
      if(!opened())return
      menu=single(toggle,'.btn-menu.active') || single(document,'.btn-menu.active')
      if(!menu)return
      stage=7
      const entries=Array.from(menu.querySelectorAll('.btn-menu-item')).filter(bookEntry)
      if(entries.length===1)return entries[0]
    },toggle,()=>!opened() && !document.querySelector('.btn-menu.active'))
    if (!target || target.closest('.btn-menu')!==menu || target.matches('.disabled,.hide,[aria-disabled="true"]') ||
        cancelled() || webkBlocker()) return finish()
    stage=2
    panel=await until(()=>single(left,'#contacts-container.active'),target,
      ()=>opened() && menu?.matches('.btn-menu.active') && bookEntry(target) && !left.querySelector('#contacts-container.active'))
    if(!panel) return finish()
    stage=3
    const list=await until(()=>single(panel,'.chatlist.virtual-chatlist, .chatlist:not(.virtual-chatlist)'))
    const scroll=list?.closest('.scrollable')
    if(!scroll || !panel.contains(scroll) || !webkGroupVisible(scroll)) return finish()
    stage=4
    const end=Date.now()+24000
    const base=scroll.scrollTop
    let tail=0
    scroll.scrollTop=0
    while(!cancelled() && !webkBlocker() && Date.now()<end && ids.size<10000) {
      await wait(95)
      if(cancelled() || webkBlocker() || !panel.matches('#contacts-container.active') ||
         !panel.contains(list) || panel.querySelector('input')?.value?.trim()) break
      const before=ids.size
      for (const row of list.querySelectorAll('.chatlist-chat[data-peer-id]')) {
        const id=row.dataset.peerId
        if(!/^[1-9]\d{0,15}$/.test(id) || Number(id)>=2**52 || row.hasAttribute('data-thread-id') ||
           !webkGroupVisible(row) || row.closest('.chatlist')!==list) continue
        const owner=row.querySelector('.user-title .peer-title[data-peer-id]')
        if (owner?.dataset.peerId===id && webkGroupVisible(owner)) ids.add(id)
        if (ids.size>=10000) break
      }
      if(ids.size) stage=5
      const max=scroll.scrollHeight-scroll.clientHeight
      if(scroll.scrollTop>=max-1){
        if(before!==ids.size) tail=0
        tail ||= Date.now()
        if(Date.now()-tail>1350 && ids.size){stage=6;break}
        if(!ids.size && Date.now()-tail>3200)break
      }else{
        tail=0
        scroll.scrollTop=Math.min(max,scroll.scrollTop+Math.max(1,scroll.clientHeight*.65))
      }
    }
    if (panel.contains(scroll)) scroll.scrollTop=base
    return finish()
  } finally {
    if(!cancelled() && !webkBlocker()){
      if (panel?.matches('#contacts-container.active')) {
        const back=single(panel,'.sidebar-header .sidebar-close-button, .sidebar-header .btn-icon.tgico-back')
        if(back)await until(()=>!panel.matches('#contacts-container.active'),back,()=>panel.contains(back))
      } else if(menu && webkGroupVisible(menu) && menu.matches('.btn-menu.active') && opened()) {
        await until(()=>!menu.matches('.btn-menu.active'),toggle,()=>opened())
      }
    }
  }
}

// Only resample a rendered frame. Never request media or follow its URL.
function webkPreview(media, inspect) {
  try {
    let width = media.width, height = media.height
    if (media instanceof HTMLImageElement) {
      if (!media.complete || !media.currentSrc) return
      if (!/^data:image\/(?:jpeg|png|webp);base64,/i.test(media.currentSrc)) {
        const url = new URL(media.currentSrc)
        if (!['https:', 'blob:'].includes(url.protocol) || url.origin !== 'https://web.telegram.org') return
      }
      width = media.naturalWidth
      height = media.naturalHeight
    } else if (media instanceof HTMLVideoElement) {
      if (media.readyState < 2 || !media.currentSrc) return
      const url = new URL(media.currentSrc)
      if (!['https:', 'blob:'].includes(url.protocol) || url.origin !== 'https://web.telegram.org') return
      width = media.videoWidth
      height = media.videoHeight
    } else if (!(media instanceof HTMLCanvasElement)) return
    const side = Math.min(width, height)
    if (side < 16 || Math.max(width, height) > 8192) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const ctx = canvas.getContext('2d')
    ctx.drawImage(media, (width - side)/2, (height - side)/2, side, side, 0, 0, 64, 64)
    if (inspect && !inspect(ctx.getImageData(0,0,64,64).data)) return
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,64,64)
    const avatar = canvas.toDataURL('image/jpeg', 0.68)
    if (avatar.length <= 4096 && avatar.startsWith('data:image/jpeg;base64,')) return avatar
  } catch {
    // A cross-origin image or an unmounted row still has a usable title.
  }
}

async function webkGroups(cancelled, skipPhotos = false, wait) {
  const found = new Map()
  let photoBudget = skipPhotos ? 0 : 768 * 1024
  const missing = new Set()
  const end = Date.now() + 30000
  const finish = status => ({ status, groups: ['ok', 'partial'].includes(status) ? [...found.values()] : [] })
  const frame = skipPhotos ? 64 : 110
  const pause = () => wait ? wait(frame) : new Promise(resolve => setTimeout(resolve, frame))
  let folder
  for (let tries = 0; tries < Math.ceil(2750 / frame); ++tries) {
    if (cancelled()) return finish('cancelled')
    if (webkGroupsLocked()) return finish('login')
    folder = webkGroupFolder()
    if (folder?.querySelector('.chatlist .chatlist-chat[data-peer-id]')) break
    await pause()
  }
  if (cancelled()) return finish('cancelled')
  if (webkGroupsLocked()) return finish('login')
  if (!folder?.querySelector('.chatlist')) return finish('unsupported')
  const start = folder.scrollTop
  let bottomSince = 0
  let blankSince = 0
  let partial = false
  let recognized = false
  try {
    folder.scrollTop = 0
    while (Date.now() < end) {
      await pause()
      if (cancelled()) return finish('cancelled')
      if (webkGroupsLocked()) return finish('login')
      if (webkGroupFolder() !== folder) return finish('partial')
      const bounds = folder.getBoundingClientRect()
      // A virtual list can reserve its entire height before its next rows
      // exist. Wait at a blank viewport rather than skipping unloaded groups.
      // For non-group rows only the presence of a painted box is relevant.
      const painted = Array.from(folder.querySelectorAll('.chatlist .chatlist-chat[data-peer-id]'))
        .some(row => {
          const r = row.getBoundingClientRect()
          return r.bottom > bounds.top && r.top < bounds.bottom && webkGroupVisible(row)
        })
      if (!painted) {
        blankSince ||= Date.now()
        if (Date.now() - blankSince > 2400) return finish(recognized ? 'partial' : 'unsupported')
        continue
      }
      blankSince = 0
      recognized = true
      for (const row of folder.querySelectorAll('.chatlist .chatlist-chat[data-peer-id^="-"]')) {
        const id = row.dataset.peerId
        if (!webkGroupId(id) || row.hasAttribute('data-thread-id') ||
            row.hasAttribute('data-monoforum-parent-peer-id') || row.dataset.sponsored === 'true') continue
        const r = row.getBoundingClientRect()
        if (r.bottom <= bounds.top || r.top >= bounds.bottom || !webkGroupVisible(row)) continue
        // The subtitle can contain another peer's name or a message. Never
        // fall back to the row text, even when Web K is still rendering.
        const name = row.querySelector('.user-title .peer-title[data-peer-id]')
        if (name?.dataset.peerId !== id || !webkGroupVisible(name)) {
          if (!found.has(id)) missing.add(id)
          continue
        }
        const full = (name.querySelector('.peer-title-inner') || name).innerText
          .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
          .replace(/\s+/g, ' ').trim()
        const title = full.slice(0, 128).replace(/[\ud800-\udbff]$/, '').trim()
        if (full !== title) partial = true
        if (!title) {
          if (!found.has(id)) missing.add(id)
          continue
        }
        missing.delete(id)
        if (!found.has(id) && found.size >= 1000) return finish('partial')
        // Web K shares the same row template for broadcast channels and
        // groups. A forum is a group. Keep ambiguous candidates labelled.
        const forum = row.querySelector('.dialog-avatar.is-forum, .avatar.is-forum')
        const chat = forum ? { id, title } : { id, title, uncertain: true }
        const previous = found.get(id)?.avatar
        if (previous) chat.avatar = previous
        else if (photoBudget >= 1024) {
          const avatar = webkGroupPhoto(row, id)
          if (avatar && avatar.length <= photoBudget) {
            chat.avatar = avatar
            photoBudget -= avatar.length
          }
        }
        found.set(id, chat)
      }
      const max = folder.scrollHeight - folder.clientHeight
      if (folder.scrollTop >= max - 1) {
        // Web K appends another page after reaching the apparent bottom.
        bottomSince ||= Date.now()
        if (Date.now() - bottomSince >= 1650) {
          return finish(partial || missing.size ? 'partial' : 'ok')
        }
      } else {
        bottomSince = 0
        folder.scrollTop = Math.min(max, folder.scrollTop + Math.max(1, folder.clientHeight * 0.72))
      }
    }
    return finish('partial')
  } finally {
    if (!webkGroupsLocked() && folder === webkGroupFolder()) folder.scrollTop = start
  }
}

async function webkOpenGroup(id, cancelled, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  if (cancelled()) return 'cancelled'
  if (!webkGroupId(id) || webkGroupsLocked() || !document.getElementById('column-center')) return 'unavailable'
  const end = Date.now() + 12000
  const header = () => {
    const names = document.querySelectorAll(
      '#column-center .chat.active .topbar .chat-info .user-title .peer-title[data-peer-id]',
    )
    return Array.from(names).find(name =>
      name.dataset.peerId === id && (!name.dataset.threadId || name.dataset.threadId === '0') && webkGroupVisible(name))
  }
  const profile = () => {
    if (!document.body.classList.contains('is-right-column-shown')) return false
    const panes = document.querySelectorAll('#column-right .shared-media-container.active')
    if (panes.length !== 1 || !webkGroupVisible(panes[0])) return false
    const names = panes[0].querySelectorAll('.profile-name .peer-title[data-peer-id]')
    return names.length === 1 && names[0].dataset.peerId === id &&
      (!names[0].dataset.threadId || names[0].dataset.threadId === '0') &&
      !names[0].closest('[hidden], [inert], [aria-hidden="true"]')
  }
  // Rust admits only IDs from the latest user-selected list. Use Web K's
  // own signed dialog fragment (href="#-…") even if the row is virtualized
  // out of view. Navigating into the selected chat may mark it as read.
  if (!header() && !profile()) location.hash = '#' + id
  let openedForum = false
  let clickedAt = 0
  let pressed = false
  while (Date.now() < end) {
    if (cancelled()) return 'cancelled'
    if (webkGroupsLocked()) return 'unavailable'
    if (profile()) return 'ok'
    const title = header()
    if (title && !document.body.classList.contains('is-right-column-shown')) {
      const info = title.closest('.chat-info')
      if (!clickedAt) {
        info.click()
        clickedAt = Date.now()
      } else if (!pressed && Date.now() - clickedAt >= 1200) {
        // Touch-capable Web K builds may bind only to mousedown.
        pressed = true
        info.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
        info.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
      }
    } else if (!title && !openedForum && !clickedAt) {
      // A forum fragment opens its topics first. Only the exact parent
      // "All messages" row can open the group's own profile.
      const all = document.querySelector(
        '#column-left .topics-container.active .chatlist-chat[data-is-all-chats="true"][data-peer-id="' + id + '"]:not([data-thread-id])',
      )
      if (webkGroupVisible(all)) {
        openedForum = true
        all.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
        all.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
      }
    }
    await wait(100)
  }
  return cancelled() ? 'cancelled' : 'unavailable'
}
