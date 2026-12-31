// WIDGET.4 — which requests the proxy lets through on a widget credential.
//
// src/proxy.js runs before every route. The widget routes check an `rwt_`
// token themselves (withAuth + allowWidgetToken -> getWidgetUser), so the
// proxy only has to let the token reach them, and only them. It does not look
// the token up: that would repeat the route's own read on every tap.
//
// That is safe only because each route below refuses an unknown token itself.
// Never add a path whose route does not declare `allowWidgetToken: true`;
// src/proxy.widget-token.test.js and src/app/api/widget-optin.test.js hold the
// two lists together.
//
// No node: imports in this file (the proxy may run on the Edge runtime).

export const WIDGET_TOKEN_PREFIX = 'rwt_'

const WIDGET_ROUTES = [
  ['GET', /^\/api\/home-queue\/count$/],
  ['GET', /^\/api\/widget\/devices$/],
  ['POST', /^\/api\/studio-management\/unlock$/],
  ['POST', /^\/api\/studio-management\/ac\/devices\/[^/]+\/turn-(on|off)$/],
  ['POST', /^\/api\/shelly\/devices\/[^/]+\/toggle$/],
  ['POST', /^\/api\/sonos\/control$/],
]

/** Is this bearer token shaped like a widget credential? */
export function isWidgetToken(token) {
  return typeof token === 'string'
    && token.startsWith(WIDGET_TOKEN_PREFIX)
    && token.length > WIDGET_TOKEN_PREFIX.length
}

/** Is this one of the requests a widget makes? */
export function isWidgetRequest(method, pathname) {
  return WIDGET_ROUTES.some(([m, re]) => m === method && re.test(pathname))
}
