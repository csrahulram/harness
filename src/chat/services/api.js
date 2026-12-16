// Where the API is, and the four ways anything on this page talks to it.
//
// Three files used to work the port out for themselves and keep their own
// copy of the base URL. One copy is enough, and it means a component never
// has to know how the page was served.
//
// Session lives in the auth component, which loads after this one, so the
// headers are fetched at call time rather than captured here. A component
// that asks before anyone has signed in simply gets the guest headers.
const Api = (() => {
    const port = document.querySelector('meta[name="api-port"]')?.content ?? '5200';
    const url = `http://${location.hostname}:${port}`;

    const headers = () => window.Session?.headers?.() ?? { 'Content-Type': 'application/json' };

    // Every call returns parsed JSON, or an empty object: no caller on this
    // page has anything useful to do with a parse failure except carry on.
    async function send(method, path, body) {
        const options = { method, headers: headers() };
        if (body !== undefined) options.body = JSON.stringify(body);

        const response = await fetch(url + path, options);
        const data = await response.json().catch(() => ({}));

        return { ok: response.ok, status: response.status, data };
    }

    return {
        url,
        headers,
        get: path => send('GET', path),
        post: (path, body) => send('POST', path, body),
        del: path => send('DELETE', path),
    };
})();

window.Api = Api;
