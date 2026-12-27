export type ModuleId = 'core' | 'proxy' | 'balance' | 'ssl' | 'guard';

export interface QuickToggle {
	id: string;
	label: string;
	activeLabel: string;
	inactiveLabel: string;
	/** Exact snippet replaced when toggled off -> on */
	offText: string;
	onText: string;
	/** Optional request mutation when active */
	requestHint?: {
		scheme?: 'http' | 'https';
		host?: string;
		method?: 'GET' | 'POST';
		path?: string;
		bodySizeMb?: number;
		clientIp?: string;
	};
}

export interface Scenario {
	id: string;
	moduleId: ModuleId;
	label: string;
	shortSubtitle: string;
	defaultScheme: 'http' | 'https';
	defaultMethod: 'GET' | 'POST';
	defaultHost: string;
	defaultPath: string;
	defaultClientIp?: string;
	defaultBodySizeMb?: number;
	summary: string;
	contextPath: string[];
	gotcha?: {
		title: string;
		body: string;
	};
	comparison?: {
		leftLabel: string;
		leftValue: string;
		rightLabel: string;
		rightValue: string;
	};
	toggles?: QuickToggle[];
	config: string;
	/** Simulated disk files available for root/alias/try_files checks */
	virtualFiles?: string[];
	/** Simulated backend timeout ms for timeout scenario */
	simulatedBackendDelayMs?: number;
}

export interface NginxModule {
	id: ModuleId;
	name: string;
	dockLabel: string;
	badge: string;
	tagline: string;
	scenarios: Scenario[];
}

export interface DirectiveDoc {
	name: string;
	context: string;
	summary: string;
	example: string;
	gotcha?: string;
}

