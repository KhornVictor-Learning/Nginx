export type RouteModifier = '' | '=' | '^~' | '~' | '~*';
export type RouteHandler = 'proxy' | 'static' | 'spa' | 'return' | 'deny';
export type UpstreamAlgo = 'round_robin' | 'least_conn' | 'ip_hash';
export type OutputMode = 'site' | 'full';

export interface BuilderRoute {
	id: string;
	modifier: RouteModifier;
	path: string;
	handler: RouteHandler;
	// Proxy options
	proxyTarget: string;
	stripPrefix: boolean;
	forwardHeaders: boolean;
	websocket: boolean;
	readTimeoutSec: number;
	disableBuffering: boolean;
	useRateLimit: boolean;
	useCache: boolean;
	// Static / SPA options
	staticDirective: 'root' | 'alias';
	staticPath: string;
	cacheStaticDays: number;
	// Return options
	returnCode: number;
	returnTarget: string;
}

export interface BuilderUpstreamServer {
	id: string;
	addr: string;
	weight: number;
	backup: boolean;
	down: boolean;
}

export interface BuilderState {
	presetId: string;
	outputMode: OutputMode;
	serverName: string;
	port: number;
	enableSsl: boolean;
	redirectHttpToHttps: boolean;
	enableHttp2: boolean;
	sslCertPath: string;
	sslKeyPath: string;
	sslCustomPaths: boolean;
	rootDir: string;
	indexFile: string;
	blockDotfiles: boolean;
	custom404: boolean;
	serverTokensOff: boolean;
	enableLogs: boolean;
	// Upstream
	enableUpstream: boolean;
	upstreamName: string;
	upstreamAlgo: UpstreamAlgo;
	upstreamServers: BuilderUpstreamServer[];
	// Speed & Guard
	gzipEnabled: boolean;
	gzipMinLength: number;
	maxBodySizeMb: number;
	keepaliveTimeoutSec: number;
	rateLimitEnabled: boolean;
	rateLimitRate: string;
	rateLimitBurst: number;
	rateLimitNodelay: boolean;
	rateLimitStatus429: boolean;
	cacheEnabled: boolean;
	cacheZone: string;
	cacheSizeMb: number;
	cacheValidSec: number;
	// Security headers
	hdrHsts: boolean;
	hdrNosniff: boolean;
	hdrFrameDeny: boolean;
	hdrReferrer: boolean;
	// Routes
	routes: BuilderRoute[];
}

export interface GeneratedOutput {
	code: string;
	filename: string;
	targetPathHint: string;
	warnings: string[];
	suggestedRequest: {
		scheme: 'http' | 'https';
		method: 'GET' | 'POST';
		host: string;
		path: string;
	};
}

let uidCounter = 100;
export function nextBuilderId(prefix: string): string {
	uidCounter += 1;
	return `${prefix}-${uidCounter}`;
}

export function createDefaultRoute(overrides: Partial<BuilderRoute> = {}): BuilderRoute {
	return {
		id: nextBuilderId('route'),
		modifier: '',
		path: '/api/',
		handler: 'proxy',
		proxyTarget: 'http://127.0.0.1:3000',
		stripPrefix: false,
		forwardHeaders: true,
		websocket: false,
		readTimeoutSec: 60,
		disableBuffering: false,
		useRateLimit: false,
		useCache: false,
		staticDirective: 'root',
		staticPath: '/var/www/app',
		cacheStaticDays: 0,
		returnCode: 301,
		returnTarget: 'https://$host$request_uri',
		...overrides,
	};
}

export function createDefaultUpstreamServer(addr = '10.0.0.1:8080', weight = 1): BuilderUpstreamServer {
	return {
		id: nextBuilderId('up'),
		addr,
		weight,
		backup: false,
		down: false,
	};
}

export interface BuilderPreset {
	id: string;
	label: string;
	desc: string;
	build: () => BuilderState;
}

