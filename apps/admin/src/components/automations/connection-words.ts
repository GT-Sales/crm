/** Why something sent to a connected app did not arrive, and what to do about it. */
export function sendFailureText(code: string): string {
  switch (code) {
    case 'http_401':
    case 'http_403':
      return 'The app refused the key. Check the key and save it again.';
    case 'http_404':
    case 'http_410':
      return 'The app has nothing at this web address. Check the address.';
    case 'http_429':
      return 'The app is getting too many requests. The CRM tries again later.';
    case 'address_refused':
      return 'This web address is not on the public internet, so the CRM does not send to it.';
    case 'address_not_found':
      return 'This web address does not exist. Check it for typing mistakes.';
    case 'timeout':
      return 'The app took too long to answer.';
    case 'connection_failed':
      return 'The CRM could not reach the app.';
    case 'secret_unreadable':
      return 'The saved key can no longer be read. Enter it again.';
  }
  const status = /^http_(\d)\d\d$/.exec(code);
  if (status?.[1] === '3') return 'The app has moved to another web address. Enter the new one.';
  if (status?.[1] === '5') return 'The app had a problem of its own. Try again later.';
  return status
    ? `The app did not accept what was sent (code ${code.slice(5)}).`
    : 'It could not be sent.';
}
