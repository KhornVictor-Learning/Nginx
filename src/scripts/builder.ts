import {
	BUILDER_PRESETS,
	createDefaultRoute,
	createDefaultUpstreamServer,
	generateNginxConfig,
	getPresetById,
	type BuilderRoute,
	type BuilderState,
	type GeneratedOutput,
	type RouteHandler,
	type RouteModifier,
	type UpstreamAlgo,
} from '../lib/nginxGenerator';
import { highlightNginxLine, parseNginxConfig } from '../lib/nginxSimulator';

export interface ConfigBuilderCallbacks {
	showToast: (msg: string) => void;
	closeModal: (id: string) => void;
	onApplyToSimulator: (output: GeneratedOutput) => void;
}

type BuilderTab = 'server' | 'routes' | 'upstream' | 'guard';

function esc(str: string): string {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function getPrimaryHost(raw: string): string {
	const first = raw.trim().split(/\s+/)[0] || 'app.example.com';
	return first.replace(/[^a-zA-Z0-9._-]/g, '') || 'app.example.com';
}

export function initConfigBuilder(callbacks: ConfigBuilderCallbacks): void {
	const modal = document.getElementById('modal-builder');
	if (!modal) return;

	let state: BuilderState = BUILDER_PRESETS[0].build();
	let activeTab: BuilderTab = 'server';
	let lastOutput: GeneratedOutput = generateNginxConfig(state);

	const panelServer = document.getElementById('bld-panel-server')!;
	const panelRoutes = document.getElementById('bld-panel-routes')!;
	const panelUpstream = document.getElementById('bld-panel-upstream')!;
	const panelGuard = document.getElementById('bld-panel-guard')!;
	const codeOutput = document.getElementById('bld-code-output')!;
	const fileTag = document.getElementById('bld-file-tag')!;
	const syntaxDot = document.getElementById('bld-syntax-dot') as HTMLElement;
	const syntaxText = document.getElementById('bld-syntax-text')!;
	const warningsBox = document.getElementById('bld-warnings')!;
	const modeFull = document.getElementById('bld-mode-full')!;
	const modeSite = document.getElementById('bld-mode-site')!;
	const btnCopy = document.getElementById('bld-copy')!;
	const btnDownload = document.getElementById('bld-download')!;
	const btnApply = document.getElementById('bld-apply')!;

	function updatePreview(): void {
		lastOutput = generateNginxConfig(state);
		fileTag.textContent = lastOutput.targetPathHint;

		const lines = lastOutput.code.split('\n');
		codeOutput.innerHTML = lines
			.map(
				(line, i) => `<div class="conf-line">
					<span class="conf-ln">${i + 1}</span>
					<span class="conf-code">${highlightNginxLine(line) || ' '}</span>
				</div>`,
			)
			.join('');

		const check = parseNginxConfig(lastOutput.code).check;
		const allWarnings = [...lastOutput.warnings, ...check.warnings.filter((w) => !lastOutput.warnings.includes(w))];

		if (!check.ok) {
			syntaxDot.style.background = '#f1564f';
			syntaxText.textContent = `err line ${check.errors[0].line}`;
			warningsBox.classList.remove('is-hidden', 'check-banner--warn');
			warningsBox.classList.add('check-banner--err');
			warningsBox.textContent = check.summary;
		} else if (allWarnings.length > 0) {
			syntaxDot.style.background = '#f5a623';
			syntaxText.textContent = `ok (${allWarnings.length} note${allWarnings.length > 1 ? 's' : ''})`;
			warningsBox.classList.remove('is-hidden', 'check-banner--err');
			warningsBox.classList.add('check-banner--warn');
			warningsBox.textContent = allWarnings.map((w) => `• ${w}`).join('\n');
		} else {
			syntaxDot.style.background = '#19b854';
			syntaxText.textContent = 'syntax ok';
			warningsBox.classList.add('is-hidden');
		}
	}

	function setActiveTab(tab: BuilderTab): void {
		activeTab = tab;
		modal!.querySelectorAll<HTMLButtonElement>('[data-builder-tab]').forEach((btn) => {
			btn.setAttribute('aria-selected', String(btn.dataset.builderTab === tab));
		});
		panelServer.classList.toggle('is-hidden', tab !== 'server');
		panelRoutes.classList.toggle('is-hidden', tab !== 'routes');
		panelUpstream.classList.toggle('is-hidden', tab !== 'upstream');
		panelGuard.classList.toggle('is-hidden', tab !== 'guard');
	}

	function renderModeButtons(): void {
		modeFull.setAttribute('aria-pressed', String(state.outputMode === 'full'));
		modeSite.setAttribute('aria-pressed', String(state.outputMode === 'site'));
	}

	function renderPresetButtons(): void {
		modal!.querySelectorAll<HTMLButtonElement>('[data-builder-preset]').forEach((btn) => {
			btn.setAttribute('aria-pressed', String(btn.dataset.builderPreset === state.presetId));
		});
	}

	function renderServerPanel(): void {
		panelServer.innerHTML = `
			<div class="builder-section-title">Virtual Host</div>
			<div class="builder-field-grid">
				<label class="builder-field builder-field--full">
					Domain / server_name
					<input type="text" class="builder-input" id="bld-server-name" value="${esc(state.serverName)}" placeholder="app.example.com www.example.com" spellcheck="false" />
					<small>Separate multiple domains with spaces.</small>
				</label>
				<label class="builder-field">
					HTTP Listen Port
					<input type="number" class="builder-input" id="bld-port" min="1" max="65535" value="${state.port}" ${state.enableSsl ? 'disabled' : ''} />
				</label>
				<label class="builder-field">
					Static Index File
					<input type="text" class="builder-input" id="bld-index" value="${esc(state.indexFile)}" spellcheck="false" />
				</label>
				<label class="builder-field builder-field--full">
					Default Root Folder (root)
					<input type="text" class="builder-input" id="bld-root" value="${esc(state.rootDir)}" spellcheck="false" />
				</label>
			</div>

			<div class="builder-section-title">HTTPS / TLS</div>
			<div class="builder-checks">
				<label class="builder-check"><input type="checkbox" id="bld-ssl" ${state.enableSsl ? 'checked' : ''} /> Enable HTTPS (:443 ssl)</label>
				<label class="builder-check"><input type="checkbox" id="bld-redirect-https" ${state.redirectHttpToHttps ? 'checked' : ''} ${state.enableSsl ? '' : 'disabled'} /> Redirect HTTP → HTTPS (301)</label>
				<label class="builder-check"><input type="checkbox" id="bld-http2" ${state.enableHttp2 ? 'checked' : ''} ${state.enableSsl ? '' : 'disabled'} /> Enable HTTP/2</label>
			</div>

			${state.enableSsl ? `
				<div class="builder-field-grid">
					<label class="builder-field builder-field--full">
						ssl_certificate
						<input type="text" class="builder-input" id="bld-cert" value="${esc(state.sslCertPath)}" spellcheck="false" />
					</label>
					<label class="builder-field builder-field--full">
						ssl_certificate_key
						<input type="text" class="builder-input" id="bld-key" value="${esc(state.sslKeyPath)}" spellcheck="false" />
					</label>
				</div>
			` : ''}

			<div class="builder-section-title">Hardening &amp; Logs</div>
			<div class="builder-checks">
				<label class="builder-check"><input type="checkbox" id="bld-dotfiles" ${state.blockDotfiles ? 'checked' : ''} /> Block dotfiles (/.env, /.git)</label>
				<label class="builder-check"><input type="checkbox" id="bld-404" ${state.custom404 ? 'checked' : ''} /> Custom /404.html</label>
				<label class="builder-check"><input type="checkbox" id="bld-tokens" ${state.serverTokensOff ? 'checked' : ''} /> Hide Nginx version</label>
				<label class="builder-check"><input type="checkbox" id="bld-logs" ${state.enableLogs ? 'checked' : ''} /> Per-site log files</label>
			</div>
		`;

		const nameEl = panelServer.querySelector<HTMLInputElement>('#bld-server-name')!;
		const certEl = panelServer.querySelector<HTMLInputElement>('#bld-cert');
		const keyEl = panelServer.querySelector<HTMLInputElement>('#bld-key');

		nameEl.addEventListener('input', () => {
			state.serverName = nameEl.value;
			if (!state.sslCustomPaths) {
				const host = getPrimaryHost(state.serverName);
				state.sslCertPath = `/etc/letsencrypt/live/${host}/fullchain.pem`;
				state.sslKeyPath = `/etc/letsencrypt/live/${host}/privkey.pem`;
				if (certEl) certEl.value = state.sslCertPath;
				if (keyEl) keyEl.value = state.sslKeyPath;
			}
			updatePreview();
		});

		panelServer.querySelector<HTMLInputElement>('#bld-port')!.addEventListener('input', (e) => {
			state.port = Number((e.target as HTMLInputElement).value) || 80;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-index')!.addEventListener('input', (e) => {
			state.indexFile = (e.target as HTMLInputElement).value;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-root')!.addEventListener('input', (e) => {
			state.rootDir = (e.target as HTMLInputElement).value;
			updatePreview();
		});
		certEl?.addEventListener('input', (e) => {
			state.sslCustomPaths = true;
			state.sslCertPath = (e.target as HTMLInputElement).value;
			updatePreview();
		});
		keyEl?.addEventListener('input', (e) => {
			state.sslCustomPaths = true;
			state.sslKeyPath = (e.target as HTMLInputElement).value;
			updatePreview();
		});

		panelServer.querySelector<HTMLInputElement>('#bld-ssl')!.addEventListener('change', (e) => {
			state.enableSsl = (e.target as HTMLInputElement).checked;
			renderServerPanel();
			renderGuardPanel();
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-redirect-https')!.addEventListener('change', (e) => {
			state.redirectHttpToHttps = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-http2')!.addEventListener('change', (e) => {
			state.enableHttp2 = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-dotfiles')!.addEventListener('change', (e) => {
			state.blockDotfiles = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-404')!.addEventListener('change', (e) => {
			state.custom404 = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-tokens')!.addEventListener('change', (e) => {
			state.serverTokensOff = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelServer.querySelector<HTMLInputElement>('#bld-logs')!.addEventListener('change', (e) => {
			state.enableLogs = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
	}

	function proxyPreviewText(route: BuilderRoute): string {
		const cleanPath = route.path.trim() || '/';
		const sample = cleanPath.endsWith('/') ? `${cleanPath}users` : `${cleanPath}/users`;
		if (route.modifier === '~' || route.modifier === '~*') {
			return 'Regex location: trailing slash on proxy_pass is disallowed in Nginx.';
		}
		if (route.stripPrefix) {
			const stripped = sample.startsWith(cleanPath) ? sample.slice(cleanPath.length) : sample;
			return `GET ${sample} → backend receives /${stripped.replace(/^\//, '')}`;
		}
		return `GET ${sample} → backend receives ${sample}`;
	}

	function renderRoutesPanel(): void {
		const upstreamName = state.upstreamName.trim() || 'api_pool';
		const cardsHtml = state.routes.length
			? state.routes
					.map((r, idx) => {
						const handlerFields =
							r.handler === 'proxy'
								? `
									<div class="builder-field-grid">
										<label class="builder-field builder-field--full">
											Backend Target URL (proxy_pass)
											<input type="text" class="builder-input" data-r-field="proxyTarget" data-idx="${idx}" value="${esc(r.proxyTarget)}" placeholder="http://127.0.0.1:3000" spellcheck="false" />
											${state.enableUpstream ? `<small>Tip: use <code>http://${esc(upstreamName)}</code> to balance across your Upstream pool.</small>` : ''}
										</label>
										<label class="builder-field">
											Read Timeout (sec)
											<input type="number" class="builder-input" data-r-field="readTimeoutSec" data-idx="${idx}" min="1" max="600" value="${r.readTimeoutSec}" />
										</label>
										<div class="builder-card__preview" data-preview-idx="${idx}">${esc(proxyPreviewText(r))}</div>
									</div>
									<div class="builder-checks">
										<label class="builder-check"><input type="checkbox" data-r-bool="stripPrefix" data-idx="${idx}" ${r.stripPrefix ? 'checked' : ''} /> Strip prefix (/)</label>
										<label class="builder-check"><input type="checkbox" data-r-bool="forwardHeaders" data-idx="${idx}" ${r.forwardHeaders ? 'checked' : ''} /> Forward headers</label>
										<label class="builder-check"><input type="checkbox" data-r-bool="websocket" data-idx="${idx}" ${r.websocket ? 'checked' : ''} /> WebSocket</label>
										<label class="builder-check"><input type="checkbox" data-r-bool="disableBuffering" data-idx="${idx}" ${r.disableBuffering ? 'checked' : ''} /> No buffering (SSE)</label>
										<label class="builder-check"><input type="checkbox" data-r-bool="useRateLimit" data-idx="${idx}" ${r.useRateLimit ? 'checked' : ''} /> Rate limit</label>
										<label class="builder-check"><input type="checkbox" data-r-bool="useCache" data-idx="${idx}" ${r.useCache ? 'checked' : ''} /> Micro-cache</label>
									</div>
								`
								: r.handler === 'static'
									? `
										<div class="builder-field-grid">
											<label class="builder-field">
												Directive
												<select class="builder-select" data-r-select="staticDirective" data-idx="${idx}">
													<option value="root" ${r.staticDirective === 'root' ? 'selected' : ''}>root (append URL)</option>
													<option value="alias" ${r.staticDirective === 'alias' ? 'selected' : ''}>alias (replace prefix)</option>
												</select>
											</label>
											<label class="builder-field">
												Browser Cache (days)
												<input type="number" class="builder-input" data-r-field="cacheStaticDays" data-idx="${idx}" min="0" max="365" value="${r.cacheStaticDays}" />
											</label>
											<label class="builder-field builder-field--full">
												Directory Path
												<input type="text" class="builder-input" data-r-field="staticPath" data-idx="${idx}" value="${esc(r.staticPath)}" spellcheck="false" />
											</label>
										</div>
									`
									: r.handler === 'spa'
										? `
											<label class="builder-field">
												SPA Build Folder (try_files $uri $uri/ /index.html;)
												<input type="text" class="builder-input" data-r-field="staticPath" data-idx="${idx}" value="${esc(r.staticPath)}" spellcheck="false" />
											</label>
										`
										: r.handler === 'return'
											? `
												<div class="builder-field-grid">
													<label class="builder-field">
														Status Code
														<select class="builder-select" data-r-select="returnCode" data-idx="${idx}">
															${[200, 301, 302, 403, 404, 503]
																.map((c) => `<option value="${c}" ${Number(r.returnCode) === c ? 'selected' : ''}>${c}</option>`)
																.join('')}
														</select>
													</label>
													<label class="builder-field">
														Body or Redirect URL
														<input type="text" class="builder-input" data-r-field="returnTarget" data-idx="${idx}" value="${esc(r.returnTarget)}" spellcheck="false" />
													</label>
												</div>
											`
											: `<div class="builder-card__preview">Blocks all matching requests with HTTP 403 Forbidden (deny all;).</div>`;

						return `
							<div class="builder-card" data-route-card="${esc(r.id)}">
								<div class="builder-card__head">
									<span class="builder-card__title">location ${esc(r.modifier ? `${r.modifier} ` : '')}${esc(r.path || '/')}</span>
									<div style="display:flex; gap:5px;">
										${idx > 0 ? `<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--neutral" data-r-move="${idx}:-1" title="Move up">↑</button>` : ''}
										${idx < state.routes.length - 1 ? `<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--neutral" data-r-move="${idx}:1" title="Move down">↓</button>` : ''}
										<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--red" data-r-remove="${idx}">✕</button>
									</div>
								</div>
								<div class="builder-field-grid" style="grid-template-columns: 92px 1fr 140px;">
									<label class="builder-field">
										Modifier
										<select class="builder-select" data-r-select="modifier" data-idx="${idx}">
											<option value="" ${r.modifier === '' ? 'selected' : ''}>prefix</option>
											<option value="=" ${r.modifier === '=' ? 'selected' : ''}>= exact</option>
											<option value="^~" ${r.modifier === '^~' ? 'selected' : ''}>^~ pref</option>
											<option value="~" ${r.modifier === '~' ? 'selected' : ''}>~ regex</option>
											<option value="~*" ${r.modifier === '~*' ? 'selected' : ''}>~* regex-i</option>
										</select>
									</label>
									<label class="builder-field">
										Path / Pattern
										<input type="text" class="builder-input" data-r-field="path" data-idx="${idx}" value="${esc(r.path)}" spellcheck="false" />
									</label>
									<label class="builder-field">
										Action
										<select class="builder-select" data-r-select="handler" data-idx="${idx}">
											<option value="proxy" ${r.handler === 'proxy' ? 'selected' : ''}>Reverse Proxy</option>
											<option value="spa" ${r.handler === 'spa' ? 'selected' : ''}>SPA Fallback</option>
											<option value="static" ${r.handler === 'static' ? 'selected' : ''}>Static Files</option>
											<option value="return" ${r.handler === 'return' ? 'selected' : ''}>Return/Redirect</option>
											<option value="deny" ${r.handler === 'deny' ? 'selected' : ''}>Deny All (403)</option>
										</select>
									</label>
								</div>
								${handlerFields}
							</div>
						`;
					})
					.join('')
			: `<div class="builder-empty">No location routes yet. Click “+ Add Location Rule” below!</div>`;

		panelRoutes.innerHTML = `
			${cardsHtml}
			<div style="display:flex; flex-wrap:wrap; gap:8px;">
				<button type="button" class="glossy-btn glossy-btn--sm" id="bld-add-proxy">+ Add Proxy Route</button>
				<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--green" id="bld-add-static">+ Add Static Route</button>
				<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--amber" id="bld-add-health">+ Add /health Check</button>
			</div>
		`;

		panelRoutes.querySelectorAll<HTMLInputElement>('[data-r-field]').forEach((el) => {
			el.addEventListener('input', () => {
				const idx = Number(el.dataset.idx);
				const field = el.dataset.rField as keyof BuilderRoute;
				const route = state.routes[idx];
				if (!route) return;
				if (field === 'readTimeoutSec' || field === 'cacheStaticDays') {
					(route[field] as number) = Number(el.value) || 0;
				} else {
					(route[field] as string) = el.value;
				}
				const card = el.closest('.builder-card');
				const titleEl = card?.querySelector('.builder-card__title');
				if (titleEl) titleEl.textContent = `location ${route.modifier ? `${route.modifier} ` : ''}${route.path || '/'}`;
				const prevEl = card?.querySelector<HTMLElement>(`[data-preview-idx="${idx}"]`);
				if (prevEl && route.handler === 'proxy') prevEl.textContent = proxyPreviewText(route);
				updatePreview();
			});
		});

		panelRoutes.querySelectorAll<HTMLSelectElement>('[data-r-select]').forEach((el) => {
			el.addEventListener('change', () => {
				const idx = Number(el.dataset.idx);
				const field = el.dataset.rSelect as keyof BuilderRoute;
				const route = state.routes[idx];
				if (!route) return;
				if (field === 'handler') route.handler = el.value as RouteHandler;
				else if (field === 'modifier') route.modifier = el.value as RouteModifier;
				else if (field === 'staticDirective') route.staticDirective = el.value as 'root' | 'alias';
				else if (field === 'returnCode') route.returnCode = Number(el.value) || 200;
				renderRoutesPanel();
				updatePreview();
			});
		});

		panelRoutes.querySelectorAll<HTMLInputElement>('[data-r-bool]').forEach((el) => {
			el.addEventListener('change', () => {
				const idx = Number(el.dataset.idx);
				const field = el.dataset.rBool as keyof BuilderRoute;
				const route = state.routes[idx];
				if (!route) return;
				(route[field] as boolean) = el.checked;
				const prevEl = panelRoutes.querySelector<HTMLElement>(`[data-preview-idx="${idx}"]`);
				if (prevEl && route.handler === 'proxy') prevEl.textContent = proxyPreviewText(route);
				updatePreview();
			});
		});

		panelRoutes.querySelectorAll<HTMLButtonElement>('[data-r-remove]').forEach((btn) => {
			btn.addEventListener('click', () => {
				state.routes.splice(Number(btn.dataset.rRemove), 1);
				renderRoutesPanel();
				updatePreview();
			});
		});

		panelRoutes.querySelectorAll<HTMLButtonElement>('[data-r-move]').forEach((btn) => {
			btn.addEventListener('click', () => {
				const [idxStr, dirStr] = btn.dataset.rMove!.split(':');
				const idx = Number(idxStr);
				const next = idx + Number(dirStr);
				if (next < 0 || next >= state.routes.length) return;
				const [item] = state.routes.splice(idx, 1);
				state.routes.splice(next, 0, item);
				renderRoutesPanel();
				updatePreview();
			});
		});

		panelRoutes.querySelector('#bld-add-proxy')?.addEventListener('click', () => {
			state.routes.push(
				createDefaultRoute({
					path: '/api/v2/',
					proxyTarget: state.enableUpstream ? `http://${state.upstreamName || 'api_pool'}` : 'http://127.0.0.1:8080',
				}),
			);
			renderRoutesPanel();
			updatePreview();
		});
		panelRoutes.querySelector('#bld-add-static')?.addEventListener('click', () => {
			state.routes.push(
				createDefaultRoute({
					path: '/static/',
					handler: 'static',
					staticDirective: 'alias',
					staticPath: '/srv/assets',
					cacheStaticDays: 30,
				}),
			);
			renderRoutesPanel();
			updatePreview();
		});
		panelRoutes.querySelector('#bld-add-health')?.addEventListener('click', () => {
			state.routes.unshift(
				createDefaultRoute({
					modifier: '=',
					path: '/health',
					handler: 'return',
					returnCode: 200,
					returnTarget: 'ok',
				}),
			);
			renderRoutesPanel();
			updatePreview();
		});
	}

	function renderUpstreamPanel(): void {
		panelUpstream.innerHTML = `
			<div class="builder-checks">
				<label class="builder-check">
					<input type="checkbox" id="bld-up-enable" ${state.enableUpstream ? 'checked' : ''} />
					Enable Load Balancer upstream pool
				</label>
			</div>

			${state.enableUpstream ? `
				<div class="builder-field-grid">
					<label class="builder-field">
						Upstream Pool Name
						<input type="text" class="builder-input" id="bld-up-name" value="${esc(state.upstreamName)}" spellcheck="false" />
					</label>
					<label class="builder-field">
						Balancing Algorithm
						<select class="builder-select" id="bld-up-algo">
							<option value="round_robin" ${state.upstreamAlgo === 'round_robin' ? 'selected' : ''}>Round Robin (default)</option>
							<option value="least_conn" ${state.upstreamAlgo === 'least_conn' ? 'selected' : ''}>least_conn (least busy)</option>
							<option value="ip_hash" ${state.upstreamAlgo === 'ip_hash' ? 'selected' : ''}>ip_hash (sticky IP)</option>
						</select>
					</label>
				</div>

				<div class="builder-section-title">Backend Nodes (addr • weight • flags)</div>
				<div style="display:flex; flex-direction:column; gap:7px;">
					${state.upstreamServers
						.map(
							(s, i) => `<div class="builder-upstream-row">
								<input type="text" class="builder-input" data-up-addr="${i}" value="${esc(s.addr)}" placeholder="10.0.0.1:8080" spellcheck="false" />
								<input type="number" class="builder-input" data-up-weight="${i}" min="1" max="100" value="${s.weight}" title="Weight" ${state.upstreamAlgo === 'ip_hash' ? 'disabled' : ''} />
								<label class="builder-check"><input type="checkbox" data-up-backup="${i}" ${s.backup ? 'checked' : ''} /> backup</label>
								<div style="display:flex; gap:5px; align-items:center;">
									<label class="builder-check"><input type="checkbox" data-up-down="${i}" ${s.down ? 'checked' : ''} /> down</label>
									<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--red" data-up-remove="${i}">✕</button>
								</div>
							</div>`,
						)
						.join('')}
				</div>

				<div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
					<button type="button" class="glossy-btn glossy-btn--sm" id="bld-add-node">+ Add Backend Server</button>
					<small style="font-size:0.72rem; color:var(--ink-soft);">Point a Reverse Proxy route to <code>http://${esc(state.upstreamName || 'api_pool')}</code>.</small>
				</div>
			` : `
				<div class="builder-empty">
					Turn on the checkbox above to define an <code>upstream { ... }</code> pool for Round Robin, <code>least_conn</code>, or <code>ip_hash</code> load balancing across multiple servers.
				</div>
			`}
		`;

		panelUpstream.querySelector<HTMLInputElement>('#bld-up-enable')!.addEventListener('change', (e) => {
			state.enableUpstream = (e.target as HTMLInputElement).checked;
			renderUpstreamPanel();
			renderRoutesPanel();
			updatePreview();
		});

		if (!state.enableUpstream) return;

		panelUpstream.querySelector<HTMLInputElement>('#bld-up-name')!.addEventListener('input', (e) => {
			state.upstreamName = (e.target as HTMLInputElement).value;
			updatePreview();
		});
		panelUpstream.querySelector<HTMLSelectElement>('#bld-up-algo')!.addEventListener('change', (e) => {
			state.upstreamAlgo = (e.target as HTMLSelectElement).value as UpstreamAlgo;
			renderUpstreamPanel();
			updatePreview();
		});
		panelUpstream.querySelectorAll<HTMLInputElement>('[data-up-addr]').forEach((el) => {
			el.addEventListener('input', () => {
				state.upstreamServers[Number(el.dataset.upAddr)].addr = el.value;
				updatePreview();
			});
		});
		panelUpstream.querySelectorAll<HTMLInputElement>('[data-up-weight]').forEach((el) => {
			el.addEventListener('input', () => {
				state.upstreamServers[Number(el.dataset.upWeight)].weight = Math.max(1, Number(el.value) || 1);
				updatePreview();
			});
		});
		panelUpstream.querySelectorAll<HTMLInputElement>('[data-up-backup]').forEach((el) => {
			el.addEventListener('change', () => {
				state.upstreamServers[Number(el.dataset.upBackup)].backup = el.checked;
				updatePreview();
			});
		});
		panelUpstream.querySelectorAll<HTMLInputElement>('[data-up-down]').forEach((el) => {
			el.addEventListener('change', () => {
				state.upstreamServers[Number(el.dataset.upDown)].down = el.checked;
				updatePreview();
			});
		});
		panelUpstream.querySelectorAll<HTMLButtonElement>('[data-up-remove]').forEach((btn) => {
			btn.addEventListener('click', () => {
				state.upstreamServers.splice(Number(btn.dataset.upRemove), 1);
				renderUpstreamPanel();
				updatePreview();
			});
		});
		panelUpstream.querySelector('#bld-add-node')?.addEventListener('click', () => {
			const nextNum = state.upstreamServers.length + 1;
			state.upstreamServers.push(createDefaultUpstreamServer(`10.0.0.${nextNum}:8080`, 1));
			renderUpstreamPanel();
			updatePreview();
		});
	}

	function renderGuardPanel(): void {
		panelGuard.innerHTML = `
			<div class="builder-section-title">Performance &amp; Limits</div>
			<div class="builder-field-grid">
				<label class="builder-field">
					Max Upload (client_max_body_size MB)
					<input type="number" class="builder-input" id="bld-max-body" min="0" max="5000" value="${state.maxBodySizeMb}" />
				</label>
				<label class="builder-field">
					Keepalive Timeout (sec)
					<input type="number" class="builder-input" id="bld-keepalive" min="1" max="600" value="${state.keepaliveTimeoutSec}" />
				</label>
			</div>

			<div class="builder-checks">
				<label class="builder-check"><input type="checkbox" id="bld-gzip" ${state.gzipEnabled ? 'checked' : ''} /> Enable Gzip compression</label>
			</div>
			${state.gzipEnabled ? `
				<label class="builder-field">
					gzip_min_length (bytes)
					<input type="number" class="builder-input" id="bld-gzip-min" min="0" max="65536" value="${state.gzipMinLength}" />
				</label>
			` : ''}

			<div class="builder-section-title">Rate Limiting (Leaky Bucket)</div>
			<div class="builder-checks">
				<label class="builder-check"><input type="checkbox" id="bld-rl-enable" ${state.rateLimitEnabled ? 'checked' : ''} /> Enable limit_req_zone</label>
				<label class="builder-check"><input type="checkbox" id="bld-rl-nodelay" ${state.rateLimitNodelay ? 'checked' : ''} ${state.rateLimitEnabled ? '' : 'disabled'} /> nodelay</label>
				<label class="builder-check"><input type="checkbox" id="bld-rl-429" ${state.rateLimitStatus429 ? 'checked' : ''} ${state.rateLimitEnabled ? '' : 'disabled'} /> Status 429</label>
			</div>
			${state.rateLimitEnabled ? `
				<div class="builder-field-grid">
					<label class="builder-field">
						Rate (e.g. 5r/s or 60r/m)
						<input type="text" class="builder-input" id="bld-rl-rate" value="${esc(state.rateLimitRate)}" spellcheck="false" />
					</label>
					<label class="builder-field">
						Burst Allowance
						<input type="number" class="builder-input" id="bld-rl-burst" min="0" max="500" value="${state.rateLimitBurst}" />
					</label>
				</div>
			` : ''}

			<div class="builder-section-title">Proxy Micro-Cache</div>
			<div class="builder-checks">
				<label class="builder-check"><input type="checkbox" id="bld-cache-enable" ${state.cacheEnabled ? 'checked' : ''} /> Enable proxy_cache_path</label>
			</div>
			${state.cacheEnabled ? `
				<div class="builder-field-grid" style="grid-template-columns: 1fr 90px 90px;">
					<label class="builder-field">
						Zone Name
						<input type="text" class="builder-input" id="bld-cache-zone" value="${esc(state.cacheZone)}" spellcheck="false" />
					</label>
					<label class="builder-field">
						Size (MB)
						<input type="number" class="builder-input" id="bld-cache-size" min="1" max="1024" value="${state.cacheSizeMb}" />
					</label>
					<label class="builder-field">
						TTL (sec)
						<input type="number" class="builder-input" id="bld-cache-ttl" min="10" max="86400" value="${state.cacheValidSec}" />
					</label>
				</div>
			` : ''}

			<div class="builder-section-title">Security Headers (always)</div>
			<div class="builder-checks">
				<label class="builder-check"><input type="checkbox" id="bld-hdr-hsts" ${state.hdrHsts ? 'checked' : ''} ${state.enableSsl ? '' : 'disabled'} /> HSTS (HTTPS only)</label>
				<label class="builder-check"><input type="checkbox" id="bld-hdr-nosniff" ${state.hdrNosniff ? 'checked' : ''} /> X-Content-Type-Options: nosniff</label>
				<label class="builder-check"><input type="checkbox" id="bld-hdr-frame" ${state.hdrFrameDeny ? 'checked' : ''} /> X-Frame-Options: DENY</label>
				<label class="builder-check"><input type="checkbox" id="bld-hdr-ref" ${state.hdrReferrer ? 'checked' : ''} /> Referrer-Policy</label>
			</div>
		`;

		panelGuard.querySelector<HTMLInputElement>('#bld-max-body')!.addEventListener('input', (e) => {
			state.maxBodySizeMb = Number((e.target as HTMLInputElement).value) || 0;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-keepalive')!.addEventListener('input', (e) => {
			state.keepaliveTimeoutSec = Number((e.target as HTMLInputElement).value) || 65;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-gzip')!.addEventListener('change', (e) => {
			state.gzipEnabled = (e.target as HTMLInputElement).checked;
			renderGuardPanel();
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-gzip-min')?.addEventListener('input', (e) => {
			state.gzipMinLength = Number((e.target as HTMLInputElement).value) || 0;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-rl-enable')!.addEventListener('change', (e) => {
			state.rateLimitEnabled = (e.target as HTMLInputElement).checked;
			renderGuardPanel();
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-rl-nodelay')!.addEventListener('change', (e) => {
			state.rateLimitNodelay = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-rl-429')!.addEventListener('change', (e) => {
			state.rateLimitStatus429 = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-rl-rate')?.addEventListener('input', (e) => {
			state.rateLimitRate = (e.target as HTMLInputElement).value;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-rl-burst')?.addEventListener('input', (e) => {
			state.rateLimitBurst = Number((e.target as HTMLInputElement).value) || 0;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-cache-enable')!.addEventListener('change', (e) => {
			state.cacheEnabled = (e.target as HTMLInputElement).checked;
			renderGuardPanel();
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-cache-zone')?.addEventListener('input', (e) => {
			state.cacheZone = (e.target as HTMLInputElement).value;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-cache-size')?.addEventListener('input', (e) => {
			state.cacheSizeMb = Number((e.target as HTMLInputElement).value) || 10;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-cache-ttl')?.addEventListener('input', (e) => {
			state.cacheValidSec = Number((e.target as HTMLInputElement).value) || 60;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-hdr-hsts')!.addEventListener('change', (e) => {
			state.hdrHsts = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-hdr-nosniff')!.addEventListener('change', (e) => {
			state.hdrNosniff = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-hdr-frame')!.addEventListener('change', (e) => {
			state.hdrFrameDeny = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
		panelGuard.querySelector<HTMLInputElement>('#bld-hdr-ref')!.addEventListener('change', (e) => {
			state.hdrReferrer = (e.target as HTMLInputElement).checked;
			updatePreview();
		});
	}

	function renderAll(): void {
		renderPresetButtons();
		renderModeButtons();
		renderServerPanel();
		renderRoutesPanel();
		renderUpstreamPanel();
		renderGuardPanel();
		setActiveTab(activeTab);
		updatePreview();
	}

	// Preset buttons
	modal.querySelectorAll<HTMLButtonElement>('[data-builder-preset]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const preset = getPresetById(btn.dataset.builderPreset!);
			state = preset.build();
			renderAll();
			callbacks.showToast(`Loaded "${preset.label}" preset!`);
		});
	});

	// Output mode tabs
	modeFull.addEventListener('click', () => {
		state.outputMode = 'full';
		renderModeButtons();
		updatePreview();
	});
	modeSite.addEventListener('click', () => {
		state.outputMode = 'site';
		renderModeButtons();
		updatePreview();
	});

	// Form section tabs
	modal.querySelectorAll<HTMLButtonElement>('[data-builder-tab]').forEach((btn) => {
		btn.addEventListener('click', () => setActiveTab(btn.dataset.builderTab as BuilderTab));
	});

	// Copy / Download / Apply
	btnCopy.addEventListener('click', () => {
		navigator.clipboard?.writeText(lastOutput.code).then(
			() => callbacks.showToast(`Copied ${lastOutput.filename}!`),
			() => callbacks.showToast('Copy failed — select code manually.'),
		);
	});

	btnDownload.addEventListener('click', () => {
		const blob = new Blob([lastOutput.code + '\n'], { type: 'text/plain;charset=utf-8' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = lastOutput.filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		URL.revokeObjectURL(url);
		callbacks.showToast(`Downloaded ${lastOutput.filename}!`);
	});

	btnApply.addEventListener('click', () => {
		callbacks.closeModal('modal-builder');
		callbacks.onApplyToSimulator(lastOutput);
	});

	renderAll();
}
