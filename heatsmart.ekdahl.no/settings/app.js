let H, S = { sun: {}, tz: '', tab: 'overview', status: null, config: null, saved: null, disc: null, log: [], strings: {}, lang: 'en', openRoom: null, roomSection: null, openPerson: null, openWhy: {}, armed: null, curves: null, history: {}, wiz: { step: 0, rooms: {}, users: {}, devices: {}, price: null, meter: '', limit: 10 } };
const T = (k, v) => { let s = S.strings[k] || k; if (v) s = s.replace(/\{(\w+)\}/g, (m, n) => (n in v ? v[n] : m)); return s; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = (m, p, b) => new Promise((res, rej) => H.api(m, p, b, (e, r) => (e ? rej(e) : res(r))));
const $ = (s) => document.querySelector(s);
const fmtAgo = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? T('ui.seenNow') : m < 60 ? T('ui.agoMin', { n: m }) : m < 2880 ? T('ui.agoHour', { n: Math.floor(m / 60) }) : T('ui.agoDay', { n: Math.floor(m / 1440) }); };
/** Device name with how long ago it last reported ("5 min ago"), so a dead sensor is easy to spot. */
const devLabel = (d, withZone) => `${d.name}${withZone && d.zone ? ', ' + d.zone : ''} (${d.available === false ? T('ui.unavailable') + ', ' : ''}${d.seen ? fmtAgo(d.seen) : T('ui.seenNever')})`;
const loc = () => (S.lang === 'no' ? 'nb-NO' : S.lang === 'nl' ? 'nl-NL' : 'en-GB');
/** Alphabetical by name in the app's language ("Rom 2" before "Rom 10"); works on items or on [item, index] pairs. */
const byName = (a, b) => (Array.isArray(a) ? a[0] : a).name.localeCompare((Array.isArray(b) ? b[0] : b).name, loc(), { numeric: true, sensitivity: 'base' });
const tzOpt = () => (S.tz ? { timeZone: S.tz } : {});
const fmtDateTime = (ms) => new Date(ms).toLocaleString(loc(), tzOpt());
const localHour = (ms) => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', ...tzOpt() }).format(new Date(ms)));
const todayStr = () => new Intl.DateTimeFormat('en-CA', tzOpt()).format(new Date());
const dayName = (d) => new Date(2024, 0, 7 + Number(d)).toLocaleDateString(loc(), { weekday: 'long' });
/** Time today, or "dd.mm time" for other days (Homey time zone). */
const fmtWhen = (ms) => {
  if (!ms) return '–';
  const day = (d) => new Intl.DateTimeFormat('en-CA', tzOpt()).format(new Date(d));
  const t = new Date(ms).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit', ...tzOpt() });
  if (day(ms) === day(Date.now())) return t;
  const parts = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', ...tzOpt() }).format(new Date(ms));
  return `${parts.replace('/', '.')} ${t}`;
};
const fmtCompact = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); const hh = S.lang === 'no' ? 't' : S.lang === 'nl' ? 'u' : 'h'; return m < 60 ? m + ' min' : m < 2880 ? Math.floor(m / 60) + hh : Math.floor(m / 1440) + 'd' + (Math.floor((m % 1440) / 60) ? ' ' + Math.floor((m % 1440) / 60) + hh : ''); };
const dirty = () => JSON.stringify(S.config) !== JSON.stringify(S.saved);
const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = () => Math.random().toString(36).slice(2, 8);

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200); }
function fail(e) { toast((e && e.message) || String(e)); }

function onHomeyReady(homey) {
  H = homey;
  Promise.all([api('GET', '/strings'), api('GET', '/config'), api('GET', '/status'), api('GET', '/discovery')])
    .then(([strings, config, status, disc]) => {
      S.strings = strings.strings; S.help = strings.help || []; S.lang = strings.lang; S.tz = strings.timezone || ''; S.config = config; S.saved = clone(config); S.status = status; S.disc = disc;
      $('#discard').textContent = T('ui.discard'); $('#save').textContent = T('ui.save');
      for (const [a, k] of [['left', 'ui.zoom.left'], ['right', 'ui.zoom.right'], ['out', 'ui.zoom.out'], ['in', 'ui.zoom.in'], ['auto', 'ui.zoom.auto'], ['reset', 'ui.zoom.reset'], ['close', 'ui.zoom.close']]) { const b = $(`#zoom [data-zoom-act="${a}"]`); b.setAttribute('aria-label', T(k)); b.title = T(k); }
      $('#zoomhint').textContent = T('ui.zoom.hint');
      if (!config.onboarded) S.tab = 'setup';
      api('GET', '/curves').then((c) => { S.curves = c; if (S.tab === 'overview') renderView(); }).catch(() => {});
      render(); H.ready();
      setInterval(refreshStatus, 15000);
    })
    .catch((e) => { fail(e); H.ready(); });
}

/** Shows the tab at once with what is already known, then refreshes in the background (never blocks the page). */
async function loadTab(v) {
  const fresh = {};
  const jobs = [];
  if (v === 'log') jobs.push(api('GET', '/log').then((r) => (fresh.log = r)));
  if (v === 'rooms' || v === 'overview' || v === 'people' || v === 'system' || v === 'energy') jobs.push(api('GET', '/status').then((r) => (fresh.status = r)));
  if (v === 'overview') jobs.push(api('GET', '/curves').then((r) => (fresh.curves = r)));
  if (v === 'rooms' || v === 'people' || v === 'system' || v === 'energy') jobs.push(api('GET', '/discovery').then((r) => (fresh.disc = r)));
  await Promise.allSettled(jobs);
  // after the device list was refreshed the app may have dropped removed devices or activated new thermostats
  if (v === 'rooms') { try { fresh.config = await api('GET', '/config'); } catch (e) { /* keep what we have */ } }
  if (fresh.config) adoptServerDevices(fresh.config);
  if (fresh.log) S.log = fresh.log;
  if (fresh.status) S.status = fresh.status;
  if (fresh.curves) S.curves = fresh.curves;
  if (fresh.disc) S.disc = fresh.disc;
  if (S.tab === v && !dirty() && !isEditing()) renderView();
}

async function refreshStatus() { try { S.status = await api('GET', '/status'); if (S.tab === 'overview') S.curves = await api('GET', '/curves').catch(() => S.curves); if (S.tab === 'overview' && !isEditing()) renderView(); } catch (e) { /* ignore */ } }
function isEditing() { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'SELECT'); }

// ───────── rendering ─────────
function render() {
  const tabs = [...(S.config && !S.config.onboarded || S.tab === 'setup' ? [['setup', 'ui.tab.setup']] : []), ['overview', 'ui.tab.overview'], ['rooms', 'ui.tab.rooms'], ['people', 'ui.tab.people'], ['energy', 'ui.tab.energy'], ['log', 'ui.tab.log'], ['system', 'ui.tab.system'], ['help', 'ui.tab.help']];
  $('#tabs').innerHTML = tabs.map(([id, k]) => `<div class="tab ${S.tab === id ? 'on' : ''}" data-act="tab" data-v="${id}">${esc(T(k))}</div>`).join('');
  renderView(); renderSaveBar();
}
function renderSaveBar() {
  const d = dirty(); $('#savebar').classList.toggle('show', d); $('#savemsg').textContent = d ? T('ui.unsaved') : '';
}
function renderView() {
  CHARTS.clear(); chartSeq = 0; // the graphs register themselves again as the page is drawn
  const v = $('#view');
  if (S.tab === 'setup') v.innerHTML = viewSetup();
  else if (S.tab === 'overview') v.innerHTML = viewOverview();
  else if (S.tab === 'rooms') v.innerHTML = viewRooms();
  else if (S.tab === 'people') v.innerHTML = viewPeople();
  else if (S.tab === 'energy') v.innerHTML = viewEnergy();
  else if (S.tab === 'system') v.innerHTML = viewSystem();
  else if (S.tab === 'help') v.innerHTML = viewHelp();
  else v.innerHTML = viewLog();
  nostyle(v);
  refreshStays();
}

/** "How the temperature is worked out": the plan plus what the weather, price and power limit added, line by line. */
function calcTable(z) {
  if (!z.calcLines || z.calcLines.length < 2) return '';
  const rows = z.calcLines.map((l, i) => { const k = l.lastIndexOf(': '); const last = i === z.calcLines.length - 1; return `<tr class="${last ? 'sum' : ''}"><td>${esc(l.slice(0, k))}</td><td class="r">${esc(l.slice(k + 2))}</td></tr>`; }).join('');
  return `<div class="muted" style="margin-top:6px"><b>${esc(T('ui.calc.title'))}</b></div><table class="calc">${rows}</table>`;
}

