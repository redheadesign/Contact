// Synchronous WebView evaluation cannot await a Promise on all platforms.
// The native caller polls this single short-lived job. Nothing is posted to
// a URL, a web storage area, the clipboard or a Tauri event/IPC channel.
function webkJob(action, key, page, id, profile) {
  const slot = Symbol.for('contact.webk.job')
  const marker = Symbol.for('contact.webk.list')
  const here = () => location.origin === 'https://web.telegram.org' && /^\/k\/?$/.test(location.pathname)
  if (!here()) return { status: 'unavailable' }
  if (action === 'clear') {
    if (window[slot]?.key === key) {
      clearTimeout(window[slot].timer)
      delete window[slot]
    }
    return { status: 'cancelled' }
  }
  if (action === 'poll') {
    const job = window[slot]
    if (job?.key !== key) return { status: 'unavailable' }
    if (!job.result) {
      // The native poll is already awake even when a hidden webview
      // coalesces its timers. Advance only this job's pending DOM check.
      job.wake?.()
      return { status: 'waiting' }
    }
    if (job.profile && job.result.status === 'ok' && !job.currentProfile()) {
      clearTimeout(job.timer)
      delete window[slot]
      return { status: 'cancelled' }
    }
    if (job.result.members?.length && !job.hasProfile()) {
      clearTimeout(job.timer)
      delete window[slot]
      return { status: 'unavailable' }
    }
    // Keep individual WebView2/WKWebView callbacks small even if most of
    // the roster has photos. Native code releases the list only on success.
    if (job.result.members?.length > 128) {
      return { status: 'batch', members: job.result.members.splice(0, 128) }
    }
    clearTimeout(job.timer)
    delete window[slot]
    return job.result
  }
  if (id && window[marker] !== page) return { status: 'stale' }
  if (!id) delete window[marker]
  const job = {
    key,
    profile: !!profile,
    hasProfile: () => !webkGroupsLocked() && document.body.classList.contains('is-right-column-shown') &&
      document.querySelector('#column-right .shared-media-container.active .profile-name .peer-title')
        ?.dataset.peerId === id,
  }
  if (window[slot]) clearTimeout(window[slot].timer)
  window[slot] = job
  const stop = () => window[slot] !== job || !here()
  async function run() {
    if (profile) {
      const wait = () => new Promise(resolve => {
        const wake = () => {
          if (job.wake !== wake) return
          delete job.wake
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(wake, 120)
        job.wake = wake
      })
      const result = await webkProfile(profile.id, profile.channel, stop, wait, profile.retry)
      const hash = location.hash
      job.currentProfile = () => !webkGroupsLocked() && location.hash === hash
      return result
    }
    if (!id) {
      const result = await webkGroups(stop)
      if (!stop() && ['ok', 'partial'].includes(result.status)) window[marker] = page
      return result
    }
    const status = await webkOpenGroup(id, stop)
    if (stop()) return { status: 'cancelled' }
    if (status !== 'ok') return { status, members: [] }
    return webkRoster(id, stop)
  }
  run().then(
    result => { if (!stop()) job.result = result },
    () => { if (!stop()) job.result = { status: 'unsupported' } },
  )
  // Expire the in-page result even if the native caller has disappeared.
  const expire = () => {
    if (window[slot]?.key === key) delete window[slot]
  }
  job.timer = setTimeout(expire, 115000)
  return { status: 'waiting' }
}
