// Synchronous WebView evaluation cannot await a Promise on all platforms.
// The native caller polls this single short-lived job. Nothing is posted to
// a URL, a web storage area, the clipboard or a Tauri event/IPC channel.
function webkJob(action, key, page, id, profile, idsOnly = false, book = false) {
  const slot = Symbol.for('contact.webk.job')
  const marker = Symbol.for('contact.webk.list')
  const here = () => location.origin === 'https://web.telegram.org' && /^\/k\/?$/.test(location.pathname)
  const waiting = job => job.profile && job.nextMs
    ? { status: 'waiting', nextMs: job.nextMs } : { status: 'waiting' }
  const clearJob = job => {
    clearTimeout(job.timer)
    clearTimeout(job.tick)
    delete job.wake
    if (window[slot] === job) delete window[slot]
  }
  if (!here()) return { status: 'unavailable' }
  if (action === 'clear') {
    if (window[slot]?.key === key) clearJob(window[slot])
    return { status: 'cancelled' }
  }
  if (action === 'poll') {
    const job = window[slot]
    if (job?.key !== key) return { status: 'unavailable' }
    if (!job.result) {
      // The native poll is already awake even when a hidden webview
      // coalesces its timers. Advance only this job's pending DOM check.
      job.wake?.()
      if (!job.result) return waiting(job)
    }
    if (job.profile && job.result.status === 'ok') {
      // The fallback timer can finish before the host's next poll. Reject
      // that snapshot on any new blocker or route change. A different
      // route does not mean the user went offline or requested a stop.
      const issue = job.claimIssue()
      if (issue) {
        clearJob(job)
        return job.result.metrics ? { status: issue, metrics: job.result.metrics } : { status: issue }
      }
    }
    if (job.result.members?.length && !job.hasProfile()) {
      clearJob(job)
      return { status: 'unavailable' }
    }
    // Keep individual WebView2/WKWebView callbacks small even if most of
    // the roster has photos. Native code releases the list only on success.
    if (job.result.members?.length > 128) {
      return { status: 'batch', members: job.result.members.splice(0, 128) }
    }
    clearJob(job)
    return job.result
  }
  if (id && window[marker] !== page) return { status: 'stale' }
  // Web K can retain an entire previous chat for each hash navigation.
  // Count shells only, never inspect their contents. Ask the host for a
  // fresh document BEFORE starting this peer. A busy or blocked tab must
  // never be reloaded, including during Telegram's own waiting periods.
  const depth = profile ? document.querySelectorAll('#column-center .chat').length : 0
  if (profile?.recycle && depth >= 24 && !window[slot] && !location.search &&
      typeof SharedWorker === 'function') {
    const issue = webkBlocker()
    if (issue) return { status: issue }
    return { status: 'refresh' }
  }
  if (!id) delete window[marker]
  const job = {
    key,
    profile: !!profile,
    hasProfile: () => !webkGroupsLocked() && document.body.classList.contains('is-right-column-shown') &&
      document.querySelector('#column-right .shared-media-container.active .profile-name .peer-title')
        ?.dataset.peerId === id,
  }
  if (window[slot]) clearJob(window[slot])
  window[slot] = job
  const detached = () => window[slot] !== job || !here()
  let blocked
  const stop = () => detached() || (idsOnly && !!(blocked ??= webkBlocker()))
  async function run() {
    if (stop()) return { status: blocked || 'cancelled' }
    const wait = (ms = 120) => new Promise(resolve => {
      const wake = () => {
        if (job.wake !== wake) return
        delete job.wake
        clearTimeout(job.tick)
        resolve()
      }
      job.tick = setTimeout(wake, ms)
      job.wake = wake
    })
    if (book && !id && idsOnly) return webkAddressBook(stop,wait)
    if (!id) {
      const result = await webkGroups(stop, idsOnly, wait)
      if (!stop() && ['ok', 'partial'].includes(result.status)) window[marker] = page
      return result
    }
    const status = await webkOpenGroup(id, stop, wait)
    if (stop()) return { status: 'cancelled' }
    if (status !== 'ok') return { status, members: [] }
    const roster = await webkRoster(id, stop, idsOnly, wait)
    if (idsOnly && job.hasProfile() && !stop() && ['ok','partial'].includes(roster.status)) {
      const avatar = webkGroupPortrait(id)
      if (avatar) roster.groupAvatar = avatar
    }
    return roster
  }
  const finish = result => {
    if (detached()) return
    if (idsOnly) blocked ??= webkBlocker()
    job.result = blocked ? { status: blocked } : result
  }
  if (profile) {
    const metrics = profile.measure ? { depth } : undefined
    const steps = webkProfileSteps(profile.id, profile.channel, stop, profile.retry, metrics, profile.packs === true)
    // WebView2 can suspend JS timers in a hidden window. A native poll and
    // the fallback timer share one synchronous step and one completion.
    const advance = () => {
      if (detached() || job.result) return
      clearTimeout(job.tick)
      try {
        const step = steps.next()
        if (!step.done) {
          job.nextMs = step.value
          job.tick = setTimeout(advance, 120)
          return
        }
        delete job.wake
        delete job.nextMs
        const hash = location.hash
        job.claimIssue = () => webkBlocker(metrics) || (location.hash !== hash && 'moved')
        if (metrics) step.value.metrics = metrics
        finish(step.value)
      } catch {
        finish({ status: 'unsupported' })
      }
    }
    job.wake = advance
    advance()
  } else {
    run().then(finish, () => finish({ status: 'unsupported' }))
  }
  // Expire the in-page result even if the native caller has disappeared.
  const expire = () => {
    if (window[slot] === job) clearJob(job)
  }
  job.timer = setTimeout(expire, 115000)
  return waiting(job)
}
