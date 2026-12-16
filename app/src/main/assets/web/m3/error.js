/* 降级态（M3 自建，保留作极少数最终出口）：必须展示 qualityRequested / qualityActual / degraded 三字段
   主按钮「自动重试」→ 回来源页并置 autoRetry 标记，由 app.js 走自动换源/下一首链路；
   上报失败 → POST /api/song/fail {id,url}。BACK → 来源页。 */
(function () {
  'use strict';
  var N = window.Native, A = window.VinyllaApp, F = window.VinyllaNav;

  function qs(k) {
    var m = new RegExp('[?&]' + k + '=([^&]*)').exec(location.search);
    return m ? decodeURIComponent(m[1]) : null;
  }

  var st = (A && A.playerState) ? A.playerState() : {};
  var cur = (A && A.queue) ? A.queue()[A.currentIndex()] : null;
  var fail = {
    id: qs('id') || (cur && cur.id) || '',
    title: qs('title') || st.title || (cur && cur.title) || '当前曲目',
    artist: qs('artist') || st.artist || (cur && cur.artist) || '',
    source: qs('source') || (cur && cur.source) || 'tx',
    reason: qs('reason') || '音源地址获取失败',
    qualityRequested: qs('qualityRequested') || st.qualityRequested || '320k',
    qualityActual: qs('qualityActual') || st.qualityActual || '',
    degraded: (qs('degraded') === '1') || !!st.degraded,
    url: qs('url') || ''
  };

  function log(m) { if (N && N.log) N.log('i', 'error ' + m); }

  function paint() {
    document.getElementById('er-title').textContent = fail.title;
    document.getElementById('er-artist').textContent = fail.artist || '—';
    document.getElementById('er-reason').textContent = fail.reason;
    document.getElementById('er-req').textContent = '请求 ' + fail.qualityRequested;
    var actEl = document.getElementById('er-act');
    if (fail.qualityActual) {
      actEl.textContent = '实际 ' + fail.qualityActual;
      actEl.style.color = fail.degraded ? '#93000a' : '';
      actEl.style.background = fail.degraded ? '#ffdad6' : '';
    } else actEl.textContent = '实际 —';
    document.getElementById('er-deg').style.display = fail.degraded ? '' : 'none';
    var q = (cur && cur.img) ? cur.img : '';
    if (q) document.getElementById('er-cover').src = q;
  }

  function setState(t) { document.getElementById('er-state').textContent = t || ''; }

  document.getElementById('er-retry').onclick = function () {
    log('retry auto id=' + fail.id);
    try { sessionStorage.setItem('vinylla:autoRetry', '1'); } catch (e) {}
    setState('正在自动重试…');
    // 回来源页后 app.js 读 autoRetry 标记，按正常链路自动换源一次、仍失败自动下一首
    location.href = MAP[FROM] || 'home.html';
  };

  document.getElementById('er-report').onclick = function () {
    if (!N || !N.api) { setState('壳未接入'); return; }
    setState('上报中…');
    // 契约 body 只认 {id, url}
    N.api('/api/song/fail', { id: fail.id, url: fail.url || '', __method: 'POST' })
      .then(function () { setState('已上报，后端会换源'); log('reported id=' + fail.id); })
      .catch(function (e) { setState('上报失败' + (e && e.code ? ' code=' + e.code : '')); log('report fail code=' + (e && e.code)); });
  };

  var FROM = qs('from') || 'player';
  var MAP = { home: 'home.html', playlist: 'playlist.html', charts: 'charts.html', search: 'search.html', player: 'player.html', lyrics: 'lyrics.html' };
  function goBack() { location.href = MAP[FROM] || 'home.html'; }
  document.getElementById('er-back').onclick = goBack;
  window.onBack = function () { goBack(); return true; };

  if (F) {
    F.defineArea('er:acts', { axis: 'x', itemCount: 3, exitKeys: {} });
    F.setItems('er:acts', ['er:acts:0', 'er:acts:1', 'er:acts:2']);
    F.focus('er:acts:0');
  }
  paint();
  log('paint qReq=' + fail.qualityRequested + ' qAct=' + (fail.qualityActual || '-') + ' degraded=' + fail.degraded);
})();