export const DIRECTIVE_DOCS: Record<string, DirectiveDoc> = {
	worker_processes: {
		name: 'worker_processes',
		context: 'main',
		summary: 'Sets how many worker processes Nginx spawns. Setting `auto` matches the number of CPU cores so each core runs one non-blocking event loop.',
		example: 'worker_processes auto;',
		gotcha: 'Do not crank this way above your CPU core count; extra workers add context-switching overhead without helping I/O.',
	},
	worker_connections: {
		name: 'worker_connections',
		context: 'events',
		summary: 'Maximum simultaneous connections one worker process can keep open via epoll/kqueue (including both client and upstream sockets).',
		example: 'worker_connections 1024;',
		gotcha: 'Max clients ≈ worker_processes × worker_connections (halved when reverse proxying because each request uses 2 sockets).',
	},
	events: {
		name: 'events { ... }',
		context: 'main',
		summary: 'Configures connection-processing behavior for workers, such as `worker_connections` and `use epoll;`.',
		example: 'events { worker_connections 1024; }',
	},
	http: {
		name: 'http { ... }',
		context: 'main',
		summary: 'Top-level container for all HTTP/HTTPS directives: shared caches, rate-limit zones, upstreams, gzip, and virtual `server` blocks.',
		example: 'http { include mime.types; server { ... } }',
	},
	include: {
		name: 'include',
		context: 'any',
		summary: 'Loads external files (like MIME types or per-site configs in `/etc/nginx/conf.d/*.conf`) right where the line appears.',
		example: 'include /etc/nginx/mime.types;',
	},
	default_type: {
		name: 'default_type',
		context: 'http, server, location',
		summary: 'Fallback `Content-Type` header when a file extension is not listed in `mime.types`.',
		example: 'default_type application/octet-stream;',
	},
	server: {
		name: 'server { ... }',
		context: 'http',
		summary: 'Defines a virtual host matched by `listen` (IP:port) and `server_name` (the HTTP `Host` header or TLS SNI).',
		example: 'server { listen 80; server_name app.example.com; }',
	},
	listen: {
		name: 'listen',
		context: 'server',
		summary: 'Binds the IP address and port (and optional flags like `ssl`, `http2`, or `default_server`) that this server block accepts.',
		example: 'listen 443 ssl;',
		gotcha: 'If no `server_name` matches, Nginx routes to the `default_server` — or the first `server` block on that port.',
	},
	server_name: {
		name: 'server_name',
		context: 'server',
		summary: 'Matches the incoming `Host` header. Nginx checks exact names first, then leading wildcards (`*.example.com`), trailing wildcards, then regexes.',
		example: 'server_name app.example.com www.example.com;',
	},
	location: {
		name: 'location',
		context: 'server, location',
		summary: 'Routes a request URI to a specific handler. Evaluation order is: `=` (exact) → `^~` (preferential prefix) → `~`/`~*` (regex in file order) → longest plain prefix.',
		example: 'location = /health { return 200 "ok"; }',
		gotcha: 'Plain prefix blocks do NOT win by appearing first — Nginx always picks the longest matching prefix unless a regex matches first!',
	},
	root: {
		name: 'root',
		context: 'http, server, location',
		summary: 'Appends the FULL request URI onto this base directory path to locate the file on disk.',
		example: 'location /static/ { root /var/www; }  # -> /var/www/static/app.js',
		gotcha: 'Put `root` at the `server` level when possible; use `alias` only when you truly want to strip the location prefix.',
	},
	alias: {
		name: 'alias',
		context: 'location',
		summary: 'REPLACES the matched `location` prefix with this directory path instead of appending it.',
		example: 'location /static/ { alias /srv/assets/; }  # -> /srv/assets/app.js',
		gotcha: 'Always match trailing slashes on both `location /static/` and `alias /srv/assets/;` or paths smash together like `/srv/assetsapp.js`!',
	},
	index: {
		name: 'index',
		context: 'http, server, location',
		summary: 'Default file(s) Nginx tries when a request URI ends with `/`, such as `/` or `/docs/`.',
		example: 'index index.html index.htm;',
	},
	try_files: {
		name: 'try_files',
		context: 'server, location',
		summary: 'Checks files/directories in left-to-right order and serves the first hit. The final argument can be a fallback URI or HTTP status code.',
		example: 'try_files $uri $uri/ /index.html;',
		gotcha: 'For static sites without SPA routing, end with `=404` instead of `/index.html` so missing images return 404 instead of HTML.',
	},
	error_page: {
		name: 'error_page',
		context: 'http, server, location',
		summary: 'Maps HTTP error codes (like 404 or 502) to a friendly HTML page or internal redirect URI.',
		example: 'error_page 404 /404.html;',
	},
	autoindex: {
		name: 'autoindex',
		context: 'http, server, location',
		summary: 'Controls whether Nginx lists directory contents when no `index` file exists. Leave `off` in production.',
		example: 'autoindex off;',
	},
	deny: {
		name: 'deny',
		context: 'http, server, location',
		summary: 'Blocks matching client IPs or all clients (`deny all;`) with `403 Forbidden`. Often used to protect dotfiles like `/.env` or `/.git`.',
		example: 'location ~ /\\. { deny all; }',
	},
	proxy_pass: {
		name: 'proxy_pass',
		context: 'location',
		summary: 'Forwards the request to an upstream server or group. If it has a URI/trailing slash (`http://api/`), it replaces the matched location prefix; without one (`http://api`), it passes the full original URI.',
		example: 'proxy_pass http://127.0.0.1:3000;',
		gotcha: 'One single trailing slash changes `/api/users` → `/users`! Always test what path your backend actually receives.',
	},
	proxy_set_header: {
		name: 'proxy_set_header',
		context: 'http, server, location',
		summary: 'Overrides or adds HTTP headers sent to the backend so your app sees the real client `Host`, IP, and HTTPS scheme.',
		example: 'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
		gotcha: 'Defining ANY `proxy_set_header` inside a `location` cancels all inherited `proxy_set_header` lines from `server`/`http`.',
	},
	proxy_http_version: {
		name: 'proxy_http_version',
		context: 'http, server, location',
		summary: 'Defaults to HTTP/1.0 for upstreams. Set `1.1` for WebSockets and keepalive upstream connections.',
		example: 'proxy_http_version 1.1;',
	},
	proxy_connect_timeout: {
		name: 'proxy_connect_timeout',
		context: 'http, server, location',
		summary: 'How long Nginx waits to establish a TCP connection with the backend before giving up with `502`/`504`.',
		example: 'proxy_connect_timeout 5s;',
	},
	proxy_read_timeout: {
		name: 'proxy_read_timeout',
		context: 'http, server, location',
		summary: 'Max idle wait between two successive reads from the upstream backend. Exceeding it returns `504 Gateway Timeout`.',
		example: 'proxy_read_timeout 10s;',
	},
	proxy_buffering: {
		name: 'proxy_buffering',
		context: 'http, server, location',
		summary: 'When `on`, Nginx reads fast from the backend into RAM/disk and frees the backend worker immediately while slow clients download. Turn `off` for SSE/streaming.',
		example: 'proxy_buffering on;',
	},
	upstream: {
		name: 'upstream { ... }',
		context: 'http',
		summary: 'Defines a named pool of backend servers that `proxy_pass` can load balance across using Round Robin, `least_conn`, or `ip_hash`.',
		example: 'upstream api_pool { server 10.0.0.1:8080; server 10.0.0.2:8080; }',
	},
	server_upstream: {
		name: 'server (in upstream)',
		context: 'upstream',
		summary: 'Adds a backend host:port to the pool. Supports `weight=N`, `max_fails=N`, `fail_timeout=Ts`, `backup`, and `down`.',
		example: 'server 10.0.0.1:8080 weight=3 max_fails=2;',
	},
	least_conn: {
		name: 'least_conn',
		context: 'upstream',
		summary: 'Sends each new request to the healthy server currently holding the fewest active connections (great when request times vary widely).',
		example: 'upstream api_pool { least_conn; server ...; }',
	},
	ip_hash: {
		name: 'ip_hash',
		context: 'upstream',
		summary: 'Hashes the client IPv4 `/24` (or full IPv6) so the same client sticks to the same upstream node for session affinity.',
		example: 'upstream api_pool { ip_hash; server ...; }',
		gotcha: 'Behind a shared office NAT or CDN, many users share one IP, which can skew traffic to a single backend server.',
	},
	return: {
		name: 'return',
		context: 'server, location',
		summary: 'Immediately stops processing and sends an HTTP status code (plus redirect URL or tiny response body). Faster and cleaner than `rewrite` for redirects.',
		example: 'return 301 https://$host$request_uri;',
	},
	rewrite: {
		name: 'rewrite',
		context: 'server, location',
		summary: 'Transforms the request URI using a regex. Use `permanent` (301), `redirect` (302), `last` (restart location search), or `break` (stay in current block).',
		example: 'rewrite ^/old/(.*)$ /new/$1 permanent;',
		gotcha: 'Overusing `if` + `rewrite` makes configs hard to trace. Prefer `return 301` or separate `location` blocks whenever possible.',
	},
	ssl_certificate: {
		name: 'ssl_certificate',
		context: 'http, server',
		summary: 'Path to your public TLS certificate chain (`.pem`/`.crt`) used during HTTPS handshakes at the Nginx edge.',
		example: 'ssl_certificate /etc/letsencrypt/live/app/fullchain.pem;',
	},
	ssl_certificate_key: {
		name: 'ssl_certificate_key',
		context: 'http, server',
		summary: 'Path to the private key matching `ssl_certificate`. Keep permissions locked down (`chmod 600`).',
		example: 'ssl_certificate_key /etc/letsencrypt/live/app/privkey.pem;',
	},
	ssl_protocols: {
		name: 'ssl_protocols',
		context: 'http, server',
		summary: 'Restricts allowed TLS versions. Modern production servers allow only `TLSv1.2 TLSv1.3`.',
		example: 'ssl_protocols TLSv1.2 TLSv1.3;',
	},
	add_header: {
		name: 'add_header',
		context: 'http, server, location',
		summary: 'Appends a response header. Add the `always` keyword so it is included on 4xx/5xx responses too.',
		example: 'add_header X-Content-Type-Options "nosniff" always;',
		gotcha: 'Just like `proxy_set_header`, putting ANY `add_header` inside a child `location` drops ALL parent `add_header` lines!',
	},
	limit_req_zone: {
		name: 'limit_req_zone',
		context: 'http',
		summary: 'Allocates shared memory tracking request rates per key (usually `$binary_remote_addr`). Uses the leaky-bucket algorithm.',
		example: 'limit_req_zone $binary_remote_addr zone=api:10m rate=2r/s;',
	},
	limit_req: {
		name: 'limit_req',
		context: 'http, server, location',
		summary: 'Enforces a previously defined `limit_req_zone`. `burst=N` allows short spikes, and `nodelay` serves burst requests immediately instead of pacing them.',
		example: 'limit_req zone=api burst=2 nodelay;',
		gotcha: 'Without `burst`, even two requests arriving 100ms apart at `rate=2r/s` will trigger `429`/`503`!',
	},
	limit_req_status: {
		name: 'limit_req_status',
		context: 'http, server, location',
		summary: 'Changes the rejection code from Nginx default `503` to the more standard `429 Too Many Requests`.',
		example: 'limit_req_status 429;',
	},
	gzip: {
		name: 'gzip',
		context: 'http, server, location',
		summary: 'Compresses text responses (HTML, CSS, JS, JSON, SVG) on the fly before sending them to clients that send `Accept-Encoding: gzip`.',
		example: 'gzip on;',
	},
	gzip_types: {
		name: 'gzip_types',
		context: 'http, server, location',
		summary: 'Additional MIME types to compress beyond `text/html` (which is always compressed when `gzip on`).',
		example: 'gzip_types text/css application/javascript application/json;',
	},
	proxy_cache_path: {
		name: 'proxy_cache_path',
		context: 'http',
		summary: 'Defines the disk folder, shared key index zone, max size, and inactivity expiry for cached upstream responses.',
		example: 'proxy_cache_path /var/cache/nginx keys_zone=api_cache:10m;',
	},
	proxy_cache: {
		name: 'proxy_cache',
		context: 'http, server, location',
		summary: 'Activates response caching inside a server or location so repeated identical requests are answered by Nginx directly (`HIT`).',
		example: 'proxy_cache api_cache;',
	},
	proxy_cache_valid: {
		name: 'proxy_cache_valid',
		context: 'http, server, location',
		summary: 'Sets how long Nginx caches responses per HTTP status code (e.g. `200 60s;`).',
		example: 'proxy_cache_valid 200 60s;',
	},
	client_max_body_size: {
		name: 'client_max_body_size',
		context: 'http, server, location',
		summary: 'Maximum allowed request body size (file uploads, JSON payloads). Defaults to `1m`! Exceeding it returns `413 Payload Too Large`.',
		example: 'client_max_body_size 2m;',
		gotcha: 'One of the most common Nginx surprises in real apps: uploads suddenly fail with 413 until you raise this limit.',
	},
	keepalive_timeout: {
		name: 'keepalive_timeout',
		context: 'http, server, location',
		summary: 'Seconds an idle HTTP keep-alive TCP connection stays open so browsers can reuse it without repeating TCP/TLS handshakes.',
		example: 'keepalive_timeout 65s;',
	},
};