/** "Coming home": when the people will be back, so every room that is set back preheats for it. Its own card; the explanation is in the help. */
function arrivalCard(st) {
  const at = st.house.expectedArrival; const active = at && at > st.now;
  const who = active && st.house.expectedArrivalPerson ? (st.house.persons.find((p) => p.id === st.house.expectedArrivalPerson) || {}).name : '';
  let r = `<h2>${esc(T('ui.arrival.title'))}</h2><div class="card"><div class="row">${active ? `<span class="badge ok grow">${esc(fmtWhen(at) + (who ? ' · ' + who : ''))}</span><button data-act="arrivalClear">${esc(T('ui.arrival.clear'))}</button>` : `<span class="muted">${esc(T('ui.arrival.none'))}</span>`}</div>`;
  r += `<div class="row"><input type="datetime-local" id="arrivalInput" value="${esc(S.arrivalDraft || '')}" placeholder="2026-12-20 18:00" aria-label="${esc(T('ui.arrival.title'))}">${st.house.persons.length ? `<select id="arrivalPerson" aria-label="${esc(T('ui.arrival.who'))}"><option value="">${esc(T('ui.arrival.house'))}</option>${st.house.persons.map((p) => `<option value="${esc(p.id)}" ${S.arrivalPerson === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : ''}<button data-act="arrivalSet">${esc(T('ui.arrival.set'))}</button></div></div>`;
  return r + dayCalCard(st);
}

/** A date ("YYYY-MM-DD", the Homey's day) as "onsdag 3. desember", or "I dag". */
const fmtDay = (date, today) => {
  if (today) return T('ui.dayCal.today');
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(loc(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
};

/** "Another day's calendar": the whole house follows e.g. Saturday's Home calendar on one date (a holiday at home on a weekday). */
function dayCalCard(st) {
  const list = st.house.dayCalendars || [];
  const chosen = S.dayCalDay === undefined ? 6 : Number(S.dayCalDay);
  let r = `<h2>${esc(T('ui.dayCal.title'))}</h2><div class="card"><div class="muted">${esc(T('ui.dayCal.help'))}</div>`;
  r += list.length
    ? list.map((e) => `<div class="row"><span class="badge ok grow">${esc(T('ui.dayCal.entry', { when: fmtDay(e.date, e.today), day: dayName(e.day) }))}</span><button data-act="dayCalClear" data-v="${esc(e.date)}">${esc(T('ui.arrival.clear'))}</button></div>`).join('')
    : `<div class="row"><span class="muted">${esc(T('ui.dayCal.none'))}</span></div>`;
  r += `<div class="row"><input type="date" id="dayCalDate" min="${esc(todayStr())}" value="${esc(S.dayCalDraft || '')}" aria-label="${esc(T('ui.arrival.date'))}"><span class="muted">${esc(T('ui.dayCal.calendarOf'))}</span><select id="dayCalDay" aria-label="${esc(T('ui.dayCal.calendarOf'))}">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<option value="${d}" ${d === chosen ? 'selected' : ''}>${esc(dayName(d))}</option>`).join('')}</select><button data-act="dayCalSet">${esc(T('ui.dayCal.set'))}</button></div></div>`;
  return r;
}

function viewOverview() {
  const st = S.status; if (!st) return '';
  const h = st.house;
  const chips = (cur, act, vals, extra = '', eff = null) => vals.map((m) => `<button class="chip ${cur === m ? 'on' : cur === 'auto' && eff === m ? 'eff' : ''}" aria-pressed="${cur === m}" data-act="${act}" data-v="${m}" ${extra}>${esc(T('ui.mode.' + m))}</button>`).join('');
  let html = '';
  // three cards: the mode, who is home, and when they come home
  html += `<h2>${esc(T('ui.card.mode'))}</h2><div class="card"><div class="row">${chips(h.forced ? h.mode : 'auto', 'house', ['auto', 'home', 'away', 'trip', 'holiday'], '', h.mode)}</div><div class="muted">${esc(T('ui.modeLegend'))}</div>
    <div><b>${esc(T('ui.house.mode', { choice: T('ui.mode.' + (h.forced ? h.mode : 'auto')) }))}</b></div><div class="muted">${esc(h.reason)}</div></div>`;
  html += `<h2>${esc(T('ui.card.people'))}</h2><div class="card">` + (h.persons.length ? h.persons.map((p) => {
    const grace = p.state === 'home' && p.present === false && p.leftAt;
    const left = grace ? Math.max(0, Math.ceil(((S.config.presence.awayDelayHours * 3600000) - (st.now - p.leftAt)) / 60000)) : 0;
    const note = grace ? T('ui.person.left', { ago: fmtCompact(st.now - p.leftAt), min: left }) : p.since ? T('ui.ago', { dur: fmtCompact(st.now - p.since) }) : '';
    return `<div class="row person"><b>${esc(p.name)}</b>${p.unresolved ? `<span class="badge warn">⚠ ${esc(T('ui.noSourceShort'))}</span>` : `<span class="badge">${esc(T('ui.mode.' + p.state))}</span><span class="muted" title="${esc(note)}">${esc(note)}</span>`}</div>`;
  }).join('') : `<div class="muted">${esc(T('ui.people.none'))}</div>`) + `</div>`;
  html += arrivalCard(st);
  const o = st.outdoor;
  html += `<div class="muted">${esc(T('ui.outdoor'))}: ${o.temp === null ? '–' : o.temp + '°C'} (${esc(T('ui.outdoor.' + o.source))})${st.forecastMax !== null ? ' · ' + esc(T('ui.forecastMax', { v: st.forecastMax })) : ''}</div>`;
  if (st.solar && st.solar.needed && (st.solar.status === 'down' || st.solar.status === 'noLocation')) {
    html += `<div class="card"><span class="badge warn">⚠</span> <span class="muted">${esc(st.solar.status === 'noLocation' ? T('ui.solar.noLocation') : T('ui.solar.down', { next: st.solar.nextAttemptAt ? fmtWhen(st.solar.nextAttemptAt) : '–', error: st.solar.error || '–' }))}</span></div>`;
  }
  html += capacityCard(st);
  html += savingsCard(st);
  html += curvesCard();
  if ((st.waterHeaters || []).length) {
    html += `<h2>${esc(T('ui.heater.title'))}</h2>` + st.waterHeaters.map((w) => `<div class="card"><div class="row"><b class="grow">${esc(w.name)}</b>${w.on === null ? '' : `<span class="badge ${w.on ? 'ok' : 'warn'}">${esc(T(w.on ? 'ui.heater.on' : 'ui.heater.off'))}</span>`}<span class="muted">${w.kw} kW</span></div>
      <div class="muted">${esc(w.lines[0] || '')}</div>${w.lines.length > 1 ? `<details data-why="heater-${esc(w.id)}" ${S.openWhy['heater-' + w.id] ? 'open' : ''}><summary class="muted">${esc(T('ui.why'))}</summary><ul class="reason">${w.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>` : ''}</div>`).join('');
  }
  html += `<h2>${esc(T('ui.rooms'))}</h2>`;
  if (!st.zones.some((x) => x.enabled)) html += `<div class="card muted">${esc(T('ui.noRooms'))}</div>`;
  for (const z of st.zones.filter((x) => x.enabled).sort(byName)) {
    const tr = trend(z);
    html += `<div class="card" style="border-left:4px solid ${tr.color}"><div class="row"><b class="grow">${esc(z.name)}</b>
      <span>${z.roomTemp === null ? '–' : z.roomTemp.toFixed(1)}°C → <b>${z.target === null ? '–' : z.target + '°C'}</b></span>${tr.html}</div>
      <div class="muted">${esc(z.reasonShort)}</div>${z.warnings.map((r) => `<div><span class="badge warn">⚠</span> <span class="muted">${esc(r)}</span></div>`).join('')}`;
    if (z.enabled) {
      html += `<details data-why="${esc(z.id)}" ${S.openWhy[z.id] ? 'open' : ''}><summary class="muted">${esc(T('ui.why'))}</summary>${calcTable(z)}${z.reasonFull.length ? `<ul class="reason">${z.reasonFull.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}</details>`;
    }
    html += `</div>`;
  }
  return html;
}

const COL = { accent: '#e8590c', blue: '#1971c2', red: '#c92a2a', green: '#2b8a3e', grey: '#868e96', amber: '#f08c00' };
// ───────── graphs: drawn small in the page, and larger with zoom when clicked ─────────
const CHARTS = new Map(); let chartSeq = 0;
/** Wraps a drawn graph so a click opens it large; `spec` is what it takes to draw it again. */
function zoomable(svg, spec) {
  const id = 'c' + (++chartSeq); CHARTS.set(id, spec);
  return `<div class="zoomable" data-zoom="${id}" role="button" tabindex="0" title="${esc(T('ui.zoom.open'))}" aria-label="${esc(T('ui.zoom.open'))}">${svg}<span class="zoombtn" aria-hidden="true">⤢</span></div>`;
}
const niceStep = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v || 1))); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
const dmFmt = () => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', ...tzOpt() });
const hmFmt = () => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...tzOpt() });
/** Ticks on the time axis that fit the range: every 10 minutes when it is close, up to every day when it is a week. */
function timeTicks(x0, x1, maxTicks) {
  const span = x1 - x0; const stepsMin = [10, 15, 30, 60, 120, 180, 360, 720, 1440];
  const step = stepsMin.find((m) => span / (m * 60000) <= maxTicks) || 1440; const out = [];
  const dm = dmFmt(), hm = hmFmt();
  const first = Math.ceil(x0 / 600000) * 600000;
  for (let t = first; t <= x1; t += 600000) {
    const hr = localHour(t); const minute = Number(hm.format(new Date(t)).slice(3, 5));
    if (step < 60 ? (Math.round(t / 60000) % step !== 0) : (minute !== 0 || hr % (step / 60) !== 0)) continue;
    const midnight = hr === 0 && minute === 0;
    out.push({ t, label: step >= 1440 || midnight ? dm.format(new Date(t)).replace('/', '.') : step < 60 ? hm.format(new Date(t)) : String(hr).padStart(2, '0') });
  }
  return out;
}
/** The points of a line that matter for the range a to b, plus one on each side so the line runs on out of it. */
function clipPts(pts, a, b) {
  let i = 0, j = pts.length - 1; while (i < pts.length - 1 && pts[i + 1][0] < a) i++; while (j > 0 && pts[j - 1][0] > b) j--; return pts.slice(i, j + 1);
}
function clipLayers(layers, a, b) {
  return layers.map((l) => (l.type === 'line' ? { ...l, pts: clipPts(l.pts, a, b) } : l.items ? { ...l, items: l.items.filter((it) => it.x1 >= a && it.x0 <= b) } : l));
}
/** opts: { title, unit } are used when the graph is shown large; layers may carry a `name` (and `unit`, and per bar a `real` value). */
function chart(w, h, x0, x1, y0, y1, layers, tickHours = 6, opts = {}) {
  return zoomable(drawChart(w, h, x0, x1, y0, y1, layers, tickHours, null), { kind: 'time', x0, x1, y0, y1, layers, opts });
}
/** "Mon 14:00–15:00: Power 3.45 kW": what a bar says, for the tooltip of the small graph. */
function barTip(l, b) {
  const v = Math.round((b.real !== undefined ? b.real : b.v) * 100) / 100;
  return `${fmtWhen(b.s !== undefined ? b.s : b.x0)}–${hmFmt().format(new Date(b.x1))}: ${l.name ? l.name + ' ' : ''}${v}${l.unit || ''}`;
}
function drawChart(w, h, x0, x1, y0, y1, layers, tickHours, view) {
  const fs = view ? view.fs : 9; const L = 30;
  const px = (x) => ((x - x0) / (x1 - x0 || 1)) * (w - 34) + L; const py = (y) => h - 16 - ((y - y0) / (y1 - y0 || 1)) * (h - 24);
  const num = (n) => Math.round(n * 100) / 100;
  let out = `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;display:block">`;
  if (view) out += `<defs><clipPath id="zclip"><rect x="${L}" y="0" width="${w - 34}" height="${h - 16}"/></clipPath></defs>`;
  if (!view) out += `<text x="2" y="${py(y1) + 4}" font-size="${fs}" fill="currentColor" opacity=".6">${num(y1)}</text><text x="2" y="${py(y0)}" font-size="${fs}" fill="currentColor" opacity=".6">${num(y0)}</text>`;
  else { const ys = niceStep((y1 - y0) / Math.max(3, Math.floor(h / 70))); for (let y = Math.ceil(y0 / ys - 1e-9) * ys; y <= y1 + 1e-9; y += ys) out += `<line x1="${L}" y1="${py(y)}" x2="${w - 4}" y2="${py(y)}" stroke="currentColor" opacity=".1"/><text x="2" y="${py(y) + 4}" font-size="${fs}" fill="currentColor" opacity=".7">${num(y)}</text>`; }
  const ticks = view ? timeTicks(x0, x1, view.maxTicks) : [];
  if (!view) for (let t = Math.ceil(x0 / 3600000) * 3600000; t <= x1; t += 3600000) { const hr = localHour(t); if (hr % tickHours !== 0) continue; ticks.push({ t, label: String(hr).padStart(2, '0') }); }
  for (const k of ticks) out += `<line x1="${px(k.t)}" y1="${py(y0)}" x2="${px(k.t)}" y2="${py(y1)}" stroke="currentColor" opacity=".08"/><text x="${px(k.t)}" y="${h - 3}" font-size="${fs}" text-anchor="middle" fill="currentColor" opacity=".6">${k.label}</text>`;
  if (view) out += '<g clip-path="url(#zclip)">';
  for (const l of layers) {
    if (l.type === 'bars') for (const b of l.items) out += `<rect x="${px(b.x0)}" y="${py(Math.max(b.v, y0))}" width="${Math.max(1, px(b.x1) - px(b.x0) - 1)}" height="${Math.max(0, py(y0) - py(Math.max(b.v, y0)))}" fill="${b.color}" opacity="${b.opacity || 1}">${view ? '' : `<title>${esc(barTip(l, b))}</title>`}</rect>`;
    else if (l.type === 'line') out += `<polyline fill="none" stroke="${l.color}" stroke-width="${(l.width || 1.5) * (view ? 1.3 : 1)}" ${l.dash ? 'stroke-dasharray="4 3"' : ''} points="${l.pts.map(([x, y]) => px(x).toFixed(1) + ',' + py(y).toFixed(1)).join(' ')}"/>`;
    else if (l.type === 'vline') out += `<line x1="${px(l.x)}" y1="${py(y0)}" x2="${px(l.x)}" y2="${py(y1)}" stroke="${l.color}" stroke-width="1.5"/>`;
    else if (l.type === 'hline') out += `<line x1="${px(x0)}" y1="${py(l.y)}" x2="${px(x1)}" y2="${py(l.y)}" stroke="${l.color}" stroke-width="1.5" stroke-dasharray="5 3"/>`;
    else if (l.type === 'band') for (const b of l.items) out += `<rect x="${px(b.x0)}" y="${py(y0) - 9}" width="${Math.max(1, px(b.x1) - px(b.x0))}" height="9" rx="2" fill="${l.color}" opacity=".85"/>`;
  }
  if (view) out += '</g>';
  return out + '</svg>';
}
function xyChart(w, hgt, xmin, xmax, ymin, ymax, series, xStep, unit, opts = {}) {
  return zoomable(drawXy(w, hgt, xmin, xmax, ymin, ymax, series, xStep, unit, null), { kind: 'xy', xmin, xmax, ymin, ymax, series, xStep, unit, opts });
}
function drawXy(w, hgt, xmin, xmax, ymin, ymax, series, xStep, unit, view) {
  const fs = view ? view.fs : 10;
  const px = (x) => 34 + ((x - xmin) / (xmax - xmin || 1)) * (w - 44), py = (y) => hgt - 22 - ((y - ymin) / (ymax - ymin || 1)) * (hgt - 32);
  const xs = view ? niceStep((xmax - xmin) / Math.max(4, Math.floor(w / 90))) : xStep;
  let out = `<svg viewBox="0 0 ${w} ${hgt}" width="100%" style="max-width:${w}px;display:block">`;
  if (view) out += `<defs><clipPath id="zclip"><rect x="34" y="0" width="${w - 44}" height="${hgt - 22}"/></clipPath></defs>`;
  for (let x = Math.ceil(xmin / xs - 1e-9) * xs; x <= xmax + 1e-9; x += xs) out += `<line x1="${px(x)}" y1="${py(ymin)}" x2="${px(x)}" y2="${py(ymax)}" stroke="currentColor" opacity=".08"/><text x="${px(x)}" y="${hgt - 8}" font-size="${fs}" text-anchor="middle" fill="currentColor" opacity=".7">${Math.round(x * 100) / 100}${unit || ''}</text>`;
  const ystep = view ? niceStep((ymax - ymin) / Math.max(3, Math.floor(hgt / 60))) : ymax - ymin > 8 ? 4 : ymax - ymin > 3 ? 1 : 0.5;
  for (let y = Math.ceil(ymin / ystep - 1e-9) * ystep; y <= ymax + 1e-9; y += ystep) out += `<line x1="${px(xmin)}" y1="${py(y)}" x2="${px(xmax)}" y2="${py(y)}" stroke="currentColor" opacity=".08"/><text x="30" y="${py(y) + 3}" font-size="${fs}" text-anchor="end" fill="currentColor" opacity=".7">${Math.round(y * 100) / 100}</text>`;
  if (view) out += '<g clip-path="url(#zclip)">';
  for (const s of series) out += `<polyline fill="none" stroke="${s.color}" stroke-width="${(s.width || 2) * (view ? 1.2 : 1)}" ${s.dash ? 'stroke-dasharray="5 4"' : ''} points="${s.pts.map(([x, y]) => px(x).toFixed(1) + ',' + py(y).toFixed(1)).join(' ')}"/>`;
  if (view) out += '</g>';
  return out + '</svg>';
}

// ───────── the large view: zoom with the wheel or two fingers, move by dragging, values at the pointer ─────────
const Z = { spec: null, a: 0, b: 0, full: [0, 0], w: 0, h: 0, y: [0, 1], auto: true, ptrs: new Map(), start: null };
const zoomLeft = () => (Z.spec.kind === 'xy' ? 34 : 30);
const zoomWidth = () => (Z.spec.kind === 'xy' ? Z.w - 44 : Z.w - 34);
function openZoom(id) {
  const spec = CHARTS.get(id); if (!spec) return;
  Z.spec = spec; Z.full = spec.kind === 'xy' ? [spec.xmin, spec.xmax] : [spec.x0, spec.x1]; Z.a = Z.full[0]; Z.b = Z.full[1];
  Z.auto = !(spec.opts && spec.opts.fixedY); Z.ptrs.clear(); Z.start = null;
  $('#zoomtitle').textContent = (spec.opts && spec.opts.title) || '';
  const named = (spec.kind === 'xy' ? spec.series : spec.layers.filter((l) => l.name)).filter((l) => l.name);
  $('#zoomlegend').innerHTML = named.map((l) => `<span><span style="color:${l.color || COL.grey}">${l.dash ? '┅' : l.type === 'bars' || l.type === 'band' ? '▮' : '━'}</span> ${esc(l.name)}</span>`).join(' · ');
  $('#zoom').hidden = false; document.body.style.overflow = 'hidden';
  zoomRender(); $('#zoom [data-zoom-act="close"]').focus();
}
function closeZoom() { $('#zoom').hidden = true; document.body.style.overflow = ''; Z.spec = null; $('#zoomtip').hidden = true; $('#zoomcross').hidden = true; }
/** The vertical range for what is on screen: the whole range, or fitted to the visible lines when "fit height" is on. */
function zoomYRange(s) {
  if (s.kind === 'xy') {
    if (!Z.auto || (Z.a <= Z.full[0] && Z.b >= Z.full[1])) return [s.ymin, s.ymax];
    let lo = Infinity, hi = -Infinity;
    const at = (pts, x) => { for (let i = 1; i < pts.length; i++) if (pts[i - 1][0] <= x && pts[i][0] >= x) return pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * (x - pts[i - 1][0])) / (pts[i][0] - pts[i - 1][0] || 1); return null; };
    for (const l of s.series) { for (const [x, y] of l.pts) if (x >= Z.a && x <= Z.b) { lo = Math.min(lo, y); hi = Math.max(hi, y); } for (const x of [Z.a, Z.b]) { const y = at(l.pts, x); if (y !== null) { lo = Math.min(lo, y); hi = Math.max(hi, y); } } }
    if (!isFinite(lo) || !isFinite(hi)) return [s.ymin, s.ymax];
    const pad = (hi - lo) * 0.12 || 0.5; return [lo - pad, hi + pad];
  }
  if (!Z.auto) return [s.y0, s.y1];
  let lo = Infinity, hi = -Infinity; let bars = false;
  for (const l of s.layers) {
    if (l.type === 'line') for (const [x, y] of clipPts(l.pts, Z.a, Z.b)) { if (x >= Z.a && x <= Z.b) { lo = Math.min(lo, y); hi = Math.max(hi, y); } }
    else if (l.type === 'hline') { lo = Math.min(lo, l.y); hi = Math.max(hi, l.y); }
    else if (l.type === 'bars') { bars = true; for (const b of l.items) if (b.x1 >= Z.a && b.x0 <= Z.b) hi = Math.max(hi, b.v); }
  }
  if (bars) lo = Math.min(0, lo === Infinity ? 0 : lo); if (!isFinite(lo) || !isFinite(hi)) return [s.y0, s.y1];
  const pad = (hi - lo) * 0.1 || 1; return [bars ? lo : lo - pad, hi + pad];
}
function zoomRender() {
  const s = Z.spec; if (!s) return; const body = $('#zoombody');
  Z.w = Math.max(300, Math.min(1500, body.clientWidth || window.innerWidth - 24)); Z.h = Math.max(220, Math.min(680, body.clientHeight || window.innerHeight - 190));
  Z.y = zoomYRange(s); const view = { fs: 12, maxTicks: Math.max(4, Math.floor(Z.w / 80)) };
  body.innerHTML = s.kind === 'xy'
    ? drawXy(Z.w, Z.h, Z.a, Z.b, Z.y[0], Z.y[1], s.series.map((l) => ({ ...l, pts: clipPts(l.pts, Z.a, Z.b) })), s.xStep, s.unit, view)
    : drawChart(Z.w, Z.h, Z.a, Z.b, Z.y[0], Z.y[1], clipLayers(s.layers, Z.a, Z.b), null, view);
  const full = Z.full[1] - Z.full[0]; $('#zoomrange').textContent = s.kind === 'xy' ? '' : `${fmtWhen(Z.a)} – ${fmtWhen(Z.b)}`;
  $('#zoom [data-zoom-act="reset"]').disabled = Z.b - Z.a >= full - 1e-6;
  const autoBtn = $('#zoom [data-zoom-act="auto"]'); autoBtn.hidden = !!(s.opts && s.opts.fixedY); autoBtn.setAttribute('aria-pressed', String(Z.auto));
}
let zoomFrame = 0;
const zoomSoon = () => { if (!zoomFrame) zoomFrame = requestAnimationFrame(() => { zoomFrame = 0; zoomRender(); }); };
/** Sets the visible range (kept inside the whole range and never smaller than the minimum). */
function zoomTo(a, b) {
  const s = Z.spec; const whole = Z.full[1] - Z.full[0]; const min = s.kind === 'xy' ? whole / 50 : Math.min(whole, 20 * 60000);
  let span = Math.min(whole, Math.max(min, b - a)); a = Math.min(Math.max(Z.full[0], a), Z.full[1] - span); Z.a = a; Z.b = a + span; zoomSoon();
}
/** Zoom by a factor (below 1 = in) around a place in the graph (0 = left edge, 1 = right edge). */
function zoomBy(f, at = 0.5) { const span = Z.b - Z.a; const anchor = Z.a + span * at; const ns = span * f; zoomTo(anchor - ns * at, anchor + ns * (1 - at)); }
function zoomAt(ev) { const svg = $('#zoombody svg'); if (!svg) return 0.5; const r = svg.getBoundingClientRect(); const sc = r.width / Z.w; return Math.min(1, Math.max(0, ((ev.clientX - r.left) / sc - zoomLeft()) / zoomWidth())); }
/** What the lines say at a place in the graph, for the box that follows the pointer. */
function zoomValues(x) {
  const s = Z.spec; const unit = (s.opts && s.opts.unit) || ''; const out = []; out.bar = null;
  const near = (pts) => { let best = null; for (const p of pts) if (best === null || Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p; return best; };
  const round = (v) => Math.round(v * 100) / 100;
  if (s.kind === 'xy') { for (const l of s.series) { if (!l.name || l.pts.length < 2) continue; const p = l.pts.find((q, i) => i > 0 && l.pts[i - 1][0] <= x && q[0] >= x); if (!p) continue; const q = l.pts[l.pts.indexOf(p) - 1]; const v = q[1] + ((p[1] - q[1]) * (x - q[0])) / (p[0] - q[0] || 1); out.push(`${l.name}: ${round(v)}${(s.opts && s.opts.yUnit) || ''}`); } return out; }
  for (const l of s.layers) {
    if (!l.name) continue; const u = l.unit !== undefined ? l.unit : unit;
    if (l.type === 'line') { const p = near(l.pts); if (p && Math.abs(p[0] - x) < (Z.b - Z.a) / 8) out.push(`${l.name}: ${round(p[1])}${u}`); }
    else if (l.type === 'bars') { const b = l.items.find((it) => it.x0 <= x && x < it.x1); if (b) { out.push(`${l.name}: ${round(b.real !== undefined ? b.real : b.v)}${u}`); if (!out.bar) out.bar = b; } }
    else if (l.type === 'band') { if (l.items.some((it) => it.x0 <= x && x <= it.x1)) out.push(l.name); }
  }
  return out;
}
function zoomHover(ev) {
  const s = Z.spec; const svg = $('#zoombody svg'); if (!s || !svg) return;
  const r = svg.getBoundingClientRect(); const wrap = $('#zoomwrap').getBoundingClientRect(); const at = zoomAt(ev); const x = Z.a + (Z.b - Z.a) * at;
  const lines = zoomValues(x); const cross = $('#zoomcross'), tip = $('#zoomtip');
  const sc = r.width / Z.w; const bar = lines.bar;
  // over a bar: the bar is marked and the box says which period it is (the hour), otherwise a line follows the pointer
  const frac = (t) => Math.min(1, Math.max(0, (t - Z.a) / (Z.b - Z.a || 1)));
  const cx = bar ? r.left - wrap.left + (zoomLeft() + frac(bar.x0) * zoomWidth()) * sc : r.left - wrap.left + (zoomLeft() + at * zoomWidth()) * sc;
  cross.style.left = cx + 'px'; cross.style.top = (r.top - wrap.top) + 'px'; cross.style.height = ((Z.h - 16) * sc) + 'px';
  cross.className = bar ? 'band' : ''; cross.style.width = bar ? Math.max(2, (frac(bar.x1) - frac(bar.x0)) * zoomWidth() * sc) + 'px' : '0'; cross.hidden = false;
  const period = (b) => { const hm = hmFmt(); const st = b.s !== undefined ? b.s : b.x0; return `${fmtWhen(st)}–${hm.format(new Date(b.x1))}`; };
  tip.innerHTML = `<b>${esc(s.kind === 'xy' ? String(Math.round(x * 100) / 100) + ((s.opts && s.opts.xUnit) || s.unit || '') : bar ? period(bar) : fmtWhen(x))}</b>` + lines.map((t) => `<div>${esc(t)}</div>`).join(''); tip.hidden = false;
  const tw = tip.offsetWidth; const tx = r.left - wrap.left + (zoomLeft() + at * zoomWidth()) * sc; tip.style.left = Math.max(0, Math.min(wrap.width - tw, tx + 10 > wrap.width - tw ? tx - tw - 10 : tx + 10)) + 'px'; tip.style.top = (ev.clientY - wrap.top + 12) + 'px';
}
function zoomPointer(ev) {
  if (!Z.spec) return;
  if (ev.type === 'pointerdown') { $('#zoombody').setPointerCapture(ev.pointerId); Z.ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); Z.start = { a: Z.a, b: Z.b, x: ev.clientX, d: Z.ptrs.size === 2 ? zoomDist() : 0, moved: false }; return; }
  if (ev.type === 'pointermove') {
    if (!Z.ptrs.has(ev.pointerId)) { if (ev.pointerType === 'mouse') zoomHover(ev); return; }
    Z.ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); const svg = $('#zoombody svg'); if (!svg || !Z.start) return; const sc = svg.getBoundingClientRect().width / Z.w;
    if (Z.ptrs.size === 2 && Z.start.d) { const f = Z.start.d / (zoomDist() || 1); const span = (Z.start.b - Z.start.a) * f; const mid = zoomMid(); const at = zoomAt({ clientX: mid }); const anchor = Z.start.a + (Z.start.b - Z.start.a) * at; zoomTo(anchor - span * at, anchor + span * (1 - at)); return; }
    const dx = ev.clientX - Z.start.x; if (Math.abs(dx) > 3) Z.start.moved = true; if (!Z.start.moved) return;
    const shift = (dx / sc / zoomWidth()) * (Z.start.b - Z.start.a); zoomTo(Z.start.a - shift, Z.start.b - shift); $('#zoomtip').hidden = true; $('#zoomcross').hidden = true; return;
  }
  const wasMoved = !!(Z.start && Z.start.moved); const wasMulti = Z.ptrs.size > 1;
  Z.ptrs.delete(ev.pointerId); Z.start = Z.ptrs.size ? { a: Z.a, b: Z.b, x: [...Z.ptrs.values()][0].x, d: 0, moved: true } : null;
  if (ev.pointerType !== 'mouse') { if (ev.type === 'pointerup' && !wasMoved && !wasMulti) zoomHover(ev); else { $('#zoomtip').hidden = true; $('#zoomcross').hidden = true; } }
}
const zoomDist = () => { const p = [...Z.ptrs.values()]; return p.length === 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0; };
const zoomMid = () => { const p = [...Z.ptrs.values()]; return p.length === 2 ? (p[0].x + p[1].x) / 2 : 0; };
(() => {
  const body = $('#zoombody'); if (!body) return;
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) body.addEventListener(t, zoomPointer);
  body.addEventListener('pointerleave', () => { $('#zoomtip').hidden = true; $('#zoomcross').hidden = true; });
  body.addEventListener('wheel', (ev) => { ev.preventDefault(); zoomBy(Math.exp(ev.deltaY * 0.0018), zoomAt(ev)); }, { passive: false });
  body.addEventListener('dblclick', (ev) => zoomBy(0.5, zoomAt(ev)));
  $('#zoom').addEventListener('click', (ev) => {
    const act = ev.target.closest && ev.target.closest('[data-zoom-act]'); if (!act) return; const a = act.dataset.zoomAct;
    if (a === 'close') closeZoom(); else if (a === 'in') zoomBy(0.5); else if (a === 'out') zoomBy(2); else if (a === 'left') zoomTo(Z.a - (Z.b - Z.a) / 2, Z.b - (Z.b - Z.a) / 2); else if (a === 'right') zoomTo(Z.a + (Z.b - Z.a) / 2, Z.b + (Z.b - Z.a) / 2);
    else if (a === 'reset') { Z.a = Z.full[0]; Z.b = Z.full[1]; zoomSoon(); } else if (a === 'auto') { Z.auto = !Z.auto; zoomSoon(); }
  });
  document.addEventListener('keydown', (ev) => {
    if (Z.spec) { const k = ev.key; if (k === 'Escape') closeZoom(); else if (k === '+' || k === '=') zoomBy(0.5); else if (k === '-') zoomBy(2); else if (k === 'ArrowLeft') zoomTo(Z.a - (Z.b - Z.a) / 4, Z.b - (Z.b - Z.a) / 4); else if (k === 'ArrowRight') zoomTo(Z.a + (Z.b - Z.a) / 4, Z.b + (Z.b - Z.a) / 4); else return; ev.preventDefault(); return; }
    const z = ev.target && ev.target.closest && ev.target.closest('.zoomable'); if (z && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openZoom(z.dataset.zoom); }
  });
  window.addEventListener('resize', () => { if (Z.spec) zoomSoon(); });
})();
function curvesCard() {
  const c = S.curves; if (!c) return '';
  let h = '';
  if (c.price.length) {
    const col = { cheap: COL.green, normal: COL.grey, expensive: COL.red };
    const x0 = c.now - 3 * 3600000, x1 = Math.max(...c.price.map((p) => p.end)); const ymax = Math.max(...c.price.map((p) => p.nokPerKwh)) * 1.1;
    h += `<h2>${esc(T('ui.chart.price'))}</h2><div class="card">${chart(560, 130, x0, x1, 0, ymax, [{ type: 'bars', name: T('ui.chart.price'), unit: ' kr/kWh', color: COL.accent, items: c.price.map((p) => ({ x0: Math.max(p.start, x0), x1: p.end, s: p.start, v: p.nokPerKwh, color: col[p.level || 'normal'] })) }, { type: 'vline', x: c.now, color: COL.accent }], 6, { title: T('ui.chart.price') })}</div>`;
  }
  if (c.power.length) {
    const x0 = c.now - 48 * 3600000, x1 = c.now + 3600000; const ymax = Math.max(c.limitKw, ...c.power.map((p) => p.kw), 1) * 1.15;
    h += `<h2>${esc(T('ui.chart.power'))}</h2><div class="card">${chart(560, 130, x0, x1, 0, ymax, [{ type: 'bars', name: T('ui.chart.power'), unit: ' kW', color: COL.accent, items: c.power.map((p) => ({ x0: p.hourStart, x1: p.hourStart + 3600000, v: p.kw, color: p.kw > c.limitKw && c.limitKw > 0 ? COL.red : COL.accent, opacity: p.partial ? 0.5 : 1 })) }, ...(c.limitKw > 0 ? [{ type: 'hline', y: c.limitKw, color: COL.red, name: T('ui.cap.limit'), unit: ' kW' }] : [])], 6, { title: T('ui.chart.power') })}</div>`;
  }
  return h;
}
/**
 * A curve against outdoor temperature (x), with today's outdoor temperature marked: the setpoint offset of the weather curve,
 * or (with `cop: true`) the heat pump's efficiency.
 */
