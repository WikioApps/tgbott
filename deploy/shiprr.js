import { onRequest } from '../edge-functions/webhook.js';

const port = Number(Bun.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}

const isShpyrd = Bun.env.RUNNING_IN_SHPYRD === 'true';
const hostName = isShpyrd ? 'Shpyrd' : 'Shiprr';
const configuredOrigin = Bun.env.PUBLIC_ORIGIN?.trim() || (isShpyrd ? '' : 'https://tgbott.shiprr.dev');
const publicUrl = configuredOrigin ? new URL(configuredOrigin) : null;
if (publicUrl && (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password ||
    publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash)) {
  throw new Error('PUBLIC_ORIGIN must be a public HTTPS origin');
}
const env = { BOT_TOKEN: Bun.env.BOT_TOKEN, BOT_NAME: Bun.env.BOT_NAME };
const template = Bun.file(new URL('../index.html', import.meta.url));
const page = await new HTMLRewriter().on('#hosting-details', {
  element(el) {
    el.setInnerContent(`<summary>Hosting details</summary><dl><dt>Host</dt><dd>${hostName}</dd><dt>Runtime</dt><dd>Bun</dd><dt>Health check</dt><dd><a href="/health">/health</a></dd></dl>`, { html: true });
  }
}).transform(new Response(await template.text())).text();

const pending = new Set();
function waitUntil(task) {
  pending.add(task);
  task.then(() => pending.delete(task), () => pending.delete(task));
}

const server = Bun.serve({
  hostname: '0.0.0.0', port, maxRequestBodySize: 1024 * 1024,
  fetch(request) {
    const { pathname } = new URL(request.url);
    const head = request.method === 'HEAD';
    if (pathname === '/webhook' && ['GET', 'POST'].includes(request.method)) {
      return onRequest({ request, env, waitUntil, runtime: hostName.toLowerCase(), publicOrigin: publicUrl?.origin });
    }
    if (pathname === '/' || pathname === '/index.html' || pathname === '/health') {
      if (!head && request.method !== 'GET') {
        return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      if (pathname === '/health') {
        return new Response(head ? null : 'OK', { headers: { 'Cache-Control': 'no-store' } });
      }
      return new Response(head ? null : page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    return new Response('Not found', { status: 404 });
  }
});
console.log(hostName + ' web process listening on port ' + server.port);
process.once('SIGTERM', async () => {
  await server.stop();
  await Promise.allSettled(pending);
});
