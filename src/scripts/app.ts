import {
	DEFAULT_MODULE_ID,
	DEFAULT_SCENARIO_ID,
	NGINX_MODULES,
	detectDirectiveFromLine,
	getModuleById,
	getScenarioById,
	type DirectiveDoc,
	type ModuleId,
	type Scenario,
} from '../data/nginxModules';
import {
	createRuntimeState,
	evaluateLocationRace,
	highlightNginxLine,
	parseNginxConfig,
	resetRuntimeState,
	simulateRequest,
	type SimResponse,
} from '../lib/nginxSimulator';
import { initConfigBuilder } from './builder';

interface AppState {
	moduleId: ModuleId;
	scenarioId: string;
	configText: string;
	configMode: 'inspect' | 'edit';
	activeTab: 'explain' | 'trace' | 'response';
	selectedLineNumber: number | null;
	selectedDirective: DirectiveDoc | null;
	flashLines: Set<number>;
	toggleStates: Map<string, boolean>;
	lastResponse: SimResponse | null;
	burstHistory: Array<{ status: number; label: string }>;
	runtime: ReturnType<typeof createRuntimeState>;
	customVirtualFiles: string[] | null;
	courierTimer: number | null;
	burstTimer: number | null;
}

const state: AppState = {
	moduleId: DEFAULT_MODULE_ID,
	scenarioId: DEFAULT_SCENARIO_ID,
	configText: getScenarioById(DEFAULT_SCENARIO_ID).scenario.config,
	configMode: 'inspect',
	activeTab: 'explain',
	selectedLineNumber: null,
	selectedDirective: null,
	flashLines: new Set(),
	toggleStates: new Map(),
	lastResponse: null,
	burstHistory: [],
	runtime: createRuntimeState(),
	customVirtualFiles: null,
	courierTimer: null,
	burstTimer: null,
};

const els = {
	moduleBadge: document.getElementById('module-badge')!,
	moduleTagline: document.getElementById('module-tagline')!,
	healthPill: document.getElementById('nginx-health-pill')!,
	healthText: document.getElementById('nginx-health-text')!,
	scenarioList: document.getElementById('scenario-listbox')!,
	scenarioThumb: document.getElementById('scenario-thumb')!,
	scenarioCounter: document.getElementById('scenario-counter')!,
	reqForm: document.getElementById('request-form') as HTMLFormElement,
	reqScheme: document.getElementById('req-scheme') as HTMLSelectElement,
	reqMethod: document.getElementById('req-method') as HTMLSelectElement,
	reqHost: document.getElementById('req-host') as HTMLInputElement,
	reqPath: document.getElementById('req-path') as HTMLInputElement,
	btnSend: document.getElementById('btn-send-request')!,
	btnBurst: document.getElementById('btn-burst')!,
	btnTest: document.getElementById('btn-nginx-test')!,
	btnResetConfig: document.getElementById('btn-reset-config')!,
	btnResetNodes: document.getElementById('btn-reset-nodes')!,
	nodeClient: document.getElementById('node-client')!,
	nodeNginx: document.getElementById('node-nginx')!,
	nodeTarget: document.getElementById('node-target')!,
	clientTitle: document.getElementById('client-title')!,
	clientMeta: document.getElementById('client-meta')!,
	nginxTitle: document.getElementById('nginx-title')!,
	nginxMeta: document.getElementById('nginx-meta')!,
	targetBadge: document.getElementById('target-badge')!,
	targetTitle: document.getElementById('target-title')!,
	targetMeta: document.getElementById('target-meta')!,
	courierRunner: document.getElementById('courier-runner')!,
	courierTag: document.getElementById('courier-tag')!,
	statusBadge: document.getElementById('status-badge')!,
	burstLog: document.getElementById('burst-log')!,
	upstreamPool: document.getElementById('upstream-pool')!,
	upstreamCards: document.getElementById('upstream-cards')!,
	toggleStrip: document.getElementById('toggle-strip')!,
	modeInspect: document.getElementById('mode-inspect')!,
	modeEdit: document.getElementById('mode-edit')!,
	configLines: document.getElementById('config-lines')!,
	configTextarea: document.getElementById('config-textarea') as HTMLTextAreaElement,
	configHintText: document.getElementById('config-hint-text')!,
	checkBanner: document.getElementById('check-banner')!,
	tabExplain: document.getElementById('tab-explain')!,
	tabTrace: document.getElementById('tab-trace')!,
	tabResponse: document.getElementById('tab-response')!,
	toast: document.getElementById('os-toast')!,
	labInput: document.getElementById('lab-path-input') as HTMLInputElement,
	labResults: document.getElementById('lab-results')!,
};

let toastTimeout: number | null = null;

function showToast(msg: string): void {
	els.toast.textContent = msg;
	els.toast.classList.add('is-visible');
	if (toastTimeout) window.clearTimeout(toastTimeout);
	toastTimeout = window.setTimeout(() => {
		els.toast.classList.remove('is-visible');
	}, 2600);
}