function curveChart(curve, outdoor, opt = {}) {
  const key = opt.cop ? 'cop' : 'offset';
  const pts = [...curve].sort((a, b) => a.t - b.t);
  if (!pts.length) return '';
  const interp = (t) => {
    if (t <= pts[0].t) return pts[0][key];
    if (t >= pts[pts.length - 1].t) return pts[pts.length - 1][key];
    for (let i = 1; i < pts.length; i++) if (t <= pts[i].t) { const a = pts[i - 1], b = pts[i]; return a[key] + ((t - a.t) / (b.t - a.t || 1)) * (b[key] - a[key]); }
    return 0;
  };
  const w = 560, h = 190;
  const xmin = Math.min(-20, Math.floor(pts[0].t / 5) * 5 - 5), xmax = Math.max(20, Math.ceil(pts[pts.length - 1].t / 5) * 5 + 5);
  const ymin = opt.cop ? 0 : Math.min(-2, ...pts.map((p) => p.offset)) - 0.5, ymax = opt.cop ? Math.max(5, ...pts.map((p) => p.cop)) + 0.5 : Math.max(1, ...pts.map((p) => p.offset)) + 0.5;
  const px = (x) => 34 + ((x - xmin) / (xmax - xmin)) * (w - 44), py = (y) => h - 22 - ((y - ymin) / (ymax - ymin)) * (h - 32);
  let out = `<svg viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;display:block">`;
  for (let x = Math.ceil(xmin / 10) * 10; x <= xmax; x += 10) out += `<line x1="${px(x)}" y1="${py(ymin)}" x2="${px(x)}" y2="${py(ymax)}" stroke="currentColor" opacity="${x === 0 ? 0.25 : 0.08}"/><text x="${px(x)}" y="${h - 8}" font-size="10" text-anchor="middle" fill="currentColor" opacity=".7">${x}°</text>`;
  for (let y = Math.ceil(ymin); y <= ymax; y += 1) out += `<line x1="${px(xmin)}" y1="${py(y)}" x2="${px(xmax)}" y2="${py(y)}" stroke="currentColor" opacity="${y === 0 ? 0.35 : 0.08}"/><text x="30" y="${py(y) + 3}" font-size="10" text-anchor="end" fill="currentColor" opacity=".7">${y > 0 && !opt.cop ? '+' : ''}${y}</text>`;
  const line = [[xmin, pts[0][key]], ...pts.map((p) => [p.t, p[key]]), [xmax, pts[pts.length - 1][key]]];
  out += `<polyline fill="none" stroke="${COL.accent}" stroke-width="2" points="${line.map(([x, y]) => px(x).toFixed(1) + ',' + py(y).toFixed(1)).join(' ')}"/>`;
  for (const p of pts) out += `<circle cx="${px(p.t)}" cy="${py(p[key])}" r="4" fill="${COL.accent}"/>`;
  let legend = '';
  if (outdoor !== null && outdoor !== undefined) {
    const o = interp(outdoor);
    out += `<line x1="${px(outdoor)}" y1="${py(ymin)}" x2="${px(outdoor)}" y2="${py(ymax)}" stroke="${COL.blue}" stroke-width="1.5" stroke-dasharray="4 3"/><circle cx="${px(outdoor)}" cy="${py(o)}" r="5" fill="${COL.blue}"/>`;
    const temp = Math.round(outdoor * 10) / 10;
    const text = opt.cop ? T('ui.chart.copNow', { temp, cop: (Math.round(Math.max(1, o) * 10) / 10).toFixed(1) }) : T('ui.chart.curveNow', { temp, offset: (o > 0 ? '+' : '') + Math.round(o * 10) / 10 });
    legend = `<div class="muted"><span style="color:${COL.blue}">●</span> ${esc(text)}</div>`;
  }
  return out + '</svg>' + legend + ``;
}

/** Blue (cold) to red (warm), relative to the room's own lowest and highest Home temperature. */
function tempColor(v, lo, hi) {
  if (!(hi > lo)) return 'transparent';
  const f = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  const hue = f < 0.5 ? 215 - f * 2 * 170 : 45 - (f - 0.5) * 2 * 40; // blue -> amber -> red
  return `hsla(${Math.round(hue)}, 80%, 55%, 0.45)`;
}
const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0]; // Monday first, 0 = Sunday
/** The kinds of heating, in the order of lib/heatingTypes.ts. */
const HEATING_TYPES = ['panel', 'electric', 'electricLight', 'airToAir', 'hydronic', 'hydronicLight', 'radiator', 'fireplace', 'other'];
/** heating that draws its power in the room (see lib/director/roomPower.ts): only there does a meter of the room's heating say anything */
const ROOM_POWER_TYPES = ['panel', 'electric', 'electricLight', 'airToAir', 'other'];
const DEFAULT_HEATING_TYPE = 'panel';
/** What heats the water, and the COP curve each starts with (lib/heatingTypes.ts). */
const PLANT_TYPES = ['airToWater', 'ground', 'electricBoiler'];
const AIR_TO_AIR_COP_CURVE = [{ t: -25, cop: 1.4 }, { t: -20, cop: 1.7 }, { t: -15, cop: 2 }, { t: -7, cop: 2.6 }, { t: 0, cop: 3.3 }, { t: 7, cop: 4.2 }, { t: 10, cop: 4.5 }];
const DEFAULT_COP_CURVES = {
  airToWater: [{ t: -25, cop: 1.5 }, { t: -20, cop: 1.75 }, { t: -15, cop: 2 }, { t: -7, cop: 2.6 }, { t: 2, cop: 3.6 }, { t: 7, cop: 4.3 }, { t: 10, cop: 4.6 }],
  ground: [{ t: -20, cop: 3.6 }, { t: 0, cop: 3.9 }, { t: 10, cop: 4.1 }],
  electricBoiler: [{ t: 0, cop: 1 }],
};

const dayShort = (d) => new Date(2024, 0, 7 + Number(d)).toLocaleDateString(loc(), { weekday: 'short' });
function homeRange(z) { const all = z.setpoints.calendars.flatMap((c) => c.temps); return [Math.min(...all), Math.max(...all)]; }
/** What a calendar is called: its days ("Mon–Fri", "Sat–Sun", "Mon, Wed"). */
function daysLabel(days) {
  const list = WEEK_DAYS.filter((d) => days.includes(d)); if (!list.length) return T('ui.cal.noDays');
  const runs = []; // runs of days next to each other in the week
  list.forEach((d) => { const last = runs[runs.length - 1]; if (last && WEEK_DAYS.indexOf(d) === WEEK_DAYS.indexOf(last[last.length - 1]) + 1) last.push(d); else runs.push([d]); });
  return runs.map((r) => (r.length > 1 ? `${dayShort(r[0])}–${dayShort(r[r.length - 1])}` : dayShort(r[0]))).join(', ');
}
/** One Home calendar: the days it applies to (tick boxes), and the temperature of each hour (coloured, two rows of 12). */
function tempGrid(z, i, k) {
  const c = z.setpoints.calendars[k]; const [lo, hi] = homeRange(z); const many = z.setpoints.calendars.length > 1; const bind = `zones.${i}.setpoints.calendars.${k}`;
  let out = `<div class="calhead"><b>${esc(T('ui.cal.home', { name: daysLabel(c.days) }))}</b>${many ? `<button class="icon" data-act="rmcal" data-room="${i}" data-cal="${k}" title="${esc(T('ui.cal.remove'))}" aria-label="${esc(T('ui.cal.remove'))}">${TRASH}</button>` : ''}</div>`;
  out += `<div class="days">${WEEK_DAYS.map((d) => `<label><input type="checkbox" data-act="calday" data-room="${i}" data-cal="${k}" data-day="${d}" ${c.days.includes(d) ? 'checked' : ''}>${esc(dayShort(d))}</label>`).join('')}</div>`;
  if (!c.days.length) out += `<div class="muted">${esc(T('ui.cal.unused'))}</div>`;
  out += fr(`<span class="muted">${esc(T('ui.setAll'))}</span>`, `<input type="number" step="0.5" data-act="fillrow" data-room="${i}" data-cal="${k}">`);
  out += `<div class="grid24">${Array.from({ length: 24 }, (_, hr) => `<div class="hcell"><span>${String(hr).padStart(2, '0')}</span><input type="number" step="0.5" class="tcell" data-room="${i}" data-bind="${bind}.temps.${hr}" data-type="number" value="${c.temps[hr]}" style="background:${tempColor(c.temps[hr], lo, hi)}"></div>`).join('')}</div>`;
  return `<div class="cal">${out}</div>`;
}
/** Days that are in no calendar of the room: they use the first calendar. */
function unassignedDays(z) {
  const cals = z.setpoints.calendars; const free = WEEK_DAYS.filter((d) => !cals.some((c) => c.days.includes(d)));
  return free.length ? `<div class="muted">${esc(T('ui.cal.unassigned', { days: daysLabel(free) }))}</div>` : '';
}
/** Recolours every hour cell of a room after one value changed (the scale is the room's own range). */
function recolor(roomIndex) {
  const z = S.config.zones[roomIndex]; if (!z) return; const [lo, hi] = homeRange(z);
  document.querySelectorAll(`input.tcell[data-room="${roomIndex}"]`).forEach((el) => { el.style.background = tempColor(Number(el.value), lo, hi); });
}

/** Is the room calling for heat? The thermostat's own signal when it gives one, otherwise: the room is clearly below the target. */
function isHeating(r) { return r.heating === true || (r.heating === null && r.target - r.temp >= 0.3); }

