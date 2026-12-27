export interface SimRequest {
	scheme: 'http' | 'https';
	method: 'GET' | 'POST';
	host: string;
	rawPath: string;
	clientIp: string;
	bodySizeMb: number;
	simulatedBackendDelayMs?: number;
	virtualFiles?: string[];
}

export interface UpstreamNode {
	addr: string;
	weight: number;
	backup: boolean;
	down: boolean;
	activeConns: number;
	hits: number;
}

export interface ParsedLocation {
	modifier: '' | '=' | '^~' | '~' | '~*';
	pattern: string;
	rawHeader: string;
	lineNumber: number;
	directives: Map<string, string[]>;
	allLines: string[];
}

export interface ParsedServer {
	listenPort: number;
	ssl: boolean;
	serverNames: string[];
	lineNumber: number;
	directives: Map<string, string[]>;
	locations: ParsedLocation[];
}

export interface ParsedUpstream {
	name: string;
	algorithm: 'round_robin' | 'least_conn' | 'ip_hash';
	servers: Array<{
		addr: string;
		weight: number;
		backup: boolean;
		down: boolean;
	}>;
}

export interface ConfigCheckResult {
	ok: boolean;
	errors: Array<{ line: number; message: string }>;
	warnings: string[];
	summary: string;
}

export interface ParsedConfig {
	workerProcesses: string;
	workerConnections: number;
	keepaliveTimeout: string;
	gzipOn: boolean;
	gzipTypes: string[];
	limitReqRatePerSec: number | null;
	limitReqStatus: number;
	limitReqZoneName: string | null;
	proxyCacheZone: string | null;
	httpDirectives: Map<string, string[]>;
	upstreams: ParsedUpstream[];
	servers: ParsedServer[];
	check: ConfigCheckResult;
}

export interface TraceStep {
	stage: string;
	badge: 'MATCH' | 'SKIP' | 'MISS' | 'PASS' | 'BLOCK' | 'REDIRECT' | 'HIT' | 'INFO';
	detail: string;
	lineNumber?: number;
}

export interface SimResponse {
	status: number;
	statusText: string;
	headers: Array<[string, string]>;
	body: string;
	latencyMs: number;
	targetType: 'static' | 'proxy' | 'upstream' | 'redirect' | 'cache' | 'blocked' | 'error' | 'inline';
	targetLabel: string;
	resolvedPath?: string;
	selectedUpstream?: string;
	forwardedUri?: string;
	cacheStatus?: 'HIT' | 'MISS' | 'BYPASS';
	rateLimited?: boolean;
	gzipRatio?: string;
	matchedLocation?: ParsedLocation;
	matchedServer?: ParsedServer;
	trace: TraceStep[];
	steps: Array<{ id: string; label: string; state: 'done' | 'warn' | 'fail' }>;
	plainExplanation: string;
	curlCommand: string;
	upstreamSnapshot: UpstreamNode[];
}

export interface RuntimeState {
	rrCursor: Map<string, number>;
	cache: Map<string, { status: number; body: string; headers: Array<[string, string]>; expiresAt: number }>;
	bucketTokens: Map<string, { count: number; lastRefillMs: number }>;
	upstreamOverrides: Map<string, boolean>; // addr -> forced down
	upstreamHits: Map<string, number>;
	upstreamConns: Map<string, number>;
}

export function createRuntimeState(): RuntimeState {
	return {
		rrCursor: new Map(),
		cache: new Map(),
		bucketTokens: new Map(),
		upstreamOverrides: new Map(),
		upstreamHits: new Map(),
		upstreamConns: new Map(),
	};
}

export function resetRuntimeState(state: RuntimeState): void {
	state.rrCursor.clear();
	state.cache.clear();
	state.bucketTokens.clear();
	state.upstreamOverrides.clear();
	state.upstreamHits.clear();
	state.upstreamConns.clear();
}

function pushDir(map: Map<string, string[]>, key: string, value: string): void {
	const existing = map.get(key);
	if (existing) {
		existing.push(value);
	} else {
		map.set(key, [value]);
	}
}

function parseDurationToSeconds(raw: string | undefined, fallback: number): number {
	if (!raw) return fallback;
	const m = raw.trim().match(/^(\d+)(ms|s|m|h)?$/i);
	if (!m) return fallback;
	const val = Number(m[1]);
	const unit = (m[2] || 's').toLowerCase();
	if (unit === 'ms') return val / 1000;
	if (unit === 'm') return val * 60;
	if (unit === 'h') return val * 3600;
	return val;
}

function parseSizeToMb(raw: string | undefined, fallback: number): number {
	if (!raw) return fallback;
	const m = raw.trim().match(/^(\d+(?:\.\d+)?)(k|m|g)?$/i);
	if (!m) return fallback;
	const val = Number(m[1]);
	const unit = (m[2] || 'm').toLowerCase();
	if (unit === 'k') return val / 1024;
	if (unit === 'g') return val * 1024;
	return val;
}

