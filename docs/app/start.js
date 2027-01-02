// A simple local server can drop a connection while the browser loads the
// app's modules. The page then looks normal but no button works. Reload a few
// times, then say what happened. This runs before every other file.
(() => {
  const key = 'coordproof.start',
    limit = 3;
  let handled = false;
  function recover() {
    if (handled) return;
    handled = true;
    let tries = limit;
    try {
      const [count, since] = JSON.parse(sessionStorage.getItem(key)) ?? [0, 0];
      // A failure minutes later is a new problem and not the same loop.
      tries = Date.now() - since < 60000 ? count : 0;
      sessionStorage.setItem(key, JSON.stringify([tries + 1, Date.now()]));
    } catch {
      // Without storage the attempts cannot be counted, so do not loop.
      tries = limit;
    }
    if (tries < limit) return setTimeout(() => location.reload(), 150 * (tries + 1));
    const explain = () => {
      document.querySelector('#notice').textContent =
        'Part of the app did not load. Reload the page. For a local copy, start the server with --protocol HTTP/1.1.';
    };
    // The app can start without its stylesheet and clears this line when it
    // does, so wait for its scripts to finish.
    if (document.readyState === 'complete') explain();
    else addEventListener('load', explain);
  }
  // Load errors do not bubble, so listen on the way down. Images can fail safely.
  addEventListener(
    'error',
    ({ target }) => {
      if (target instanceof HTMLScriptElement || target?.rel === 'stylesheet') recover();
    },
    true,
  );
  // The geometry worker reports its own failed modules.
  addEventListener('coordproof-start-failed', recover);
  // A good start ends the count. If a file failed on this page, keep counting,
  // or a stylesheet that never loads would reload the page forever.
  addEventListener('coordproof-started', () => {
    if (handled) return;
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Nothing was stored.
    }
  });
})();