/** Hours the room model needs to go from t0 to wanted at outdoor temperature tout (null = cannot get there). */
function hoursToReachJs(m, t0, wanted, tout) {
  if (wanted <= t0) return 0;
  const a = m.H - m.k * (t0 - tout), b = m.H - m.k * (wanted - tout);
  if (b <= 0.02 || a <= b) return null;
  return Math.log(a / b) / m.k;
}
/** Replays the room model on the logged outdoor temperatures and heating, re-anchored to the real temperature every 3 hours. */
function modelReplay(rows, m) {
  const pts = []; let err = 0, n = 0; let T = null; let anchor = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (T === null || r.t - anchor >= 3 * 3600000) { T = r.temp; anchor = r.t; }
    pts.push([r.t, T]);
    if (anchor !== r.t) { err += Math.abs(T - r.temp); n++; }
    const next = rows[i + 1]; if (!next) break;
    const dt = Math.min(15, (next.t - r.t) / 60000) / 60;
    const u = isHeating(r) ? 1 : 0;
    const out = r.outdoor === null ? 5 : r.outdoor;
    T += (m.H * u - m.k * (T - out)) * dt;
  }
  return { pts, mae: n ? err / n : null, n };
}
/** Simple x/y line chart: series = [{pts: [[x, y]], color, dash, label}]. */
/** What the room learned: how well the model follows the real room, and how long warming up takes at different outdoor temperatures. */
/** What the room has learned about the sun: the model with and without the sun against the measured temperature, and the extra warming by strength of sunlight. */
function sunSection(z) {
  // a room without a direction leaves the sun out altogether, so it has nothing to show about it
  if (!z.facing || z.facing === 'none') return '';
  const r = S.sun[z.id];
  let out = `<h3>${esc(T('ui.sun.title'))}</h3>`;
  if (!r) return out + `<div class="muted">${esc(T('ui.chart.noData'))}</div>`;
  if (r.learned && r.S > 0) out += `<div class="muted">${esc(T('ui.sun.learned', { s: r.S.toFixed(1) }))}</div>`;
  else out += `<div class="muted">${esc(T('ui.sun.notLearned', { hours: Math.round((r.sunSegments || 0) / 2) }))}</div>`;
  if (!r.hasSun || r.measured.length < 12) return out + `<div class="muted">${esc(T('ui.sun.noData'))}</div>`;
  const x0 = r.measured[0][0], x1 = r.measured[r.measured.length - 1][0];
  const all = [...r.measured, ...r.withSun, ...r.withoutSun].map((p) => p[1]);
  const y0 = Math.floor(Math.min(...all)) - 1, y1 = Math.ceil(Math.max(...all)) + 1;
  // the sunlight by the hour, drawn as bars along the bottom (scaled to a third of the height)
  const byHour = new Map(); for (const [t, kw] of r.sun) { const h = Math.floor(t / 3600000); const b = byHour.get(h) || { s: 0, n: 0 }; b.s += kw; b.n++; byHour.set(h, b); }
  const maxKw = Math.max(0.1, ...[...byHour.values()].map((b) => b.s / b.n));
  const bars = [...byHour.entries()].map(([h, b]) => ({ x0: h * 3600000, x1: (h + 1) * 3600000, v: y0 + ((b.s / b.n) / maxKw) * (y1 - y0) * 0.33, real: b.s / b.n, color: COL.amber, opacity: 0.55 }));
  out += `<div class="muted"><b>${esc(T('ui.sun.fitTitle'))}</b></div>` + chart(560, 170, x0, x1, y0, y1, [{ type: 'bars', items: bars, name: T('ui.sun.lightShort'), unit: ' kW/m²', color: COL.amber }, { type: 'line', pts: r.withoutSun, color: COL.grey, width: 1.5, dash: true, name: T('ui.sun.withoutSun') }, { type: 'line', pts: r.withSun, color: '#7048e8', width: 1.8, dash: true, name: T('ui.sun.withSun') }, { type: 'line', pts: r.measured, color: COL.accent, width: 2, name: T('ui.model.measured') }], 12, { title: T('ui.sun.fitTitle'), unit: ' °C', fixedY: true })
    + `<div class="muted"><span style="color:${COL.accent}">━</span> ${esc(T('ui.model.measured'))} · <span style="color:#7048e8">┅</span> ${esc(T('ui.sun.withSun'))} · <span style="color:${COL.grey}">┅</span> ${esc(T('ui.sun.withoutSun'))} · <span style="color:${COL.amber}">▮</span> ${esc(T('ui.sun.light', { max: maxKw.toFixed(2) }))}</div>`;
  if (r.maeWithSun !== null && r.maeWithoutSun !== null) out += `<div class="muted">${esc(T('ui.sun.mae', { withSun: r.maeWithSun.toFixed(2), withoutSun: r.maeWithoutSun.toFixed(2) }))}</div>`;
  if (r.bins.length >= 2) {
    const top = Math.max(0.5, ...r.bins.map((b) => Math.max(b.observed, b.predicted))); const bottom = Math.min(0, ...r.bins.map((b) => b.observed));
    const xmax = Math.max(0.4, Math.ceil(Math.max(...r.bins.map((b) => b.sunKw)) * 5) / 5);
    out += `<div class="muted" style="margin-top:8px"><b>${esc(T('ui.sun.binsTitle'))}</b></div>` + xyChart(560, 150, 0, xmax, Math.floor(bottom * 2) / 2, Math.ceil(top * 2) / 2, [{ color: COL.accent, name: T('ui.sun.binsMeasured'), pts: r.bins.map((b) => [b.sunKw, b.observed]) }, { color: '#7048e8', dash: true, name: T('ui.sun.binsLearned'), pts: [[0, 0], [xmax, r.S * xmax]] }], 0.2, '', { title: T('ui.sun.binsTitle'), xUnit: ' kW/m²', yUnit: ' °C/h' })
      + `<div class="muted"><span style="color:${COL.accent}">━</span> ${esc(T('ui.sun.binsMeasured'))} · <span style="color:#7048e8">┅</span> ${esc(T('ui.sun.binsLearned'))} · ${esc(T('ui.sun.binsAxis'))}</div>`;
  } else out += `<div class="muted">${esc(T('ui.sun.binsNone'))}</div>`;
  return out;
}
/** The preheat factor is shown only outside this band (it still works inside it). */
const PREHEAT_SHOW_ABOVE = 1.25;
const PREHEAT_SHOW_BELOW = 0.8;
function modelSection(z, snap) {
  const l = snap && snap.learned; if (!l) return '';
  const src = l.usable ? T('ui.src.learned') : T('ui.src.preset');
  let out = `<h3>${esc(T('ui.model.title'))}</h3>`;
  if (!l.usable) out += `<div class="muted">${esc(l.checkFailed ? T('ui.model.checkFailed') : T('ui.model.collecting', { days: Math.min(l.spanDays, l.needDays).toFixed(0), need: l.needDays }))}</div>`;
  out += `<div class="row"><span class="badge ${l.usable ? 'ok' : ''}">${esc(src)}</span><span class="muted">${esc(T('ui.learned', { up: l.heatUpHours, coast: l.coastHours, upSrc: T('ui.src.' + l.source.heatUp), coastSrc: T('ui.src.' + l.source.coast) }))}</span></div>`;
  if (l.capped) out += `<div class="row"><span class="badge warn">!</span><span class="muted">${esc(T('ui.model.capped', { said: l.capped.saidHours === null ? T('ui.model.cappedNever') : T('ui.model.cappedHours', { h: l.capped.saidHours }), cap: l.capped.capHours, type: T('ui.type.' + z.heatingType) }))}</span></div>`;
  if (l.power) out += `<div class="muted">${esc(T('ui.model.power', { src: T('ui.model.power.' + l.power.source), now: l.power.nowW === null ? '–' : l.power.nowW, full: l.power.fullW === null ? T('ui.model.power.learning') : l.power.fullW + ' W' }))}</div>`;
  if (l.S > 0) out += `<div class="muted">${esc(T('ui.model.sun', { s: l.S.toFixed(1), n: l.sunSegments }))}</div>`;
  out += `<div class="muted">${esc(T('ui.model.params', { k: l.k.toFixed(3), H: l.H.toFixed(2), a: l.heatSegments, b: l.idleSegments }))}</div>`;
  // the preheat correction is only worth a line when it is clear: near 1 it only says that the model is right
  if (l.preheatRuns > 0 && (l.preheatFactor >= PREHEAT_SHOW_ABOVE || l.preheatFactor <= PREHEAT_SHOW_BELOW)) {
    const pct = Math.round(Math.abs(l.preheatFactor - 1) * 100);
    out += `<div class="muted">${esc(T(l.preheatFactor > 1 ? 'ui.model.preheatSlow' : 'ui.model.preheatFast', { pct, n: l.preheatRuns }))}</div>`;
  }
  const rows = S.history[z.id];
  if (rows && rows.length > 6) {
    const rep = modelReplay(rows, { k: l.k, H: l.H });
    const x0 = rows[0].t, x1 = rows[rows.length - 1].t; const all = [...rows.map((r) => r.temp), ...rows.map((r) => r.target), ...rep.pts.map((p) => p[1])];
    const y0 = Math.floor(Math.min(...all)) - 1, y1 = Math.ceil(Math.max(...all)) + 1;
    const heat = []; let st = null;
    rows.forEach((r, i) => { const on = isHeating(r); if (on && st === null) st = r.t; if ((!on || i === rows.length - 1) && st !== null) { heat.push({ x0: st, x1: r.t }); st = null; } });
    out += `<div class="muted"><b>${esc(T('ui.model.fitTitle'))}</b></div>` + chart(560, 160, x0, x1, y0, y1, [{ type: 'band', items: heat, color: COL.amber, name: T('ui.chart.heating') }, { type: 'line', pts: rows.filter((r) => r.outdoor !== null).map((r) => [r.t, r.outdoor]), color: COL.grey, width: 1, name: T('ui.chart.outdoor') }, { type: 'line', pts: rows.map((r) => [r.t, r.target]), color: COL.blue, dash: true, width: 1.2, name: T('ui.chart.target') }, { type: 'line', pts: rep.pts, color: '#7048e8', width: 2, dash: true, name: T('ui.model.predicted') }, { type: 'line', pts: rows.map((r) => [r.t, r.temp]), color: COL.accent, width: 2, name: T('ui.model.measured') }], 6, { title: T('ui.model.fitTitle'), unit: ' °C' })
      + `<div class="muted"><span style="color:${COL.accent}">━</span> ${esc(T('ui.model.measured'))} · <span style="color:#7048e8">┅</span> ${esc(T('ui.model.predicted'))} · <span style="color:${COL.blue}">┅</span> ${esc(T('ui.chart.target'))} · <span style="color:${COL.grey}">━</span> ${esc(T('ui.chart.outdoor'))} · <span style="color:${COL.amber}">▬</span> ${esc(T('ui.chart.heating'))}</div>`
      + `<div class="muted">${esc(rep.mae === null ? T('ui.model.noFit') : T('ui.model.fit', { mae: rep.mae.toFixed(2) }))}</div>`;
  } else out += `<div class="muted">${esc(T('ui.chart.noData'))}</div>`;
  out += sunSection(z);
  // time needed to warm the room by 1, 2, 3 and 5 degrees to 21 °C, by outdoor temperature
  const cur = { k: l.k, H: l.H }; const pre = { k: l.presetK, H: l.presetH }; const gaps = [[1, '#2b8a3e'], [2, '#f08c00'], [3, '#e8590c'], [5, '#c92a2a']];
  const hrs = (m, gap, tout) => { const v = hoursToReachJs(m, 21 - gap, 21, tout); return v === null ? 12 : Math.min(12, v); };
  const series = gaps.map(([g, c]) => ({ color: c, name: `+${g}°`, pts: Array.from({ length: 36 }, (_, i) => [-20 + i, hrs(cur, g, -20 + i)]) }));
  series.push({ color: COL.grey, dash: true, width: 1.5, name: T('ui.model.presetLine'), pts: Array.from({ length: 36 }, (_, i) => [-20 + i, hrs(pre, 3, -20 + i)]) });
  out += `<div class="muted" style="margin-top:8px"><b>${esc(T('ui.model.heatTitle'))}</b></div>` + xyChart(560, 170, -20, 15, 0, 12, series, 5, '°', { title: T('ui.model.heatTitle'), xUnit: '°', yUnit: ' h' })
    + `<div class="muted">${gaps.map(([g, c]) => `<span style="color:${c}">━</span> +${g}°`).join(' · ')} · <span style="color:${COL.grey}">┅</span> ${esc(T('ui.model.presetLine'))}</div>`;
  return out;
}

function roomChart(zoneId) {
  const rows = S.history[zoneId]; if (!rows || rows.length < 3) return `<div class="muted">${esc(T('ui.chart.noData'))}</div>`;
  const x0 = rows[0].t, x1 = rows[rows.length - 1].t; const all = rows.flatMap((r) => [r.temp, r.target, ...(r.outdoor === null ? [] : [r.outdoor])]);
  const y0 = Math.floor(Math.min(...all)) - 1, y1 = Math.ceil(Math.max(...all)) + 1;
  const heat = []; let st = null;
  rows.forEach((r, i) => { const on = isHeating(r); if (on && st === null) st = r.t; if ((!on || i === rows.length - 1) && st !== null) { heat.push({ x0: st, x1: r.t }); st = null; } });
  return chart(560, 150, x0, x1, y0, y1, [{ type: 'band', items: heat, color: COL.amber, name: T('ui.chart.heating') }, { type: 'line', pts: rows.filter((r) => r.outdoor !== null).map((r) => [r.t, r.outdoor]), color: COL.grey, width: 1, name: T('ui.chart.outdoor') }, { type: 'line', pts: rows.map((r) => [r.t, r.target]), color: COL.blue, dash: true, name: T('ui.chart.target') }, { type: 'line', pts: rows.map((r) => [r.t, r.temp]), color: COL.accent, width: 2, name: T('ui.chart.temp') }], 4, { title: T('ui.chart.room'), unit: ' °C' })
    + `<div class="muted"><span style="color:${COL.accent}">━</span> ${esc(T('ui.chart.temp'))} · <span style="color:${COL.blue}">┅</span> ${esc(T('ui.chart.target'))} · <span style="color:${COL.grey}">━</span> ${esc(T('ui.chart.outdoor'))} · <span style="color:${COL.amber}">▬</span> ${esc(T('ui.chart.heating'))}</div>`;
}

const fmtNok = (n) => Math.round(n).toLocaleString(loc());
function capacityCard(st) {
  const c = st.capacity; if (!c || !c.enabled) return '';
  let h = `<h2>${esc(T('ui.capacity'))}</h2><div class="card">`;
  if (!c.hasMeter) return h + `<div class="muted">${esc(T('ui.cap.noMeter'))}</div></div>`;
  if (c.meterStale) h += `<div class="row"><span class="badge warn">${esc(T('ui.cap.meterStale'))}</span></div>`;
  if (c.limitKw <= 0) h += `<div class="muted">${esc(T('ui.cap.off'))}</div>`;
  const max = Math.max(c.limitKw, c.projectedKw || 0, c.currentKw || 0, 1) * 1.1;
  const pct = (v) => Math.min(100, Math.max(0, ((v || 0) / max) * 100));
  h += `<div style="position:relative;height:16px;background:var(--line);border-radius:8px;overflow:hidden;margin:8px 0">
    <div style="position:absolute;left:0;top:0;bottom:0;width:${pct(c.currentKw)}%;background:var(--accent)"></div>
    <div style="position:absolute;top:0;bottom:0;left:${pct(c.projectedKw)}%;width:3px;background:#1971c2"></div>
    ${c.limitKw > 0 ? `<div style="position:absolute;top:0;bottom:0;left:${pct(c.limitKw)}%;width:3px;background:#c92a2a"></div>` : ''}</div>`;
  h += `<div class="row"><span>${esc(T('ui.cap.current'))}: <b>${c.currentKw === null ? '–' : c.currentKw + ' kW'}</b></span><span>${esc(T('ui.cap.projected'))}: <b>${c.projectedKw === null ? '–' : c.projectedKw + ' kW'}</b></span><span>${esc(T('ui.cap.limit'))}: <b>${c.limitKw > 0 ? c.limitKw + ' kW' : '–'}</b></span></div>`;
  h += `<div class="row"><span>${esc(T('ui.cap.peak'))}: <b>${c.monthPeakWithCurrentKw} kW</b></span>${c.tier ? `<span class="badge">${esc(c.tier.label)} · ${fmtNok(c.tier.priceNok)} kr</span>` : ''}</div>`;
  if (c.nextTier) h += `<div class="muted">${esc(T('ui.cap.next', { margin: c.nextTier.marginKw, label: c.nextTier.label, extra: fmtNok(c.nextTier.extraNok) }))}</div>`;
  if (c.topDays.length) h += `<div class="muted">${esc(T('ui.cap.top'))}: ${c.topDays.map((d) => d.day.slice(8) + '.: ' + d.kw + ' kW').join(' · ')}</div>`;
  if (c.shedRooms.length) h += `<div class="row"><span class="badge warn">${esc(T('ui.cap.shedding', { n: c.shedRooms.length }))}</span><span class="muted">${[...c.shedRooms].sort(byName).map((r) => esc(r.name)).join(', ')}</span></div>`;
  if (c.insufficient) h += `<div class="row"><span class="badge warn">${esc(T('ui.cap.insufficient', { kw: c.sheddableKw }))}</span></div>`;
  else if (c.sheddableKw > 0) h += `<div class="muted">${esc(T('ui.cap.sheddable', { kw: c.sheddableKw }))}</div>`;
  return h + '</div>';
}
function savingsCard(st) {
  const s = st.savings; if (!s) return '';
  const row = (k, b) => `<div class="row"><span class="grow">${esc(T(k))}</span><b>${b.kwh} kWh</b><span class="muted">${fmtNok(b.nok)} kr</span></div>`;
  let h = `<h2>${esc(T('ui.savings'))}</h2><div class="card">${row('ui.savings.today', s.today)}${row('ui.savings.last7', s.last7)}${row('ui.savings.month', s.month)}${row('ui.savings.total', s.total)}`;
  const p = st.price;
  if (p) h += `<div class="muted">${esc(T('ui.price.now'))}: ${p.nokPerKwh === null ? '–' : p.nokPerKwh.toFixed(2) + ' kr/kWh'}${p.level ? ' · ' + esc(T('ui.level.' + p.level)) : ''}</div>`;
  return h + `</div>`;
}

