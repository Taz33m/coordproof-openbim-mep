import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

// Python queues five connections by default. Chrome can open more at once and
// the rest are dropped, so a page may never start. An unread access log also
// stops the server after about 1,800 requests.
// COORDPROOF_SITE serves an extracted release package instead of docs/.
export async function serve(site = process.env.COORDPROOF_SITE) {
  const server = spawn(
    'python3',
    [
      '-u',
      '-c',
      `from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
ThreadingHTTPServer.request_queue_size = 64
with ThreadingHTTPServer(("127.0.0.1", 0), SimpleHTTPRequestHandler) as server:
    print(server.server_port)
    server.serve_forever()`,
    ],
    {
      cwd: site ? resolve(site) : new URL('../docs/', import.meta.url),
    },
  );
  server.stderr.resume();
  const [port] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Local test server stopped');
    }),
  ]);
  return { url: 'http://127.0.0.1:' + port.toString().trim() + '/app/', close: () => server.kill() };
}
