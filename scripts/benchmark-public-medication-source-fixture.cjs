// Applied only to spawned benchmark servers. Keep the configured model transport real.
const upstream = globalThis.fetch;
globalThis.fetch = function (input, options) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname === 'api.fda.gov') return Promise.resolve(new Response('{}', { status: 404 }));
  if (url.hostname === 'dailymed.nlm.nih.gov') {
    return Promise.resolve(Response.json({ data: [] }));
  }
  return upstream.call(globalThis, input, options);
};