function baseState(): BuilderState {
	return {
		presetId: 'full-stack',
		outputMode: 'full',
		serverName: 'app.example.com',
		port: 80,
		enableSsl: true,
		redirectHttpToHttps: true,
		enableHttp2: true,
		sslCertPath: '/etc/letsencrypt/live/app.example.com/fullchain.pem',
		sslKeyPath: '/etc/letsencrypt/live/app.example.com/privkey.pem',
		sslCustomPaths: false,
		rootDir: '/var/www/app',
		indexFile: 'index.html',
		blockDotfiles: true,
		custom404: false,
		serverTokensOff: true,
		enableLogs: false,
		enableUpstream: false,
		upstreamName: 'api_pool',
		upstreamAlgo: 'round_robin',
		upstreamServers: [
			createDefaultUpstreamServer('10.0.0.1:8080', 2),
			createDefaultUpstreamServer('10.0.0.2:8080', 1),
			{ ...createDefaultUpstreamServer('10.0.0.3:8080', 1), backup: true },
		],
		gzipEnabled: true,
		gzipMinLength: 1024,
		maxBodySizeMb: 10,
		keepaliveTimeoutSec: 65,
		rateLimitEnabled: false,
		rateLimitRate: '10r/s',
		rateLimitBurst: 20,
		rateLimitNodelay: true,
		rateLimitStatus429: true,
		cacheEnabled: false,
		cacheZone: 'api_cache',
		cacheSizeMb: 10,
		cacheValidSec: 60,
		hdrHsts: true,
		hdrNosniff: true,
		hdrFrameDeny: true,
		hdrReferrer: true,
		routes: [],
	};
}

export const BUILDER_PRESETS: BuilderPreset[] = [
	{
		id: 'full-stack',
		label: 'Full-Stack App',
		desc: 'SPA + API proxy + SSL + gzip + rate limit',
		build: () => ({
			...baseState(),
			presetId: 'full-stack',
			rateLimitEnabled: true,
			routes: [
				createDefaultRoute({
					id: 'r-api',
					path: '/api/',
					handler: 'proxy',
					proxyTarget: 'http://127.0.0.1:3000',
					stripPrefix: false,
					useRateLimit: true,
				}),
				createDefaultRoute({
					id: 'r-spa',
					path: '/',
					handler: 'spa',
					staticPath: '/var/www/app',
				}),
			],
		}),
	},
	{
		id: 'static-spa',
		label: 'Static / SPA',
		desc: 'React / Vue / Astro build with try_files',
		build: () => ({
			...baseState(),
			presetId: 'static-spa',
			custom404: true,
			routes: [
				createDefaultRoute({
					id: 'r-assets',
					path: '/assets/',
					handler: 'static',
					staticDirective: 'root',
					staticPath: '/var/www/app',
					cacheStaticDays: 30,
				}),
				createDefaultRoute({
					id: 'r-root',
					path: '/',
					handler: 'spa',
					staticPath: '/var/www/app',
				}),
			],
		}),
	},
	{
		id: 'reverse-proxy',
		label: 'Reverse Proxy',
		desc: 'Node / Python / Go + WebSocket',
		build: () => ({
			...baseState(),
			presetId: 'reverse-proxy',
			routes: [
				createDefaultRoute({
					id: 'r-ws',
					path: '/ws/',
					handler: 'proxy',
					proxyTarget: 'http://127.0.0.1:4000',
					websocket: true,
					readTimeoutSec: 120,
				}),
				createDefaultRoute({
					id: 'r-main',
					path: '/',
					handler: 'proxy',
					proxyTarget: 'http://127.0.0.1:3000',
					forwardHeaders: true,
				}),
			],
		}),
	},
	{
		id: 'load-balancer',
		label: 'Load Balancer',
		desc: 'Weighted upstream pool + backup node',
		build: () => ({
			...baseState(),
			presetId: 'load-balancer',
			enableUpstream: true,
			upstreamAlgo: 'round_robin',
			enableSsl: false,
			redirectHttpToHttps: false,
			hdrHsts: false,
			routes: [
				createDefaultRoute({
					id: 'r-pool',
					path: '/api/',
					handler: 'proxy',
					proxyTarget: 'http://api_pool',
					forwardHeaders: true,
				}),
				createDefaultRoute({
					id: 'r-health',
					modifier: '=',
					path: '/health',
					handler: 'return',
					returnCode: 200,
					returnTarget: 'ok',
				}),
			],
		}),
	},
];

export function getPresetById(id: string): BuilderPreset {
	return BUILDER_PRESETS.find((p) => p.id === id) ?? BUILDER_PRESETS[0];
}

function sanitizeHost(raw: string): string {
	const first = raw.trim().split(/\s+/)[0] || 'example.com';
	return first.replace(/[^a-zA-Z0-9._-]/g, '') || 'example.com';
}

function safeRate(raw: string): string {
	const cleaned = raw.trim();
	return /^\d+(r\/s|r\/m)$/i.test(cleaned) ? cleaned.toLowerCase() : '10r/s';
}

function indentLines(lines: string[], spaces: number): string[] {
	const pad = ' '.repeat(spaces);
	return lines.map((line) => (line === '' ? '' : `${pad}${line}`));
}

