// @ts-check
/**
 * Until remote authentication exists (Phase 4), the MCP endpoint is for this
 * machine only. A request is allowed when all three hold:
 *
 * 1. it comes from a loopback address (not another device on the network);
 * 2. its Host header names this machine, which defeats DNS rebinding (a web
 *    page whose own hostname has been pointed at 127.0.0.1);
 * 3. a browser request comes from the app's own origin. Command-line MCP
 *    clients send no Origin and are allowed.
 */

export const isLoopbackAddress = ip => /^(127\.|::1$|::ffff:127\.)/.test(String(ip || ''));

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isLocalHostHeader(host) {
  if (!host) return false;
  const name = String(host).toLowerCase().replace(/:\d+$/, '');
  return LOCAL_HOSTNAMES.has(name);
}

export function isSameOrigin(req) {
  const origin = req.headers?.origin;
  const site = req.headers?.['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) return false;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

/** Why a request is refused, or null when it may proceed. */
export function localMcpRefusal(req) {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return 'The MCP endpoint only accepts connections from this machine.';
  if (!isLocalHostHeader(req.headers?.host)) return 'The MCP endpoint must be addressed as localhost.';
  if (!isSameOrigin(req)) return 'Requests from other websites are not allowed.';
  return null;
}