function parseLocationHeader(header: string, lineNumber: number): ParsedLocation {
	const rest = header.replace(/^location\s+/, '').replace(/\{$/, '').trim();
	const parts = rest.split(/\s+/);
	let modifier: ParsedLocation['modifier'] = '';
	let pattern = '/';
	if (parts.length >= 2 && ['=', '^~', '~', '~*'].includes(parts[0])) {
		modifier = parts[0] as ParsedLocation['modifier'];
		pattern = parts.slice(1).join(' ');
	} else if (parts.length >= 1 && parts[0]) {
		pattern = parts[0];
	}
	return {
		modifier,
		pattern,
		rawHeader: header.trim(),
		lineNumber,
		directives: new Map(),
		allLines: [],
	};
}

export function parseNginxConfig(configText: string): ParsedConfig {
	const lines = configText.split(/\r?\n/);
	const errors: Array<{ line: number; message: string }> = [];
	const warnings: string[] = [];

	const stack: string[] = [];
	const httpDirectives = new Map<string, string[]>();
	const upstreams: ParsedUpstream[] = [];
	const servers: ParsedServer[] = [];

	let workerProcesses = 'auto';
	let workerConnections = 1024;
	let keepaliveTimeout = '65s';
	let gzipOn = false;
	let gzipTypes: string[] = ['text/html'];
	let limitReqRatePerSec: number | null = null;
	let limitReqStatus = 503;
	let limitReqZoneName: string | null = null;
	let proxyCacheZone: string | null = null;

	let currentUpstream: ParsedUpstream | null = null;
	let currentServer: ParsedServer | null = null;
	let currentLocation: ParsedLocation | null = null;

	lines.forEach((rawLine, idx) => {
		const lineNumber = idx + 1;
		// Strip inline comments while keeping quoted strings safe enough for simple configs
		const noComment = rawLine.replace(/(^|\s)#.*$/, '').trim();
		if (!noComment) return;

		if (noComment === '}') {
			const popped = stack.pop();
			if (!popped) {
				errors.push({ line: lineNumber, message: 'Unexpected closing brace "}"' });
			} else if (popped === 'location') {
				if (currentServer && currentLocation) {
					currentServer.locations.push(currentLocation);
				}
				currentLocation = null;
			} else if (popped === 'server') {
				if (currentServer) servers.push(currentServer);
				currentServer = null;
			} else if (popped === 'upstream') {
				if (currentUpstream) upstreams.push(currentUpstream);
				currentUpstream = null;
			}
			return;
		}

		if (noComment.endsWith('{')) {
			if (noComment.startsWith('events')) {
				stack.push('events');
			} else if (noComment.startsWith('http')) {
				stack.push('http');
			} else if (noComment.startsWith('upstream')) {
				const name = noComment.replace(/^upstream\s+/, '').replace(/\{$/, '').trim();
				currentUpstream = { name: name || 'default_pool', algorithm: 'round_robin', servers: [] };
				stack.push('upstream');
			} else if (noComment.startsWith('server')) {
				currentServer = {
					listenPort: 80,
					ssl: false,
					serverNames: [],
					lineNumber,
					directives: new Map(),
					locations: [],
				};
				stack.push('server');
			} else if (noComment.startsWith('location')) {
				currentLocation = parseLocationHeader(noComment, lineNumber);
				stack.push('location');
			} else {
				stack.push('block');
			}
			return;
		}

		if (!noComment.endsWith(';')) {
			errors.push({ line: lineNumber, message: `Missing semicolon ";" at end of directive: "${noComment}"` });
		}

		const cleaned = noComment.replace(/;$/, '').trim();
		const spaceIdx = cleaned.search(/\s/);
		const key = spaceIdx === -1 ? cleaned : cleaned.slice(0, spaceIdx);
		const value = spaceIdx === -1 ? '' : cleaned.slice(spaceIdx + 1).trim();
		const ctx = stack[stack.length - 1] ?? 'main';

		if (ctx === 'main') {
			if (key === 'worker_processes') workerProcesses = value || 'auto';
		} else if (ctx === 'events') {
			if (key === 'worker_connections') {
				const n = Number(value);
				if (!Number.isNaN(n) && n > 0) workerConnections = n;
			}
		} else if (ctx === 'http') {
			pushDir(httpDirectives, key, value);
			if (key === 'keepalive_timeout') keepaliveTimeout = value || '65s';
			if (key === 'gzip') gzipOn = value === 'on';
			if (key === 'gzip_types') gzipTypes = ['text/html', ...value.split(/\s+/).filter(Boolean)];
			if (key === 'limit_req_status') {
				const n = Number(value);
				if (!Number.isNaN(n)) limitReqStatus = n;
			}
			if (key === 'limit_req_zone') {
				const zoneM = value.match(/zone=([^:\s]+)/);
				const rateM = value.match(/rate=(\d+)(r\/s|r\/m)/i);
				if (zoneM) limitReqZoneName = zoneM[1];
				if (rateM) {
					limitReqRatePerSec = rateM[2].toLowerCase() === 'r/m' ? Number(rateM[1]) / 60 : Number(rateM[1]);
				}
			}
			if (key === 'proxy_cache_path') {
				const zoneM = value.match(/keys_zone=([^:\s]+)/);
				if (zoneM) proxyCacheZone = zoneM[1];
			}
		} else if (ctx === 'upstream' && currentUpstream) {
			if (key === 'least_conn') currentUpstream.algorithm = 'least_conn';
			else if (key === 'ip_hash') currentUpstream.algorithm = 'ip_hash';
			else if (key === 'server') {
				const parts = value.split(/\s+/);
				const addr = parts[0] || '127.0.0.1:8080';
				const weightM = value.match(/weight=(\d+)/);
				const weight = weightM ? Math.max(1, Number(weightM[1])) : 1;
				const backup = /\bbackup\b/.test(value);
				const down = /\bdown\b/.test(value);
				currentUpstream.servers.push({ addr, weight, backup, down });
			}
		} else if (ctx === 'server' && currentServer) {
			pushDir(currentServer.directives, key, value);
			if (key === 'listen') {
				const portM = value.match(/(\d+)/);
				if (portM) currentServer.listenPort = Number(portM[1]);
				if (/\bssl\b/.test(value)) currentServer.ssl = true;
			} else if (key === 'server_name') {
				currentServer.serverNames.push(...value.split(/\s+/).filter(Boolean));
			} else if (key === 'gzip') {
				gzipOn = value === 'on';
			} else if (key === 'limit_req_status') {
				const n = Number(value);
				if (!Number.isNaN(n)) limitReqStatus = n;
			}
		} else if (ctx === 'location' && currentLocation) {
			pushDir(currentLocation.directives, key, value);
			currentLocation.allLines.push(cleaned);
			if (key === 'alias' && currentLocation.pattern.endsWith('/') && !value.endsWith('/')) {
				warnings.push(`Line ${lineNumber}: location "${currentLocation.pattern}" ends with "/" but alias "${value}" does not — paths may collide!`);
			}
			if (key === 'alias' && !currentLocation.pattern.endsWith('/') && value.endsWith('/')) {
				warnings.push(`Line ${lineNumber}: alias "${value}" ends with "/" while location "${currentLocation.pattern}" does not.`);
			}
			if (key === 'limit_req' && limitReqStatus === 503) {
				warnings.push('No "limit_req_status 429;" set — rate-limited requests default to 503 Service Unavailable.');
			}
			if (key === 'add_header' && !/\balways\b/.test(value)) {
				warnings.push(`Line ${lineNumber}: add_header "${key}" lacks "always", so it will be skipped on 4xx/5xx responses.`);
			}
		}
	});

	if (stack.length > 0) {
		errors.push({ line: lines.length, message: `Unclosed "${stack[stack.length - 1]}" block — missing "}"` });
	}
	if (servers.length === 0 && errors.length === 0) {
		warnings.push('No server { ... } block found — Nginx has no virtual hosts to serve.');
	}

	const check: ConfigCheckResult = {
		ok: errors.length === 0,
		errors,
		warnings,
		summary:
			errors.length === 0
				? `nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful`
				: `nginx: [emerg] ${errors[0].message} (line ${errors[0].line})\nnginx: configuration file /etc/nginx/nginx.conf test failed`,
	};

	return {
		workerProcesses,
		workerConnections,
		keepaliveTimeout,
		gzipOn,
		gzipTypes,
		limitReqRatePerSec,
		limitReqStatus,
		limitReqZoneName,
		proxyCacheZone,
		httpDirectives,
		upstreams,
		servers,
		check,
	};
}

export interface LocationRaceEntry {
	location: ParsedLocation;
	tier: 'exact' | 'preferential_prefix' | 'regex' | 'prefix';
	outcome: 'MATCH' | 'NOMATCH' | 'SKIPPED';
	reason: string;
}

export function evaluateLocationRace(locations: ParsedLocation[], pathname: string): {
	winner: ParsedLocation | null;
	entries: LocationRaceEntry[];
} {
	const entries: LocationRaceEntry[] = [];
	const exacts = locations.filter((l) => l.modifier === '=');
	const prefixes = locations.filter((l) => l.modifier === '' || l.modifier === '^~');
	const regexes = locations.filter((l) => l.modifier === '~' || l.modifier === '~*');

	let winner: ParsedLocation | null = null;

	// 1. Exact match (=)
	for (const loc of exacts) {
		if (!winner && pathname === loc.pattern) {
			winner = loc;
			entries.push({
				location: loc,
				tier: 'exact',
				outcome: 'MATCH',
				reason: `Exact URI "${pathname}" === "${loc.pattern}". Nginx stops immediately!`,
			});
		} else {
			entries.push({
				location: loc,
				tier: 'exact',
				outcome: winner ? 'SKIPPED' : 'NOMATCH',
				reason: winner ? 'Earlier exact match already won.' : `"${pathname}" !== "${loc.pattern}".`,
			});
		}
	}

	// 2. Longest prefix search (remembering if ^~)
	let longestPrefix: ParsedLocation | null = null;
	for (const loc of prefixes) {
		if (pathname.startsWith(loc.pattern)) {
			if (!longestPrefix || loc.pattern.length > longestPrefix.pattern.length) {
				longestPrefix = loc;
			}
		}
	}

	if (winner) {
		for (const loc of [...prefixes, ...regexes]) {
			entries.push({
				location: loc,
				tier: loc.modifier === '^~' ? 'preferential_prefix' : loc.modifier ? 'regex' : 'prefix',
				outcome: 'SKIPPED',
				reason: 'Skipped because an exact (=) match already terminated the search.',
			});
		}
		return { winner, entries };
	}

	if (longestPrefix && longestPrefix.modifier === '^~') {
		winner = longestPrefix;
		for (const loc of prefixes) {
			entries.push({
				location: loc,
				tier: loc.modifier === '^~' ? 'preferential_prefix' : 'prefix',
				outcome: loc === winner ? 'MATCH' : 'NOMATCH',
				reason:
					loc === winner
						? `Longest prefix "${loc.pattern}" has "^~", so ALL regex checks are skipped!`
						: pathname.startsWith(loc.pattern)
							? `Shorter prefix than "${winner.pattern}".`
							: `Path does not start with "${loc.pattern}".`,
			});
		}
		for (const loc of regexes) {
			entries.push({
				location: loc,
				tier: 'regex',
				outcome: 'SKIPPED',
				reason: `Skipped because preferential prefix "^~ ${winner.pattern}" stopped regex evaluation.`,
			});
		}
		return { winner, entries };
	}

	// 3. Regex checks in file order
	let regexWinner: ParsedLocation | null = null;
	for (const loc of regexes) {
		if (regexWinner) {
			entries.push({
				location: loc,
				tier: 'regex',
				outcome: 'SKIPPED',
				reason: 'Earlier regex block already matched first.',
			});
			continue;
		}
		try {
			const flags = loc.modifier === '~*' ? 'i' : '';
			const re = new RegExp(loc.pattern, flags);
			if (re.test(pathname)) {
				regexWinner = loc;
				entries.push({
					location: loc,
					tier: 'regex',
					outcome: 'MATCH',
					reason: `Regex /${loc.pattern}/${flags} matched "${pathname}" (first regex wins!).`,
				});
			} else {
				entries.push({
					location: loc,
					tier: 'regex',
					outcome: 'NOMATCH',
					reason: `Regex /${loc.pattern}/${flags} did not match "${pathname}".`,
				});
			}
		} catch {
			entries.push({
				location: loc,
				tier: 'regex',
				outcome: 'NOMATCH',
				reason: `Invalid regex syntax: "${loc.pattern}".`,
			});
		}
	}

	if (regexWinner) {
		winner = regexWinner;
		for (const loc of prefixes) {
			entries.push({
				location: loc,
				tier: loc.modifier === '^~' ? 'preferential_prefix' : 'prefix',
				outcome: loc === longestPrefix ? 'SKIPPED' : 'NOMATCH',
				reason:
					loc === longestPrefix
						? `Matched as longest plain prefix, but regex "${regexWinner.rawHeader}" took precedence.`
						: `Did not win longest prefix.`,
			});
		}
		return { winner, entries };
	}

	// 4. Fallback to longest prefix
	winner = longestPrefix;
	for (const loc of prefixes) {
		entries.push({
			location: loc,
			tier: loc.modifier === '^~' ? 'preferential_prefix' : 'prefix',
			outcome: loc === winner ? 'MATCH' : 'NOMATCH',
			reason:
				loc === winner
					? `No regex matched, so longest plain prefix "${loc.pattern}" wins.`
					: pathname.startsWith(loc.pattern)
						? `Shorter prefix than "${winner?.pattern}".`
						: `Path does not start with "${loc.pattern}".`,
		});
	}

	return { winner, entries };
}

function getEffectiveDirective(
	key: string,
	loc: ParsedLocation | null,
	server: ParsedServer,
	parsed: ParsedConfig,
): string | undefined {
	if (loc?.directives.has(key)) return loc.directives.get(key)![0];
	if (server.directives.has(key)) return server.directives.get(key)![0];
	if (parsed.httpDirectives.has(key)) return parsed.httpDirectives.get(key)![0];
	return undefined;
}

function getEffectiveHeaders(
	loc: ParsedLocation | null,
	server: ParsedServer,
	parsed: ParsedConfig,
): Array<[string, string]> {
	// Faithfully reflect Nginx inheritance: child add_header cancels parent add_header!
	const source = loc?.directives.has('add_header')
		? loc.directives.get('add_header')!
		: server.directives.has('add_header')
			? server.directives.get('add_header')!
			: parsed.httpDirectives.get('add_header') ?? [];

	const out: Array<[string, string]> = [];
	for (const raw of source) {
		const m = raw.match(/^([^\s]+)\s+"?([^"]*?)"?(?:\s+always)?$/);
		if (m) out.push([m[1], m[2]]);
	}
	return out;
}

function getEffectiveProxyHeaders(
	loc: ParsedLocation | null,
	server: ParsedServer,
	parsed: ParsedConfig,
	req: SimRequest,
): Record<string, string> {
	const source = loc?.directives.has('proxy_set_header')
		? loc.directives.get('proxy_set_header')!
		: server.directives.has('proxy_set_header')
			? server.directives.get('proxy_set_header')!
			: parsed.httpDirectives.get('proxy_set_header') ?? [];

	const map: Record<string, string> = {};
	for (const raw of source) {
		const sp = raw.search(/\s/);
		if (sp === -1) continue;
		const name = raw.slice(0, sp).trim();
		let val = raw.slice(sp + 1).trim().replace(/^"(.*)"$/, '$1');
		val = val
			.replace(/\$host/g, req.host)
			.replace(/\$remote_addr/g, req.clientIp)
			.replace(/\$proxy_add_x_forwarded_for/g, req.clientIp)
			.replace(/\$scheme/g, req.scheme)
			.replace(/\$http_upgrade/g, 'websocket');
		map[name] = val;
	}
	return map;
}

function expandVars(template: string, req: SimRequest): string {
	return template
		.replace(/\$host/g, req.host)
		.replace(/\$request_uri/g, req.rawPath)
		.replace(/\$scheme/g, req.scheme)
		.replace(/\$remote_addr/g, req.clientIp)
		.replace(/^"(.*)"$/, '$1');
}

function simpleHash(str: string): number {
	let h = 0;
	for (let i = 0; i < str.length; i++) {
		h = (h * 31 + str.charCodeAt(i)) >>> 0;
	}
	return h;
}

export function buildUpstreamSnapshot(parsed: ParsedConfig, runtime: RuntimeState): UpstreamNode[] {
	const upstream = parsed.upstreams[0];
	if (!upstream) return [];
	return upstream.servers.map((s) => {
		const overrideDown = runtime.upstreamOverrides.get(s.addr);
		return {
			addr: s.addr,
			weight: s.weight,
			backup: s.backup,
			down: overrideDown !== undefined ? overrideDown : s.down,
			activeConns: runtime.upstreamConns.get(s.addr) ?? 0,
			hits: runtime.upstreamHits.get(s.addr) ?? 0,
		};
	});
}

function selectUpstreamServer(
	upstream: ParsedUpstream,
	req: SimRequest,
	runtime: RuntimeState,
): { chosen: UpstreamNode | null; reason: string; snapshot: UpstreamNode[] } {
	const snapshot: UpstreamNode[] = upstream.servers.map((s) => {
		const overrideDown = runtime.upstreamOverrides.get(s.addr);
		return {
			addr: s.addr,
			weight: s.weight,
			backup: s.backup,
			down: overrideDown !== undefined ? overrideDown : s.down,
			activeConns: runtime.upstreamConns.get(s.addr) ?? 0,
			hits: runtime.upstreamHits.get(s.addr) ?? 0,
		};
	});

	const healthyPrimaries = snapshot.filter((s) => !s.down && !s.backup);
	const healthyBackups = snapshot.filter((s) => !s.down && s.backup);
	const pool = healthyPrimaries.length > 0 ? healthyPrimaries : healthyBackups;

	if (pool.length === 0) {
		return {
			chosen: null,
			reason: 'All primary AND backup upstream servers are marked DOWN!',
			snapshot,
		};
	}

	const usedBackup = healthyPrimaries.length === 0;
	let chosen: UpstreamNode;
	let reason = '';

	if (upstream.algorithm === 'ip_hash') {
		const idx = simpleHash(req.clientIp) % pool.length;
		chosen = pool[idx];
		reason = `ip_hash("${req.clientIp}") % ${pool.length} = slot ${idx} → ${chosen.addr}`;
	} else if (upstream.algorithm === 'least_conn') {
		chosen = [...pool].sort((a, b) => a.activeConns - b.activeConns || a.hits - b.hits)[0];
		reason = `least_conn picked ${chosen.addr} (${chosen.activeConns} active conns)`;
	} else {
		// Weighted round-robin expansion
		const expanded: UpstreamNode[] = [];
		for (const node of pool) {
			for (let i = 0; i < node.weight; i++) expanded.push(node);
		}
		const cursor = runtime.rrCursor.get(upstream.name) ?? 0;
		chosen = expanded[cursor % expanded.length];
		runtime.rrCursor.set(upstream.name, cursor + 1);
		const weightInfo = pool.some((p) => p.weight > 1) ? ` (weighted pool size ${expanded.length})` : '';
		reason = usedBackup
			? `All primaries DOWN → failed over to backup ${chosen.addr}`
			: `Round Robin turn #${cursor + 1}${weightInfo} → ${chosen.addr}`;
	}

	// Update runtime stats
	runtime.upstreamHits.set(chosen.addr, (runtime.upstreamHits.get(chosen.addr) ?? 0) + 1);
	runtime.upstreamConns.set(chosen.addr, (runtime.upstreamConns.get(chosen.addr) ?? 0) + 1);
	chosen.hits = runtime.upstreamHits.get(chosen.addr) ?? 1;
	chosen.activeConns = runtime.upstreamConns.get(chosen.addr) ?? 1;
	// Decay simulated active conns gently after a couple requests so least_conn stays illustrative
	if (chosen.activeConns > 3) {
		const decayed = Math.max(0, chosen.activeConns - 2);
		runtime.upstreamConns.set(chosen.addr, decayed);
	}

	return { chosen, reason, snapshot };
}

function statusTextFor(code: number): string {
	const map: Record<number, string> = {
		101: 'Switching Protocols',
		200: 'OK',
		301: 'Moved Permanently',
		302: 'Found',
		400: 'Bad Request',
		403: 'Forbidden',
		404: 'Not Found',
		413: 'Payload Too Large',
		429: 'Too Many Requests',
		500: 'Internal Server Error',
		502: 'Bad Gateway',
		503: 'Service Temporarily Unavailable',
		504: 'Gateway Timeout',
	};
	return map[code] ?? 'OK';
}

export function simulateRequest(
	configText: string,
	req: SimRequest,
	runtime: RuntimeState,
): SimResponse {
	const parsed = parseNginxConfig(configText);
	const trace: TraceStep[] = [];
	const urlObj = new URL(req.rawPath.startsWith('/') ? req.rawPath : `/${req.rawPath}`, `${req.scheme}://${req.host}`);
	const pathname = urlObj.pathname;
	const search = urlObj.search;
	const curlCommand = `curl -i -X ${req.method} "${req.scheme}://${req.host}${pathname}${search}"${req.bodySizeMb > 0.1 ? ` --data-binary @payload-${req.bodySizeMb}mb.bin` : ''}`;

	const upstreamSnapshot = buildUpstreamSnapshot(parsed, runtime);

	if (!parsed.check.ok) {
		trace.push({
			stage: 'Config Check (nginx -t)',
			badge: 'BLOCK',
			detail: parsed.check.errors[0].message,
			lineNumber: parsed.check.errors[0].line,
		});
		return {
			status: 500,
			statusText: 'Config Syntax Error',
			headers: [['Server', 'nginx/1.26']],
			body: parsed.check.summary,
			latencyMs: 0,
			targetType: 'error',
			targetLabel: 'Syntax Error',
			trace,
			steps: [
				{ id: 'client', label: 'Client Request', state: 'done' },
				{ id: 'tls', label: 'nginx -t', state: 'fail' },
			],
			plainExplanation: `Nginx refused to reload because of a syntax error on line ${parsed.check.errors[0].line}: ${parsed.check.errors[0].message}. Fix it in Edit mode and run nginx -t again!`,
			curlCommand,
			upstreamSnapshot,
		};
	}

	const expectedPort = req.scheme === 'https' ? 443 : 80;
	let candidateServers = parsed.servers.filter((s) => s.listenPort === expectedPort);
	if (candidateServers.length === 0) {
		candidateServers = parsed.servers;
		trace.push({
			stage: 'Port Match',
			badge: 'INFO',
			detail: `No server block explicitly listens on :${expectedPort}; falling back to :${candidateServers[0]?.listenPort ?? 80}.`,
		});
	} else {
		trace.push({
			stage: 'Port / TLS Match',
			badge: 'PASS',
			detail: req.scheme === 'https'
				? `TLSv1.3 handshake terminated on port 443 (Nginx decrypts before routing).`
				: `Accepted plaintext HTTP connection on port 80.`,
		});
	}

	const matchedServer =
		candidateServers.find((s) => s.serverNames.includes(req.host)) ??
		candidateServers[0];

	if (!matchedServer) {
		return {
			status: 404,
			statusText: 'No Server Block',
			headers: [['Server', 'nginx/1.26']],
			body: 'No server block configured.',
			latencyMs: 1,
			targetType: 'error',
			targetLabel: 'No Server',
			trace,
			steps: [{ id: 'client', label: 'Client', state: 'done' }, { id: 'server', label: 'No server {}', state: 'fail' }],
			plainExplanation: 'Add at least one server { listen 80; ... } block so Nginx knows how to handle traffic.',
			curlCommand,
			upstreamSnapshot,
		};
	}

	trace.push({
		stage: 'server_name Match',
		badge: 'MATCH',
		detail: `Selected server block on line ${matchedServer.lineNumber} (server_name: ${matchedServer.serverNames.join(' ') || 'default'}).`,
		lineNumber: matchedServer.lineNumber,
	});

	// Check client_max_body_size
	const maxBodyRaw = getEffectiveDirective('client_max_body_size', null, matchedServer, parsed);
	const maxBodyMb = parseSizeToMb(maxBodyRaw, 1);
	if (req.bodySizeMb > maxBodyMb) {
		trace.push({
			stage: 'client_max_body_size',
			badge: 'BLOCK',
			detail: `Request body (${req.bodySizeMb} MB) exceeds limit (${maxBodyMb} MB)!`,
		});
		return {
			status: 413,
			statusText: 'Payload Too Large',
			headers: [
				['Server', 'nginx/1.26'],
				['Content-Type', 'text/html'],
			],
			body: `<html><body><h1>413 Request Entity Too Large</h1><p>Body ${req.bodySizeMb}m > client_max_body_size ${maxBodyRaw ?? '1m'}</p></body></html>`,
			latencyMs: 2,
			targetType: 'blocked',
			targetLabel: 'Body Limit Guard',
			matchedServer,
			trace,
			steps: [
				{ id: 'client', label: `${req.bodySizeMb} MB Body`, state: 'done' },
				{ id: 'nginx', label: `Limit ${maxBodyRaw ?? '1m'}`, state: 'fail' },
				{ id: 'resp', label: '413 Blocked', state: 'fail' },
			],
			plainExplanation: `Nginx stopped the upload before it ever touched your backend because ${req.bodySizeMb} MB is larger than client_max_body_size (${maxBodyRaw ?? '1m'}). Raise it to 25m to let this upload through!`,
			curlCommand,
			upstreamSnapshot,
		};
	}

	// Server-level return redirect (e.g. HTTP -> HTTPS)
	const serverReturn = matchedServer.directives.get('return')?.[0];
	if (serverReturn) {
		const m = serverReturn.match(/^(\d{3})\s+(.+)$/);
		if (m) {
			const code = Number(m[1]);
			const target = expandVars(m[2], req);
			trace.push({
				stage: 'server return',
				badge: 'REDIRECT',
				detail: `Short-circuited inside server block: return ${code} → ${target}`,
				lineNumber: matchedServer.lineNumber,
			});
			return {
				status: code,
				statusText: statusTextFor(code),
				headers: [
					['Server', 'nginx/1.26'],
					['Location', target],
					['Content-Type', 'text/html'],
				],
				body: `<html><body><h1>${code} ${statusTextFor(code)}</h1><p>Redirecting to <a href="${target}">${target}</a></p></body></html>`,
				latencyMs: 1,
				targetType: 'redirect',
				targetLabel: target,
				matchedServer,
				trace,
				steps: [
					{ id: 'client', label: 'HTTP :80', state: 'done' },
					{ id: 'nginx', label: `return ${code}`, state: 'warn' },
					{ id: 'resp', label: `→ HTTPS`, state: 'done' },
				],
				plainExplanation: `Nginx immediately stopped processing on port 80 and replied with ${code} pointing your browser to ${target}. Next time the browser retries over encrypted HTTPS on port 443!`,
				curlCommand,
				upstreamSnapshot,
			};
		}
	}

	// Server-level rewrite rules
	const serverRewrites = matchedServer.directives.get('rewrite') ?? [];
	for (const rw of serverRewrites) {
		const m = rw.match(/^(\S+)\s+(\S+)(?:\s+(permanent|redirect|last|break))?$/);
		if (!m) continue;
		try {
			const re = new RegExp(m[1]);
			if (re.test(pathname)) {
				const newPath = pathname.replace(re, m[2]);
				const flag = m[3] ?? 'last';
				if (flag === 'permanent' || flag === 'redirect') {
					const code = flag === 'permanent' ? 301 : 302;
					const locUrl = `${req.scheme}://${req.host}${newPath}${search}`;
					trace.push({
						stage: 'rewrite',
						badge: 'REDIRECT',
						detail: `Matched /^${m[1].replace(/^\^/, '')}/ → "${newPath}" with flag "${flag}" (${code}).`,
					});
					return {
						status: code,
						statusText: statusTextFor(code),
						headers: [
							['Server', 'nginx/1.26'],
							['Location', locUrl],
						],
						body: `Redirected ${pathname} → ${newPath} (${flag} ${code})`,
						latencyMs: 1,
						targetType: 'redirect',
						targetLabel: newPath,
						matchedServer,
						trace,
						steps: [
							{ id: 'client', label: pathname, state: 'done' },
							{ id: 'nginx', label: `rewrite (${flag})`, state: 'warn' },
							{ id: 'resp', label: `${code} → ${newPath}`, state: 'done' },
						],
						plainExplanation: `Your rewrite regex transformed "${pathname}" into "${newPath}". Because you chose "${flag}", Nginx sent HTTP ${code} so the client's address bar updates to the new route.`,
						curlCommand,
						upstreamSnapshot,
					};
				}
			}
		} catch {
			// Ignore malformed regex
		}
	}

	// Location matching race
	const { winner, entries } = evaluateLocationRace(matchedServer.locations, pathname);
	for (const entry of entries) {
		trace.push({
			stage: `location ${entry.location.modifier || '(prefix)'} ${entry.location.pattern}`,
			badge: entry.outcome === 'MATCH' ? 'MATCH' : entry.outcome === 'SKIPPED' ? 'SKIP' : 'MISS',
			detail: entry.reason,
			lineNumber: entry.location.lineNumber,
		});
	}

	if (!winner) {
		return {
			status: 404,
			statusText: 'Not Found',
			headers: [['Server', 'nginx/1.26']],
			body: `No location block matched "${pathname}".`,
			latencyMs: 2,
			targetType: 'error',
			targetLabel: 'No Location',
			matchedServer,
			trace,
			steps: [
				{ id: 'client', label: pathname, state: 'done' },
				{ id: 'match', label: 'No match', state: 'fail' },
				{ id: 'resp', label: '404 Not Found', state: 'fail' },
			],
			plainExplanation: `None of the location blocks in this server matched "${pathname}", so Nginx returned 404.`,
			curlCommand,
			upstreamSnapshot,
		};
	}

	const headers: Array<[string, string]> = [
		['Server', 'nginx/1.26'],
		...getEffectiveHeaders(winner, matchedServer, parsed),
	];

	// Deny check (e.g. /.env)
	if (winner.directives.get('deny')?.includes('all')) {
		trace.push({ stage: 'Access Control', badge: 'BLOCK', detail: 'Matched "deny all;" — blocked before touching disk!' });
		return {
			status: 403,
			statusText: 'Forbidden',
			headers,
			body: '<html><body><h1>403 Forbidden</h1><p>Blocked by Nginx deny all;</p></body></html>',
			latencyMs: 1,
			targetType: 'blocked',
			targetLabel: 'deny all;',
			matchedServer,
			matchedLocation: winner,
			trace,
			steps: [
				{ id: 'client', label: pathname, state: 'done' },
				{ id: 'nginx', label: winner.rawHeader, state: 'fail' },
				{ id: 'resp', label: '403 Forbidden', state: 'fail' },
			],
			plainExplanation: `Good catch! "${pathname}" matched "${winner.rawHeader}" which contains "deny all;". Nginx returned 403 Forbidden so secret dotfiles are never exposed.`,
			curlCommand,
			upstreamSnapshot,
		};
	}

	// Rate limit check (leaky bucket simulation)
	const limitReq = winner.directives.get('limit_req')?.[0];
	if (limitReq && parsed.limitReqRatePerSec) {
		const burstM = limitReq.match(/burst=(\d+)/);
		const burst = burstM ? Number(burstM[1]) : 0;
		const capacity = 1 + burst;
		const key = `${req.clientIp}:${winner.pattern}`;
		const now = Date.now();
		const bucket = runtime.bucketTokens.get(key) ?? { count: 0, lastRefillMs: now };
		const elapsedSec = (now - bucket.lastRefillMs) / 1000;
		const leaked = elapsedSec * parsed.limitReqRatePerSec;
		bucket.count = Math.max(0, bucket.count - leaked);
		bucket.lastRefillMs = now;

		if (bucket.count + 1 > capacity + 0.001) {
			runtime.bucketTokens.set(key, bucket);
			const rejectCode = parsed.limitReqStatus || 503;
			trace.push({
				stage: 'limit_req Bucket',
				badge: 'BLOCK',
				detail: `Bucket full! (${bucket.count.toFixed(1)} / ${capacity} tokens, rate=${parsed.limitReqRatePerSec}r/s, burst=${burst}) → HTTP ${rejectCode}.`,
			});
			return {
				status: rejectCode,
				statusText: statusTextFor(rejectCode),
				headers: [...headers, ['Retry-After', '1']],
				body: JSON.stringify({ error: 'Rate limit exceeded', code: rejectCode, rate: `${parsed.limitReqRatePerSec}r/s`, burst }, null, 2),
				latencyMs: 1,
				targetType: 'blocked',
				targetLabel: 'Rate Limiter',
				rateLimited: true,
				matchedServer,
				matchedLocation: winner,
				trace,
				steps: [
					{ id: 'client', label: req.clientIp, state: 'done' },
					{ id: 'limit', label: `Bucket FULL (${capacity})`, state: 'fail' },
					{ id: 'resp', label: `${rejectCode} Rejected`, state: 'fail' },
				],
				plainExplanation: `Too many requests arrived too quickly! The leaky bucket (1 base slot + burst=${burst} = ${capacity} max) overflowed, so Nginx rejected this request with HTTP ${rejectCode} before it could overload your backend.`,
				curlCommand,
				upstreamSnapshot,
			};
		}

		bucket.count += 1;
		runtime.bucketTokens.set(key, bucket);
		trace.push({
			stage: 'limit_req Bucket',
			badge: 'PASS',
			detail: `Allowed! Bucket level ${bucket.count.toFixed(1)} / ${capacity} (rate=${parsed.limitReqRatePerSec}r/s, burst=${burst}).`,
		});
	}

	// Inline return inside location
	const locReturn = winner.directives.get('return')?.[0];
	if (locReturn) {
		const m = locReturn.match(/^(\d{3})(?:\s+(.+))?$/);
		const code = m ? Number(m[1]) : 200;
		const body = m && m[2] ? expandVars(m[2], req) : '';
		headers.push(['Content-Type', 'text/plain']);
		trace.push({ stage: 'location return', badge: 'MATCH', detail: `Returned ${code} directly from memory: "${body}"` });
		return {
			status: code,
			statusText: statusTextFor(code),
			headers,
			body,
			latencyMs: 1,
			targetType: 'inline',
			targetLabel: 'Memory Reply',
			matchedServer,
			matchedLocation: winner,
			trace,
			steps: [
				{ id: 'client', label: pathname, state: 'done' },
				{ id: 'match', label: `${winner.modifier || 'prefix'} ${winner.pattern}`, state: 'done' },
				{ id: 'resp', label: `${code} OK`, state: 'done' },
			],
			plainExplanation: `Nginx answered straight out of RAM because "${winner.rawHeader}" used "return ${code}". No disk read and no backend call needed!`,
			curlCommand,
			upstreamSnapshot,
		};
	}

	// Proxy / Upstream handling
	const proxyPass = winner.directives.get('proxy_pass')?.[0];
	if (proxyPass) {
		const cacheZone = winner.directives.get('proxy_cache')?.[0];
		const cacheKey = `${req.method}:${req.host}${pathname}${search}`;
		if (cacheZone) {
			const cached = runtime.cache.get(cacheKey);
			if (cached && cached.expiresAt > Date.now()) {
				trace.push({ stage: 'proxy_cache', badge: 'HIT', detail: `Served "${cacheKey}" straight from "${cacheZone}" cache in 2ms!` });
				const hitHeaders = headers.map(([k, v]) =>
					k.toLowerCase() === 'x-cache-status' ? ([k, 'HIT'] as [string, string]) : ([k, v] as [string, string]),
				);
				if (!hitHeaders.some(([k]) => k.toLowerCase() === 'x-cache-status')) hitHeaders.push(['X-Cache-Status', 'HIT']);
				return {
					status: cached.status,
					statusText: statusTextFor(cached.status),
					headers: hitHeaders,
					body: cached.body,
					latencyMs: 2,
					targetType: 'cache',
					targetLabel: `Cache (${cacheZone})`,
					cacheStatus: 'HIT',
					matchedServer,
					matchedLocation: winner,
					trace,
					steps: [
						{ id: 'client', label: pathname, state: 'done' },
						{ id: 'cache', label: 'Cache HIT', state: 'done' },
						{ id: 'resp', label: '200 (2ms)', state: 'done' },
					],
					plainExplanation: `BOOM — Cache HIT! Nginx found a fresh copy of "${pathname}" in "${cacheZone}" and returned it in 2ms without calling your backend at all.`,
					curlCommand,
					upstreamSnapshot,
				};
			}
			trace.push({ stage: 'proxy_cache', badge: 'MISS', detail: `Not cached yet in "${cacheZone}". Fetching from upstream and storing for 60s...` });
		}

		// Parse proxy_pass target and trailing-slash URI rewriting!
		const passMatch = proxyPass.match(/^(https?:\/\/[^/\s]+)(\/.*)?$/);
		const targetOrigin = passMatch ? passMatch[1] : proxyPass;
		const targetUriPart = passMatch ? passMatch[2] : undefined;
		const hostPart = targetOrigin.replace(/^https?:\/\//, '');

		let forwardedUri = `${pathname}${search}`;
		if (targetUriPart !== undefined) {
			const stripped = pathname.startsWith(winner.pattern)
				? pathname.slice(winner.pattern.length)
				: pathname.replace(/^\//, '');
			forwardedUri = `${targetUriPart}${stripped.replace(/^\//, '')}${search}`;
			trace.push({
				stage: 'proxy_pass URI rewrite',
				badge: 'INFO',
				detail: `Trailing URI "${targetUriPart}" found → stripped "${winner.pattern}"! Forwarded URI: "${forwardedUri}".`,
			});
		} else {
			trace.push({
				stage: 'proxy_pass URI keep',
				badge: 'INFO',
				detail: `No trailing URI on proxy_pass → full original URI kept: "${forwardedUri}".`,
			});
		}

		// Check proxy_read_timeout against simulated slow backend
		const readTimeoutSec = parseDurationToSeconds(winner.directives.get('proxy_read_timeout')?.[0], 60);
		if (req.simulatedBackendDelayMs && req.simulatedBackendDelayMs / 1000 > readTimeoutSec) {
			trace.push({
				stage: 'proxy_read_timeout',
				badge: 'BLOCK',
				detail: `Backend needed ${(req.simulatedBackendDelayMs / 1000).toFixed(0)}s, exceeding proxy_read_timeout ${readTimeoutSec}s!`,
			});
			return {
				status: 504,
				statusText: 'Gateway Timeout',
				headers,
				body: `<html><body><h1>504 Gateway Time-out</h1><p>Backend took > ${readTimeoutSec}s (proxy_read_timeout)</p></body></html>`,
				latencyMs: readTimeoutSec * 1000,
				targetType: 'error',
				targetLabel: '504 Timeout',
				forwardedUri,
				matchedServer,
				matchedLocation: winner,
				trace,
				steps: [
					{ id: 'client', label: pathname, state: 'done' },
					{ id: 'nginx', label: `Wait ${readTimeoutSec}s`, state: 'warn' },
					{ id: 'backend', label: 'Too slow (6s)', state: 'fail' },
				],
				plainExplanation: `Nginx connected to the backend fine, waited ${readTimeoutSec}s (your proxy_read_timeout), and closed the wait with 504 Gateway Timeout! Raise proxy_read_timeout to 15s to let it finish.`,
				curlCommand,
				upstreamSnapshot,
			};
		}

		// Check WebSocket upgrade
		const httpVer = winner.directives.get('proxy_http_version')?.[0] ?? '1.0';
		const proxyHeaders = getEffectiveProxyHeaders(winner, matchedServer, parsed, req);
		const isWs = pathname.startsWith('/ws/') || Boolean(proxyHeaders.Upgrade);
		if (isWs) {
			if (httpVer !== '1.1') {
				trace.push({ stage: 'WebSocket Handshake', badge: 'BLOCK', detail: `proxy_http_version is ${httpVer}; WebSockets require HTTP/1.1!` });
				return {
					status: 400,
					statusText: 'Bad Request',
					headers: [...headers, ['Content-Type', 'application/json']],
					body: JSON.stringify({ error: 'Upgrade failed: Nginx used HTTP/1.0 instead of HTTP/1.1' }, null, 2),
					latencyMs: 5,
					targetType: 'error',
					targetLabel: hostPart,
					forwardedUri,
					matchedServer,
					matchedLocation: winner,
					trace,
					steps: [
						{ id: 'client', label: 'WS Upgrade', state: 'done' },
						{ id: 'nginx', label: `HTTP/${httpVer}`, state: 'fail' },
						{ id: 'backend', label: '400 Refused', state: 'fail' },
					],
					plainExplanation: `WebSocket upgrades require HTTP/1.1 so Nginx keeps the bidirectional pipe open. Because proxy_http_version was set to ${httpVer}, the handshake failed with 400!`,
					curlCommand,
					upstreamSnapshot,
				};
			}
			trace.push({ stage: 'WebSocket Handshake', badge: 'PASS', detail: 'HTTP/1.1 + Upgrade + Connection "upgrade" → 101 Switching Protocols!' });
		}

		// Check if upstream pool
		const matchedUpstream = parsed.upstreams.find((u) => u.name === hostPart);
		let selectedAddr = hostPart;
		let finalSnapshot = upstreamSnapshot;
		if (matchedUpstream) {
			const lb = selectUpstreamServer(matchedUpstream, req, runtime);
			finalSnapshot = lb.snapshot;
			if (!lb.chosen) {
				trace.push({ stage: `upstream ${matchedUpstream.name}`, badge: 'BLOCK', detail: lb.reason });
				return {
					status: 502,
					statusText: 'Bad Gateway',
					headers,
					body: '<html><body><h1>502 Bad Gateway</h1><p>No live upstream servers available.</p></body></html>',
					latencyMs: 3,
					targetType: 'error',
					targetLabel: matchedUpstream.name,
					forwardedUri,
					matchedServer,
					matchedLocation: winner,
					trace,
					steps: [
						{ id: 'client', label: pathname, state: 'done' },
						{ id: 'lb', label: matchedUpstream.name, state: 'warn' },
						{ id: 'backend', label: 'ALL DOWN (502)', state: 'fail' },
					],
					plainExplanation: `Every backend server inside upstream "${matchedUpstream.name}" is marked DOWN, so Nginx has nowhere to forward the request and returns 502 Bad Gateway. Bring a node back UP!`,
					curlCommand,
					upstreamSnapshot: finalSnapshot,
				};
			}
			selectedAddr = lb.chosen.addr;
			trace.push({ stage: `upstream ${matchedUpstream.name}`, badge: 'MATCH', detail: lb.reason });
		}

		// Construct response headers
		const respHeaders: Array<[string, string]> = [...headers];
		respHeaders.push(['Content-Type', 'application/json']);
		respHeaders.push(['X-Upstream-Addr', selectedAddr]);
		respHeaders.push(['X-Forwarded-URI', forwardedUri]);
		if (cacheZone) {
			const replaced = respHeaders.map(([k, v]) =>
				k.toLowerCase() === 'x-cache-status' ? ([k, 'MISS'] as [string, string]) : ([k, v] as [string, string]),
			);
			respHeaders.length = 0;
			respHeaders.push(...replaced);
			if (!respHeaders.some(([k]) => k.toLowerCase() === 'x-cache-status')) respHeaders.push(['X-Cache-Status', 'MISS']);
		}

		const status = isWs ? 101 : 200;
		const latency = isWs ? 14 : matchedUpstream ? 24 : 38;
		const bodyObj = {
			ok: true,
			upstream: selectedAddr,
			receivedPath: forwardedUri,
			forwardedHeaders: Object.keys(proxyHeaders).length > 0 ? proxyHeaders : '(none — backend only sees 127.0.0.1!)',
			...(matchedUpstream ? { loadBalancer: matchedUpstream.algorithm } : {}),
			...(cacheZone ? { cache: 'MISS (stored for 60s — send again to see HIT!)' } : {}),
			...(req.bodySizeMb > 0 ? { uploadedMb: req.bodySizeMb } : {}),
		};
		const body = JSON.stringify(bodyObj, null, 2);

		if (cacheZone && status === 200) {
			runtime.cache.set(cacheKey, {
				status,
				body,
				headers: respHeaders,
				expiresAt: Date.now() + 60_000,
			});
		}

		return {
			status,
			statusText: statusTextFor(status),
			headers: respHeaders,
			body,
			latencyMs: latency,
			targetType: matchedUpstream ? 'upstream' : 'proxy',
			targetLabel: selectedAddr,
			selectedUpstream: selectedAddr,
			forwardedUri,
			cacheStatus: cacheZone ? 'MISS' : undefined,
			matchedServer,
			matchedLocation: winner,
			trace,
			steps: [
				{ id: 'client', label: `${req.method} ${pathname}`, state: 'done' },
				{ id: 'nginx', label: matchedUpstream ? matchedUpstream.algorithm : 'proxy_pass', state: 'done' },
				{ id: 'backend', label: `${selectedAddr} → ${forwardedUri}`, state: 'done' },
			],
			plainExplanation: matchedUpstream
				? `Nginx matched "${winner.rawHeader}", ran "${matchedUpstream.algorithm}" on upstream "${matchedUpstream.name}", and forwarded "${forwardedUri}" to ${selectedAddr}.`
				: isWs
					? `Success! Nginx upgraded the connection over HTTP/1.1 to a persistent WebSocket tunnel with ${selectedAddr}.`
					: cacheZone
						? `Cache MISS: Nginx fetched "${forwardedUri}" from ${selectedAddr} in ${latency}ms and saved it inside "${cacheZone}". Click Send Request again to see a 2ms Cache HIT!`
						: `Nginx forwarded your request to ${selectedAddr} with URI "${forwardedUri}"${targetUriPart !== undefined ? ' (prefix stripped because of the trailing slash!)' : ' (full path preserved)'}.`,
			curlCommand,
			upstreamSnapshot: finalSnapshot,
		};
	}

	// Static file handling (root vs alias + try_files + gzip)
	const aliasDir = winner.directives.get('alias')?.[0];
	const rootDir = getEffectiveDirective('root', winner, matchedServer, parsed) ?? '/var/www/site';
	const indexFile = getEffectiveDirective('index', winner, matchedServer, parsed) ?? 'index.html';
	const tryFiles = winner.directives.get('try_files')?.[0];
	const autoindex = getEffectiveDirective('autoindex', winner, matchedServer, parsed) === 'on';
	const virtualFiles = new Set(req.virtualFiles ?? ['/var/www/site/index.html', '/var/www/site/about.html', '/var/www/site/404.html']);

	let resolvedPath = '';
	if (aliasDir) {
		const stripped = pathname.startsWith(winner.pattern) ? pathname.slice(winner.pattern.length) : pathname;
		resolvedPath = `${aliasDir}${stripped}`;
		trace.push({
			stage: 'alias Resolution',
			badge: 'INFO',
			detail: `Replaced prefix "${winner.pattern}" with "${aliasDir}" → "${resolvedPath}"`,
		});
	} else {
		const base = rootDir.replace(/\/$/, '');
		resolvedPath = `${base}${pathname.endsWith('/') ? `${pathname}${indexFile}` : pathname}`;
		trace.push({
			stage: 'root Resolution',
			badge: 'INFO',
			detail: `Appended full URI "${pathname}" onto "${base}" → "${resolvedPath}"`,
		});
	}

	let found = virtualFiles.has(resolvedPath);
	let servedSpaFallback = false;

	if (!found && tryFiles) {
		const tokens = tryFiles.split(/\s+/);
		const last = tokens[tokens.length - 1];
		if (last === '/index.html') {
			const fallbackPath = `${rootDir.replace(/\/$/, '')}/index.html`;
			if (virtualFiles.has(fallbackPath)) {
				found = true;
				servedSpaFallback = true;
				resolvedPath = fallbackPath;
				trace.push({
					stage: 'try_files Fallback',
					badge: 'MATCH',
					detail: `"${pathname}" not on disk → fell back to "${fallbackPath}" for SPA client routing!`,
				});
			}
		} else if (last === '=404') {
			trace.push({
				stage: 'try_files Check',
				badge: 'MISS',
				detail: `Checked "$uri" and "$uri/" — neither exists on disk → returned =404.`,
			});
		}
	}

	if (!found) {
		if (autoindex && pathname.endsWith('/')) {
			return {
				status: 200,
				statusText: 'OK',
				headers: [...headers, ['Content-Type', 'text/html']],
				body: `Index of ${pathname}\n- file1.txt\n- file2.log`,
				latencyMs: 3,
				targetType: 'static',
				targetLabel: 'autoindex on',
				resolvedPath,
				matchedServer,
				matchedLocation: winner,
				trace,
				steps: [
					{ id: 'client', label: pathname, state: 'done' },
					{ id: 'disk', label: 'autoindex listing', state: 'warn' },
					{ id: 'resp', label: '200 OK', state: 'done' },
				],
				plainExplanation: `Because "autoindex on;" is enabled, Nginx exposed a raw directory listing! Usually keep it "off" in production.`,
				curlCommand,
				upstreamSnapshot,
			};
		}

		const errPage = getEffectiveDirective('error_page', winner, matchedServer, parsed);
		const errBody = errPage
			? `<html><body><h1>Custom 404 Page (${errPage})</h1><p>File not found on disk: ${resolvedPath}</p></body></html>`
			: `<html><body><h1>404 Not Found</h1><p>Nginx looked for: <code>${resolvedPath}</code></p></body></html>`;

		return {
			status: 404,
			statusText: 'Not Found',
			headers: [...headers, ['Content-Type', 'text/html']],
			body: errBody,
			latencyMs: 2,
			targetType: 'error',
			targetLabel: resolvedPath,
			resolvedPath,
			matchedServer,
			matchedLocation: winner,
			trace,
			steps: [
				{ id: 'client', label: pathname, state: 'done' },
				{ id: 'nginx', label: aliasDir ? 'alias' : 'root', state: 'done' },
				{ id: 'disk', label: `404 Missing`, state: 'fail' },
			],
			plainExplanation: aliasDir
				? `Nginx checked "${resolvedPath}" on disk and did not find it.`
				: `Nginx appended "${pathname}" to "${rootDir}" and looked for "${resolvedPath}", which does NOT exist! Try toggling root ↔ alias or try_files.`,
			curlCommand,
			upstreamSnapshot,
		};
	}

	const isJs = resolvedPath.endsWith('.js');
	const isCss = resolvedPath.endsWith('.css');
	const isHtml = resolvedPath.endsWith('.html');
	const contentType = isJs ? 'application/javascript' : isCss ? 'text/css' : isHtml ? 'text/html' : 'application/octet-stream';
	headers.push(['Content-Type', contentType]);

	let gzipRatio: string | undefined;
	if (parsed.gzipOn && parsed.gzipTypes.some((t) => contentType.startsWith(t))) {
		headers.push(['Content-Encoding', 'gzip']);
		headers.push(['Content-Length', isJs ? '28672' : '1420']);
		gzipRatio = isJs ? '124 KB → 28 KB (-77%)' : '4.1 KB → 1.4 KB (-66%)';
		trace.push({ stage: 'gzip Filter', badge: 'PASS', detail: `Compressed ${contentType} on the fly: ${gzipRatio}` });
	} else if (isJs) {
		headers.push(['Content-Length', '126976']);
		gzipRatio = '124 KB (uncompressed)';
	}

	return {
		status: 200,
		statusText: 'OK',
		headers,
		body: servedSpaFallback
			? `<!doctype html><html><body><div id="root">SPA booted! Router handles "${pathname}"</div></body></html>`
			: `/* Served directly from disk: ${resolvedPath} */\n${isJs ? 'export function initApp(){ return "hello from nginx"; }' : '<!doctype html><h1>Hello from Nginx!</h1>'}`,
		latencyMs: parsed.gzipOn && isJs ? 4 : 6,
		targetType: 'static',
		targetLabel: resolvedPath,
		resolvedPath,
		gzipRatio,
		matchedServer,
		matchedLocation: winner,
		trace,
		steps: [
			{ id: 'client', label: pathname, state: 'done' },
			{ id: 'nginx', label: servedSpaFallback ? 'try_files → SPA' : aliasDir ? 'alias' : 'root', state: 'done' },
			{ id: 'disk', label: resolvedPath.split('/').pop() ?? 'file', state: 'done' },
		],
		plainExplanation: servedSpaFallback
			? `File "${pathname}" did not exist on disk, so try_files handed "${resolvedPath}" to your SPA router — returning 200 OK instead of 404!`
			: `Nginx resolved "${pathname}" to "${resolvedPath}" and streamed it directly from disk${gzipRatio && parsed.gzipOn ? ` (gzip shrunk it: ${gzipRatio})` : ''}.`,
		curlCommand,
		upstreamSnapshot,
	};
}

export function highlightNginxLine(line: string): string {
	const escapeHtml = (s: string) =>
		s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

	const trimmed = line.trim();
	if (trimmed.startsWith('#')) {
		return `<span class="tok-comment">${escapeHtml(line)}</span>`;
	}

	// Highlight comment suffix if present
	const commentIdx = line.search(/(^|\s)#/);
	const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
	const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : '';

	const leadingMatch = codePart.match(/^\s*/);
	const leading = leadingMatch ? leadingMatch[0] : '';
	const rest = codePart.slice(leading.length);

	const tokenMatch = rest.match(/^([a-z_]+)(\s+)(.*)$/);
	let formatted = escapeHtml(rest);
	if (tokenMatch) {
		const kw = tokenMatch[1];
		const gap = tokenMatch[2];
		let args = escapeHtml(tokenMatch[3]);
		args = args.replace(
			/("(?:[^"\\]|\\.)*"|\$[a-z_]+|https?:\/\/[^\s;"']+(?<!;)|\b(?:on|off|auto|always|backup|down|permanent|redirect|ssl)\b)/gi,
			(match) => {
				if (match.startsWith('"')) return `<span class="tok-str">${match}</span>`;
				if (match.startsWith('$')) return `<span class="tok-var">${match}</span>`;
				if (match.startsWith('http://') || match.startsWith('https://')) {
					return `<span class="tok-url">${match}</span>`;
				}
				return `<span class="tok-flag">${match}</span>`;
			},
		);
		const isBlock = ['events', 'http', 'server', 'upstream', 'location'].includes(kw);
		formatted = `<span class="${isBlock ? 'tok-block' : 'tok-dir'}">${escapeHtml(kw)}</span>${gap}${args}`;
	} else {
		formatted = escapeHtml(rest).replace(/([{}])/g, '<span class="tok-brace">$1</span>');
	}

	const commentHtml = commentPart ? `<span class="tok-comment">${escapeHtml(commentPart)}</span>` : '';
	return `${leading}${formatted}${commentHtml}`;
}
