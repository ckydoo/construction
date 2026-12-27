/* Stands in for the Supabase address: sends /auth and /rest to the local services. No file storage. */
import http from 'node:http';
const ports = { auth: 9999, rest: 3001 };
http.createServer((req, res) => {
  const to = req.url.match(/^\/(auth|rest)\/v1(.*)$/);
  if (!to) { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"message":"Not part of the local copy"}'); }
  const headers = { ...req.headers };
  if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`;
  const up = http.request({ host: '127.0.0.1', port: ports[to[1]], path: to[2] || '/', method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on('error', e => { res.writeHead(502); res.end(String(e)); });
  req.pipe(up);
}).listen(54321, '127.0.0.1');
