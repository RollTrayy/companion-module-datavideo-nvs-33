// Local relay for the Datavideo NVS-33 web UI.
//
// The Companion panel browser does not show the native Basic-auth dialog, so a
// device that protects every URL with HTTP Basic cannot be displayed there.
// This proxy forwards every request to the device and adds the Authorization
// header itself.
//
// Usage: NVS_USER=admin NVS_PASS=... node tools/nvs-proxy.mjs
// Then open http://127.0.0.1:8099/ in the panel.

import http from 'node:http'

const TARGET_HOST = process.env.NVS_HOST || '192.168.0.152'
const TARGET_PORT = Number(process.env.NVS_PORT || 80)
const USER = process.env.NVS_USER || 'admin'
const PASS = process.env.NVS_PASS || ''
const LISTEN_PORT = Number(process.env.NVS_PROXY_PORT || 8099)

const AUTH = 'Basic ' + Buffer.from(`${USER}:${PASS}`, 'utf8').toString('base64')

const server = http.createServer((req, res) => {
	const headers = { ...req.headers }
	delete headers.authorization
	headers.host = `${TARGET_HOST}:${TARGET_PORT}`
	headers.authorization = AUTH

	const upstream = http.request(
		{ host: TARGET_HOST, port: TARGET_PORT, method: req.method, path: req.url, headers },
		(up) => {
			const outHeaders = { ...up.headers }
			// Cookies set for the device's IP must be valid for this local origin too.
			const cookies = outHeaders['set-cookie']
			if (Array.isArray(cookies)) {
				outHeaders['set-cookie'] = cookies.map((c) => c.replace(/;\s*domain=[^;]+/gi, ''))
			} else if (typeof cookies === 'string') {
				outHeaders['set-cookie'] = cookies.replace(/;\s*domain=[^;]+/gi, '')
			}
			res.writeHead(up.statusCode || 502, outHeaders)
			up.pipe(res)
		},
	)

	upstream.on('error', (error) => {
		if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
		res.end(`proxy error: ${error.message}\n`)
	})

	req.pipe(upstream)
})

server.listen(LISTEN_PORT, '127.0.0.1', () => {
	console.log(`relaying http://127.0.0.1:${LISTEN_PORT}/ -> http://${TARGET_HOST}:${TARGET_PORT}/ as ${USER}`)
})