const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v6M14 11v6"/></svg>';
/** A broken chain: the room is unlinked from HeatSmart's heating control (its settings are kept), not deleted. */
const UNLINK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-.12-7.07 5 5 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5 5 0 0 0 .12 7.07 5 5 0 0 0 6.95 0l1.71-1.71"/><path d="M8 2v3"/><path d="M2 8h3"/><path d="M16 19v3"/><path d="M19 16h3"/></svg>';
const LEDE = [[0, 5, 269], [5, 10, 459], [10, 15, 648], [15, 20, 838], [20, 25, 1028], [25, 50, 1596]].map(([a, b, c]) => ({ fromKw: a, toKw: b, priceNok: c }));
function viewEnergy() {
  const c = S.config.capacity; const pr = S.config.price; const locale = loc();
  const power = (S.disc.powerDevices || []).map((d) => [d.id, devLabel(d, true)]);
  const none = [['', T('ui.none')], ...power];
  let h = `<h2>${esc(T('ui.meters'))}</h2><div class="card">
    ${fr(esc(T('ui.meter')), sel('capacity.meterDeviceId', c.meterDeviceId || '', none, 'nullstr'))}
    ${fr(esc(T('ui.plant')), sel('capacity.plantDeviceId', c.plantDeviceId || '', none, 'nullstr'))}
    ${fr(esc(T('ui.heater.meter')), sel('waterHeaters.0.powerDeviceId', ((S.config.waterHeaters || [])[0] || {}).powerDeviceId || '', none, 'nullstr'))}</div>`;
  h += `<h2>${esc(T('ui.limit'))}</h2><div class="card">
    ${frChk('capacity.enabled', c.enabled, T('ui.capacity.enable'))}
    ${fr(esc(T('ui.buffer')), num('capacity.bufferPct', c.bufferPct, 'min="0" max="40" step="1"'), '%')}
    <h3>${esc(T('ui.limits.month'))}</h3><div class="mgrid">${c.limitsKw.map((v, m) => fr(esc(new Date(2024, m, 1).toLocaleDateString(locale, { month: 'short' })), num('capacity.limitsKw.' + m, v, 'step="0.5" min="0" max="100"'), 'kW')).join('')}</div></div>`;
  h += `<h2>${esc(T('ui.tiers.title'))}</h2><div class="card">`;
  h += `<table class="curve-table tier-table"><thead><tr><th>${esc(T('ui.tier.colFrom'))}</th><th>${esc(T('ui.tier.colTo'))}</th><th>${esc(T('ui.tier.colPrice'))}</th><th></th></tr></thead><tbody>${c.tiers.map((t, k) => `<tr><td>${num(`capacity.tiers.${k}.fromKw`, t.fromKw, 'step="0.5" min="0"')}</td><td>${num(`capacity.tiers.${k}.toKw`, t.toKw, 'step="0.5" min="0" placeholder="∞"', true)}</td><td>${num(`capacity.tiers.${k}.priceNok`, Math.round(t.priceNok), 'step="1" min="0"')}</td><td><button class="icon" data-act="rmtier" data-k="${k}" title="${esc(T('ui.delete'))}" aria-label="${esc(T('ui.delete'))}">${TRASH}</button></td></tr>`).join('')}</tbody></table>`;
  h += `<div class="row"><button data-act="addtier">${esc(T('ui.addTier'))}</button><button data-act="resetlede">${esc(T('ui.resetLede'))}</button></div></div>`;
  h += heaterSection();

  h += `<h2>${esc(T('ui.price'))}</h2><div class="card">${fr(esc(T('ui.price.type')), sel('price.type', pr.type, [['fixed', T('ui.price.fixed')], ['spot', T('ui.price.spot')]]))}`;
  if (pr.type === 'fixed') h += fr(esc(T('ui.price.fixedValue')), num('price.fixedNokPerKwh', pr.fixedNokPerKwh, 'step="0.01" min="0"'), 'kr/kWh');
  else h += fr(esc(T('ui.price.zone')), sel('price.zone', pr.zone, ['NO1', 'NO2', 'NO3', 'NO4', 'NO5'].map((z) => [z, z]))) + fr(esc(T('ui.price.vat')), num('price.vatPct', pr.vatPct, 'min="0" max="50"'), '%');
  h += fr(esc(T('ui.price.other')), num('price.otherChargesNok', pr.otherChargesNok, 'step="0.0001" min="0"'), 'kr/kWh') + `</div>`;

  const sv = S.config.savings;
  const outNow = S.status && S.status.outdoor ? S.status.outdoor.temp : null;
  // a curve is edited at savings.<path>; path is "copCurves.ground" or "airCopCurve"
  const copTable = (path) => { const curve = getAt('savings.' + path); return `<table class="curve-table"><thead><tr><th>${esc(T('ui.curve.colTemp'))}</th><th>${esc(T('ui.cop.label'))}</th><th></th></tr></thead><tbody>${curve.map((pt, k) => `<tr><td>${num(`savings.${path}.${k}.t`, pt.t, 'step="1"')}</td><td>${num(`savings.${path}.${k}.cop`, pt.cop, 'step="0.1" min="1" max="8"')}</td><td><button class="icon" data-act="rmcop" data-curve="${path}" data-k="${k}" title="${esc(T('ui.delete'))}" aria-label="${esc(T('ui.delete'))}">${TRASH}</button></td></tr>`).join('')}</tbody></table><div class="row"><button data-act="addcop" data-curve="${path}">${esc(T('ui.addPoint'))}</button><button data-act="resetcop" data-curve="${path}">${esc(T('ui.cop.reset'))}</button></div>${curveChart(curve, outNow, { cop: true })}`; };
  // every kind of heat pump has its curve here; the one chosen for the water is the one used for the rooms heated by water
  h += `<h2>${esc(T('ui.heatpump'))}</h2><div class="card">${fr(esc(T('ui.plantType')), sel('savings.plantType', sv.plantType, PLANT_TYPES.map((t) => [t, T('ui.plantType.' + t)])))}</div>`;
  for (const t of PLANT_TYPES) h += `<div class="card"><h3>${esc(T('ui.plantType.' + t))}${t === sv.plantType ? ` · ${esc(T('ui.cop.inUse'))}` : ''}</h3>${copTable('copCurves.' + t)}</div>`;
  h += `<div class="card"><h3>${esc(T('ui.heatpump.air'))}</h3>${copTable('airCopCurve')}</div>`;
  return h;
}

/** Is the room being warmed up, left to cool down, or on target? Red up arrow, blue down arrow, green dot. */
function trend(snap) {
  if (!snap || !snap.enabled || snap.roomTemp === null || snap.target === null) return { cls: 'none', html: '', color: 'var(--line)' };
  const d = Math.round((snap.target - snap.roomTemp) * 10) / 10;
  if (d >= 0.3) return { cls: 'heat', color: COL.red, html: `<span class="trend heat">▲ ${esc(T('ui.trend.heat', { d: '+' + d.toFixed(1) }))}</span>` };
  if (d <= -0.3) return { cls: 'over', color: COL.blue, html: `<span class="trend cool">● ${esc(T('ui.trend.over'))}</span>` };
  return { cls: 'ok', color: COL.green, html: `<span class="trend ok">● ${esc(T('ui.trend.ok'))}</span>` };
}

const zoneOptions = () => S.disc.zones;
/** The hot water tank: every house has one, so it is shown straight away. The power guard switches it off first, and on again in time. */
function heaterSection() {
  const w = (S.config.waterHeaters || [])[0]; if (!w) return '';
  const p = 'waterHeaters.0';
  const live = S.status && (S.status.waterHeaters || []).find((x) => x.id === w.id);
  const switches = (S.disc.switches || []).map((d) => [d.id, devLabel(d, true)]);
  const known = w.deviceId && !switches.some(([v]) => v === w.deviceId) ? [[w.deviceId, T('ui.deviceGone')]] : [];
  let h = `<h2>${esc(T('ui.heater.title'))}</h2><div class="card">`;
  if (live) h += `<div class="row">${live.on === null ? '' : `<span class="badge ${live.on ? 'ok' : 'warn'}">${esc(T(live.on ? 'ui.heater.on' : 'ui.heater.off'))}</span>`}<span class="muted">${esc(live.lines[0] || '')}</span></div>`;
  h += `${fr(esc(T('ui.heater.switch')), sel(p + '.deviceId', w.deviceId || '', [['', T('ui.pickSource')], ...known, ...switches], 'nullstr'))}
    ${fr(esc(T('ui.heater.kw')), num(p + '.nominalKw', w.nominalKw, 'step="0.1" min="0.1" max="20"'))}
    ${fr(esc(T('ui.heater.priority')), num(p + '.priority', w.priority, 'step="0.1" min="0" max="100" placeholder="0.75"', true))}
    ${fr(esc(T('ui.heater.maxOff')), num(p + '.maxOffMinutes', w.maxOffMinutes, 'step="10" min="10" max="1440"'))}</div>`;
  return h;
}

function viewRooms() {
  const cfg = S.config; let html = ``;
  // sorted for display only: the index stays the room's place in the config, which the fields are bound to
  const indexed = cfg.zones.map((z, i) => [z, i]).sort(byName);
  // a room open: its own page (or one of its sections); otherwise the list of rooms
  const open = S.openRoom && indexed.find(([z]) => z.id === S.openRoom && z.enabled);
  if (open) return S.roomSection ? roomSectionPage(open[0], open[1], S.roomSection) : roomPage(open[0], open[1]);
  S.openRoom = null; S.roomSection = null;
  html += roomList(indexed); // a room that has lost its thermostat is shown too: it waits for a new one
  const off = indexed.filter(([z]) => z.thermostats.length > 0 && !z.enabled);
  const free = zoneOptions().filter((d) => !cfg.zones.some((z) => z.id === d.id)).sort(byName);
  html += `<h2>${esc(T('ui.addRoom'))}</h2>`;
  const addRow = (name, n, attrs) => `<div class="row"><span class="grow">${esc(name)} <span class="muted">(${n} ${esc(T('ui.thermostats'))})</span></span><button ${attrs}>${esc(T('ui.addRoom'))}</button></div>`;
  html += off.map(([z]) => addRow(z.name, z.thermostats.length, `data-act="enableroom" data-id="${esc(z.id)}"`)).join('') + free.map((d) => addRow(d.name, d.thermostats.length, `data-act="addroom" data-id="${esc(d.id)}"`)).join('');
  if (!off.length && !free.length) html += `<div class="muted">${esc(T('ui.noFreeRooms'))}</div>`;

  return html;
}

