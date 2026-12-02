const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = 3000;
const REMOTE_API = 'https://api.makplay.com';
const PUBLIC_FILES = new Set(['/index.html', '/styles.css', '/downloads.js', '/app.js', '/manifest.json']);


const MIME_TYPES = {
    '.html': 'text/html; charset=UTF-8',
    '.css': 'text/css; charset=UTF-8',
    '.js': 'application/javascript; charset=UTF-8',
    '.json': 'application/json; charset=UTF-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
    // Handle CORS preflight
    if (req.method === 'OPTIONS') {
        res.writeHead(200, {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, HEAD',
            'Access-Control-Allow-Headers': '*'
        });
        res.end();
        return;
    }

    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let reqPath = decodeURI(parsedUrl.pathname);
    if (reqPath === '/' || reqPath === '') reqPath = '/index.html';

    const isPublicFile = PUBLIC_FILES.has(reqPath) || /^\/assets\/[a-z0-9_.-]+$/i.test(reqPath);
    const localFilePath = isPublicFile ? path.join(__dirname, reqPath) : null;

    // Check if the requested path corresponds to a static file in Spotifly directory
    if (localFilePath && fs.existsSync(localFilePath)) {
        const ext = path.extname(localFilePath).toLowerCase();
        res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*'
        });
        fs.createReadStream(localFilePath).pipe(res);
        return;
    }

    // If not a static file, proxy the request to https://api.makplay.com to solve CORS
    const targetUrl = new URL(req.url, REMOTE_API);
    if (targetUrl.pathname === '/search' && targetUrl.searchParams.has('query') && !targetUrl.searchParams.has('q')) {
        targetUrl.searchParams.set('q', targetUrl.searchParams.get('query'));
        targetUrl.searchParams.delete('query');
    }
    console.log(`[Proxy] Forwarding ${req.method} ${req.url} -> ${targetUrl.href}`);

    const proxyReq = https.request(targetUrl, {
        method: req.method,
        headers: {
            ...req.headers,
            host: targetUrl.host,
            origin: targetUrl.origin,
            referer: targetUrl.href
        }
    }, (proxyRes) => {
        const headers = { ...proxyRes.headers };
        // Inject permissive CORS headers for the browser
        headers['access-control-allow-origin'] = '*';
        headers['access-control-allow-methods'] = 'GET, POST, OPTIONS, HEAD';
        headers['access-control-allow-headers'] = '*';

        res.writeHead(proxyRes.statusCode, headers);
        proxyRes.pipe(res);
    });

    proxyReq.on('error', (proxyErr) => {
        console.error('[Proxy Error]:', proxyErr.message);
        res.writeHead(502, {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*'
        });
        res.end(JSON.stringify({ error: 'Proxy error', message: proxyErr.message }));
    });

    req.pipe(proxyReq);
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`Spotifly server + API CORS Proxy running at http://localhost:${PORT}/`);
});
