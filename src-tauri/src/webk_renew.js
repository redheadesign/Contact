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

// Like returning to an existing chat from Web K's navigation stack.
// The native caller supplies one previously opened source group for this
// run, never an arbitrary peer. Do not follow links or inspect chat bodies.
function webkTrim(group, start) {
  if (!webkGroupId(group) || location.origin !== 'https://web.telegram.org' ||
      !/^\/k\/?$/.test(location.pathname) || location.search ||
      typeof SharedWorker !== 'function' || window[Symbol.for('contact.webk.job')]) return 'skip'
  const issue = webkBlocker()
  if (issue) return issue
  const chats = document.querySelectorAll('#column-center .chat')
  const marker = '.topbar .chat-info .user-title .peer-title[data-peer-id="' + group + '"]'
  const titles = document.querySelectorAll('#column-center .chat ' + marker)
  if (start) {
    if (chats.length < 24 || titles.length !== 1 || titles[0].closest('.chat.active') ||
        (titles[0].dataset.threadId && titles[0].dataset.threadId !== '0') ||
        location.hash === '#' + group) return 'skip'
    location.hash = '#' + group
    return 'waiting'
  }
  const active = document.querySelectorAll('#column-center .chat.active ' + marker)
  return chats.length < 24 && active.length === 1 && webkGroupVisible(active[0])
    ? 'trimmed' : 'waiting'
}
