import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';

// Chrome can open more parallel module requests than Python's default
// five-connection backlog. Drain access logs during long benchmark runs.
// COORDPROOF_SITE serves an extracted release package instead of docs/.
export async function serve() {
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
      cwd: process.env.COORDPROOF_SITE
        ? resolve(process.env.COORDPROOF_SITE)
        : new URL('../docs/', import.meta.url),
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
