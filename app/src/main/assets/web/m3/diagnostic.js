/* 诊断页（E16，M3 自建，从设置「关于」进）：版本 / 服务端地址(不含 token) / 鉴权 / /health /
   /api/sources / 最近一次播放失败（localStorage vinylla:lastFail）/ 渲染内核。只读，不发变更。 */
(function () {
  'use strict';
  var F = window.VinyllaNav, N = window.Native, A = window.VinyllaApp;
  var listEl = document.getElementById('list'), backBtn = document.getElementById('back'), countEl = document.getElementById('dg-count');
  var n = 0;
  function log(m) { if (N && N.log) N.log('i', 'diag ' + m); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function add(label, value, id) {
    var row = document.createElement('div');
    row.className = 'lp-row';
    row.setAttribute('data-focusable', '');
    row.setAttribute('tabindex', '-1');
    row.setAttribute('data-nav-key', 'dg:list:' + n);
    n++;
    row.innerHTML = '<div class="lp-meta"><div class="lp-t">' + esc(label) + '</div>' +
      '<div class="lp-a" id="' + (id || ('dg-v-' + n)) + '">' + esc(value) + '</div></div>';
    listEl.appendChild(row);
  }
  function cfg() { return (N && N.config) ? N.config() : { server: '', configured: false }; }

  var c = cfg();
  add('版本', (c.version || '—') + (c.versionCode != null ? ' (' + c.versionCode + ')' : ''), 'dg-version');
  add('服务端地址', c.server || '未配置', 'dg-server');
  add('鉴权状态', '应用密钥 · 已内置（X-App-Secret 由壳注入；token 不显示）', 'dg-auth');
  add('/health 测试', '测试中…', 'dg-health');
  add('/api/sources', '查询中…', 'dg-sources');
  var lf = null;
  try { lf = JSON.parse(localStorage.getItem('vinylla:lastFail') || 'null'); } catch (e) {}
  if (lf) {
    var t = new Date(lf.at || Date.now());
    var hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0');
    add('最近一次播放失败', (lf.title || ('id ' + lf.id)) + ' · ' + (lf.reason || '') + (lf.code ? (' · code=' + lf.code) : '') + ' · ' + hh, 'dg-fail');
  } else {
    add('最近一次播放失败', '无记录', 'dg-fail');
  }
  add('渲染内核', '系统 WebView (Android 14 / Chromium 116)', 'dg-core');
  countEl.textContent = n + ' 项';

  if (F) {
    F.defineArea('dg:back', { axis: 'x', itemCount: 1, exitKeys: { down: 'dg:list' } });
    F.setItems('dg:back', ['dg:back:0']);
    F.defineArea('dg:list', { axis: 'y', itemCount: n, exitKeys: { up: 'dg:back', left: 'dg:back' } });
    F.setItems('dg:list', Array.from({ length: n }, function (_, i) { return 'dg:list:' + i; }));
    if (F.focusExact) F.focusExact('dg:list:0'); else F.focus('dg:list:0');
  }
  backBtn.setAttribute('data-nav-key', 'dg:back:0');
  backBtn.onclick = function () { location.href = 'settings.html'; };
  window.onBack = function () { location.href = 'settings.html'; return true; };

  // 活体探测（不改任何状态）
  if (N && N.api) {
    N.api('/health', {}).then(function (r) {
      var d = (r && r.data) || {};
      var el = document.getElementById('dg-health');
      if (el) el.textContent = '✓ code=0 ' + JSON.stringify(d).slice(0, 80);
    }).catch(function (e) {
      var el = document.getElementById('dg-health');
      if (el) el.textContent = '✗ code=' + (e && e.code) + ' ' + ((e && e.msg) || '').slice(0, 60);
    });
    N.api('/api/sources', {}).then(function (r) {
      var d = (r && r.data) || {};
      var arr = Array.isArray(d) ? d : (d.sources || d.list || []);
      var el = document.getElementById('dg-sources');
      if (el) el.textContent = '✓ ' + (arr.length || 0) + ' 个源' + (arr.length ? '：' + arr.slice(0, 5).map(function (x) { return x.name || x.id || x; }).join(', ') : '');
    }).catch(function (e) {
      var el = document.getElementById('dg-sources');
      if (el) el.textContent = '✗ code=' + (e && e.code) + ' ' + ((e && e.msg) || '').slice(0, 50) + '（接口可能未开放）';
    });
  } else {
    var h = document.getElementById('dg-health'); if (h) h.textContent = '壳未接入';
    var s = document.getElementById('dg-sources'); if (s) s.textContent = '壳未接入';
  }
  log('ready items=' + n);
})();