export function generateNginxConfig(state: BuilderState): GeneratedOutput {
	const warnings: string[] = [];
	const primaryHost = sanitizeHost(state.serverName);
	const serverNameVal = state.serverName.trim() || 'app.example.com';
	const rootDir = (state.rootDir.trim() || '/var/www/app').replace(/\/+$/, '') || '/var/www/app';
	const indexFile = state.indexFile.trim() || 'index.html';
	const isFull = state.outputMode === 'full';
	const innerIndent = isFull ? 4 : 0;
	const rateVal = safeRate(state.rateLimitRate);
	const upstreamName = state.upstreamName.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'api_pool';

	const httpTop: string[] = [];
	if (isFull) {
		httpTop.push('include       /etc/nginx/mime.types;');
		httpTop.push('default_type  application/octet-stream;');
		httpTop.push(`keepalive_timeout ${Math.max(1, state.keepaliveTimeoutSec || 65)}s;`);
	}

	if (state.serverTokensOff) {
		httpTop.push('server_tokens off;');
	}

	if (state.gzipEnabled) {
		httpTop.push('');
		httpTop.push('gzip on;');
		httpTop.push(`gzip_min_length ${Math.max(0, state.gzipMinLength || 1024)};`);
		httpTop.push('gzip_types text/css application/javascript application/json image/svg+xml text/plain;');
	}

	if (state.rateLimitEnabled) {
		httpTop.push('');
		httpTop.push(`limit_req_zone $binary_remote_addr zone=req_limit:10m rate=${rateVal};`);
		if (state.rateLimitStatus429) {
			httpTop.push('limit_req_status 429;');
		} else {
			warnings.push('Rate limit status is left at Nginx default (503). Consider enabling 429.');
		}
	}

	if (state.cacheEnabled) {
		const zone = state.cacheZone.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'api_cache';
		const sizeMb = Math.max(1, state.cacheSizeMb || 10);
		httpTop.push('');
		httpTop.push(
			`proxy_cache_path /var/cache/nginx levels=1:2 keys_zone=${zone}:${sizeMb}m max_size=256m inactive=${Math.max(10, state.cacheValidSec || 60)}s;`,
		);
	}

	// Upstream block
	if (state.enableUpstream) {
		const validServers = state.upstreamServers.filter((s) => s.addr.trim().length > 0);
		if (validServers.length === 0) {
			warnings.push('Upstream pool is enabled but has no backend server addresses.');
		} else {
			httpTop.push('');
			httpTop.push(`upstream ${upstreamName} {`);
			if (state.upstreamAlgo === 'least_conn') httpTop.push('    least_conn;');
			if (state.upstreamAlgo === 'ip_hash') httpTop.push('    ip_hash;');
			for (const srv of validServers) {
				const flags: string[] = [];
				if (srv.weight > 1 && state.upstreamAlgo !== 'ip_hash') {
					flags.push(`weight=${Math.min(100, Math.round(srv.weight))}`);
				}
				if (srv.backup) flags.push('backup');
				if (srv.down) flags.push('down');
				const suffix = flags.length > 0 ? ` ${flags.join(' ')}` : '';
				httpTop.push(`    server ${srv.addr.trim()}${suffix};`);
			}
			httpTop.push('}');
		}
	}

	const serverBlocks: string[] = [];

	// Optional HTTP -> HTTPS redirect block
	if (state.enableSsl && state.redirectHttpToHttps) {
		serverBlocks.push(
			[
				'server {',
				'    listen 80;',
				`    server_name ${serverNameVal};`,
				'    return 301 https://$host$request_uri;',
				'}',
			].join('\n'),
		);
	}

	// Main server block
	const mainSrv: string[] = ['server {'];
	if (state.enableSsl) {
		mainSrv.push('    listen 443 ssl;');
		if (state.enableHttp2) {
			mainSrv.push('    http2 on;');
		}
	} else {
		const port = Math.min(65535, Math.max(1, Number(state.port) || 80));
		mainSrv.push(`    listen ${port};`);
	}

	mainSrv.push(`    server_name ${serverNameVal};`);

	if (state.enableSsl) {
		const cert = state.sslCertPath.trim() || `/etc/letsencrypt/live/${primaryHost}/fullchain.pem`;
		const key = state.sslKeyPath.trim() || `/etc/letsencrypt/live/${primaryHost}/privkey.pem`;
		mainSrv.push(`    ssl_certificate     ${cert};`);
		mainSrv.push(`    ssl_certificate_key ${key};`);
		mainSrv.push('    ssl_protocols       TLSv1.2 TLSv1.3;');
	}

	if (state.enableLogs) {
		mainSrv.push(`    access_log /var/log/nginx/${primaryHost}.access.log;`);
		mainSrv.push(`    error_log  /var/log/nginx/${primaryHost}.error.log warn;`);
	}

	if (state.maxBodySizeMb > 0) {
		mainSrv.push(`    client_max_body_size ${Math.round(state.maxBodySizeMb)}m;`);
	}

	const needsServerRoot = state.routes.some((r) => r.handler === 'spa' || (r.handler === 'static' && r.staticDirective === 'root'));
	if (needsServerRoot || state.custom404) {
		mainSrv.push(`    root ${rootDir};`);
		mainSrv.push(`    index ${indexFile};`);
	}

	if (state.custom404) {
		mainSrv.push('    error_page 404 /404.html;');
	}

	// Security headers
	const secHeaders: string[] = [];
	if (state.enableSsl && state.hdrHsts) {
		secHeaders.push('add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;');
	}
	if (state.hdrNosniff) {
		secHeaders.push('add_header X-Content-Type-Options "nosniff" always;');
	}
	if (state.hdrFrameDeny) {
		secHeaders.push('add_header X-Frame-Options "DENY" always;');
	}
	if (state.hdrReferrer) {
		secHeaders.push('add_header Referrer-Policy "strict-origin-when-cross-origin" always;');
	}
	if (secHeaders.length > 0) {
		mainSrv.push('');
		for (const h of secHeaders) mainSrv.push(`    ${h}`);
	}

	if (state.blockDotfiles) {
		mainSrv.push('');
		mainSrv.push('    location ~ /\\. {');
		mainSrv.push('        deny all;');
		mainSrv.push('    }');
	}

	if (state.routes.length === 0) {
		warnings.push('Add at least one location route so Nginx knows how to answer requests.');
	}

	let hasLocationHeaderOverride = false;
	for (const route of state.routes) {
		const modPart = route.modifier ? `${route.modifier} ` : '';
		const pathPart = route.path.trim() || '/';
		const isRegex = route.modifier === '~' || route.modifier === '~*';
		mainSrv.push('');
		mainSrv.push(`    location ${modPart}${pathPart} {`);

		if (route.handler === 'proxy') {
			if (route.useRateLimit) {
				if (state.rateLimitEnabled) {
					const nd = state.rateLimitNodelay ? ' nodelay' : '';
					mainSrv.push(`        limit_req zone=req_limit burst=${Math.max(0, Math.round(state.rateLimitBurst))}${nd};`);
				} else {
					warnings.push(`Route "${pathPart}" requests rate limiting, but Rate Limit is turned off in Speed & Guard.`);
				}
			}

			let target = route.proxyTarget.trim() || 'http://127.0.0.1:3000';
			if (!/^https?:\/\//i.test(target)) target = `http://${target}`;
			if (route.stripPrefix) {
				if (isRegex) {
					warnings.push(`Regex location "${pathPart}" cannot strip prefix with a trailing slash on proxy_pass — slash omitted.`);
				} else if (!target.endsWith('/')) {
					target = `${target}/`;
				}
			}
			mainSrv.push(`        proxy_pass ${target};`);

			if (route.websocket) {
				mainSrv.push('        proxy_http_version 1.1;');
				mainSrv.push('        proxy_set_header Upgrade $http_upgrade;');
				mainSrv.push('        proxy_set_header Connection "upgrade";');
			}
			if (route.forwardHeaders) {
				mainSrv.push('        proxy_set_header Host $host;');
				mainSrv.push('        proxy_set_header X-Real-IP $remote_addr;');
				mainSrv.push('        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;');
				mainSrv.push('        proxy_set_header X-Forwarded-Proto $scheme;');
			}
			if (route.readTimeoutSec && route.readTimeoutSec !== 60) {
				mainSrv.push(`        proxy_read_timeout ${Math.max(1, Math.round(route.readTimeoutSec))}s;`);
			}
			if (route.disableBuffering) {
				mainSrv.push('        proxy_buffering off;');
			}
			if (route.useCache) {
				if (state.cacheEnabled) {
					const zone = state.cacheZone.trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'api_cache';
					mainSrv.push(`        proxy_cache ${zone};`);
					mainSrv.push(`        proxy_cache_valid 200 ${Math.max(10, state.cacheValidSec || 60)}s;`);
					mainSrv.push('        add_header X-Cache-Status $upstream_cache_status always;');
					if (secHeaders.length > 0) hasLocationHeaderOverride = true;
				} else {
					warnings.push(`Route "${pathPart}" requests proxy_cache, but Micro-Cache is turned off in Speed & Guard.`);
				}
			}
		} else if (route.handler === 'static') {
			const rawDir = (route.staticPath.trim() || rootDir).replace(/\/+$/, '');
			if (route.staticDirective === 'alias') {
				const locEndsSlash = pathPart.endsWith('/');
				const aliasDir = locEndsSlash ? `${rawDir}/` : rawDir;
				mainSrv.push(`        alias ${aliasDir};`);
			} else if (rawDir !== rootDir) {
				mainSrv.push(`        root ${rawDir};`);
			}
			mainSrv.push('        try_files $uri $uri/ =404;');
			if (route.cacheStaticDays > 0) {
				mainSrv.push(`        expires ${Math.round(route.cacheStaticDays)}d;`);
				mainSrv.push('        add_header Cache-Control "public, immutable";');
				if (secHeaders.length > 0) hasLocationHeaderOverride = true;
			}
		} else if (route.handler === 'spa') {
			const rawDir = (route.staticPath.trim() || rootDir).replace(/\/+$/, '');
			if (rawDir !== rootDir) {
				mainSrv.push(`        root ${rawDir};`);
			}
			mainSrv.push('        try_files $uri $uri/ /index.html;');
		} else if (route.handler === 'return') {
			const code = Number(route.returnCode) || 200;
			const target = route.returnTarget.trim();
			if (code >= 300 && code < 400) {
				mainSrv.push(`        return ${code} ${target || 'https://$host$request_uri'};`);
			} else {
				const body = (target || 'ok').replace(/"/g, '\\"');
				mainSrv.push(`        return ${code} "${body}";`);
			}
		} else if (route.handler === 'deny') {
			mainSrv.push('        deny all;');
		}

		mainSrv.push('    }');
	}

	if (hasLocationHeaderOverride) {
		warnings.push(
			'Note: Nginx drops parent server `add_header` lines inside any `location` that defines its own `add_header`. Repeat security headers there in production if needed.',
		);
	}

	mainSrv.push('}');
	serverBlocks.push(mainSrv.join('\n'));

	const sections: string[] = [];
	if (isFull) {
		sections.push('worker_processes auto;');
		sections.push('');
		sections.push('events {');
		sections.push('    worker_connections 1024;');
		sections.push('}');
		sections.push('');
		sections.push('http {');
		if (httpTop.length > 0) {
			sections.push(...indentLines(httpTop, innerIndent));
			sections.push('');
		}
		for (let i = 0; i < serverBlocks.length; i++) {
			if (i > 0) sections.push('');
			sections.push(...indentLines(serverBlocks[i].split('\n'), innerIndent));
		}
		sections.push('}');
	} else {
		const headerNote = `# Drop-in config: /etc/nginx/conf.d/${primaryHost}.conf`;
		sections.push(headerNote);
		if (httpTop.length > 0) {
			sections.push('');
			sections.push(...httpTop);
		}
		for (const block of serverBlocks) {
			sections.push('');
			sections.push(block);
		}
	}

	const firstTestRoute =
		state.routes.find((r) => r.handler === 'proxy' && !r.websocket && r.modifier !== '~' && r.modifier !== '~*') ??
		state.routes.find((r) => r.handler === 'proxy' && r.modifier !== '~' && r.modifier !== '~*') ??
		state.routes.find((r) => r.handler === 'spa') ??
		state.routes.find((r) => r.handler === 'return') ??
		state.routes.find((r) => r.handler !== 'deny') ??
		state.routes[0];
	const samplePath = firstTestRoute
		? firstTestRoute.modifier === '~' || firstTestRoute.modifier === '~*'
			? '/'
			: firstTestRoute.path !== '/' && firstTestRoute.path.endsWith('/') && firstTestRoute.handler === 'proxy'
				? `${firstTestRoute.path}users`
				: firstTestRoute.path
		: '/';

	return {
		code: sections.join('\n'),
		filename: isFull ? 'nginx.conf' : `${primaryHost}.conf`,
		targetPathHint: isFull ? '/etc/nginx/nginx.conf' : `/etc/nginx/conf.d/${primaryHost}.conf`,
		warnings,
		suggestedRequest: {
			scheme: state.enableSsl ? 'https' : 'http',
			method: 'GET',
			host: primaryHost,
			path: samplePath,
		},
	};
}