function escapeHtml(str: string): string {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function formatInlineCode(text: string): string {
	return escapeHtml(text).replace(/`([^`]+)`/g, '<code>$1</code>');
}

function currentScenario(): Scenario {
	return getScenarioById(state.scenarioId).scenario;
}

function updateHealthBadge(): void {
	const parsed = parseNginxConfig(state.configText);
	const dot = els.healthPill.querySelector('.header-pill__dot') as HTMLElement | null;
	if (!parsed.check.ok) {
		els.healthText.textContent = `err line ${parsed.check.errors[0].line}`;
		if (dot) dot.style.background = '#f1564f';
	} else if (parsed.check.warnings.length > 0) {
		els.healthText.textContent = `ok (${parsed.check.warnings.length} tip)`;
		if (dot) dot.style.background = '#f5a623';
	} else {
		els.healthText.textContent = 'syntax ok';
		if (dot) dot.style.background = '#19b854';
	}
}

function renderDock(): void {
	document.querySelectorAll<HTMLButtonElement>('.dock-key').forEach((btn) => {
		btn.setAttribute('aria-pressed', btn.dataset.moduleId === state.moduleId ? 'true' : 'false');
	});
}

function syncScrollbarThumb(): void {
	const list = els.scenarioList;
	const track = els.scenarioThumb.parentElement;
	if (!track) return;
	const maxScroll = Math.max(0, list.scrollHeight - list.clientHeight);
	const trackUsable = Math.max(20, track.clientHeight - els.scenarioThumb.clientHeight - 8);
	if (maxScroll === 0) {
		const mod = getModuleById(state.moduleId);
		const idx = Math.max(0, mod.scenarios.findIndex((s) => s.id === state.scenarioId));
		const ratio = mod.scenarios.length > 1 ? idx / (mod.scenarios.length - 1) : 0;
		els.scenarioThumb.style.transform = `translateY(${Math.round(ratio * trackUsable)}px)`;
	} else {
		const ratio = list.scrollTop / maxScroll;
		els.scenarioThumb.style.transform = `translateY(${Math.round(ratio * trackUsable)}px)`;
	}
}

function renderScenarioList(): void {
	const mod = getModuleById(state.moduleId);
	els.moduleBadge.textContent = mod.badge;
	els.moduleTagline.textContent = mod.tagline;

	const idx = Math.max(0, mod.scenarios.findIndex((s) => s.id === state.scenarioId));
	els.scenarioCounter.textContent = `${idx + 1} / ${mod.scenarios.length} scenarios`;

	els.scenarioList.innerHTML = mod.scenarios
		.map((sc) => {
			const selected = sc.id === state.scenarioId;
			return `<li>
				<button type="button" class="retro-listbox__item" role="option" data-scenario-id="${sc.id}" aria-selected="${selected}">
					<span class="retro-listbox__title">${escapeHtml(sc.label)}</span>
					<span class="retro-listbox__sub">${escapeHtml(sc.shortSubtitle)}</span>
				</button>
			</li>`;
		})
		.join('');

	els.scenarioList.querySelectorAll<HTMLButtonElement>('[data-scenario-id]').forEach((btn) => {
		btn.addEventListener('click', () => {
			selectScenario(btn.dataset.scenarioId!);
		});
	});

	window.requestAnimationFrame(syncScrollbarThumb);
}

function renderToggles(): void {
	const sc = currentScenario();
	const toggles = sc.toggles ?? [];
	if (toggles.length === 0) {
		els.toggleStrip.innerHTML = '';
		els.toggleStrip.classList.add('is-hidden');
		return;
	}
	els.toggleStrip.classList.remove('is-hidden');
	els.toggleStrip.innerHTML = toggles
		.map((t) => {
			const active = state.toggleStates.get(t.id) ?? false;
			return `<button type="button" class="toggle-chip" data-toggle-id="${t.id}" aria-pressed="${active}">
				<span class="toggle-chip__switch" aria-hidden="true"></span>
				<span>${escapeHtml(t.label)}: ${escapeHtml(active ? t.activeLabel : t.inactiveLabel)}</span>
			</button>`;
		})
		.join('');

	els.toggleStrip.querySelectorAll<HTMLButtonElement>('[data-toggle-id]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const toggle = toggles.find((t) => t.id === btn.dataset.toggleId);
			if (!toggle) return;
			const nextActive = !(state.toggleStates.get(toggle.id) ?? false);
			state.toggleStates.set(toggle.id, nextActive);

			const prevLines = state.configText.split('\n');
			if (toggle.offText !== toggle.onText) {
				if (nextActive && state.configText.includes(toggle.offText)) {
					state.configText = state.configText.replace(toggle.offText, toggle.onText);
				} else if (!nextActive && state.configText.includes(toggle.onText)) {
					state.configText = state.configText.replace(toggle.onText, toggle.offText);
				}
			}

			const newLines = state.configText.split('\n');
			state.flashLines.clear();
			newLines.forEach((line, i) => {
				if (prevLines[i] !== line) state.flashLines.add(i + 1);
			});

			if (toggle.requestHint) {
				if (nextActive) {
					if (toggle.requestHint.scheme) els.reqScheme.value = toggle.requestHint.scheme;
					if (toggle.requestHint.host) els.reqHost.value = toggle.requestHint.host;
					if (toggle.requestHint.path) els.reqPath.value = toggle.requestHint.path;
					if (toggle.requestHint.method) els.reqMethod.value = toggle.requestHint.method;
				} else {
					els.reqScheme.value = sc.defaultScheme;
					els.reqHost.value = sc.defaultHost;
					els.reqPath.value = sc.defaultPath;
					els.reqMethod.value = sc.defaultMethod;
				}
			}

			els.configTextarea.value = state.configText;
			renderToggles();
			renderConfigLines();
			updateHealthBadge();
			runSimulation(true);
		});
	});
}

function getContextStackForLine(lines: string[], targetIdx: number): string {
	const stack: string[] = [];
	for (let i = 0; i <= targetIdx; i++) {
		const trimmed = lines[i].trim();
		if (trimmed.endsWith('{')) {
			if (trimmed.startsWith('upstream')) stack.push('upstream');
			else if (trimmed.startsWith('server')) stack.push('server');
			else if (trimmed.startsWith('location')) stack.push('location');
			else if (trimmed.startsWith('http')) stack.push('http');
			else if (trimmed.startsWith('events')) stack.push('events');
			else stack.push('block');
		} else if (i < targetIdx && trimmed === '}') {
			stack.pop();
		}
	}
	return stack[stack.length - 1] ?? 'main';
}

function renderConfigLines(): void {
	const lines = state.configText.split(/\r?\n/);
	const matchedLine = state.lastResponse?.matchedLocation?.lineNumber ?? null;

	els.configLines.innerHTML = lines
		.map((line, i) => {
			const ln = i + 1;
			const classes = ['conf-line'];
			if (state.selectedLineNumber === ln) classes.push('conf-line--selected');
			else if (matchedLine === ln) classes.push('conf-line--matched');
			if (state.flashLines.has(ln)) classes.push('conf-line--flash');
			return `<div class="${classes.join(' ')}" data-line="${ln}" role="button" tabindex="0">
				<span class="conf-ln">${ln}</span>
				<span class="conf-code">${highlightNginxLine(line) || ' '}</span>
			</div>`;
		})
		.join('');

	els.configLines.querySelectorAll<HTMLElement>('.conf-line').forEach((row) => {
		const pick = () => {
			const ln = Number(row.dataset.line);
			const idx = ln - 1;
			const ctx = getContextStackForLine(lines, idx);
			state.selectedLineNumber = ln;
			state.selectedDirective = detectDirectiveFromLine(lines[idx] ?? '', ctx);
			renderConfigLines();
			setActiveTab('explain');
			renderBrainLog();
			if (state.selectedDirective) {
				els.configHintText.textContent = `Line ${ln}: ${state.selectedDirective.name} (${state.selectedDirective.context})`;
			} else {
				els.configHintText.textContent = `Line ${ln} selected — click any directive keyword to learn what it does.`;
			}
		};
		row.addEventListener('click', pick);
		row.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				pick();
			}
		});
	});

	if (state.flashLines.size > 0) {
		window.setTimeout(() => state.flashLines.clear(), 850);
	}
}

function setConfigMode(mode: 'inspect' | 'edit'): void {
	state.configMode = mode;
	els.modeInspect.setAttribute('aria-pressed', String(mode === 'inspect'));
	els.modeEdit.setAttribute('aria-pressed', String(mode === 'edit'));
	if (mode === 'edit') {
		els.configTextarea.value = state.configText;
		els.configLines.classList.add('is-hidden');
		els.configTextarea.classList.remove('is-hidden');
		els.configHintText.textContent = 'Edit mode: change directives freely, then click Send Request or nginx -t.';
	} else {
		els.configLines.classList.remove('is-hidden');
		els.configTextarea.classList.add('is-hidden');
		els.configHintText.textContent = 'Click any line in nginx.conf to inspect what that directive does.';
		renderConfigLines();
	}
}

function runNginxCheck(showBanner = true): void {
	const parsed = parseNginxConfig(state.configText);
	updateHealthBadge();
	if (!showBanner) return;
	els.checkBanner.classList.remove('is-hidden', 'check-banner--err', 'check-banner--warn');
	if (!parsed.check.ok) {
		els.checkBanner.classList.add('check-banner--err');
		els.checkBanner.textContent = parsed.check.summary;
		showToast('nginx -t failed — check the error line!');
	} else if (parsed.check.warnings.length > 0) {
		els.checkBanner.classList.add('check-banner--warn');
		els.checkBanner.textContent = `${parsed.check.summary}\n\nTips:\n- ${parsed.check.warnings.join('\n- ')}`;
		showToast('Syntax OK with helpful warning tips!');
	} else {
		els.checkBanner.textContent = parsed.check.summary;
		showToast('nginx -t: syntax is ok!');
	}
}

function setActiveTab(tab: AppState['activeTab']): void {
	state.activeTab = tab;
	document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
		btn.setAttribute('aria-selected', String(btn.dataset.tab === tab));
	});
	els.tabExplain.classList.toggle('is-hidden', tab !== 'explain');
	els.tabTrace.classList.toggle('is-hidden', tab !== 'trace');
	els.tabResponse.classList.toggle('is-hidden', tab !== 'response');
}

function renderBrainLog(): void {
	const sc = currentScenario();
	const resp = state.lastResponse;

	// 1. Explain tab
	const crumbs = sc.contextPath
		.map((c, idx) => `${idx > 0 ? '<span class="crumb-arrow">›</span>' : ''}<span class="crumb">${escapeHtml(c)}</span>`)
		.join('');

	const directiveCard = state.selectedDirective
		? `<div class="directive-card">
			<div class="directive-card__head">
				<span class="directive-card__name">${escapeHtml(state.selectedDirective.name)}</span>
				<span class="directive-card__ctx">context: ${escapeHtml(state.selectedDirective.context)}</span>
			</div>
			<p>${formatInlineCode(state.selectedDirective.summary)}</p>
			<pre>${escapeHtml(state.selectedDirective.example)}</pre>
			${state.selectedDirective.gotcha ? `<div class="gotcha-box" style="margin-top:7px;"><strong>Gotcha</strong>${formatInlineCode(state.selectedDirective.gotcha)}</div>` : ''}
		</div>`
		: '';

	const respOutcome = resp
		? `<div class="directive-card" style="background:${resp.status >= 400 ? '#fdeaea' : resp.status >= 300 ? '#fff6dd' : '#e6faee'};">
			<div class="directive-card__head">
				<span class="directive-card__name" style="color:${resp.status >= 400 ? '#b91c1c' : resp.status >= 300 ? '#a15a00' : '#15803d'};">
					Last Result: HTTP ${resp.status} ${escapeHtml(resp.statusText)}
				</span>
				<span class="directive-card__ctx">${resp.latencyMs}ms</span>
			</div>
			<p>${escapeHtml(resp.plainExplanation)}</p>
		</div>`
		: '';

	const comparisonHtml = sc.comparison
		? `<div class="compare-grid">
			<div class="compare-card">
				<div class="compare-card__label">${escapeHtml(sc.comparison.leftLabel)}</div>
				<div class="compare-card__val">${escapeHtml(sc.comparison.leftValue)}</div>
			</div>
			<div class="compare-card">
				<div class="compare-card__label">${escapeHtml(sc.comparison.rightLabel)}</div>
				<div class="compare-card__val">${escapeHtml(sc.comparison.rightValue)}</div>
			</div>
		</div>`
		: '';

	const gotchaHtml = sc.gotcha
		? `<div class="gotcha-box">
			<strong>⚠ ${escapeHtml(sc.gotcha.title)}</strong>
			${formatInlineCode(sc.gotcha.body)}
		</div>`
		: '';

	els.tabExplain.innerHTML = `
		<div class="breadcrumb">${crumbs}</div>
		${directiveCard}
		${respOutcome}
		<p class="explain-summary">${formatInlineCode(sc.summary)}</p>
		${comparisonHtml}
		${gotchaHtml}
	`;

	// 2. Match Trace tab
	if (!resp) {
		els.tabTrace.innerHTML = '<p class="explain-summary">Click <strong>Send Request</strong> to see the exact step-by-step evaluation trace.</p>';
	} else {
		els.tabTrace.innerHTML = `<ol class="trace-list">
			${resp.trace
				.map(
					(t) => `<li class="trace-item">
						<div class="trace-item__head">
							<span class="trace-stage">${escapeHtml(t.stage)}${t.lineNumber ? ` (L${t.lineNumber})` : ''}</span>
							<span class="trace-badge trace-badge--${t.badge}">${t.badge}</span>
						</div>
						<div class="trace-detail">${escapeHtml(t.detail)}</div>
					</li>`,
				)
				.join('')}
		</ol>`;
	}

	// 3. Response tab
	if (!resp) {
		els.tabResponse.innerHTML = '<p class="explain-summary">No HTTP response yet. Send a request to inspect status code, headers, body, and curl command.</p>';
	} else {
		const statusClass = resp.status >= 400 ? 'status-badge--err' : resp.status >= 300 ? 'status-badge--warn' : '';
		const headerRows = resp.headers
			.map(
				([k, v]) => `<div class="resp-header-row">
					<span class="resp-header-key">${escapeHtml(k)}:</span>
					<span>${escapeHtml(v)}</span>
				</div>`,
			)
			.join('');

		els.tabResponse.innerHTML = `
			<div style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px;">
				<span class="status-badge ${statusClass}">HTTP/1.1 ${resp.status} ${escapeHtml(resp.statusText)}</span>
				<span style="font-family:var(--font-mono); font-size:0.74rem; font-weight:700;">${resp.latencyMs}ms${resp.gzipRatio ? ` • ${escapeHtml(resp.gzipRatio)}` : ''}</span>
			</div>
			<div class="resp-headers">${headerRows}</div>
			<pre class="resp-pre">${escapeHtml(resp.body)}</pre>
			<div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:10px;">
				<span style="font-size:0.74rem; font-weight:700; color:var(--ink-soft);">Equivalent curl command:</span>
				<button type="button" class="glossy-btn glossy-btn--sm glossy-btn--neutral" id="btn-copy-curl">Copy curl</button>
			</div>
			<pre class="resp-pre" style="margin-top:5px;">${escapeHtml(resp.curlCommand)}</pre>
		`;
		const copyBtn = document.getElementById('btn-copy-curl');
		copyBtn?.addEventListener('click', () => {
			navigator.clipboard?.writeText(resp.curlCommand).then(
				() => showToast('Copied curl command!'),
				() => showToast('Select and copy the curl command above.'),
			);
		});
	}
}

function renderUpstreamPool(resp: SimResponse): void {
	const nodes = resp.upstreamSnapshot;
	if (!nodes || nodes.length === 0) {
		els.upstreamPool.classList.add('is-hidden');
		return;
	}
	els.upstreamPool.classList.remove('is-hidden');
	els.upstreamCards.innerHTML = nodes
		.map((n) => {
			const cls = ['up-card'];
			if (n.down) cls.push('up-card--down');
			else if (resp.selectedUpstream === n.addr) cls.push('up-card--hit');
			else if (n.backup) cls.push('up-card--backup');
			const role = n.down ? 'DOWN' : n.backup ? 'BACKUP' : 'UP';
			return `<button type="button" class="${cls.join(' ')}" data-node-addr="${escapeHtml(n.addr)}">
				<span class="up-card__top">
					<span>${escapeHtml(n.addr)}</span>
					<span>${role}</span>
				</span>
				<span>w=${n.weight} • hits=${n.hits}</span>
			</button>`;
		})
		.join('');

	els.upstreamCards.querySelectorAll<HTMLButtonElement>('[data-node-addr]').forEach((btn) => {
		btn.addEventListener('click', () => {
			const addr = btn.dataset.nodeAddr!;
			const current = state.runtime.upstreamOverrides.get(addr);
			const nodeObj = nodes.find((n) => n.addr === addr);
			const nextDown = current !== undefined ? !current : !nodeObj?.down;
			state.runtime.upstreamOverrides.set(addr, nextDown);
			showToast(`${addr} marked ${nextDown ? 'DOWN' : 'UP'}!`);
			runSimulation(true);
		});
	});
}

function animateCourier(resp: SimResponse): void {
	if (state.courierTimer) window.clearTimeout(state.courierTimer);
	els.courierRunner.classList.remove('courier-runner--walking');
	els.courierTag.className = 'courier-packet-tag';
	els.courierTag.textContent = els.reqMethod.value;
	els.courierRunner.style.left = '4%';

	// Force reflow so transition always replays cleanly
	void els.courierRunner.offsetWidth;
	els.courierRunner.classList.add('courier-runner--walking');

	// Move to Nginx Worker
	els.courierRunner.style.left = '44%';

	const stopAtNginx = resp.targetType === 'blocked' || resp.targetType === 'redirect' || resp.targetType === 'error' && !resp.resolvedPath;

	state.courierTimer = window.setTimeout(() => {
		els.courierTag.textContent = String(resp.status);
		if (resp.status >= 400) els.courierTag.classList.add('courier-packet-tag--err');
		else if (resp.status >= 300) els.courierTag.classList.add('courier-packet-tag--warn');
		else els.courierTag.classList.add('courier-packet-tag--ok');

		if (stopAtNginx) {
			els.courierRunner.style.left = '44%';
			els.courierRunner.classList.remove('courier-runner--walking');
		} else {
			els.courierRunner.style.left = '80%';
			state.courierTimer = window.setTimeout(() => {
				els.courierRunner.classList.remove('courier-runner--walking');
			}, 450);
		}
	}, 360);
}

function renderPipeline(resp: SimResponse, animate: boolean): void {
	const sc = currentScenario();
	els.clientTitle.textContent = `${els.reqMethod.value} ${els.reqPath.value || '/'}`;
	els.clientMeta.textContent = `${els.reqScheme.value}://${els.reqHost.value}`;

	if (resp.matchedLocation) {
		els.nginxTitle.textContent = resp.matchedLocation.rawHeader.replace(/\s*\{$/, '');
		const dirHint =
			resp.matchedLocation.directives.get('proxy_pass')?.[0]
				? `proxy_pass`
				: resp.matchedLocation.directives.get('alias')?.[0]
					? `alias`
					: resp.matchedLocation.directives.get('try_files')?.[0]
						? `try_files`
						: resp.matchedLocation.directives.get('return')?.[0]
							? `return`
							: 'root';
		els.nginxMeta.textContent = dirHint;
	} else if (resp.targetType === 'redirect') {
		els.nginxTitle.textContent = `server :${resp.matchedServer?.listenPort ?? 80}`;
		els.nginxMeta.textContent = `HTTP ${resp.status} redirect`;
	} else {
		els.nginxTitle.textContent = 'Config Check';
		els.nginxMeta.textContent = resp.statusText;
	}

	const badgeMap: Record<SimResponse['targetType'], string> = {
		static: 'Disk File',
		proxy: 'Backend',
		upstream: 'Upstream Pool',
		redirect: 'Redirect',
		cache: 'RAM/Disk Cache',
		blocked: 'Blocked!',
		error: 'Error',
		inline: 'Memory',
	};
	els.targetBadge.textContent = badgeMap[resp.targetType];
	els.targetTitle.textContent =
		resp.status >= 400
			? `${resp.status} ${resp.statusText}`
			: resp.selectedUpstream ?? resp.targetLabel.split('/').pop() ?? resp.targetLabel;
	els.targetMeta.textContent = resp.forwardedUri
		? `→ ${resp.forwardedUri}`
		: resp.resolvedPath ?? resp.targetLabel;

	// Clean up status classes
	[els.nodeClient, els.nodeNginx, els.nodeTarget].forEach((n) => {
		n.classList.remove('pipe-node--active', 'pipe-node--ok', 'pipe-node--warn', 'pipe-node--fail');
	});
	els.nodeClient.classList.add('pipe-node--ok');
	if (resp.status >= 400) {
		if (resp.targetType === 'blocked') {
			els.nodeNginx.classList.add('pipe-node--fail');
			els.nodeTarget.classList.add('pipe-node--warn');
		} else {
			els.nodeNginx.classList.add('pipe-node--active');
			els.nodeTarget.classList.add('pipe-node--fail');
		}
	} else if (resp.status >= 300) {
		els.nodeNginx.classList.add('pipe-node--warn');
		els.nodeTarget.classList.add('pipe-node--warn');
	} else {
		els.nodeNginx.classList.add('pipe-node--ok');
		els.nodeTarget.classList.add('pipe-node--ok');
	}

	els.statusBadge.className = 'status-badge';
	if (resp.status >= 400) els.statusBadge.classList.add('status-badge--err');
	else if (resp.status >= 300) els.statusBadge.classList.add('status-badge--warn');
	els.statusBadge.textContent = `HTTP ${resp.status} ${resp.statusText} • ${resp.latencyMs}ms${resp.cacheStatus ? ` • CACHE ${resp.cacheStatus}` : ''}`;

	els.burstLog.innerHTML = state.burstHistory
		.slice(-5)
		.map((item) => {
			const cls = item.status >= 400 ? 'burst-pill--err' : item.status >= 300 ? 'burst-pill--warn' : 'burst-pill--ok';
			return `<span class="burst-pill ${cls}">${item.status} ${escapeHtml(item.label)}</span>`;
		})
		.join('');

	renderUpstreamPool(resp);
	if (animate) animateCourier(resp);
	else {
		els.courierTag.textContent = String(resp.status);
		els.courierRunner.style.left = resp.status >= 400 && resp.targetType === 'blocked' ? '44%' : '80%';
	}

	// Keep hint aligned with active scenario defaults when unused
	void sc;
}

function getCurrentClientIp(): string {
	const sc = currentScenario();
	const ipToggle = sc.toggles?.find((t) => t.requestHint?.clientIp);
	if (ipToggle && state.toggleStates.get(ipToggle.id)) {
		return ipToggle.requestHint!.clientIp!;
	}
	return sc.defaultClientIp ?? '203.0.113.10';
}

function runSimulation(animate: boolean): SimResponse {
	const sc = currentScenario();
	const resp = simulateRequest(
		state.configText,
		{
			scheme: (els.reqScheme.value as 'http' | 'https') || 'http',
			method: (els.reqMethod.value as 'GET' | 'POST') || 'GET',
			host: els.reqHost.value.trim() || sc.defaultHost,
			rawPath: els.reqPath.value.trim() || '/',
			clientIp: getCurrentClientIp(),
			bodySizeMb: sc.defaultBodySizeMb ?? (els.reqMethod.value === 'POST' ? 10 : 0),
			simulatedBackendDelayMs: sc.simulatedBackendDelayMs,
			virtualFiles: state.customVirtualFiles ?? sc.virtualFiles,
		},
		state.runtime,
	);
	state.lastResponse = resp;
	const shortLabel = resp.selectedUpstream
		? resp.selectedUpstream.replace(/^10\.0\.0\./, 'n')
		: resp.cacheStatus
			? resp.cacheStatus
			: resp.rateLimited
				? 'LIMIT'
				: resp.targetType;
	state.burstHistory.push({ status: resp.status, label: shortLabel });
	if (state.burstHistory.length > 8) state.burstHistory.shift();

	renderPipeline(resp, animate);
	renderConfigLines();
	renderBrainLog();
	return resp;
}

function runBurst(): void {
	if (state.burstTimer) window.clearInterval(state.burstTimer);
	let count = 0;
	runSimulation(true);
	count++;
	state.burstTimer = window.setInterval(() => {
		if (count >= 5) {
			if (state.burstTimer) window.clearInterval(state.burstTimer);
			state.burstTimer = null;
			return;
		}
		runSimulation(true);
		count++;
	}, 260);
}

function selectModule(moduleId: ModuleId): void {
	const mod = getModuleById(moduleId);
	state.moduleId = mod.id;
	renderDock();
	selectScenario(mod.scenarios[0].id);
}

function selectScenario(scenarioId: string): void {
	if (state.burstTimer) {
		window.clearInterval(state.burstTimer);
		state.burstTimer = null;
	}
	const { module, scenario } = getScenarioById(scenarioId);
	state.moduleId = module.id;
	state.scenarioId = scenario.id;
	state.configText = scenario.config;
	state.selectedLineNumber = null;
	state.selectedDirective = null;
	state.toggleStates.clear();
	state.burstHistory = [];
	state.flashLines.clear();
	state.customVirtualFiles = null;
	resetRuntimeState(state.runtime);
	els.checkBanner.classList.add('is-hidden');

	els.reqScheme.value = scenario.defaultScheme;
	els.reqMethod.value = scenario.defaultMethod;
	els.reqHost.value = scenario.defaultHost;
	els.reqPath.value = scenario.defaultPath;
	els.configTextarea.value = scenario.config;

	renderDock();
	renderScenarioList();
	renderToggles();
	updateHealthBadge();
	setConfigMode('inspect');
	runSimulation(true);
}

/* Location Priority Lab */
const LAB_CONFIG = `server {
    listen 80;

    location = /exact {
        return 200 "exact";
    }

    location ^~ /static/ {
        return 200 "pref-prefix";
    }

    location ~* \\.(png|jpg|svg)$ {
        return 200 "regex-ci";
    }

    location ~ ^/docs/ {
        return 200 "regex-cs";
    }

    location /images/ {
        return 200 "prefix-images";
    }

    location / {
        return 200 "fallback";
    }
}`;

function renderPriorityLab(): void {
	const parsed = parseNginxConfig(LAB_CONFIG);
	const server = parsed.servers[0];
	const raw = els.labInput.value.trim() || '/';
	const path = raw.startsWith('/') ? raw : `/${raw}`;
	const { entries } = evaluateLocationRace(server.locations, path);

	const tierLabels: Record<string, string> = {
		exact: '1. Exact (=)',
		preferential_prefix: '2. Pref Prefix (^~)',
		regex: '3. Regex (~ / ~*)',
		prefix: '4. Longest Prefix',
	};

	els.labResults.innerHTML = entries
		.map((entry) => {
			const cls = ['lab-tier'];
			if (entry.outcome === 'MATCH') cls.push('lab-tier--winner');
			else if (entry.outcome === 'SKIPPED') cls.push('lab-tier--skipped');
			return `<div class="${cls.join(' ')}">
				<strong>${tierLabels[entry.tier]}</strong>
				<div>
					<code style="font-family:var(--font-mono); font-weight:700;">${escapeHtml(entry.location.rawHeader.replace(/\s*\{$/, ''))}</code>
					<div style="font-size:0.74rem; opacity:0.9; margin-top:2px;">${escapeHtml(entry.reason)}</div>
				</div>
				<span class="trace-badge trace-badge--${entry.outcome === 'MATCH' ? 'MATCH' : entry.outcome === 'SKIPPED' ? 'INFO' : 'MISS'}">${entry.outcome}</span>
			</div>`;
		})
		.join('');
}

function openModal(id: string): void {
	const el = document.getElementById(id);
	if (!el) return;
	el.classList.add('is-open');
	if (id === 'modal-lab') renderPriorityLab();
}

function closeModal(id: string): void {
	document.getElementById(id)?.classList.remove('is-open');
}

function closeAllModals(): void {
	document.querySelectorAll('.modal-backdrop.is-open').forEach((m) => m.classList.remove('is-open'));
}

/* Wire up events */
function init(): void {
	// Dock keys
	document.querySelectorAll<HTMLButtonElement>('.dock-key').forEach((btn) => {
		btn.addEventListener('click', () => selectModule(btn.dataset.moduleId as ModuleId));
	});

	// Scrollbar thumb sync
	els.scenarioList.addEventListener('scroll', syncScrollbarThumb);

	// Primary buttons
	els.btnSend.addEventListener('click', () => runSimulation(true));
	els.btnBurst.addEventListener('click', runBurst);
	els.btnTest.addEventListener('click', () => runNginxCheck(true));
	els.btnResetConfig.addEventListener('click', () => {
		const sc = currentScenario();
		state.configText = sc.config;
		state.toggleStates.clear();
		els.configTextarea.value = sc.config;
		els.checkBanner.classList.add('is-hidden');
		renderToggles();
		updateHealthBadge();
		runSimulation(true);
		showToast('Config restored to scenario default.');
	});
	els.btnResetNodes.addEventListener('click', () => {
		resetRuntimeState(state.runtime);
		showToast('All upstream nodes and counters reset.');
		runSimulation(true);
	});

	// Request form submit
	els.reqForm.addEventListener('submit', (e) => {
		e.preventDefault();
		runSimulation(true);
	});
	[els.reqScheme, els.reqMethod].forEach((sel) => {
		sel.addEventListener('change', () => runSimulation(true));
	});

	// Inspect / Edit tabs
	els.modeInspect.addEventListener('click', () => setConfigMode('inspect'));
	els.modeEdit.addEventListener('click', () => setConfigMode('edit'));
	els.configTextarea.addEventListener('input', () => {
		state.configText = els.configTextarea.value;
		updateHealthBadge();
	});

	// Brain log tabs
	document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
		btn.addEventListener('click', () => {
			setActiveTab(btn.dataset.tab as AppState['activeTab']);
			renderBrainLog();
		});
	});

	// Modals
	document.querySelectorAll<HTMLElement>('[data-open-modal]').forEach((btn) => {
		btn.addEventListener('click', () => openModal(btn.dataset.openModal!));
	});
	document.querySelectorAll<HTMLElement>('[data-close-modal]').forEach((btn) => {
		btn.addEventListener('click', () => closeModal(btn.dataset.closeModal!));
	});
	document.querySelectorAll<HTMLElement>('.modal-backdrop').forEach((backdrop) => {
		backdrop.addEventListener('click', (e) => {
			if (e.target === backdrop) backdrop.classList.remove('is-open');
		});
	});

	// Location lab live input & presets
	els.labInput.addEventListener('input', renderPriorityLab);
	document.querySelectorAll<HTMLButtonElement>('[data-lab-sample]').forEach((btn) => {
		btn.addEventListener('click', () => {
			els.labInput.value = btn.dataset.labSample!;
			renderPriorityLab();
		});
	});

	// Playful traffic light buttons on outer shell window
	const shell = document.getElementById('shell-window');
	shell?.querySelector(':scope > .os-titlebar .traffic-lights')?.addEventListener('click', (e) => {
		const target = e.target as HTMLElement;
		const dot = target.dataset.dot;
		if (dot === 'red') {
			showToast('NGINX_CONTROL cannot be force-quit — workers keep serving!');
		} else if (dot === 'mid') {
			openModal('modal-cheat');
		} else if (dot === 'green') {
			openModal('modal-arch');
		}
	});

	// Keyboard shortcuts
	window.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') {
			closeAllModals();
			return;
		}
		const tag = (e.target as HTMLElement | null)?.tagName ?? '';
		if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;

		if (['1', '2', '3', '4', '5'].includes(e.key)) {
			const idx = Number(e.key) - 1;
			if (NGINX_MODULES[idx]) selectModule(NGINX_MODULES[idx].id);
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const mod = getModuleById(state.moduleId);
			const idx = mod.scenarios.findIndex((s) => s.id === state.scenarioId);
			const next = e.key === 'ArrowDown' ? (idx + 1) % mod.scenarios.length : (idx - 1 + mod.scenarios.length) % mod.scenarios.length;
			selectScenario(mod.scenarios[next].id);
		} else if (e.key === 'Enter' && tag !== 'BUTTON') {
			runSimulation(true);
		}
	});

	// Initialize visual Config Builder modal
	initConfigBuilder({
		showToast,
		closeModal,
		onApplyToSimulator: (output) => {
			if (state.burstTimer) {
				window.clearInterval(state.burstTimer);
				state.burstTimer = null;
			}
			state.configText = output.code;
			state.selectedLineNumber = null;
			state.selectedDirective = null;
			state.toggleStates.clear();
			state.burstHistory = [];
			state.flashLines.clear();
			const rootMatch = output.code.match(/\broot\s+([^;\s]+);/);
			const rootBase = (rootMatch ? rootMatch[1] : '/var/www/app').replace(/\/+$/, '');
			state.customVirtualFiles = [`${rootBase}/index.html`, `${rootBase}/404.html`, `${rootBase}/assets/main.js`];
			resetRuntimeState(state.runtime);

			els.reqScheme.value = output.suggestedRequest.scheme;
			els.reqMethod.value = output.suggestedRequest.method;
			els.reqHost.value = output.suggestedRequest.host;
			els.reqPath.value = output.suggestedRequest.path;
			els.configTextarea.value = output.code;

			els.toggleStrip.innerHTML = '';
			els.toggleStrip.classList.add('is-hidden');
			setConfigMode('inspect');
			runNginxCheck(true);
			runSimulation(true);
			showToast(`Loaded generated ${output.filename} into simulator!`);
		},
	});

	// Initial boot
	selectScenario(DEFAULT_SCENARIO_ID);
}

init();
