// Called only for an idle background reader. Clear the route before the
// host reloads Web K so the last contact is not opened a second time.
function webkRenew() {
  if (location.origin !== 'https://web.telegram.org' || !/^\/k\/?$/.test(location.pathname) ||
      location.search || window[Symbol.for('contact.webk.job')] ||
      typeof SharedWorker !== 'function') return 'skip'
  const blocked = webkBlocker()
  if (blocked) return blocked
  if (document.querySelectorAll('#column-center .chat').length < 24) return 'skip'
  try {
    history.replaceState(null, '', location.pathname)
    if (location.hash) return 'skip'
    window[Symbol.for('contact.webk.renewing')] = true
    return 'ready'
  } catch {
    return 'skip'
  }
}