function sel(path, value, options, type = 'text') {
  return `<select data-bind="${path}" data-type="${type}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(value) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}
function num(path, value, extra = '', nullable = false) {
  return `<input type="number" data-bind="${path}" data-type="${nullable ? 'nullnum' : 'number'}" value="${value === null || value === undefined ? '' : value}" ${extra}>`;
}

/** One setting on one line: the text to the left (it wraps if it has to), the box and its unit to the right (never wrapped down). Widths are in em, so they follow the font size. */
function fr(labelHtml, controlHtml, unit = '') {
  return `<div class="fr"><span class="fl">${labelHtml}</span><span class="fc">${controlHtml}${unit ? `<span class="muted unit">${esc(unit)}</span>` : ''}</span></div>`;
}
/** A checkbox setting: the text to the left, the box to the right; the whole line can be clicked. `attrs` are the box's own attributes. */
function frBox(attrs, labelHtml, checked) {
  return `<label class="fr"><span class="fl">${labelHtml}</span><span class="fc"><input type="checkbox" ${attrs} ${checked ? 'checked' : ''}></span></label>`;
}
const frChk = (path, value, label) => frBox(`data-bind="${path}" data-type="bool"`, esc(label), value);

/** Average Home temperature of a week (every day counts the same; a day in no calendar uses the first calendar). */
function averageHome(z) {
  const cals = z.setpoints.calendars; let sum = 0;
  for (let d = 0; d < 7; d++) { const c = cals.find((x) => x.days.includes(d)) || cals[0]; sum += c.temps.reduce((a, b) => a + b, 0) / c.temps.length; }
  return sum / 7;
}
/**
 * The three away levels: Away and Trip in degrees below the Home calendar, Holiday as a fixed temperature, and how long the
 * room takes to come back from each (a rule of thumb).
 */
function setbackSection(z, i, snap) {
  const p = `zones.${i}.setpoints`; const l = snap && snap.learned; const ref = averageHome(z);
  let h = `<h3>${esc(T('ui.setback.title'))}</h3>`;
  for (const m of ['away', 'trip', 'holiday']) {
    const fixed = m === 'holiday'; const v = z.setpoints[m];
    h += fixed
      ? fr(`<b>${esc(T('ui.mode.' + m))}</b> <span class="muted">${esc(T('ui.setback.fixed'))}</span>`, num(`${p}.${m}`, v, 'step="0.5" min="5" max="25"'), '°C')
      : fr(`<b>${esc(T('ui.mode.' + m))}</b> <span class="muted">${esc(T('ui.setback.below'))}</span>`, num(`${p}.${m}`, v, 'step="0.5" min="-15" max="0"'), '°C');
    const from = fixed ? v : ref + v;
    if (l && from < ref) {
      const hrs = hoursToReachJs({ k: l.k, H: l.H }, from, ref, 0);
      h += `<div class="muted">${esc(T('ui.setback.recovery', { h: hrs === null || hrs > 12 ? '12+' : hrs.toFixed(1) }))}</div>`;
    }
  }
  return h + `<div class="muted">${esc(T('ui.setback.help'))}</div>`;
}

/** The sections of a room's page, in order: [id, title key, summary]. Each one opens its own page, so the long form is never one long scroll. */
const ROOM_SECTIONS = [['heating', 'ui.heating'], ['devices', 'ui.room.sec.devices'], ['rule', 'ui.room.sec.rule'], ['plan', 'ui.comfort'], ['away', 'ui.setback.title'], ['learn', 'ui.room.sec.learn'], ['power', 'ui.shed'], ['limits', 'ui.limits']];
const roomSnap = (z) => (S.status && S.status.zones.find((x) => x.id === z.id)) || null;
/** One short line of what is set in a section, shown on its row so you can see the setup without opening anything. */
function roomSummary(id, z) {
  const snap = roomSnap(z); const dd = (S.disc.zoneDevices || {})[z.id] || { contacts: [] };
  if (id === 'heating') return [T('ui.type.' + z.heatingType), z.facing && z.facing !== 'none' ? T('ui.facing.' + z.facing) : ''].filter(Boolean).join(' · ');
  if (id === 'devices') return T('ui.room.sum.devices', { t: z.thermostats.filter((t) => t.enabled).length, c: z.contacts.filter((c) => c.kind !== '' && dd.contacts.some((d) => d.id === c.deviceId)).length });
  if (id === 'rule') return T('ui.rule.' + z.rule.type);
  if (id === 'plan') return z.setpoints.calendars.length > 1 ? T('ui.room.sum.calendars', { n: z.setpoints.calendars.length }) : averageHome(z).toFixed(1) + '°C';
  if (id === 'away') return `${z.setpoints.away}° · ${z.setpoints.trip}° · ${z.setpoints.holiday}°`;
  if (id === 'learn') return snap && snap.learned ? T(snap.learned.usable ? 'ui.src.learned' : 'ui.src.preset') : '';
  if (id === 'power') return T(z.shed.enabled ? 'ui.room.on' : 'ui.room.off');
  if (id === 'limits') return `${z.minTemp}–${z.maxTemp}°C`;
  return '';
}
/** What is in one section (the same fields as before; the page title replaces the old headings). */
function roomSection(id, z, i) {
  const disc = S.disc.zones.find((d) => d.id === z.id); const dd = (S.disc.zoneDevices || {})[z.id] || { contacts: [], motion: [], tempSensors: [] };
  const p = `zones.${i}`; const snap = roomSnap(z); let h = '';
  if (id === 'heating') {
  const types = HEATING_TYPES.map((t) => [t, T('ui.type.' + t)]);
  h += `${fr(esc(T('ui.heatingType')), sel(p + '.heatingType', z.heatingType, types))}<div class="muted">${esc(T('ui.heatingType.help'))}</div>`;
  h += fr(esc(T('ui.facing')), sel(p + '.facing', z.facing || 'none', ['none', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].map((f) => [f, T('ui.facing.' + f)])));
  } else if (id === 'devices') {
  h += `<h3>${esc(T('ui.thermostats'))}</h3>`;
  h += z.thermostats.map((t, k) => { const info = disc && disc.thermostats.find((x) => x.id === t.deviceId); return frBox(`data-bind="${p}.thermostats.${k}.enabled" data-type="bool"`, `${esc(info ? devLabel(info) : T('ui.deviceGone'))}${info ? ` <span class="muted">${esc(T('ui.family.' + info.family))}</span>` : ''}`, t.enabled); }).join('') || `<div class="muted">${esc(T('ui.none'))}</div>`;
  // heaters, radiators, fireplaces and heat pumps in the room that are not used yet: ticking one adds it (thermostats are added on their own)
  h += (disc ? disc.thermostats.filter((x) => !z.thermostats.some((t) => t.deviceId === x.id)) : []).map((x) => frBox(`data-act="addThermostat" data-room="${i}" data-id="${esc(x.id)}"`, `${esc(devLabel(x))} <span class="muted">${esc(T('ui.type.' + x.suggestedType))}</span>`, false)).join('');
  h += `<h3>${esc(T('ui.windowsDoors'))}</h3>`;
  h += dd.contacts.map((c) => { const cur = (z.contacts.find((x) => x.deviceId === c.id) || {}).kind || '';
    return fr(esc(devLabel(c)), `<select data-act="contact" data-room="${i}" data-id="${esc(c.id)}">${[['', T('ui.kind.none')], ['window', T('ui.kind.window')], ['exteriorDoor', T('ui.kind.exteriorDoor')], ['interiorDoor', T('ui.kind.interiorDoor')]].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`); }).join('') || `<div class="muted">${esc(T('ui.none'))}</div>`;
  h += `<h3>${esc(T('ui.sensors'))}</h3>`;
  // the motion sensors only matter for the motion rule: only there are they listed, and only there is a stuck one pointed out
  if (z.rule.type === 'micro') h += dd.motion.map((m) => frBox(`data-act="toggleIn" data-path="${p}.motionDeviceIds" data-id="${esc(m.id)}"`, `${esc(T('ui.motion'))}: ${esc(m.name)}${m.stuckSince ? ` <span class="badge warn">⚠ ${esc(T('ui.motionStuck', { when: fmtWhen(m.stuckSince) }))}</span>` : ''}`, z.motionDeviceIds.includes(m.id))).join('') || `<div class="muted">${esc(T('ui.motion'))}: ${esc(T('ui.none'))}</div>`;
  // the thermostat of the room is listed by its own name, like the sensors
  const thermostatNames = z.thermostats.filter((t) => t.enabled).map((t) => { const info = disc && disc.thermostats.find((x) => x.id === t.deviceId); return info ? devLabel(info) : ''; }).filter(Boolean).join(', ') || T('ui.useThermostat');
  h += fr(esc(T('ui.tempSensor')), sel(p + '.tempSensorId', z.tempSensorId || '', [['', thermostatNames], ...dd.tempSensors.map((d) => [d.id, devLabel(d)])], 'nullstr'));
  if (ROOM_POWER_TYPES.includes(z.heatingType)) {
    // the room's own devices first: a heat pump's meter is usually the heat pump itself, a circuit meter may sit anywhere
    const room = (S.disc.zones.find((x) => x.id === z.id) || {}).name;
    const meters = (S.disc.energyDevices || []).slice().sort((a, b) => (b.zone === room) - (a.zone === room) || a.name.localeCompare(b.name));
    h += fr(esc(T('ui.powerMeter')), sel(p + '.powerDeviceId', z.powerDeviceId || '', [['', T('ui.powerMeter.none')], ...meters.map((d) => [d.id, devLabel(d, true)])], 'nullstr'));
    h += `<div class="muted">${esc(T('ui.powerMeter.hint'))}</div>`;
  }
  } else if (id === 'rule') {
  h += ruleEditor(z, i);
  } else if (id === 'plan') {
  h += z.setpoints.calendars.map((c, k) => tempGrid(z, i, k)).join('') + unassignedDays(z) + `<div class="row"><button data-act="addcal" data-room="${i}">${esc(T('ui.cal.add'))}</button></div>`;
  } else if (id === 'away') {
  h += setbackSection(z, i, snap).replace(/^<h3>.*?<\/h3>/, '');
  } else if (id === 'learn') {
  h += `<h3>${esc(T('ui.chart.room'))}</h3>${roomChart(z.id)}`;
  const zs = (S.status && S.status.zones.find((x) => x.id === z.id)) || null;
  h += modelSection(z, zs);
  } else if (id === 'power') {
  h += `${frChk(p + '.shed.enabled', z.shed.enabled, T('ui.shed.enable'))}${fr(esc(T('ui.shed.priority')), num(p + '.shed.priority', z.shed.priority, 'step="0.5" min="0" placeholder="auto"', true))}
    ${fr(esc(T('ui.shed.maxMinutes')), num(p + '.shed.maxMinutes', z.shed.maxMinutes, 'min="10" max="480" step="10"'))}${fr(esc(T('ui.shed.maxDrop')), num(p + '.shed.maxDropC', z.shed.maxDropC, 'min="0.5" max="6" step="0.5"'))}${fr(esc(T('ui.shed.nominal')), num(p + '.shed.nominalKw', z.shed.nominalKw, 'min="0.1" step="0.1" placeholder="auto"', true))}${fr(esc(T('ui.shed.lag')), num(p + '.shed.lagMinutes', z.shed.lagMinutes, 'min="0" max="180" step="5" placeholder="auto"', true))}`;
  } else if (id === 'limits') {
  h += `${fr(esc(T('ui.min')), num(p + '.minTemp', z.minTemp, 'step="0.5"'), '°C')}${z.minTemp < S.config.absoluteMinTemp ? `<div class="muted">${esc(T('ui.min.house', { min: S.config.absoluteMinTemp }))}</div>` : ''}${fr(esc(T('ui.max')), num(p + '.maxTemp', z.maxTemp, 'step="0.5"'), '°C')}${fr(esc(T('ui.windowSetpoint')), num(p + '.windowSetpoint', z.windowSetpoint, 'step="0.5" placeholder="global"', true), '°C')}`;
  }
  return h;
}
/** A row that opens something: title, a short value and a chevron. A button, so it works with the keyboard and screen readers. */
const navRow = (attrs, title, value) => `<div class="navrow" role="button" tabindex="0" ${attrs}><span class="nt">${title}</span><span class="ns">${esc(value || '')}</span><span class="chev" aria-hidden="true">›</span></div>`;
const backBar = (label, title) => `<div class="backbar"><div class="back" role="button" tabindex="0" data-act="roomBack" aria-label="${esc(T('ui.back'))}"><span aria-hidden="true">‹</span> ${esc(label)}</div>${title ? `<b class="grow bt">${esc(title)}</b>` : ''}</div>`;

/** The list of rooms: one row per room with its state; a tap opens the room's own page. */
function roomList(indexed) {
  const rows = indexed.filter(([z]) => z.enabled).map(([z]) => navRow(`data-act="openRoom" data-id="${esc(z.id)}"`, esc(z.name), ''));
  return rows.length ? `<div class="card navlist">${rows.join('')}</div>` : '';
}

/** One room's page: its state and mode buttons on top, then a row per section. */
function roomPage(z, i) {
  const snap = roomSnap(z); let h = backBar(T('ui.rooms'), z.name);
  h += `<div class="card">`;
  if (snap && snap.enabled) {
    h += `<div class="row"><span>${snap.roomTemp === null ? '–' : snap.roomTemp.toFixed(1)}°C → <b>${snap.target === null ? '–' : snap.target + '°C'}</b></span>${trend(snap).html}</div><div class="muted">${esc(snap.reasonShort)}</div>`;
    h += `<div class="row">${['auto', 'home', 'away', 'trip', 'holiday', 'boost'].map((m) => `<button class="chip ${snap.modeChoice === m ? 'on' : snap.modeChoice === 'auto' && snap.zoneMode === m ? 'eff' : ''}" aria-pressed="${snap.modeChoice === m}" data-act="zonemode" data-id="${esc(z.id)}" data-v="${m}">${esc(T('ui.mode.' + m))}</button>`).join('')}<span class="badge">${esc(T('ui.modeNow', { state: snap.stateLabel }))}</span></div><div class="muted">${esc(T('ui.modeLegend'))}</div>`;
  } else h += `<b>${esc(z.name)}</b>`;
  h += `</div><h3>${esc(T('ui.room.setup'))}</h3><div class="card navlist">${ROOM_SECTIONS.map(([id, k]) => navRow(`data-act="openSection" data-v="${id}"`, esc(T(k)), roomSummary(id, z))).join('')}</div>`;
  h += `<div class="row">${S.armed === 'room' + i ? `<button class="danger arm" data-act="rmroom" data-room="${i}">${esc(T('ui.confirmRemove'))}</button>` : `<button class="icon neutral" data-act="rmroom" data-room="${i}" title="${esc(T('ui.removeRoom'))}" aria-label="${esc(T('ui.removeRoom'))}">${UNLINK}</button>`}</div>`;
  return h;
}
/** One section of one room, on its own page. */
function roomSectionPage(z, i, id) {
  const sec = ROOM_SECTIONS.find((s) => s[0] === id); if (!sec) return roomPage(z, i);
  return backBar(z.name, T(sec[1])) + `<div class="card">${roomSection(id, z, i)}</div>`;
}

function ruleEditor(z, i) {
  const p = `zones.${i}.rule`; const r = z.rule; const persons = S.config.persons;
  const typeSel = fr(esc(T('ui.rule.label')), `<select data-act="ruleType" data-room="${i}">${[['house', T('ui.rule.house')], ['people', T('ui.rule.people')], ['minPeople', T('ui.rule.minPeople')], ['micro', T('ui.rule.micro')], ['always', T('ui.rule.always')]].map(([v, l]) => `<option value="${v}" ${r.type === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
  const people = (path, ids) => persons.map((pp) => frBox(`data-act="toggleIn" data-path="${path}" data-id="${esc(pp.id)}"`, esc(pp.name), ids.includes(pp.id))).join('') || `<div class="muted">${esc(T('ui.addPeopleFirst'))}</div>`;
  let h = typeSel;
  if (r.type === 'people') h += people(p + '.personIds', r.personIds);
  if (r.type === 'minPeople') h += fr(esc(T('ui.atLeast')), num(p + '.min', r.min, 'min="1" max="20"'));
  if (r.type === 'always') h += `<div class="muted">${esc(T('ui.rule.alwaysHelp'))}</div>`;
  if (r.type === 'micro') h += fr(esc(T('ui.hold')), num(p + '.holdMinutes', r.holdMinutes, 'min="1" max="240"'), 'min');
  return h;
}

/** The coming visits of a person, from the app (it knows the rules), refreshed after every edit of the person. */
const fmtStay = (ms) => new Date(ms).toLocaleString(loc(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...tzOpt() });
function staysHtml(pp) {
  const r = S.stays && S.stays[pp.id]; if (!r) return '';
  const parity = T(r.week % 2 === 1 ? 'ui.parity.odd' : 'ui.parity.even');
  const list = r.stays.length ? r.stays.map((s) => `<li>${esc(fmtStay(s.start))} → ${esc(fmtStay(s.end))}</li>`).join('') : '';
  return `<div class="muted">${esc(T('ui.visit.weekNow', { n: r.week, parity }))}</div>` + (list ? `<div class="muted">${esc(T('ui.visit.upcoming'))}</div><ul class="stays">${list}</ul>` : `<div class="muted">${esc(T('ui.visit.none'))}</div>`);
}
async function refreshStays() {
  if (S.tab !== 'people' || !S.openPerson || !S.config) return;
  const pp = S.config.persons.find((x) => x.id === S.openPerson); if (!pp) return;
  const sig = JSON.stringify([pp.schedule, pp.exceptions]);
  S.staySig = S.staySig || {}; S.stays = S.stays || {};
  if (S.staySig[pp.id] === sig) return;
  S.staySig[pp.id] = sig;
  try { S.stays[pp.id] = await api('POST', '/stays', { person: pp }); } catch (e) { return; }
  const box = document.getElementById('stays-' + pp.id); if (box) box.innerHTML = staysHtml(pp);
}
function viewPeople() {
  const cfg = S.config; let h = ``;
  cfg.persons.forEach((pp, i) => {
    const p = `persons.${i}`; const open = S.openPerson === pp.id;
    h += `<div class="card"><div class="row"><b class="grow" data-act="togglePerson" data-id="${esc(pp.id)}" style="cursor:pointer">${open ? '▾' : '▸'} ${esc(pp.name)}</b></div>`;
    if (open) {
      h += fr(esc(T('ui.name')), `<input type="text" data-bind="${p}.name" data-type="text" value="${esc(pp.name)}" placeholder="${esc(T('ui.newPerson'))}">`);
      h += fr(esc(T('ui.source')), `<select data-act="srcType" data-person="${i}">${[['user', T('ui.src.user')], ['device', T('ui.src.device')], ['manual', T('ui.src.manual')]].map(([v, l]) => `<option value="${v}" ${pp.source.type === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`);
      if (pp.source.type === 'user') h += fr(esc(T('ui.src.user')), sel(p + '.source.id', pp.source.id, [['', T('ui.pickSource')], ...S.disc.users.map((u) => [u.id, u.name])]));
      if (pp.source.type === 'device') h += fr(esc(T('ui.src.device')), sel(p + '.source.id', pp.source.id, [['', T('ui.pickSource')], ...S.disc.presenceDevices.map((u) => [u.id, devLabel(u)])]));
      if (pp.source.type === 'device') h += `<div class="muted">${esc(T('ui.src.deviceHint'))}</div>`;
      if (pp.source.type !== 'manual' && !pp.source.id) h += `<div><span class="badge warn">⚠</span> <span class="muted">${esc(T('ui.noSource'))}</span></div>`;
      if (pp.source.type === 'manual') {
        const live = S.status && S.status.house.persons.find((x) => x.id === pp.id);
        h += live ? `<div class="row"><span>${esc(T('ui.manualNow'))}</span>${[['home', true], ['away', false]].map(([m, val]) => `<button class="chip ${(live.present !== false) === val ? 'on' : ''}" data-act="personpresent" data-person-id="${esc(pp.id)}" data-v="${val}">${esc(T('ui.mode.' + m))}</button>`).join('')}</div>` : `<div class="muted">${esc(T('ui.manualSaveFirst'))}</div>`;
      }
      h += `<h3>${esc(T('ui.visits'))}</h3><div id="stays-${esc(pp.id)}">${staysHtml(pp)}</div>`;
      pp.schedule.forEach((e, k) => { const q = `${p}.schedule.${k}`; const days = [0, 1, 2, 3, 4, 5, 6].map((d) => [d, dayName(d)]);
        const later = (() => { let o = (e.departureDay - e.arrivalDay + 7) % 7; if (o === 0 && e.departureTime <= e.arrivalTime) o = 7; return o; })();
        h += `<div class="card visit"><div class="vgrid">
          <span class="vl">${esc(T('ui.visit.arrive'))}</span>${sel(q + '.arrivalDay', e.arrivalDay, days, 'number')}<span class="muted">${esc(T('ui.visit.at'))}</span><input type="time" data-bind="${q}.arrivalTime" data-type="text" value="${esc(e.arrivalTime)}">
          <span class="vl">${esc(T('ui.visit.leave'))}</span>${sel(q + '.departureDay', e.departureDay, days, 'number')}<span class="muted">${esc(T('ui.visit.at'))}</span><input type="time" data-bind="${q}.departureTime" data-type="text" value="${esc(e.departureTime)}">
          <span class="vl">${esc(T('ui.visit.weeks'))}</span><span class="span3">${sel(q + '.weeks', e.weeks, [['every', T('ui.weeks.every')], ['odd', T('ui.weeks.odd')], ['even', T('ui.weeks.even')]])}</span></div>
          ${fr(`${esc(T('ui.visit.active'))} <span class="muted">${esc(T('ui.visit.later', { n: later }))}</span>`, `<input type="checkbox" data-bind="${q}.enabled" data-type="bool" ${e.enabled ? 'checked' : ''}><button class="icon" data-act="rmsched" data-person="${i}" data-k="${k}" title="${esc(T('ui.delete'))}" aria-label="${esc(T('ui.delete'))}">${TRASH}</button>`)}</div>`; });
      h += `<div class="row"><span class="muted">${esc(T('ui.visit.add'))}</span><button data-act="addsched" data-person="${i}" data-v="odd">${esc(T('ui.visit.presetOdd'))}</button><button data-act="addsched" data-person="${i}" data-v="even">${esc(T('ui.visit.presetEven'))}</button><button data-act="addsched" data-person="${i}" data-v="every">${esc(T('ui.visit.presetEvery'))}</button></div>`;
      h += `<h3>${esc(T('ui.exceptions'))}</h3>`;
      pp.exceptions.forEach((e, k) => { const q = `${p}.exceptions.${k}`;
        h += `<div class="row"><input type="date" data-bind="${q}.from" data-type="text" value="${esc(e.from)}"> – <input type="date" data-bind="${q}.to" data-type="text" value="${esc(e.to)}">${sel(q + '.present', e.present, [['true', T('ui.exc.present')], ['false', T('ui.exc.absent')]], 'boolstr')}<button data-act="rmexc" data-person="${i}" data-k="${k}">✕</button></div>`; });
      h += `<div class="row"><button data-act="addexc" data-person="${i}">${esc(T('ui.addException'))}</button></div>`;
      h += `<div class="row"><button class="danger ${S.armed === 'person' + i ? 'arm' : ''}" data-act="rmperson" data-person="${i}">${esc(S.armed === 'person' + i ? T('ui.confirmRemove') : T('ui.removePerson'))}</button></div>`;
    }
    h += `</div>`;
  });
  h += `<div class="row"><button data-act="addperson">${esc(T('ui.addPerson'))}</button></div>`;
  return h;
}

function viewClimate() {
  const c = S.config.climate; const pr = S.config.presence; const w = S.config.windows;
  let h = `<h2>${esc(T('ui.outdoorSource'))}</h2><div class="card">${fr(esc(T('ui.outdoorSensor')), sel('climate.outdoorDeviceId', c.outdoorDeviceId || '', [['', T('ui.none')], ...S.disc.outdoorCandidates.map((d) => [d.id, `${d.name} (${d.zone})`])], 'nullstr'))}
    ${frChk('climate.useForecast', c.useForecast, T('ui.useForecast'))}${frChk('climate.seasonEnabled', c.seasonEnabled, T('ui.season'))}</div>`;
  h += `<h2>${esc(T('ui.curve'))}</h2><div class="card">`;
  h += `<table class="curve-table"><thead><tr><th>${esc(T('ui.curve.colTemp'))}</th><th>${esc(T('ui.curve.colOffset'))}</th><th></th></tr></thead><tbody>${c.curve.map((pt, k) => `<tr><td>${num(`climate.curve.${k}.t`, pt.t, 'step="1"')}</td><td>${num(`climate.curve.${k}.offset`, pt.offset, 'step="0.1"')}</td><td><button class="icon" data-act="rmpoint" data-k="${k}" title="${esc(T('ui.delete'))}" aria-label="${esc(T('ui.delete'))}">${TRASH}</button></td></tr>`).join('')}</tbody></table>`;
  h += `<div class="row"><button data-act="addpoint">${esc(T('ui.addPoint'))}</button></div>${curveChart(c.curve, S.status && S.status.outdoor ? S.status.outdoor.temp : null)}</div>`;
  h += `<h2>${esc(T('ui.presenceTimers'))}</h2><div class="card">${fr(esc(T('ui.awayDelay')), num('presence.awayDelayHours', pr.awayDelayHours, 'step="0.25" min="0.05" max="12"'), T('ui.unit.hours'))}
    ${fr(esc(T('ui.tripAfter')), num('presence.tripAfterHours', pr.tripAfterHours, 'min="1" max="720"'), T('ui.unit.hours'))}
    ${fr(esc(T('ui.holidayAfter')), num('presence.holidayAfterHours', pr.holidayAfterHours, 'min="1" max="720"'), T('ui.unit.hours'))}
    <div class="muted">${esc(T('ui.presenceLevels.help'))}</div></div>`;
  h += `<h2>${esc(T('ui.houseMin.title'))}</h2><div class="card">${fr(esc(T('ui.houseMin')), num('absoluteMinTemp', S.config.absoluteMinTemp, 'step="0.5" min="5" max="20"'), '°C')}
    <div class="muted">${esc(T('ui.houseMin.help'))}</div></div>`;
  h += `<h2>${esc(T('ui.windowsSection'))}</h2><div class="card">${fr(esc(T('ui.openDelay')), num('windows.openDelaySec', w.openDelaySec, 'min="0"'), T('ui.unit.seconds'))}
    ${fr(esc(T('ui.closeDelay')), num('windows.closeDelaySec', w.closeDelaySec, 'min="0"'), T('ui.unit.seconds'))}
    ${fr(esc(T('ui.windowSetpointGlobal')), num('windows.setpoint', w.setpoint, 'step="0.5"'), '°C')}</div>`;
  const n = S.config.notifications;
  h += `<h2>${esc(T('ui.notifications'))}</h2><div class="card">${frChk('notifications.devices', n.devices, T('ui.notify.devices'))}${frChk('notifications.windows', n.windows, T('ui.notify.windows'))}${frChk('notifications.shed', n.shed, T('ui.notify.shed'))}${frChk('notifications.preheat', n.preheat, T('ui.notify.preheat'))}</div>`;
  const row = (labelKey, path, value, extra, unitKey) => fr(esc(T(labelKey)), num(path, value, extra), T(unitKey));
  h += `<h2>${esc(T('ui.overrides'))}</h2><div class="card">
    ${row('ui.ovr.temp', 'manualOverrideHours', S.config.manualOverrideHours, 'min="0.5" max="72" step="0.5"', 'ui.unit.hours')}
    ${row('ui.ovr.home', 'presence.forcedHomeHours', S.config.presence.forcedHomeHours, 'min="0.5" max="72" step="0.5"', 'ui.unit.hours')}
    ${row('ui.ovr.mode', 'modeOverrideHours', S.config.modeOverrideHours, 'min="0.5" max="72" step="0.5"', 'ui.unit.hours')}
    ${row('ui.ovr.boost', 'boostHours', S.config.boostHours, 'min="0.5" max="12" step="0.5"', 'ui.unit.hours')}</div>`;
  return h;
}

function viewLog() {
  const tools = `<div class="row"><button data-act="exportlog">${esc(T('ui.export.log'))}</button><button data-act="exporthistory">${esc(T('ui.export.history'))}</button><button data-act="exportsun">${esc(T('ui.export.sun'))}</button></div>`;
  if (!S.log.length) return tools + `<div class="muted">${esc(T('ui.logEmpty'))}</div>`;
  return tools + `<table>${S.log.map((e) => `<tr><td class="muted">${fmtDateTime(e.t)}</td><td>${esc(e.text)}</td></tr>`).join('')}</table>`;
}

/** The user guide (lib/help.ts): one collapsible section per subject. "- " starts a list item, **x** is bold. */
function viewHelp() {
  const fmt = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  return `<div class="muted">${esc(T('ui.help.intro'))}</div>` + (S.help || []).map((s, i) => {
    let body = ''; let list = false;
    for (const p of s.body) {
      const item = p.startsWith('- ');
      if (item && !list) body += '<ul>';
      if (!item && list) body += '</ul>';
      body += item ? `<li>${fmt(p.slice(2))}</li>` : `<p>${fmt(p)}</p>`;
      list = item;
    }
    if (list) body += '</ul>';
    return `<details class="card help" ${i === 0 ? 'open' : ''}><summary><b>${esc(s.title)}</b></summary>${body}</details>`;
  }).join('');
}

function viewSystem() {
  return viewClimate() + `<h2>${esc(T('ui.learningDays.title'))}</h2><div class="card">${fr(esc(T('ui.learningDays')), num('learningDays', S.config.learningDays, 'step="1" min="30" max="90"'), T('ui.unit.days'))}
    <div class="muted">${esc(T('ui.learningDays.help'))}</div></div>
    <h2>${esc(T('ui.exercise.title'))}</h2><div class="card">${frChk('valveExercise.enabled', S.config.valveExercise.enabled, T('ui.exercise.on'))}
    ${fr(esc(T('ui.exercise.days')), num('valveExercise.days', S.config.valveExercise.days, 'step="1" min="3" max="30"'), T('ui.unit.days'))}
    ${fr(esc(T('ui.exercise.hour')), num('valveExercise.hour', S.config.valveExercise.hour, 'step="1" min="0" max="21"'), T('ui.exercise.hourUnit'))}
    <div class="muted">${esc(T('ui.exercise.help'))}</div></div>
    <h2>${esc(T('ui.system.setup'))}</h2><div class="card"><div class="row"><button data-act="setup">${esc(T('ui.setup.again'))}</button></div></div>
    <h2>${esc(T('ui.system.backup'))}</h2><div class="card"><div class="row"><button data-act="exportcfg">${esc(T('ui.export.config'))}</button></div>${fr(esc(T('ui.import.config')), '<input type="file" id="importfile" accept="application/json">')}</div>`;
}

// ───────────────────────── editing ─────────────────────────
function getAt(path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), S.config); }
function setAt(path, val) { const ks = path.split('.'); const last = ks.pop(); const o = ks.reduce((a, k) => a[k], S.config); o[last] = val; }
function convert(el) {
  const t = el.dataset.type;
  if (t === 'bool') return el.checked;
  if (t === 'number') return el.value === '' || !Number.isFinite(Number(el.value)) ? undefined : Number(el.value); // an empty field keeps the old value
  if (t === 'nullnum') return el.value === '' ? null : Number(el.value);
  if (t === 'nullstr') return el.value === '' ? null : el.value;
  if (t === 'boolstr') return el.value === 'true';
  return el.value;
}

