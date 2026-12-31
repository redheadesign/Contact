// Only report the rendered sign-in state. The QR, input values and account
// details stay inside Telegram. An empty shell is common on a cold launch.
(() => {
  const body = document.body
  if (location.origin !== 'https://web.telegram.org' || !/^\/k\/?$/.test(location.pathname) || !body)
    return { status: 'loading' }
  const visible = selector => Array.from(body.querySelectorAll(selector)).some(node =>
    !node.closest('[hidden], [inert], [aria-hidden=true]') &&
    node.getClientRects().length && getComputedStyle(node).visibility === 'visible')
  if (body.classList.contains('deactivated') ||
      visible('.passcode-lock-screen:not(.passcode-lock-screen--hidden)'))
    return { status: 'login' }
  if (body.classList.contains('has-auth-pages')) {
    const form = visible('.auth-image canvas, .qr-container canvas, .qr-container svg, ' +
      '.auth-qr canvas, .auth-qr svg, .auth-pages canvas, .auth-pages input, ' +
      '#auth-pages canvas, #auth-pages input, .auth-pages .input-field-input, #auth-pages .input-field-input')
    return { status: form ? 'login' : 'loading' }
  }
  return { status: document.getElementById('column-center') &&
    visible('#column-left .chatlist') ? 'ready' : 'loading' }
})()