export const NGINX_MODULES: NginxModule[] = [
	{
		id: 'core',
		name: 'Core & Static Files',
		dockLabel: 'Core & Static',
		badge: '01 • FILES',
		tagline: 'How Nginx organizes blocks, matches location priority, and maps URLs to disk files.',
		scenarios: [
			{
				id: 'basic-static',
				moduleId: 'core',
				label: 'Basic Static Site',
				shortSubtitle: 'server + root + index',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/',
				summary: 'The simplest Nginx config: listen on port 80, match the `Host` header against `server_name`, append the request URI to `root`, and serve `index.html` when the path ends with `/`.',
				contextPath: ['main', 'http', 'server', 'location /'],
				virtualFiles: ['/var/www/site/index.html', '/var/www/site/about.html', '/var/www/site/style.css'],
				config: `worker_processes auto;

events {
    worker_connections 1024;
}

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;

    server {
        listen 80;
        server_name app.example.com;
        root /var/www/site;
        index index.html;

        location / {
            try_files $uri $uri/ =404;
        }
    }
}`,
			},
			{
				id: 'root-vs-alias',
				moduleId: 'core',
				label: 'root vs alias Trap',
				shortSubtitle: 'Append vs Replace path',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/static/app.js',
				summary: '`root` APPENDS the full URL path (`/static/app.js`) onto the folder. `alias` REPLACES the matched location prefix (`/static/`). Toggle between them below to watch the resolved disk path jump!',
				contextPath: ['main', 'http', 'server', 'location /static/'],
				gotcha: {
					title: 'Classic Beginner Trap: Double Folder!',
					body: 'Using `root /var/www/assets;` inside `location /static/` looks for `/var/www/assets/static/app.js`, which often returns 404 when your files actually live at `/var/www/assets/app.js`. Switch to `alias /var/www/assets/;` to replace `/static/`.',
				},
				comparison: {
					leftLabel: 'root /var/www/assets;',
					leftValue: '/var/www/assets/static/app.js',
					rightLabel: 'alias /var/www/assets/;',
					rightValue: '/var/www/assets/app.js',
				},
				virtualFiles: ['/var/www/assets/app.js', '/var/www/assets/logo.svg'],
				toggles: [
					{
						id: 'use-alias',
						label: 'Path Directive',
						offText: 'root /var/www/assets;',
						onText: 'alias /var/www/assets/;',
						inactiveLabel: 'root (404)',
						activeLabel: 'alias (200)',
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;

        location /static/ {
            root /var/www/assets;
        }
    }
}`,
			},
			{
				id: 'location-priority',
				moduleId: 'core',
				label: 'Location Priority',
				shortSubtitle: '= vs ^~ vs ~* vs /',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/static/banner.png',
				summary: 'Nginx does NOT simply pick the first `location` block! It runs a strict 4-tier race: `=` exact match beats `^~` preferential prefix, which beats `~`/`~*` regex (first in file wins), which beats the longest plain prefix.',
				contextPath: ['main', 'http', 'server', 'location race'],
				gotcha: {
					title: 'Why did my regex NOT run?',
					body: 'If a prefix uses `^~` (like `location ^~ /static/`), Nginx immediately stops and SKIPS all regex blocks — even `location ~* \\.png$`! Try flipping `^~` on/off below or open the Priority Lab.',
				},
				toggles: [
					{
						id: 'preferential-prefix',
						label: 'Prefix Modifier',
						offText: 'location /static/ {',
						onText: 'location ^~ /static/ {',
						inactiveLabel: 'plain /static/',
						activeLabel: '^~ /static/',
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;

        location = /health {
            return 200 "exact-match-ok";
        }

        location /static/ {
            return 200 "prefix-static";
        }

        location ~* \\.(png|jpg|svg)$ {
            return 200 "regex-image-handler";
        }

        location / {
            return 200 "fallback-root";
        }
    }
}`,
			},
			{
				id: 'spa-try-files',
				moduleId: 'core',
				label: 'SPA try_files Fallback',
				shortSubtitle: 'Client-side routing fix',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/dashboard/settings',
				summary: 'Single-Page Apps (React, Vue, Svelte) have virtual URLs like `/dashboard/settings` that do not exist as files on disk. `try_files $uri $uri/ /index.html;` hands unknown paths back to `index.html` instead of returning 404.',
				contextPath: ['main', 'http', 'server', 'location /'],
				virtualFiles: ['/var/www/spa/index.html', '/var/www/spa/assets/main.js'],
				gotcha: {
					title: 'Why does refresh return 404 in production?',
					body: 'Clicking links in your SPA works in JS memory, but pressing F5 asks Nginx directly for `/dashboard/settings`. Without `/index.html` at the end of `try_files`, Nginx returns 404!',
				},
				toggles: [
					{
						id: 'spa-fallback',
						label: 'Fallback Target',
						offText: 'try_files $uri $uri/ =404;',
						onText: 'try_files $uri $uri/ /index.html;',
						inactiveLabel: '=404 (broken)',
						activeLabel: '/index.html (fixed)',
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;
        root /var/www/spa;
        index index.html;

        location / {
            try_files $uri $uri/ =404;
        }
    }
}`,
			},
			{
				id: 'custom-error',
				moduleId: 'core',
				label: 'Deny Dotfiles & 404',
				shortSubtitle: 'Block /.env + error_page',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/.env',
				summary: 'Protect sensitive hidden files like `/.env` or `/.git` using a regex location with `deny all;`, turn off directory listings (`autoindex off;`), and serve a friendly `error_page 404 /404.html;`.',
				contextPath: ['main', 'http', 'server', 'location ~ /\\.'],
				virtualFiles: ['/var/www/site/index.html', '/var/www/site/404.html'],
				toggles: [
					{
						id: 'test-path-404',
						label: 'Probe Path',
						offText: 'autoindex off;',
						onText: 'autoindex on;',
						inactiveLabel: 'autoindex off',
						activeLabel: 'autoindex on',
						requestHint: { path: '/missing-page' },
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;
        root /var/www/site;
        autoindex off;
        error_page 404 /404.html;

        location ~ /\\. {
            deny all;
        }

        location / {
            try_files $uri $uri/ =404;
        }
    }
}`,
			},
		],
	},
	{
		id: 'proxy',
		name: 'Reverse Proxy',
		dockLabel: 'Reverse Proxy',
		badge: '02 • PROXY',
		tagline: 'How Nginx sits in front of Node/Python/Go backends and rewrites paths & headers.',
		scenarios: [
			{
				id: 'basic-proxy',
				moduleId: 'proxy',
				label: 'Basic proxy_pass',
				shortSubtitle: 'Forward /api to Node.js',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/users?page=2',
				summary: 'Your browser only ever talks to Nginx on port 80/443. When `/api/` matches, Nginx opens a backend connection to `127.0.0.1:3000`, forwards the request, and streams the reply back to the client.',
				contextPath: ['main', 'http', 'server', 'location /api/'],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://127.0.0.1:3000;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
        }

        location / {
            root /var/www/site;
        }
    }
}`,
			},
			{
				id: 'trailing-slash',
				moduleId: 'proxy',
				label: 'Trailing Slash Trap',
				shortSubtitle: 'Keep vs strip /api/',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/users',
				summary: 'The single most famous Nginx rule: `proxy_pass http://127.0.0.1:3000;` (NO trailing slash) keeps `/api/users` intact. Adding a trailing slash `http://127.0.0.1:3000/;` STRIPS `/api/` and sends `/users`!',
				contextPath: ['main', 'http', 'server', 'location /api/'],
				gotcha: {
					title: 'One character changes the entire backend route!',
					body: 'Flip the toggle below and watch the exact URI forwarded to the backend server switch between `/api/users` and `/users`.',
				},
				comparison: {
					leftLabel: 'No slash (http://backend:3000)',
					leftValue: 'GET /api/users',
					rightLabel: 'With slash (http://backend:3000/)',
					rightValue: 'GET /users',
				},
				toggles: [
					{
						id: 'proxy-trailing-slash',
						label: 'Trailing Slash',
						offText: 'proxy_pass http://127.0.0.1:3000;',
						onText: 'proxy_pass http://127.0.0.1:3000/;',
						inactiveLabel: 'NO slash (/api/users)',
						activeLabel: 'WITH slash (/users)',
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://127.0.0.1:3000;
            proxy_set_header Host $host;
        }
    }
}`,
			},
			{
				id: 'forwarded-headers',
				moduleId: 'proxy',
				label: 'Forwarded Headers',
				shortSubtitle: 'Preserve real client IP',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/whoami',
				defaultClientIp: '203.0.113.42',
				summary: 'Without `proxy_set_header`, your backend thinks every request came from `127.0.0.1` over plain HTTP! Adding `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` lets your app build correct links, logs, and secure cookies.',
				contextPath: ['main', 'http', 'server', 'location /api/'],
				gotcha: {
					title: 'Header Inheritance Gotcha',
					body: 'If you define even ONE `proxy_set_header` inside a `location` block, Nginx ignores ALL `proxy_set_header` directives from the parent `server` or `http` block.',
				},
				toggles: [
					{
						id: 'strip-headers',
						label: 'Forward Headers',
						offText: 'proxy_set_header X-Real-IP $remote_addr;\n            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n            proxy_set_header X-Forwarded-Proto $scheme;',
						onText: '# (proxy headers omitted!)',
						inactiveLabel: 'Headers ON',
						activeLabel: 'Headers OFF',
					},
				],
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://127.0.0.1:3000;
            proxy_set_header Host $host;
            proxy_set_header X-Real-IP $remote_addr;
            proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto $scheme;
        }
    }
}`,
			},
			{
				id: 'websocket-upgrade',
				moduleId: 'proxy',
				label: 'WebSocket Upgrade',
				shortSubtitle: 'HTTP/1.1 + Upgrade headers',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/ws/chat',
				summary: 'By default Nginx uses HTTP/1.0 for upstreams and strips hop-by-hop headers like `Upgrade` and `Connection`. Enabling `proxy_http_version 1.1` and forwarding both headers allows WebSocket handshakes (`101 Switching Protocols`).',
				contextPath: ['main', 'http', 'server', 'location /ws/'],
				toggles: [
					{
						id: 'ws-version',
						label: 'HTTP Version',
						offText: 'proxy_http_version 1.1;',
						onText: 'proxy_http_version 1.0;',
						inactiveLabel: 'HTTP/1.1 (101 OK)',
						activeLabel: 'HTTP/1.0 (broken)',
					},
				],
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;

        location /ws/ {
            proxy_pass http://127.0.0.1:4000;
            proxy_http_version 1.1;
            proxy_set_header Upgrade $http_upgrade;
            proxy_set_header Connection "upgrade";
            proxy_set_header Host $host;
        }
    }
}`,
			},
			{
				id: 'proxy-timeouts',
				moduleId: 'proxy',
				label: 'Timeouts & 504 Error',
				shortSubtitle: 'Slow backend protection',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/report',
				simulatedBackendDelayMs: 6000,
				summary: 'If a backend report takes 6 seconds while `proxy_read_timeout` is `3s`, Nginx closes the wait and returns `504 Gateway Timeout` so workers stay responsive. Raise the timeout to `15s` to let the slow endpoint complete.',
				contextPath: ['main', 'http', 'server', 'location /api/report'],
				gotcha: {
					title: '502 vs 504 at a glance',
					body: '`502 Bad Gateway` means Nginx could NOT connect or got a broken reply (backend crashed/refused port). `504 Gateway Timeout` means Nginx connected fine, waited past `proxy_read_timeout`, and gave up.',
				},
				toggles: [
					{
						id: 'timeout-val',
						label: 'Read Timeout',
						offText: 'proxy_read_timeout 3s;',
						onText: 'proxy_read_timeout 15s;',
						inactiveLabel: '3s (504 timeout)',
						activeLabel: '15s (200 OK)',
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;

        location /api/report {
            proxy_pass http://127.0.0.1:3000;
            proxy_connect_timeout 5s;
            proxy_read_timeout 3s;
            proxy_buffering on;
        }
    }
}`,
			},
		],
	},
	{
		id: 'balance',
		name: 'Load Balancer',
		dockLabel: 'Load Balance',
		badge: '03 • CLUSTER',
		tagline: 'Distribute traffic across multiple backends with failover, weights, and stickiness.',
		scenarios: [
			{
				id: 'round-robin',
				moduleId: 'balance',
				label: 'Round Robin Pool',
				shortSubtitle: 'Hit Send 5x Burst!',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/orders',
				summary: 'When no algorithm is specified inside `upstream { ... }`, Nginx rotates requests evenly one by one: `node1 → node2 → node3 → node1`. Click **Send 5x Burst** or toggle nodes **DOWN** in the pipeline diagram!',
				contextPath: ['main', 'http', 'upstream api_pool', 'location /api/'],
				config: `http {
    upstream api_pool {
        server 10.0.0.1:8080;
        server 10.0.0.2:8080;
        server 10.0.0.3:8080;
    }

    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://api_pool;
        }
    }
}`,
			},
			{
				id: 'weighted-balance',
				moduleId: 'balance',
				label: 'Weighted Servers',
				shortSubtitle: 'Big box gets 3x traffic',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/products',
				summary: 'Give stronger servers a higher `weight=N` so Nginx smoothly distributes traffic proportionally (here `3 : 1 : 1` out of every 5 requests go to `10.0.0.1`). Great for canary rollouts too!',
				contextPath: ['main', 'http', 'upstream api_pool', 'location /api/'],
				toggles: [
					{
						id: 'canary-weight',
						label: 'Node 1 Weight',
						offText: 'server 10.0.0.1:8080 weight=3;',
						onText: 'server 10.0.0.1:8080 weight=1;',
						inactiveLabel: 'weight=3 (60%)',
						activeLabel: 'weight=1 (33%)',
					},
				],
				config: `http {
    upstream api_pool {
        server 10.0.0.1:8080 weight=3;
        server 10.0.0.2:8080 weight=1;
        server 10.0.0.3:8080 weight=1;
    }

    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://api_pool;
        }
    }
}`,
			},
			{
				id: 'least-conn',
				moduleId: 'balance',
				label: 'Least Connections',
				shortSubtitle: 'Avoid overloaded nodes',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/export',
				summary: 'With `least_conn;`, Nginx checks active in-flight connections and picks the least busy healthy node instead of blindly rotating — ideal when some requests take 10ms and others take 2s.',
				contextPath: ['main', 'http', 'upstream api_pool', 'location /api/'],
				config: `http {
    upstream api_pool {
        least_conn;
        server 10.0.0.1:8080;
        server 10.0.0.2:8080;
        server 10.0.0.3:8080;
    }

    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://api_pool;
        }
    }
}`,
			},
			{
				id: 'ip-hash',
				moduleId: 'balance',
				label: 'Sticky IP Hash',
				shortSubtitle: 'Pin client IP to 1 node',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/session',
				defaultClientIp: '198.51.100.14',
				summary: '`ip_hash;` hashes the client IP address so repeat requests from the same user land on the exact same backend server — helpful for legacy apps storing sessions in local RAM.',
				contextPath: ['main', 'http', 'upstream api_pool', 'location /api/'],
				gotcha: {
					title: 'NAT / Office Wi-Fi Skew',
					body: 'Because `ip_hash` keys on IP address, 500 users behind one office NAT all hit the same node! Modern apps prefer Redis sessions + `least_conn`.',
				},
				toggles: [
					{
						id: 'switch-client-ip',
						label: 'Client IP',
						offText: 'ip_hash;',
						onText: 'ip_hash;',
						inactiveLabel: '198.51.100.14',
						activeLabel: '203.0.113.88',
						requestHint: { clientIp: '203.0.113.88' },
					},
				],
				config: `http {
    upstream api_pool {
        ip_hash;
        server 10.0.0.1:8080;
        server 10.0.0.2:8080;
        server 10.0.0.3:8080;
    }

    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://api_pool;
        }
    }
}`,
			},
			{
				id: 'backup-failover',
				moduleId: 'balance',
				label: 'Backup & Down Failover',
				shortSubtitle: 'Zero-downtime fallback',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/health',
				summary: 'Mark a maintenance node with `down;` to drain traffic cleanly, and tag a standby node with `backup;` so it ONLY receives traffic when every primary node is unavailable. Click nodes in the diagram to knock them offline!',
				contextPath: ['main', 'http', 'upstream api_pool', 'location /api/'],
				toggles: [
					{
						id: 'drain-primary',
						label: 'Primary 1',
						offText: 'server 10.0.0.1:8080 max_fails=2 fail_timeout=10s;',
						onText: 'server 10.0.0.1:8080 down;',
						inactiveLabel: 'node1 UP',
						activeLabel: 'node1 DOWN',
					},
				],
				config: `http {
    upstream api_pool {
        server 10.0.0.1:8080 max_fails=2 fail_timeout=10s;
        server 10.0.0.2:8080 down;
        server 10.0.0.3:8080 backup;
    }

    server {
        listen 80;
        server_name app.example.com;

        location /api/ {
            proxy_pass http://api_pool;
        }
    }
}`,
			},
		],
	},
	{
		id: 'ssl',
		name: 'SSL & Rewrite',
		dockLabel: 'SSL & Rewrite',
		badge: '04 • TLS/URL',
		tagline: 'Terminate HTTPS certificates, redirect HTTP cleanly, rewrite legacy URLs, and add security headers.',
		scenarios: [
			{
				id: 'http-to-https',
				moduleId: 'ssl',
				label: 'HTTP → HTTPS 301',
				shortSubtitle: 'Force encrypted traffic',
				defaultScheme: 'http',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/pricing/?plan=pro',
				virtualFiles: ['/var/www/site/index.html', '/var/www/site/pricing/index.html'],
				summary: 'Two `server` blocks work together: port `80` immediately bounces plaintext requests via `return 301 https://$host$request_uri;`, and port `443 ssl` serves the real site over TLS.',
				contextPath: ['main', 'http', 'server :80', 'return 301'],
				toggles: [
					{
						id: 'use-https',
						label: 'Request Scheme',
						offText: 'return 301 https://$host$request_uri;',
						onText: 'return 301 https://$host$request_uri;',
						inactiveLabel: 'http:// (301)',
						activeLabel: 'https:// (200)',
						requestHint: { scheme: 'https' },
					},
				],
				config: `http {
    server {
        listen 80;
        server_name app.example.com;
        return 301 https://$host$request_uri;
    }

    server {
        listen 443 ssl;
        server_name app.example.com;
        ssl_certificate /etc/letsencrypt/live/app/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/app/privkey.pem;
        ssl_protocols TLSv1.2 TLSv1.3;

        location / {
            root /var/www/site;
        }
    }
}`,
			},
			{
				id: 'tls-termination',
				moduleId: 'ssl',
				label: 'TLS Termination',
				shortSubtitle: 'Decrypt at Nginx edge',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/profile',
				summary: 'Nginx decrypts HTTPS from the public internet using your certificate and private key, then talks fast plain HTTP internally to `127.0.0.1:3000` inside your private network while setting `X-Forwarded-Proto https`.',
				contextPath: ['main', 'http', 'server :443 ssl', 'location /api/'],
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;

        ssl_certificate     /etc/letsencrypt/live/app/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/app/privkey.pem;
        ssl_protocols       TLSv1.2 TLSv1.3;

        location /api/ {
            proxy_pass http://127.0.0.1:3000;
            proxy_set_header X-Forwarded-Proto $scheme;
        }
    }
}`,
			},
			{
				id: 'rewrite-rules',
				moduleId: 'ssl',
				label: 'URL Rewrite Rules',
				shortSubtitle: 'permanent (301) vs redirect',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/old/docs/intro',
				summary: 'Migrated routes without breaking old bookmarks! `rewrite ^/old/(.*)$ /new/$1 permanent;` sends a `301` telling browsers and search engines the new URL. Toggle to `redirect` to send a temporary `302` instead.',
				contextPath: ['main', 'http', 'server', 'rewrite'],
				toggles: [
					{
						id: 'rewrite-flag',
						label: 'Rewrite Flag',
						offText: 'rewrite ^/old/(.*)$ /new/$1 permanent;',
						onText: 'rewrite ^/old/(.*)$ /new/$1 redirect;',
						inactiveLabel: 'permanent (301)',
						activeLabel: 'redirect (302)',
					},
				],
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;

        rewrite ^/old/(.*)$ /new/$1 permanent;

        location /new/ {
            return 200 "served-from-new-route";
        }
    }
}`,
			},
			{
				id: 'security-headers',
				moduleId: 'ssl',
				label: 'Security Headers',
				shortSubtitle: 'HSTS, nosniff & always',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/',
				summary: 'Hardening headers like `Strict-Transport-Security`, `X-Content-Type-Options`, and `X-Frame-Options` protect browsers from downgrade attacks, MIME sniffing, and clickjacking.',
				contextPath: ['main', 'http', 'server', 'add_header'],
				gotcha: {
					title: 'Don’t forget the `always` keyword!',
					body: 'Without `always`, Nginx skips `add_header` on 404/500 responses — and putting one `add_header` inside a child `location` silently wipes out all parent headers!',
				},
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;

        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;

        location / {
            root /var/www/site;
        }
    }
}`,
			},
			{
				id: 'subdomain-vhost',
				moduleId: 'ssl',
				label: 'Virtual Hosts (SNI)',
				shortSubtitle: '2 domains on 1 server IP',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'api.example.com',
				defaultPath: '/v1/items',
				virtualFiles: ['/var/www/frontend/index.html'],
				summary: 'One Nginx instance can host dozens of websites on port 443 by checking the HTTP `Host` header (and TLS SNI) against each `server_name`. Switch between `app.example.com` and `api.example.com`!',
				contextPath: ['main', 'http', 'server_name match'],
				toggles: [
					{
						id: 'switch-host',
						label: 'Host Header',
						offText: 'server_name api.example.com;',
						onText: 'server_name api.example.com;',
						inactiveLabel: 'api.example.com',
						activeLabel: 'app.example.com',
						requestHint: { host: 'app.example.com', path: '/' },
					},
				],
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;

        location / {
            root /var/www/frontend;
        }
    }

    server {
        listen 443 ssl;
        server_name api.example.com;

        location / {
            proxy_pass http://127.0.0.1:8080;
        }
    }
}`,
			},
		],
	},
	{
		id: 'guard',
		name: 'Guard & Speed',
		dockLabel: 'Guard & Speed',
		badge: '05 • DEFEND',
		tagline: 'Stop abuse with rate limits, shrink payloads with gzip, cache hot replies, and tune workers.',
		scenarios: [
			{
				id: 'rate-limiting',
				moduleId: 'guard',
				label: 'Rate Limit Bucket',
				shortSubtitle: 'Hit Send 5x Burst → 429!',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/login',
				summary: '`limit_req_zone` creates a leaky bucket per client IP (`rate=2r/s`). With `burst=2 nodelay`, quick bursts of up to 2 extra requests pass, and extras immediately get rejected with `429 Too Many Requests`. Click **Send 5x Burst**!',
				contextPath: ['main', 'http', 'limit_req_zone', 'location /api/'],
				gotcha: {
					title: 'Default rejection code is 503!',
					body: 'Always add `limit_req_status 429;` so API clients recognize rate limiting instead of thinking your server is down (`503`).',
				},
				toggles: [
					{
						id: 'burst-toggle',
						label: 'Burst Allowance',
						offText: 'limit_req zone=api burst=2 nodelay;',
						onText: 'limit_req zone=api burst=0 nodelay;',
						inactiveLabel: 'burst=2 (lenient)',
						activeLabel: 'burst=0 (strict)',
					},
				],
				config: `http {
    limit_req_zone $binary_remote_addr zone=api:10m rate=2r/s;
    limit_req_status 429;

    server {
        listen 443 ssl;
        server_name app.example.com;

        location /api/ {
            limit_req zone=api burst=2 nodelay;
            proxy_pass http://127.0.0.1:3000;
        }
    }
}`,
			},
			{
				id: 'gzip-compression',
				moduleId: 'guard',
				label: 'Gzip Compression',
				shortSubtitle: '124 KB → 28 KB payload',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/assets/bundle.js',
				summary: 'Enabling `gzip on;` and listing text MIME types shrinks JavaScript, CSS, and JSON by ~70–80% on the wire before sending to browsers that support `Accept-Encoding: gzip`.',
				contextPath: ['main', 'http', 'gzip'],
				virtualFiles: ['/var/www/site/assets/bundle.js'],
				toggles: [
					{
						id: 'gzip-toggle',
						label: 'Gzip',
						offText: 'gzip on;',
						onText: 'gzip off;',
						inactiveLabel: 'gzip ON (28 KB)',
						activeLabel: 'gzip OFF (124 KB)',
					},
				],
				config: `http {
    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    server {
        listen 443 ssl;
        server_name app.example.com;
        root /var/www/site;

        location / {
            try_files $uri =404;
        }
    }
}`,
			},
			{
				id: 'proxy-cache',
				moduleId: 'guard',
				label: 'Proxy Micro-Cache',
				shortSubtitle: 'Send twice: MISS → HIT!',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/api/feed',
				summary: 'First request fetches from the backend and stores the reply (`X-Cache-Status: MISS`). Send the exact same request again and Nginx answers straight from cache in ~2ms (`HIT`) without waking the backend!',
				contextPath: ['main', 'http', 'proxy_cache_path', 'location /api/feed'],
				config: `http {
    proxy_cache_path /var/cache/nginx keys_zone=api_cache:10m inactive=60s;

    server {
        listen 443 ssl;
        server_name app.example.com;

        location /api/feed {
            proxy_cache api_cache;
            proxy_cache_valid 200 60s;
            add_header X-Cache-Status $upstream_cache_status;
            proxy_pass http://127.0.0.1:3000;
        }
    }
}`,
			},
			{
				id: 'body-size-limit',
				moduleId: 'guard',
				label: 'Upload Size Limit',
				shortSubtitle: '10 MB upload → 413 error',
				defaultScheme: 'https',
				defaultMethod: 'POST',
				defaultHost: 'app.example.com',
				defaultPath: '/api/upload',
				defaultBodySizeMb: 10,
				summary: 'Nginx blocks request bodies larger than `1m` by default to protect disk and RAM. Here a 10 MB upload hits `client_max_body_size 2m;` and fails with `413 Payload Too Large` until you raise the limit.',
				contextPath: ['main', 'http', 'server', 'client_max_body_size'],
				gotcha: {
					title: 'Silent Upload Failures',
					body: 'Even if your Express/Django app allows 50 MB files, Nginx stops the request first with `413` if `client_max_body_size` is lower.',
				},
				toggles: [
					{
						id: 'max-body',
						label: 'Max Body Size',
						offText: 'client_max_body_size 2m;',
						onText: 'client_max_body_size 25m;',
						inactiveLabel: '2m (413 Error)',
						activeLabel: '25m (200 OK)',
					},
				],
				config: `http {
    server {
        listen 443 ssl;
        server_name app.example.com;
        client_max_body_size 2m;

        location /api/upload {
            proxy_pass http://127.0.0.1:3000;
        }
    }
}`,
			},
			{
				id: 'worker-tuning',
				moduleId: 'guard',
				label: 'Workers & Keepalive',
				shortSubtitle: 'Concurrency math',
				defaultScheme: 'https',
				defaultMethod: 'GET',
				defaultHost: 'app.example.com',
				defaultPath: '/health',
				summary: 'Nginx stays fast under load because each worker process uses an OS event loop (`epoll`/`kqueue`) to juggle thousands of sockets without blocking. `keepalive_timeout` lets browsers reuse open TCP/TLS sockets.',
				contextPath: ['main', 'events', 'http', 'server'],
				config: `worker_processes auto;

events {
    worker_connections 1024;
}

http {
    keepalive_timeout 65s;

    server {
        listen 443 ssl;
        server_name app.example.com;

        location = /health {
            return 200 "healthy: 4 workers x 1024 conns = 4096 sockets";
        }
    }
}`,
			},
		],
	},
];

