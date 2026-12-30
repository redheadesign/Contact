// Synchronous WebView evaluation cannot await a Promise on all platforms.
// The native caller polls this single short-lived job. Nothing is posted to
// a URL, a web storage area, the clipboard or a Tauri event/IPC channel.
function webkJob(action, key, page, id) {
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
    if (!job.result) return { status: 'waiting' }
    clearTimeout(job.timer)
    delete window[slot]
    return job.result
  }
  if (id && window[marker] !== page) return { status: 'stale' }
  if (!id) delete window[marker]
  const job = { key }
  if (window[slot]) clearTimeout(window[slot].timer)
  window[slot] = job
  const stop = () => window[slot] !== job || !here()
  async function run() {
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