document.addEventListener('change', (ev) => {
  const el = ev.target; if (!S.config) return;
  if (el.id === 'importfile') { const f = el.files[0]; if (!f) return; f.text().then(async (t) => { try { S.config = await api('POST', '/config', JSON.parse(t)); S.saved = clone(S.config); S.status = await api('GET', '/status'); toast(T('ui.saved')); render(); } catch (e) { fail(e); } }); return; }
  if (el.dataset.wiz) { const [k, id] = el.dataset.wiz.split(':'); if (k === 'rooms' || k === 'users' || k === 'devices') S.wiz[k][id] = el.checked; else if (k === 'meter') S.wiz.meter = el.value; else if (k === 'limit') S.wiz.limit = Number(el.value); else if (k === 'ptype') { S.wiz.price = Object.assign(S.wiz.price || {}, { type: el.value }); renderView(); } else if (k === 'pzone') S.wiz.price = Object.assign(S.wiz.price || {}, { zone: el.value }); else if (k === 'pfixed') S.wiz.price = Object.assign(S.wiz.price || {}, { fixedNokPerKwh: Number(el.value) }); return; }
  if (el.dataset.bind) { const v = convert(el); if (v === undefined) { el.value = getAt(el.dataset.bind) ?? ''; return; } setAt(el.dataset.bind, v); if (el.classList.contains('tcell')) recolor(el.dataset.room); if (el.dataset.bind === 'price.type' || el.dataset.bind === 'savings.plantType' || el.dataset.bind.startsWith('savings.copCurves') || el.dataset.bind.startsWith('savings.airCopCurve') || el.dataset.bind.startsWith('climate.curve') || /\.(schedule|exceptions)\./.test(el.dataset.bind)) renderView(); renderSaveBar(); return; }
  const act = el.dataset.act;
  if (act === 'contact') { const z = S.config.zones[el.dataset.room]; z.contacts = z.contacts.filter((c) => c.deviceId !== el.dataset.id); if (el.value) z.contacts.push({ deviceId: el.dataset.id, kind: el.value }); renderSaveBar(); }
  else if (act === 'addThermostat') { const z = S.config.zones[el.dataset.room]; if (el.checked && !z.thermostats.some((t) => t.deviceId === el.dataset.id)) z.thermostats.push({ deviceId: el.dataset.id, enabled: true }); renderView(); renderSaveBar(); }
  else if (act === 'toggleIn') { const arr = getAt(el.dataset.path); const i = arr.indexOf(el.dataset.id); if (el.checked && i < 0) arr.push(el.dataset.id); if (!el.checked && i >= 0) arr.splice(i, 1); renderSaveBar(); }
  else if (act === 'ruleType') { const z = S.config.zones[el.dataset.room]; const v = el.value;
    z.rule = v === 'people' ? { type: 'people', personIds: [] } : v === 'minPeople' ? { type: 'minPeople', min: 2 } : v === 'micro' ? { type: 'micro', holdMinutes: 20 } : v === 'always' ? { type: 'always' } : { type: 'house' }; renderView(); renderSaveBar(); }
  else if (act === 'calday') { // a day is in one calendar only: ticking it takes it from the calendar that had it, unticking leaves it in none
    const cals = S.config.zones[el.dataset.room].setpoints.calendars; const d = Number(el.dataset.day);
    cals.forEach((c, k) => { c.days = c.days.filter((x) => x !== d); if (el.checked && k === Number(el.dataset.cal)) c.days = WEEK_DAYS.filter((x) => c.days.includes(x) || x === d); });
    renderView(); renderSaveBar(); }
  else if (act === 'fillrow') { if (el.value === '') return; const z = S.config.zones[el.dataset.room]; const c = z.setpoints.calendars[el.dataset.cal]; c.temps = c.temps.map(() => Number(el.value)); renderView(); renderSaveBar(); }
  else if (act === 'srcType') { const pp = S.config.persons[el.dataset.person]; pp.source = { type: el.value, id: el.value === 'manual' ? pp.id : '' }; renderView(); renderSaveBar(); }
});

/** Homey adds a legacy stylesheet to settings pages: labels in capitals, text fields with only a line under them, grey buttons.
 *  Its own escape hatch is the class hy-nostyle, so every label, input and button gets it and our styles apply. */
function nostyle(root) {
  (root || document).querySelectorAll('label:not(.hy-nostyle), input:not(.hy-nostyle), button:not(.hy-nostyle), select:not(.hy-nostyle), fieldset:not(.hy-nostyle)').forEach((e) => e.classList.add('hy-nostyle'));
}
if (typeof MutationObserver !== 'undefined') new MutationObserver(() => nostyle(document.body)).observe(document.body, { childList: true, subtree: true });
nostyle(document.body);
document.addEventListener('DOMContentLoaded', () => nostyle(document.body));

document.addEventListener('input', (ev) => { if (ev.target && ev.target.id === 'arrivalInput') S.arrivalDraft = ev.target.value; });
document.addEventListener('change', (ev) => { if (ev.target && ev.target.id === 'arrivalPerson') S.arrivalPerson = ev.target.value; });
document.addEventListener('input', (ev) => { if (ev.target && ev.target.id === 'dayCalDate') S.dayCalDraft = ev.target.value; });
document.addEventListener('change', (ev) => { if (ev.target && ev.target.id === 'dayCalDay') S.dayCalDay = ev.target.value; });

document.addEventListener('keydown', (ev) => { const el = ev.target && ev.target.closest && ev.target.closest('[role=button][data-act]'); if (el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); el.click(); } });

