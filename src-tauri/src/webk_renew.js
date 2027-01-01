// Check the idle document immediately before a handover. Never dismiss
// a blocker, change navigation history or reload the account window.
function webkRenew() {
  if (location.origin !== 'https://web.telegram.org' || !/^\/k\/?$/.test(location.pathname) ||
      location.search || window[Symbol.for('contact.webk.job')] ||
      typeof SharedWorker !== 'function') return 'skip'
  const blocked = webkBlocker()
  if (blocked) return blocked
  if (document.querySelectorAll('#column-center .chat').length < 24) return 'skip'
  return 'ready'
}