export const DEFAULT_MODULE_ID: ModuleId = 'core';
export const DEFAULT_SCENARIO_ID = 'root-vs-alias';

export function getModuleById(id: ModuleId): NginxModule {
	return NGINX_MODULES.find((m) => m.id === id) ?? NGINX_MODULES[0];
}

export function getScenarioById(id: string): { module: NginxModule; scenario: Scenario } {
	for (const mod of NGINX_MODULES) {
		const found = mod.scenarios.find((s) => s.id === id);
		if (found) return { module: mod, scenario: found };
	}
	return { module: NGINX_MODULES[0], scenario: NGINX_MODULES[0].scenarios[0] };
}

export function detectDirectiveFromLine(rawLine: string, currentContext: string): DirectiveDoc | null {
	const trimmed = rawLine.trim();
	if (!trimmed || trimmed.startsWith('#') || trimmed === '}') return null;
	const token = trimmed.split(/\s+/)[0].replace(/[;{]/g, '');
	if (token === 'server' && trimmed.includes('{')) return DIRECTIVE_DOCS.server;
	if (token === 'server' && currentContext === 'upstream') return DIRECTIVE_DOCS.server_upstream;
	if (token === 'events') return DIRECTIVE_DOCS.events;
	if (token === 'http') return DIRECTIVE_DOCS.http;
	if (token === 'upstream') return DIRECTIVE_DOCS.upstream;
	return DIRECTIVE_DOCS[token] ?? null;
}