document.addEventListener('click', async (ev) => {
  const zb = ev.target.closest('[data-zoom]'); if (zb) { openZoom(zb.dataset.zoom); return; }
  const el = ev.target.closest('[data-act]'); if (!el || el.tagName === 'SELECT' || el.type === 'checkbox' || el.tagName === 'INPUT') return;
  const act = el.dataset.act, v = el.dataset.v;
  try {
    if (act === 'tab') { S.tab = v; render(); loadTab(v); return; }
    if (act === 'house' || act === 'zonemode') { const row = el.closest('.row'); if (row) { row.querySelectorAll('.chip').forEach((c) => c.classList.remove('on', 'eff')); el.classList.add('on'); } }
    if (act === 'arrivalSet') { const input = document.getElementById('arrivalInput'); const when = input ? input.value : S.arrivalDraft; if (!when) { toast(T('ui.arrival.pick')); return; } await api('POST', '/arrival', { when, person: S.arrivalPerson || '' }); S.arrivalDraft = ''; await new Promise((r) => setTimeout(r, 800)); S.status = await api('GET', '/status'); renderView(); toast(T('ui.arrival.saved')); return; }
    if (act === 'arrivalClear') { await api('POST', '/arrival', { when: null }); await new Promise((r) => setTimeout(r, 800)); S.status = await api('GET', '/status'); renderView(); return; }
    if (act === 'dayCalSet') { const input = document.getElementById('dayCalDate'); const date = input ? input.value : S.dayCalDraft; if (!date) { toast(T('ui.dayCal.pick')); return; } const sel = document.getElementById('dayCalDay'); await api('POST', '/daycalendar', { date, day: Number(sel ? sel.value : 6) }); S.dayCalDraft = ''; await new Promise((r) => setTimeout(r, 800)); S.status = await api('GET', '/status'); renderView(); toast(T('ui.dayCal.saved')); return; }
    if (act === 'dayCalClear') { await api('POST', '/daycalendar', { date: v, day: null }); await new Promise((r) => setTimeout(r, 800)); S.status = await api('GET', '/status'); renderView(); return; }
    if (act === 'house') { await api('POST', '/house-mode', { mode: v }); await new Promise((r) => setTimeout(r, 1200)); S.status = await api('GET', '/status'); renderView(); return; }
    if (act === 'zonemode') { await api('POST', '/zone-mode', { zoneId: el.dataset.id, mode: v }); await new Promise((r) => setTimeout(r, 1200)); S.status = await api('GET', '/status'); renderView(); return; }
    if (act === 'openRoom') { const id = el.dataset.id; S.openRoom = id; S.roomSection = null; syncRoom(S.config.zones.find((z) => z.id === id)); renderView(); window.scrollTo(0, 0); const [hist, sun] = await Promise.all([api('GET', '/history?zone=' + encodeURIComponent(id)).catch(() => []), api('GET', '/sun-report?zone=' + encodeURIComponent(id)).catch(() => null)]); S.history[id] = hist; S.sun[id] = sun; if (S.openRoom === id && !isEditing()) renderView(); return; }
    if (act === 'openSection') { S.roomSection = v; renderView(); window.scrollTo(0, 0); return; }
    if (act === 'roomBack') { if (S.roomSection) S.roomSection = null; else S.openRoom = null; renderView(); window.scrollTo(0, 0); return; }
    if (act === 'togglePerson') { S.openPerson = S.openPerson === el.dataset.id ? null : el.dataset.id; renderView(); return; }
    if (act === 'addroom') { const d = S.disc.zones.find((x) => x.id === el.dataset.id); const z = newRoom(d); S.config.zones.push(z); S.openRoom = z.id; S.roomSection = null; renderView(); window.scrollTo(0, 0); renderSaveBar(); return; }
    if (act === 'enableroom') { const z = S.config.zones.find((x) => x.id === el.dataset.id); if (z) { z.enabled = true; S.openRoom = z.id; S.roomSection = null; } renderView(); window.scrollTo(0, 0); renderSaveBar(); return; }
    if (act === 'rmroom') { if (S.armed === 'room' + el.dataset.room) { S.config.zones[el.dataset.room].enabled = false; S.armed = null; S.openRoom = null; S.roomSection = null; } else { S.armed = 'room' + el.dataset.room; setTimeout(() => { S.armed = null; renderView(); }, 3000); } renderView(); renderSaveBar(); return; }
    if (act === 'personpresent') { await api('POST', '/person-present', { personId: el.dataset.personId, present: v === 'true' }); await new Promise((r) => setTimeout(r, 800)); S.status = await api('GET', '/status'); renderView(); return; }
    if (act === 'addperson') { const id = 'p' + uid(); S.config.persons.push({ id, name: T('ui.newPerson'), source: { type: 'manual', id }, countsForHouse: true, schedule: [], exceptions: [] }); S.openPerson = id; renderView(); renderSaveBar(); return; }
    if (act === 'rmperson') { if (S.armed === 'person' + el.dataset.person) { S.config.persons.splice(el.dataset.person, 1); S.armed = null; } else { S.armed = 'person' + el.dataset.person; setTimeout(() => { S.armed = null; renderView(); }, 3000); } renderView(); renderSaveBar(); return; }
    if (act === 'addsched') { const weeks = v || 'odd'; S.config.persons[el.dataset.person].schedule.push(weeks === 'every' ? { id: 's' + uid(), enabled: true, weeks, arrivalDay: 5, arrivalTime: '16:00', departureDay: 0, departureTime: '18:00' } : { id: 's' + uid(), enabled: true, weeks, arrivalDay: 0, arrivalTime: '19:00', departureDay: 0, departureTime: '19:00' }); renderView(); renderSaveBar(); return; }
    if (act === 'rmsched') { S.config.persons[el.dataset.person].schedule.splice(el.dataset.k, 1); renderView(); renderSaveBar(); return; }
    if (act === 'addexc') { const d = todayStr(); S.config.persons[el.dataset.person].exceptions.push({ id: 'x' + uid(), from: d, to: d, present: true }); renderView(); renderSaveBar(); return; }
    if (act === 'rmexc') { S.config.persons[el.dataset.person].exceptions.splice(el.dataset.k, 1); renderView(); renderSaveBar(); return; }
    if (act === 'exporthistory') { const r = await api('GET', '/export-history'); download(r.filename, r.content, 'text/csv'); return; }
    if (act === 'exportsun') { const r = await api('GET', '/export-sun'); download(r.filename, r.content, 'text/csv'); return; }
    if (act === 'exportlog') { const r = await api('GET', '/export-log'); download(r.filename, r.content, 'text/csv'); return; }
    if (act === 'exportcfg') { download('heatsmart-settings.json', JSON.stringify(S.saved, null, 2), 'application/json'); return; }
    if (act === 'setup') { S.wiz = { step: 0, rooms: {}, users: {}, devices: {}, price: null, meter: '', limit: 10 }; S.tab = 'setup'; S.disc = await api('GET', '/discovery'); render(); return; }
    if (act === 'wizNext') { S.wiz.step++; renderView(); return; }
    if (act === 'wizBack') { S.wiz.step--; renderView(); return; }
    if (act === 'wizFinish') { await finishWizard(el.dataset.v === 'skip'); return; }
    if (act === 'addtier') { const t = S.config.capacity.tiers; const last = t[t.length - 1]; t.push({ fromKw: last && last.toKw !== null ? last.toKw : 0, toKw: null, priceNok: 0 }); renderView(); renderSaveBar(); return; }
    if (act === 'rmtier') { S.config.capacity.tiers.splice(el.dataset.k, 1); renderView(); renderSaveBar(); return; }
    if (act === 'resetlede') { S.config.capacity.tiers = JSON.parse(JSON.stringify(LEDE)); renderView(); renderSaveBar(); return; }
    if (act === 'addcal') { const cals = S.config.zones[el.dataset.room].setpoints.calendars; cals.push({ id: 'c' + uid(), days: [], temps: [...cals[0].temps] }); renderView(); renderSaveBar(); return; }
    if (act === 'rmcal') { S.config.zones[el.dataset.room].setpoints.calendars.splice(el.dataset.cal, 1); renderView(); renderSaveBar(); return; }
    if (act === 'addpoint') { S.config.climate.curve.push({ t: 5, offset: 0 }); renderView(); renderSaveBar(); return; }
    if (act === 'rmpoint') { S.config.climate.curve.splice(el.dataset.k, 1); renderView(); renderSaveBar(); return; }
    if (act === 'addcop') { getAt('savings.' + el.dataset.curve).push({ t: 0, cop: 3 }); renderView(); renderSaveBar(); return; }
    if (act === 'rmcop') { const cv = getAt('savings.' + el.dataset.curve); if (cv.length > 1) cv.splice(el.dataset.k, 1); renderView(); renderSaveBar(); return; }
    if (act === 'resetcop') { const air = el.dataset.curve === 'airCopCurve'; const src = air ? AIR_TO_AIR_COP_CURVE : DEFAULT_COP_CURVES[el.dataset.curve.split('.')[1]]; if (air) S.config.savings.airCopCurve = src.map((p) => ({ ...p })); else S.config.savings.copCurves[el.dataset.curve.split('.')[1]] = src.map((p) => ({ ...p })); renderView(); renderSaveBar(); return; }
  } catch (e) { fail(e); }
});

function newRoom(d) {
  const first = d.thermostats[0];
  const id = d.id;
  const home = Array.from({ length: 24 }, (_, h) => (h >= 6 && h < 23 ? 21 : 19));
  const sp = { calendars: [{ id: 'weekdays', days: [1, 2, 3, 4, 5], temps: home }, { id: 'weekend', days: [6, 0], temps: [...home] }], away: -1, trip: -2, holiday: 16 };
  const type = first ? first.suggestedType : DEFAULT_HEATING_TYPE;
  const dd = (S.disc.zoneDevices || {})[id] || { contacts: [], motion: [] };
  return { id, name: d.name, enabled: true, setpointsVersion: 4, heatingType: type, coastHours: null, heatUpHours: null,
    thermostats: d.thermostats.map((t) => ({ deviceId: t.id, enabled: true })),
    contacts: dd.contacts.filter((c) => c.suggestedKind && c.suggestedKind !== 'interiorDoor').map((c) => ({ deviceId: c.id, kind: c.suggestedKind })),
    motionDeviceIds: dd.motion.map((m) => m.id), tempSensorId: null, powerDeviceId: null, rule: { type: 'house' }, setpoints: sp,
    minTemp: 10, maxTemp: 26, windowSetpoint: null, facing: 'none', shed: { enabled: true, priority: null, maxMinutes: 180, defaultsVersion: 2, maxDropC: 2, nominalKw: null, lagMinutes: null } };
}
/** The app drops removed devices and activates new thermostats on its own: follow that, keeping any unsaved edits. */
function adoptServerDevices(server) {
  if (!S.config) return;
  if (!dirty()) { S.config = clone(server); S.saved = clone(server); return; }
  const sv = new Map(server.zones.map((z) => [z.id, z]));
  S.config.zones = S.config.zones.filter((z) => sv.has(z.id));
  for (const z of S.config.zones) {
    const s = sv.get(z.id);
    z.thermostats = [...z.thermostats.filter((t) => s.thermostats.some((x) => x.deviceId === t.deviceId)), ...s.thermostats.filter((x) => !z.thermostats.some((t) => t.deviceId === x.deviceId))];
    z.contacts = z.contacts.filter((c) => s.contacts.some((x) => x.deviceId === c.deviceId));
    z.motionDeviceIds = z.motionDeviceIds.filter((m) => s.motionDeviceIds.includes(m));
    if (z.tempSensorId && z.tempSensorId !== s.tempSensorId && s.tempSensorId === null) z.tempSensorId = null;
    if (z.powerDeviceId && z.powerDeviceId !== s.powerDeviceId && !s.powerDeviceId) z.powerDeviceId = null;
  }
  // a power limit set by a flow in the meantime is taken over too, unless it is being edited here
  if (JSON.stringify(S.config.capacity.limitsKw) === JSON.stringify(S.saved.capacity.limitsKw)) S.config.capacity.limitsKw = clone(server.capacity.limitsKw);
  S.saved = clone(server);
}
function syncRoom(z) { if (!z) return; const d = S.disc.zones.find((x) => x.id === z.id); if (!d) return; for (const t of d.thermostats) if (!z.thermostats.some((x) => x.deviceId === t.id)) z.thermostats.push({ deviceId: t.id, enabled: true }); }

// A file the page makes itself (log, history, settings). The Homey app and my.homey.app do not let a settings page download a
// file, so the button would do nothing: the content is shown in a window instead, with Copy, Share (where the device can share
// a file, e.g. an iPhone) and Download (which works in a normal browser).
const EXPORT = { name: '', content: '', type: '' };
const EXPORT_SHOWN = 200000; // characters shown in the window; Copy, Share and Download always take all of it
function download(name, content, type) {
  Object.assign(EXPORT, { name, content, type });
  $('#exporttitle').textContent = name;
  $('#exportcopy').textContent = T('ui.export.copy');
  $('#exportdownload').textContent = T('ui.export.download');
  $('#exportshare').textContent = T('ui.export.share');
  $('#exportclose').setAttribute('aria-label', T('ui.zoom.close')); $('#exportclose').title = T('ui.zoom.close');
  $('#exportshare').hidden = !(navigator.canShare && navigator.canShare({ files: [new File([''], name, { type })] }));
  const lines = content.split('\n').length;
  $('#exporthint').textContent = T('ui.export.hint', { lines }) + (content.length > EXPORT_SHOWN ? ' ' + T('ui.export.cut') : '');
  $('#exporttext').value = content.length > EXPORT_SHOWN ? content.slice(0, EXPORT_SHOWN) : content;
  $('#export').hidden = false; document.body.style.overflow = 'hidden';
  $('#exportcopy').focus();
}
function closeExport() { $('#export').hidden = true; document.body.style.overflow = ''; $('#exporttext').value = ''; EXPORT.content = ''; }
async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (e) { /* fall back below */ }
  const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove(); return ok;
}
document.addEventListener('click', async (ev) => {
  const b = ev.target && ev.target.closest && ev.target.closest('[data-export-act]'); if (!b) return;
  const act = b.getAttribute('data-export-act');
  if (act === 'close') return closeExport();
  if (act === 'copy') { toast(T(await copyText(EXPORT.content) ? 'ui.export.copied' : 'ui.export.copyFailed')); return; }
  if (act === 'share') {
    try { await navigator.share({ files: [new File([EXPORT.content], EXPORT.name, { type: EXPORT.type })], title: EXPORT.name }); } catch (e) { if (e && e.name !== 'AbortError') toast(T('ui.export.copyFailed')); }
    return;
  }
  if (act === 'download') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([EXPORT.content], { type: EXPORT.type })); a.download = EXPORT.name; document.body.appendChild(a); a.click(); a.remove(); }
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('#export').hidden) closeExport(); });

function viewSetup() {
  const w = S.wiz; const steps = 5; const d = S.disc;
  let h = `<div class="muted">${esc(T('ui.setup.step', { n: w.step + 1, total: steps }))}</div>`;
  if (w.step === 0) h += `<h2>${esc(T('ui.setup.welcome'))}</h2><div class="card"><p>${esc(T('ui.setup.intro'))}</p></div>`;
  if (w.step === 1) {
    h += `<h2>${esc(T('ui.setup.rooms'))}</h2><div class="muted">${esc(T('ui.setup.roomsHelp'))}</div>`;
    h += [...d.zones].sort(byName).map((z) => { const checked = w.rooms[z.id] !== undefined ? w.rooms[z.id] : !S.config.zones.some((c) => c.id === z.id) ? true : false; w.rooms[z.id] = checked; const t = z.thermostats[0];
      return frBox(`data-wiz="rooms:${esc(z.id)}"`, `${esc(z.name)} <span class="muted">${z.thermostats.length} ${esc(T('ui.thermostats'))}${t ? ' · ' + esc(T('ui.type.' + t.suggestedType)) : ''}${S.config.zones.some((c) => c.id === z.id) ? ' · ' + esc(T('ui.setup.already')) : ''}</span>`, checked); }).join('') || `<div class="muted">${esc(T('ui.noFreeRooms'))}</div>`;
  }
  if (w.step === 2) {
    h += `<h2>${esc(T('ui.setup.people'))}</h2><div class="muted">${esc(T('ui.setup.peopleHelp'))}</div>`;
    h += d.users.map((u) => { const c = w.users[u.id] !== undefined ? w.users[u.id] : true; w.users[u.id] = c; return frBox(`data-wiz="users:${esc(u.id)}"`, `${esc(u.name)} <span class="muted">(${esc(T('ui.src.user'))})</span>`, c); }).join('');
    h += d.presenceDevices.map((u) => { const c = w.devices[u.id] !== undefined ? w.devices[u.id] : false; w.devices[u.id] = c; return frBox(`data-wiz="devices:${esc(u.id)}"`, `${esc(devLabel(u))} <span class="muted">(${esc(T('ui.src.device'))})</span>`, c); }).join('');
  }
  if (w.step === 3) {
    const pr = w.price || (w.price = Object.assign({}, S.config.price));
    const power = (d.powerDevices || []).map((x) => [x.id, devLabel(x, true)]);
    h += `<h2>${esc(T('ui.setup.energy'))}</h2><div class="card">${fr(esc(T('ui.price.type')), `<select data-wiz="ptype:x">${[['fixed', T('ui.price.fixed')], ['spot', T('ui.price.spot')]].map(([v, l]) => `<option value="${v}" ${pr.type === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${pr.type === 'fixed' ? fr(esc(T('ui.price.fixedValue')), `<input type="number" step="0.01" data-wiz="pfixed:x" value="${pr.fixedNokPerKwh}">`, 'kr/kWh') : fr(esc(T('ui.price.zone')), `<select data-wiz="pzone:x">${['NO1', 'NO2', 'NO3', 'NO4', 'NO5'].map((z) => `<option ${pr.zone === z ? 'selected' : ''}>${z}</option>`).join('')}</select>`)}
      ${fr(esc(T('ui.meter')), `<select data-wiz="meter:x">${[['', T('ui.none')], ...power].map(([v, l]) => `<option value="${esc(v)}" ${w.meter === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${fr(esc(T('ui.setup.limit')), `<input type="number" step="0.5" min="0" data-wiz="limit:x" value="${w.limit}">`, 'kW')}<div class="muted">${esc(T('ui.setup.energyHelp'))}</div></div>`;
  }
  if (w.step === 4) h += `<h2>${esc(T('ui.setup.done'))}</h2><div class="card"><p>${esc(T('ui.setup.doneText'))}</p></div>`;
  h += `<div class="row">${w.step > 0 ? `<button data-act="wizBack">${esc(T('ui.back'))}</button>` : ''}${w.step < steps - 1 ? `<button class="primary" data-act="wizNext">${esc(T('ui.next'))}</button>` : `<button class="primary" data-act="wizFinish" data-v="go">${esc(T('ui.setup.finish'))}</button>`}<button data-act="wizFinish" data-v="skip">${esc(T('ui.setup.skip'))}</button></div>`;
  return h;
}
async function finishWizard(skip) {
  const cfg = clone(S.config); const w = S.wiz;
  if (!skip) {
    for (const z of S.disc.zones) if (w.rooms[z.id] && !cfg.zones.some((c) => c.id === z.id)) cfg.zones.push(newRoom(z));
    for (const u of S.disc.users) if (w.users[u.id] && !cfg.persons.some((p) => p.source.id === u.id)) cfg.persons.push({ id: 'p' + uid(), name: u.name, source: { type: 'user', id: u.id }, countsForHouse: true, schedule: [], exceptions: [] });
    for (const u of S.disc.presenceDevices) if (w.devices[u.id] && !cfg.persons.some((p) => p.source.id === u.id)) cfg.persons.push({ id: 'p' + uid(), name: u.name, source: { type: 'device', id: u.id }, countsForHouse: true, schedule: [], exceptions: [] });
    if (w.price) cfg.price = Object.assign(cfg.price, w.price);
    if (w.meter) { cfg.capacity.meterDeviceId = w.meter; cfg.capacity.enabled = true; cfg.capacity.limitsKw = cfg.capacity.limitsKw.map((v, m) => (m >= 10 || m <= 2 ? w.limit : v)); }
  }
  cfg.onboarded = true;
  try { S.config = await api('POST', '/config', { config: cfg, base: S.saved }); S.saved = clone(S.config); S.status = await api('GET', '/status'); S.tab = 'overview'; toast(T('ui.saved')); render(); } catch (e) { fail(e); }
}

document.addEventListener('toggle', (ev) => { const d = ev.target; if (d && d.dataset && d.dataset.why) S.openWhy[d.dataset.why] = d.open; }, true);

$('#save').addEventListener('click', async () => { try { S.config = await api('POST', '/config', { config: S.config, base: S.saved }); S.saved = clone(S.config); S.status = await api('GET', '/status'); toast(T('ui.saved')); render(); } catch (e) { fail(e); } });
$('#discard').addEventListener('click', () => { S.config = clone(S.saved); render(); });
