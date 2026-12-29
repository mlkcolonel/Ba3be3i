"use strict";
/* hypno-backend — client : parle à l'API, aucune donnée en local sauf le profil */
(function () {
  const $ = function (s) { return document.querySelector(s); };
  const $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  const esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  const store = {
    get: function (k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };

  const state = { csrf: '', authed: false, settings: { blurIp: false, collect: true, retention: 200, webhook: '', geo: true }, logs: [], total: 0, offset: 0, q: '' };
  let myRec = null;

  async function api(path, opt) {
    opt = opt || {};
    const o = { method: opt.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opt.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opt.body); }
    if (state.csrf && o.method !== 'GET') o.headers['X-CSRF-Token'] = state.csrf;
    const r = await fetch(path, o);
    const j = r.status === 204 ? null : await r.json().catch(function () { return null; });
    if (!r.ok) throw new Error((j && j.error) || 'HTTP ' + r.status);
    return j;
  }

  /* ---------- skull ---------- */
  const SK = ["....XXXXXXXX....", "..XXXXXXXXXXXX..", ".XXXXXXXXXXXXXX.", "XXXXXXXXXXXXXXXX", "XXXXXXXXXXXXXXXX", "XXX..XXXXXX..XXX", "XX....XXXX....XX", "XX....XXXX....XX", "XXX..XXXXXX..XXX", "XXXXX.XXXX.XXXXX", "XXXXXXXXXXXXXXXX", "XXXXX..XX..XXXXX", ".XXXX..XX..XXXXX", "..XXXXXXXXXXXX..", "...XXXXXXXXXX...", "....XXXXXXXX....", ".....XXXXXX.....", "......XXXX......"];
  (function () {
    const rw = 9, cols = 16;
    let s = '<svg viewBox="0 0 ' + (cols * rw) + ' ' + (SK.length * rw) + '" style="shape-rendering:crispEdges" aria-hidden="true">';
    SK.forEach(function (row, y) {
      row.split('').forEach(function (ch, x) {
        if (ch === 'X') { const h = 292 - y * 2.6, l = 46 + (x / cols) * 14; s += '<rect x="' + (x * rw) + '" y="' + (y * rw) + '" width="' + rw + '" height="' + rw + '" fill="hsl(' + h + ' 88% ' + l + '%)"/>'; }
      });
    });
    s += '</svg>';
    $('#skull').innerHTML = s;
  })();

  /* ---------- profil local ---------- */
  const DEF = { pseudo: 'cooler_than_u', tagline: "Hey, I'm cooler_than_u. You can call me Kenny.", about: 'HYPNOSPACE SUCKS.\nCYBERWORLDS IS WAY BETTER.\nFIND ME ON THERE.', disclaimer: 'Disclaimer: I found the art on this page on another website.' };
  const P = Object.assign({}, DEF, store.get('hs_profile', {}));
  function applyProf() {
    $('#pseudo').textContent = P.pseudo;
    $('#tagline').textContent = P.tagline;
    $('#about').textContent = P.about;
    $('#disclaimer').textContent = P.disclaimer;
    $('#hdrTitle').textContent = 'Données du citoyen — page de ' + P.pseudo;
    $('#hdrUrl').textContent = 'Page Hypnospace de ' + P.pseudo;
    $('#about').style.whiteSpace = 'pre-wrap';
    document.title = 'HS · ' + P.pseudo;
  }
  applyProf();

  let editing = false;
  $('#editBtn').onclick = function () {
    editing = !editing;
    ['#pseudo', '#tagline', '#about', '#disclaimer'].forEach(function (s) { $(s).setAttribute('contenteditable', editing ? 'true' : 'false'); });
    $('#saveBtn').style.display = editing ? 'inline-block' : 'none';
    $('#editBtn').textContent = editing ? 'annuler' : 'éditer la page';
    $('#editHint').textContent = editing ? "modifie le texte à l'écran" : 'le contenu reste dans ce navigateur';
    if (!editing) applyProf();
  };
  $('#saveBtn').onclick = function () {
    P.pseudo = ($('#pseudo').textContent || DEF.pseudo).slice(0, 28).trim() || DEF.pseudo;
    P.tagline = ($('#tagline').textContent || '').slice(0, 140);
    P.about = ($('#about').textContent || '').slice(0, 400);
    P.disclaimer = ($('#disclaimer').textContent || '').slice(0, 200);
    store.set('hs_profile', P);
    editing = false;
    ['#pseudo', '#tagline', '#about', '#disclaimer'].forEach(function (s) { $(s).setAttribute('contenteditable', 'false'); });
    $('#saveBtn').style.display = 'none'; $('#editBtn').textContent = 'éditer la page'; $('#editHint').textContent = 'enregistré';
    applyProf();
  };

  /* ---------- navigation ---------- */
  $$('.tab').forEach(function (t) { t.onclick = function () { go(t.dataset.p); }; });
  $$('[data-go]').forEach(function (b) { b.onclick = function () { go(b.dataset.go); }; });
  function go(p) {
    $$('.tab').forEach(function (t) { t.classList.toggle('on', t.dataset.p === p); });
    $$('.page').forEach(function (x) { x.classList.remove('on'); });
    const el = $('#p-' + p); if (el) el.classList.add('on');
    if (p === 'admin') renderAdmin();
    if (p === 'log') renderLog();
  }

  function tick() { $('#clk').textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
  tick(); setInterval(tick, 15000);

  /* ---------- empreinte ---------- */
  function fp() {
    try {
      const c = document.createElement('canvas'); c.width = 220; c.height = 60;
      const x = c.getContext('2d');
      x.fillStyle = '#1c0f31'; x.fillRect(0, 0, 220, 60);
      x.fillStyle = '#ff3fd0'; x.font = '16px monospace'; x.fillText('hypno:' + navigator.language + '|' + screen.width, 4, 26);
      x.strokeStyle = '#29e0d0'; x.beginPath(); x.arc(70, 34, 18, 0, Math.PI * 1.6); x.stroke();
      return c.toDataURL();
    } catch (e) { return 'n/a'; }
  }
  async function sha(s) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b)).map(function (x) { return x.toString(16).padStart(2, '0'); }).join('');
  }
  function gl() {
    try {
      const c = document.createElement('canvas'); const g = c.getContext('webgl');
      if (!g) return 'n/a';
      const d = g.getExtension('WEBGL_debug_renderer_info');
      return d ? String(g.getParameter(d.UNMASKED_RENDERER_WEBGL)).slice(0, 70) : 'n/a';
    } catch (e) { return 'n/a'; }
  }
  function device() {
    const t = (navigator.maxTouchPoints || 0) > 0, w = innerWidth;
    if (t && w <= 760) return 'mobile';
    if (t) return 'tablette';
    return 'bureau';
  }
  function parseUA(ua) {
    const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'autre';
    const os = /Windows NT/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'inconnu';
    return { b: b, os: os };
  }

  /* ---------- visite ---------- */
  async function sendVisit() {
    const payload = {
      vp: innerWidth + '×' + innerHeight, scr: (screen.width || 0) + '×' + (screen.height || 0),
      dpr: devicePixelRatio || 1, lang: navigator.language, langs: (navigator.languages || []).join(', '),
      tz: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return '?'; } })(),
      cores: navigator.hardwareConcurrency || 0, mem: navigator.deviceMemory || 0,
      touch: navigator.maxTouchPoints || 0, gl: gl(), device: device(),
      webdriver: !!navigator.webdriver, fp: (await sha(fp())).slice(0, 20)
    };
    try {
      await api('/api/visit', { method: 'POST', body: payload });
      myRec = payload;
      await loadPublic();
    } catch (e) { myRec = null; renderLog(); }
  }

  async function loadPublic() {
    const s = await api('/api/session');
    state.authed = !!s.authed;
    state.csrf = s.csrf || '';
    Object.assign(state.settings, s.settings || {});
    $('#counter').textContent = String(1174 + (state.total || 0)).padStart(6, '0');
  }

  function renderLog() {
    const box = $('#logPane');
    if (!state.settings.collect) {
      box.innerHTML = '<p class="big">collecte <span class="m">désactivée</span>.</p><p class="dim">rien n\'est enregistré en ce moment.</p>';
      return;
    }
    if (!myRec) { box.innerHTML = '<p class="dim">collecte en cours...</p>'; return; }
    const rows = [
      ['résolution', myRec.vp], ['écran', myRec.scr], ['langue', myRec.lang], ['fuseau', myRec.tz],
      ['appareil', myRec.device], ['GPU', myRec.gl], ['empreinte', myRec.fp], ['bot', myRec.webdriver ? 'oui (webdriver)' : 'non']
    ];
    box.innerHTML = '<p class="big">Ta visite a été <span class="m">envoyée au serveur</span>.</p>' +
      '<p class="dim">L’adresse IP et les données de géolocalisation sont obtenues côté serveur et restent invisibles ici. L’administrateur peut les consulter.</p>' +
      '<dl class="kv">' + rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('') + '</dl>' +
      '<div class="row" style="margin-top:8px"><button class="btn sm" id="geoBtn">Géolocalisation précise</button><button class="btn sm" id="dashBtn">Tableau de bord</button></div><div class="ok" id="geoOut"></div>';
    $('#dashBtn').onclick = function () { go('admin'); };
    $('#geoBtn').onclick = geo;
  }
  function geo() {
    if (!navigator.geolocation) { $('#geoOut').textContent = '> indisponible'; return; }
    $('#geoOut').textContent = "> demande d'autorisation...";
    navigator.geolocation.getCurrentPosition(function (p) {
      $('#geoOut').textContent = '> ' + p.coords.latitude.toFixed(4) + ', ' + p.coords.longitude.toFixed(4) + ' (±' + Math.round(p.coords.accuracy) + ' m)';
    }, function () { $('#geoOut').textContent = '> refusée'; }, { timeout: 9000 });
  }

  /* ---------- livre d'or ---------- */
  async function renderGB() {
    const box = $('#gbList');
    try {
      const j = await api('/api/guest');
      if (!j.items.length) { box.innerHTML = '<p class="dim">personne n\'a signé. sois le premier.</p>'; return; }
      box.innerHTML = j.items.map(function (e) {
        return '<div class="gb"><span class="who">' + esc(e.n) + '</span> <span class="when">' + esc(new Date(e.t).toLocaleString('fr-FR')) + '</span><p class="msg">' + esc(e.m) + '</p></div>';
      }).join('');
    } catch (e) { box.innerHTML = '<p class="dim">livre d\'or indisponible.</p>'; }
  }
  $('#gbSend').onclick = async function () {
    const n = $('#gbName').value.trim(), m = $('#gbMsg').value.trim();
    if (!n || !m) { $('#gbErr').textContent = '> pseudo et message requis'; return; }
    try {
      await api('/api/guest', { method: 'POST', body: { name: n, msg: m } });
      $('#gbErr').textContent = ''; $('#gbMsg').value = ''; renderGB();
    } catch (e) { $('#gbErr').textContent = '> ' + e.message; }
  };

  /* ---------- admin ---------- */
  function renderLock(msg) {
    $('#adminZone').innerHTML = '<div class="pane lock"><div class="ic">*</div>' +
      '<p class="big" style="margin:0 0 4px">zone protégée</p>' +
      '<p class="dim" style="margin:0 0 8px">session serveur, cookie httpOnly</p>' +
      '<input class="field" id="pw" type="password" placeholder="mot de passe" autocomplete="current-password">' +
      '<div class="row" style="justify-content:center"><button class="btn pri" id="loginBtn">entrer</button></div>' +
      '<div class="err" id="lOut">' + esc(msg || '') + '</div></div>';
    const submit = async function () {
      try {
        const j = await api('/api/login', { method: 'POST', body: { password: $('#pw').value } });
        state.csrf = j.csrf; state.authed = true; renderAdmin();
      } catch (e) { $('#lOut').textContent = '> ' + e.message; }
    };
    $('#loginBtn').onclick = submit;
    $('#pw').onkeydown = function (e) { if (e.key === 'Enter') submit(); };
    $('#pw').focus();
  }

  async function renderAdmin() {
    if (!state.authed) { renderLock(); return; }
    const z = $('#adminZone');
    z.innerHTML = '<p class="dim">chargement...</p>';
    let stats;
    try { stats = await api('/api/stats'); } catch (e) { state.authed = false; renderLock(e.message); return; }
    const max = Math.max.apply(null, stats.days.concat([1]));
    const labels = [];
    for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); labels.push(d.toLocaleDateString('fr-FR', { weekday: 'short' }).slice(0, 3)); }

    z.innerHTML =
      '<div class="stats"><div class="stat"><b>' + stats.total + '</b><span>visites</span></div>' +
      '<div class="stat"><b>' + stats.uniques + '</b><span>IP uniques</span></div>' +
      '<div class="stat"><b>' + stats.sessions + '</b><span>sessions</span></div>' +
      '<div class="stat"><b>' + stats.bots + '</b><span>bots</span></div></div>' +
      '<div class="card" style="margin-bottom:9px"><div class="sec" style="margin-top:0">7 derniers jours</div>' +
      '<div class="chart">' + stats.days.map(function (n, i) { return '<div style="height:' + Math.max(3, (n / max) * 100) + '%"><i>' + labels[i] + '</i></div>'; }).join('') + '</div><div style="height:12px"></div></div>' +
      '<div class="row" style="margin-bottom:7px"><input class="field" id="fq" placeholder="filtrer" style="flex:1;margin:0" value="' + esc(state.q) + '">' +
      '<a class="btn sm" href="/api/logs/export?format=json">json</a><a class="btn sm" href="/api/logs/export?format=csv">csv</a>' +
      '<button class="btn sm red" id="purge">purger</button><button class="btn sm" id="lockNow">sortir</button></div>' +
      '<table class="tbl"><thead><tr><th>quand</th><th>ip</th><th>lieu</th><th>client</th><th></th></tr></thead><tbody id="rows"><tr><td colspan="5" class="dim">chargement...</td></tr></tbody></table>' +
      '<div class="row" style="margin-top:6px"><button class="btn sm" id="more">charger plus</button><span class="dim" id="cnt"></span></div>' +
      '<div class="sec">réglages</div><div class="card">' +
      '<div class="sw"><span>masquer les IP</span><span class="tog ' + (state.settings.blurIp ? 'on' : '') + '" id="tBlur">' + (state.settings.blurIp ? 'on' : 'off') + '</span></div>' +
      '<div class="sw"><span>collecte</span><span class="tog ' + (state.settings.collect ? 'on' : '') + '" id="tCol">' + (state.settings.collect ? 'on' : 'off') + '</span></div>' +
      '<div class="sw"><span>géo</span><span class="tog ' + (state.settings.geo ? 'on' : '') + '" id="tGeo">' + (state.settings.geo ? 'on' : 'off') + '</span></div>' +
      '<div class="sw"><span>rétention</span><select class="field" id="tRet" style="width:120px;margin:0;font-size:15px">' +
      [200, 500, 2000, 5000, 20000].map(function (n) { return '<option value="' + n + '"' + (state.settings.retention === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></div>' +
      '<div class="sw" style="border:none"><span>webhook</span><span style="flex:1"><input class="field" id="tHook" style="margin:0" placeholder="https://discord.com/api/webhooks/..." value="' + esc(state.settings.webhook) + '"></span></div>' +
      '<div class="row" style="margin-top:6px"><button class="btn sm grn" id="saveCfg">enregistrer</button></div></div>' +
      '<div class="sec">mot de passe</div><div class="card">' +
      '<div class="row"><input class="field" id="pw0" type="password" placeholder="actuel" style="flex:1;margin:0"><input class="field" id="pw1" type="password" placeholder="nouveau (12+)" style="flex:1;margin:0"><button class="btn" id="setPw">changer</button></div>' +
      '<div class="err" id="pwOut"></div></div>';

    state.offset = 0; state.logs = [];
    await loadRows();

    $('#fq').oninput = function () {
      state.q = this.value; state.offset = 0; state.logs = [];
      clearTimeout(window.__t);
      window.__t = setTimeout(loadRows, 220);
    };
    $('#more').onclick = function () { state.offset += 50; loadRows(true); };
    $('#lockNow').onclick = async function () { await api('/api/logout', { method: 'POST' }); state.authed = false; state.csrf = ''; renderLock('déconnecté'); };
    $('#purge').onclick = async function () {
      if (!confirm('supprimer les ' + stats.total + ' visites ?')) return;
      await api('/api/logs', { method: 'DELETE' }); renderAdmin();
    };
    $('#tBlur').onclick = function () { state.settings.blurIp = !state.settings.blurIp; saveSettings(); };
    $('#tCol').onclick = function () { state.settings.collect = !state.settings.collect; saveSettings(); };
    $('#tGeo').onclick = function () { state.settings.geo = !state.settings.geo; saveSettings(); };
    $('#saveCfg').onclick = function () { state.settings.retention = parseInt($('#tRet').value, 10); state.settings.webhook = $('#tHook').value.trim(); saveSettings(); };
    $('#setPw').onclick = async function () {
      try {
        await api('/api/password', { method: 'POST', body: { current: $('#pw0').value, next: $('#pw1').value } });
        $('#pwOut').className = 'ok'; $('#pwOut').textContent = '> changé, reconnecte-toi';
        state.authed = false; setTimeout(function () { renderLock('mot de passe changé'); }, 900);
      } catch (e) { $('#pwOut').className = 'err'; $('#pwOut').textContent = '> ' + e.message; }
    };
  }

  async function saveSettings() {
    try {
      await api('/api/settings', { method: 'PUT', body: state.settings });
      renderAdmin();
    } catch (e) { alert(e.message); }
  }

  async function loadRows(append) {
    try {
      const j = await api('/api/logs?q=' + encodeURIComponent(state.q) + '&offset=' + state.offset + '&limit=50');
      if (!append) state.logs = [];
      state.logs = state.logs.concat(j.items);
      const rows = state.logs.map(function (l) {
        return '<tr><td>' + esc(new Date(l.ts).toLocaleString('fr-FR')) + '</td>' +
          '<td class="ip">' + esc(l.ip) + (l.bot ? ' <span class="bot">[bot]</span>' : '') + '</td>' +
          '<td>' + esc(l.city || '—') + ', ' + esc(l.country || '?') + '</td>' +
          '<td>' + esc(l.browser) + ' · ' + esc(l.os) + '<br><span class="dim">' + esc(l.device) + '</span></td>' +
          '<td><details><summary>+</summary><div class="dim" style="font-size:14px;line-height:1.5">FAI: ' + esc(l.isp || '—') + '<br>ASN: ' + esc(l.asn || '—') + '<br>réf: ' + esc(l.ref) + '<br>vp: ' + esc(l.vp) + ' · écran: ' + esc(l.scr) + '<br>langues: ' + esc(l.langs || l.lang) + '<br>tz: ' + esc(l.tz) + '<br>GPU: ' + esc(l.gl) + '<br>FA: ' + esc(l.fp) + '</div></details></td></tr>';
      }).join('');
      $('#rows').innerHTML = rows || '<tr><td colspan="5" class="dim">aucune visite</td></tr>';
      $('#cnt').textContent = state.logs.length + ' / ' + j.total;
      $('#more').style.display = state.logs.length < j.total ? 'inline-block' : 'none';
    } catch (e) {
      $('#rows').innerHTML = '<tr><td colspan="5" class="dim">' + esc(e.message) + '</td></tr>';
    }
  }

  $('#lockBtn').onclick = function () { go('admin'); renderAdmin(); };
  $('#playBtn').onclick = function () { this.textContent = this.textContent === '▶' ? '❚❚' : '▶'; };

  /* ---------- boot ---------- */
  (async function () {
    try { await loadPublic(); } catch (e) {}
    renderGB();
    if (state.settings.collect) sendVisit();
    else renderLog();
  })();
})();