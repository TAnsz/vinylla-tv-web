/* app 级共享态与页面路由：队列/播放状态一份，页面经 VinyllaApp 取，不重复存 */
(function () {
  var songs = [
    { id: '1', title: '晴天', artist: '周杰伦', duration: 269 },
    { id: '2', title: '七里香', artist: '周杰伦', duration: 296 },
    { id: '3', title: '童话镇', artist: '陈一发儿', duration: 245 },
    { id: '4', title: '消愁', artist: '毛不易', duration: 257 },
    { id: '5', title: '平凡之路', artist: '朴树', duration: 308 },
    { id: '6', title: '海阔天空', artist: 'Beyond', duration: 326 },
    { id: '7', title: '告白气球', artist: '周杰伦', duration: 215 },
    { id: '8', title: '突然好想你', artist: '五月天', duration: 236 },
    { id: '9', title: '光年之外', artist: '邓紫棋', duration: 246 },
    { id: '10', title: '倔强', artist: '五月天', duration: 259 },
    { id: '11', title: '温柔', artist: '五月天', duration: 267 },
    { id: '12', title: '她说', artist: '林俊杰', duration: 269 }
  ];
  var queue = songs.slice(0, 6);
  var cur = -1, playing = false, position = 0, degraded = false, resumePos = 0;

  // ---------------------------------------------------------------
  // 跨页面状态：六屏是多 HTML 跳转，模块级变量会随页面重载丢失，
  // 用 sessionStorage 把「当前曲目 / 队列 / 播放态 / 页面上下文」带过页面边界。
  //
  // 落盘 key 统一挂在 'vinylla:' 前缀下，别散着写：
  //   vinylla:session  播放态 + 页面上下文（本文件唯一写入方）
  //   vinylla:focus    焦点记忆（nav.js 唯一写入方）
  // ---------------------------------------------------------------
  var PREFIX = 'vinylla:';
  var SESSION_KEY = PREFIX + 'session';
  // 播放偏好（localStorage 持久化）：音质 / 单一四态播放模式(order|all|one|shuffle)
  var qualityPref = '320k', shuffleOn = false, repeatMode = 'off', playMode = 'order';
  try {
    qualityPref = localStorage.getItem(PREFIX + 'quality') || '320k';
    var pm = localStorage.getItem(PREFIX + 'mode');
    if (pm === 'order' || pm === 'all' || pm === 'one' || pm === 'shuffle') playMode = pm;
    else {
      shuffleOn = localStorage.getItem(PREFIX + 'shuffle') === '1';
      repeatMode = localStorage.getItem(PREFIX + 'repeat') || 'off';
      playMode = shuffleOn ? 'shuffle' : (repeatMode === 'one' ? 'one' : (repeatMode === 'all' ? 'all' : 'order'));
    }
    shuffleOn = playMode === 'shuffle';
    repeatMode = playMode === 'all' ? 'all' : (playMode === 'one' ? 'one' : 'off');
  } catch (e) {}

  function pageName() {
    var p = (location.pathname || '').split('/').pop() || '';
    return p ? p.replace(/\.html$/i, '') : 'home';
  }

  var curPage = pageName();
  // 告知壳当前页所在层（root=最外层 home/settings；sub=二级页 playlist/charts/search/player/lyrics/error）。
  // 壳的 BACK 超时兜底已改为「只打日志、不退出」，这里的 layer 只进诊断日志；
  // 退出的唯一依据是页面明确回 false（nav.js back()），另有连按两次 BACK 的防挂死退路。
  var PAGE_LAYER = (curPage === 'home' || curPage === 'settings') ? 'root' : 'sub';
  if (window.Native && window.Native.setLayer) {
    try { window.Native.setLayer(PAGE_LAYER); } catch (e) { /* 旧壳没有 setLayer 时忽略 */ }
  }
  var fromPage = null, bootPending = false;
  try {
    var rawSession = sessionStorage.getItem(SESSION_KEY);
    if (rawSession) {
      var st = JSON.parse(rawSession) || {};
      if (st.queue && st.queue.length) queue = st.queue;
      if (typeof st.cur === 'number') cur = st.cur;
      playing = !!st.playing;
      resumePos = Number(st.position) || 0;
      fromPage = (st.page && st.page !== curPage) ? st.page : (st.from || null);
      bootPending = !!st.pending;
    }
  } catch (e) { /* 隐私模式/配额问题忽略 */ }
  // 重开 app（无 session）：从 localStorage 恢复上次队列与当前曲，但不自动续播
  if (!rawSession) {
    try {
      var lq = JSON.parse(localStorage.getItem(PREFIX + 'queue') || 'null');
      if (Array.isArray(lq) && lq.length) {
        queue = lq;
        var lc = parseInt(localStorage.getItem(PREFIX + 'queueCur'), 10);
        cur = (isFinite(lc) && lc >= 0 && lc < queue.length) ? lc : 0;
        playing = false;
      }
    } catch (e) {}
  }

  // 【仪器】file:///android_asset 下 sessionStorage 到底共不共享，靠这两行判断：
  //   session read hit=yes/no  → 换页后还读得到上一页写的东西吗
  //   session write len=…      → 本页写了多少
  function logSession(action, raw) {
    if (window.Native && window.Native.log) {
      window.Native.log('i', 'session ' + action + ' hit=' + (raw ? 'yes' : 'no') +
        ' len=' + ((raw && raw.length) || 0) + ' at=' + curPage);
    }
  }
  logSession('read', rawSession);

  // ---- 跨页状态落盘：queue 序列化缓存 + localStorage 写入移出点击路径 ----
  // 点击 → 跳 player.html 前只需要同步写 sessionStorage（player 落地要读）；
  // 大队列 JSON.stringify 缓存在 queueJsonCache（队列变了才重算）；localStorage 留给下一拍（重开 app 兜底）。
  var queueJsonCache = null, queueRev = 0;
  var localTimer = null, localQueueRev = -1, localCur = null;
  function invalidateQueue() { queueJsonCache = null; queueRev++; }
  function queueJson() {
    if (queueJsonCache == null) {
      try { queueJsonCache = JSON.stringify(queue); } catch (e) { queueJsonCache = '[]'; }
    }
    return queueJsonCache;
  }
  function persist() {
    try {
      var payload = '{"queue":' + queueJson() +
        ',"cur":' + (Number(cur) || 0) +
        ',"playing":' + (playing ? 1 : 0) +
        ',"position":' + (Number(position) || 0) +
        ',"pending":' + (urlLoading ? 1 : 0) +
        ',"page":' + JSON.stringify(curPage) +
        ',"from":' + JSON.stringify(fromPage || null) +
        ',"at":' + Date.now() + '}';
      sessionStorage.setItem(SESSION_KEY, payload);
      logSession('write', payload);
      scheduleLocalPersist();
    } catch (e) { /* 忽略 */ }
  }
  function writeLocalNow() {
    try {
      if (localQueueRev !== queueRev) {
        localStorage.setItem(PREFIX + 'queue', queueJson());
        localQueueRev = queueRev;
      }
      if (localCur !== cur) {
        localStorage.setItem(PREFIX + 'queueCur', String(cur));
        localCur = cur;
      }
    } catch (e) {}
  }
  function scheduleLocalPersist() {
    if (localTimer) return;
    localTimer = setTimeout(function () { localTimer = null; writeLocalNow(); }, 0);
  }

  // ---- 播放链路：壳 Media3 是唯一播放器；页面不创建、不播放任何 HTML5 audio ----
  var qReq = qualityPref, qAct = null, degradedFlag = false, lastUrl = null;
  var failover = { toggleTriedKey: null, autoNext: 0 };
  var shell = { trackId: '', url: '', position: 0, duration: 0, playing: false, ended: false, errorCode: 0, errorMsg: '', mode: playMode };
  var urlLoading = bootPending, urlReqSeq = 0, shellErrorKey = '', endedHandledKey = '', lastPersistAt = 0;
  persist(); // 页面一加载就把上下文落地（pending 从 session 恢复，别在页面加载时清掉）
  function songKey(s) { return s ? ((s.source || '') + '|' + (s.id || '')) : ''; }
  function resetFailover() { failover.toggleTriedKey = null; failover.autoNext = 0; shellErrorKey = ''; endedHandledKey = ''; }
  var toastEl = null, toastTimer = null;

  function log(msg) {
    if (window.Native && window.Native.log) window.Native.log('i', msg);
    else if (window.console) window.console.log('[vinylla] ' + msg);
  }

  function hideToast() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
    toastEl = null;
  }
  /** 轻提示：绝对不跳页；solid 底色、无 blur/半透明，3.2s 自动消失 */
  function showToast(msg) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'vinylla-toast';
      toastEl.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:9999;' +
        'background:#121C2D;color:#FFFFFF;font:600 15px/22px "Plus Jakarta Sans","Noto Sans SC","Microsoft YaHei",sans-serif;' +
        'padding:10px 20px;border-radius:999px;max-width:820px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' +
        'pointer-events:none;text-align:center;';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg || '';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 3200);
  }

  function reportFail(song, url) {
    if (!(window.Native && window.Native.api && song && song.id)) return Promise.resolve(false);
    return window.Native.api('/api/song/fail', { id: song.id, url: url || '', __method: 'POST' })
      .then(function () { log('已上报 /api/song/fail'); return true; })
      .catch(function (e) { log('上报失败 code=' + (e && e.code)); return false; });
  }

  function recordLastFail(song, reason, err) {
    try {
      localStorage.setItem(PREFIX + 'lastFail', JSON.stringify({
        at: Date.now(), id: (song && song.id) || '', title: (song && song.title) || '',
        reason: reason || '', code: (err && err.code) || null
      }));
    } catch (e) {}
  }

  function finishFailure(song, reason, err) {
    playing = false; urlLoading = false;
    if (window.Native && window.Native.pause) try { window.Native.pause(); } catch (e) {}
    persist();
    recordLastFail(song, reason, err);
    showToast('音源暂时不可用，已自动换源并尝试下一首');
    log('播放失败（自动换源/下一首仍失败） id=' + (song && song.id) + ' reason=' + reason);
  }

  function failoverNext(song, reason, err) {
    if (failover.autoNext < 2 && queue.length > 1) {
      var ni = (window.VinyllaApp && window.VinyllaApp.nextIndex)
        ? window.VinyllaApp.nextIndex()
        : (cur + 1) % queue.length;
      if (ni !== cur) {
        failover.autoNext++;
        failover.toggleTriedKey = null;
        cur = ni; playing = true; position = 0; degradedFlag = false; urlLoading = true; lastUrl = null;
        persist();
        log('自动下一首 #' + failover.autoNext + ' idx=' + cur + ' id=' + (queue[cur] && queue[cur].id));
        notifyTrack();
        startTrack(queue[cur] || {}, 0, { stateSet: true });
        return;
      }
    }
    finishFailure(song, reason, err);
  }

  function retryWithToggle(song, reason, err) {
    var k = songKey(song);
    if (failover.toggleTriedKey === k) { failoverNext(song, reason, err); return; }
    failover.toggleTriedKey = k;
    log('换源重试 allowToggle=1 id=' + song.id + ' reason=' + reason);
    urlLoading = true; persist(); notifyTrack();
    var seq = ++urlReqSeq;
    setTimeout(function () {
      if (seq !== urlReqSeq || songKey(queue[cur]) !== k) { log('换源重试已过期丢弃 id=' + song.id); return; }
      requestUrl(song, { allowToggle: 1 }).then(function (res) {
        if (seq !== urlReqSeq || songKey(queue[cur]) !== k) { log('换源响应已过期丢弃 id=' + song.id); return; }
        try { onUrlOk(res); } catch (e) { onUrlFail(song, e); }
      }, function (e2) {
        if (seq !== urlReqSeq || songKey(queue[cur]) !== k) return;
        log('换源仍失败 code=' + (e2 && e2.code) + ' id=' + song.id + ' → 自动下一首');
        failoverNext(song, reason, e2);
      });
    }, 0);
  }

  function onUrlFail(song, e) {
    var reason = '取址失败 code=' + (e && e.code ? e.code : '?');
    urlLoading = false;
    persist();
    log('song/url 失败 code=' + (e && e.code) + ' id=' + (song && song.id) + ' → 先上报再换源重试');
    recordLastFail(song, reason, e);
    reportFail(song, lastUrl || '').then(function () { retryWithToggle(song, reason, e); });
  }

  /** 状态变了立刻通知页面重画（player 的 300ms 轮询之外，切歌同帧刷新标题/封面/进度） */
  function notifyTrack() {
    try { window.dispatchEvent(new CustomEvent('vinylla:track')); } catch (e) {}
  }

  /** 壳的 setQueue 只是接口约定：队列同步延后到下一拍、只传轻量字段，绝不放在点击路径里 */
  var queueSyncTimer = null, lastQueueSyncedRev = -1;
  function scheduleQueueSync() {
    if (!(window.Native && window.Native.setQueue)) return;
    if (lastQueueSyncedRev === queueRev || queueSyncTimer) return;
    queueSyncTimer = setTimeout(function () {
      queueSyncTimer = null;
      if (lastQueueSyncedRev === queueRev) return;
      lastQueueSyncedRev = queueRev;
      try {
        var light = queue.map(function (s) {
          return { id: s.id, source: s.source, title: s.title, artist: s.artist, duration: s.duration, img: s.img };
        });
        window.Native.setQueue(light);
        log('setQueue deferred n=' + light.length);
      } catch (e) {}
    }, 0);
  }

  function playUrl(url) {
    lastUrl = url; urlLoading = false; shellErrorKey = ''; endedHandledKey = '';
    var s = queue[cur] || {};
    if (window.Native && window.Native.playItem) {
      window.Native.playItem({ id: s.id || '', source: s.source || '', title: s.title || '', artist: s.artist || '',
        album: s.album || '', duration: s.duration || 0, img: s.img || '', url: url,
        qualityRequested: qReq, qualityActual: qAct || '', degraded: !!degradedFlag, mode: playMode });
      // 取址期间用户按了暂停：地址回来也别抢着播
      if (!playing && window.Native.pause) { try { window.Native.pause(); } catch (e) {} }
      scheduleQueueSync();
    } else log('Native.playItem 缺失，无法交给壳播放器');
    notifyTrack();
  }

  function playLocal() { log('无壳播放器，忽略本地播放'); }

  function findQueueIndexById(id) {
    for (var i = 0; i < queue.length; i++) if (String(queue[i] && queue[i].id) === String(id)) return i;
    return -1;
  }

  function handleShellError(s, st) {
    var src = st.url || lastUrl || '';
    var scheme = src.indexOf('https:') === 0 ? 'https' : 'http';
    var host = '';
    try { host = src ? new URL(src).host : ''; } catch (e) {}
    var err = { code: st.errorCode || 0, message: st.errorMsg || '' };
    degradedFlag = true; persist();
    log('audio error id=' + s.id + ' src=' + (src ? src.slice(0, 60) : '-'));
    log('audio error id=' + s.id + ' scheme=' + scheme + ' host=' + host + ' code=' + err.code +
      ' rs=1 net=' + (navigator.onLine ? 1 : 0) + ' msg=' + String(err.message || '-').slice(0, 80));
    var reason = '音源地址加载失败（audio error）';
    recordLastFail(s, reason, err);
    reportFail(s, src).then(function () { retryWithToggle(s, reason, err); });
  }

  function handleShellEnded() {
    log('ended cur=' + cur + ' queueLen=' + queue.length + ' mode=' + playMode);
    if (playMode === 'one') {
      position = 0; playing = true; persist();
      if (window.Native && window.Native.seek) window.Native.seek(0);
      if (window.Native && window.Native.resume) window.Native.resume();
      return;
    }
    if (playMode === 'order' && cur + 1 >= queue.length) {
      playing = false; persist(); log('queue end -> stop (order mode)');
      return;
    }
    window.VinyllaApp.playIndex(window.VinyllaApp.nextIndex(), null, { nav: false });
  }

  /** 壳状态推送/初次抓取：只认当前队列曲目，其他曲目的旧状态不覆盖页面 */
  function applyNativeState(st, allowLookup) {
    if (typeof st === 'string') { try { st = JSON.parse(st); } catch (e) { return false; } }
    if (!st || typeof st !== 'object') return false;
    shell = st;
    if (st.mode && st.mode !== playMode && window.Native && window.Native.setMode) {
      try { window.Native.setMode(playMode); } catch (e) {}
    }
    if (allowLookup && st.trackId) { var idx = findQueueIndexById(st.trackId); if (idx >= 0) cur = idx; }
    var want = queue[cur];
    if (!st.trackId || !want || String(st.trackId) !== String(want.id)) return false;
    if (st.url) lastUrl = st.url;
    urlLoading = false;
    position = Math.round((st.position || 0) / 1000);
    playing = !!st.playing;
    if (Date.now() - lastPersistAt > 1000) { lastPersistAt = Date.now(); persist(); }
    if (st.errorCode && st.errorCode !== 0) {
      var ek = String(st.trackId) + '|' + st.errorCode + '|' + (st.url || lastUrl || '');
      if (shellErrorKey !== ek) { shellErrorKey = ek; handleShellError(want, st); }
      return true;
    }
    if (st.ended) {
      var dk = String(st.trackId) + '|' + (st.url || lastUrl || '');
      if (endedHandledKey !== dk) { endedHandledKey = dk; handleShellEnded(); }
    }
    return true;
  }
  window.__nativePlayerState = function (st) { applyNativeState(st, false); };
  /**
   * 取址参数用的完整 musicInfo。
   * 契约（lxsrv/docs/API.md:90 / :101）：客户端必须先 /api/search 拿完整 musicInfo 再调
   * /api/song/url；传 info 时优先于只给 id。mg 只给 id 必 422（:99）。
   * 列表归一化时把后端原始对象挂在 item.info 上，这里原样回传；缺失时按契约字段重建，
   * 绝不编造 types[].hash 之类拿不到的字段。
   */
  function infoJson(song) {
    if (!song) return '';
    try {
      var raw = song.info;
      if (raw && typeof raw === 'object' && raw.id != null) return JSON.stringify(raw);
      return JSON.stringify({
        id: song.id, source: song.source || '', name: song.title || '', singer: song.artist || '',
        albumName: song.album || '', interval: song.duration || 0, img: song.img || ''
      });
    } catch (e) { return ''; }
  }

  /** 后端 song 结构 → 页面/队列统一结构（原始 musicInfo 留在 info 上，取址要用） */
  function normalize(it) {
    if (!it) return null;
    return {
      id: it.id, source: it.source,
      title: it.name || it.title || '',
      artist: it.singer || it.artist || '',
      album: it.albumName || it.album || '',
      duration: it.interval || it.duration || 0,
      img: it.img || it.cover || '',
      info: it
    };
  }

  /** 取址请求：完整 musicInfo 必带（契约：先 search 再取址）；extra 用于换源重试 */
  function requestUrl(song, extra) {
    var params = { id: song.id, quality: qReq, platform: song.source || 'tx' };
    var info = infoJson(song);
    if (info) params.info = info;
    if (extra) for (var k in extra) params[k] = extra[k];
    return window.Native.api('/api/song/url', params);
  }

  function onUrlOk(res) {
    var d = (res && res.data) || {};
    qAct = d.qualityActual || d.quality || null;
    degradedFlag = !!d.degraded;
    if (!d.url) throw { code: -2, msg: 'no url' };
    if (d.toggled) log('换源播放 from=' + (d.fromSource || '?') + ' actual=' + (d.actualSource || d.source || '?'));
    hideToast();
    playUrl(d.url);
    persist();   // playUrl 已清掉 pending；把「已拿到地址」写回 session
    // 切换音质后保持播放位置（壳接手播放后再 seek）
    if (pendingSeekSec > 0) {
      var target = pendingSeekSec; pendingSeekSec = 0;
      setTimeout(function () {
        try { position = Math.round(target); if (window.Native && window.Native.seek) window.Native.seek(Math.round(target * 1000)); } catch (e) {}
      }, 350);
    }
  }

  var pendingSeekSec = 0;

  /** 最近播放（localStorage 最多 20 首，存完整 musicInfo；去重后置顶） */
  function pushRecent(song) {
    if (!song || !song.info || !song.id) return;
    try {
      var list = JSON.parse(localStorage.getItem(PREFIX + 'recent') || '[]');
      list = list.filter(function (x) {
        return !(String(x && x.id) === String(song.info.id) && String((x && x.source) || '') === String(song.info.source || ''));
      });
      list.unshift(song.info);
      if (list.length > 20) list = list.slice(0, 20);
      localStorage.setItem(PREFIX + 'recent', JSON.stringify(list));
    } catch (e) {}
  }

  /**
   * 取址交给后台：先让调用方把 UI/状态切好（urlLoading=true），
   * setTimeout(0) 之后再发 /api/song/url；seq 令牌保证连点时旧响应直接丢弃（不串歌）。
   * opts.stateSet=true：调用方已设好 pending 并 persist 过，这里不再重复写。
   */
  function startTrack(song, resumeAt, opts) {
    opts = opts || {};
    pendingSeekSec = Number(resumeAt) > 0 ? Number(resumeAt) : 0;
    if (!window.Native || !window.Native.api || !song || !song.id) { playLocal(); return; }
    if (!opts.stateSet) { urlLoading = true; persist(); }
    var seq = ++urlReqSeq;
    var key = songKey(song);
    setTimeout(function () {
      if (seq !== urlReqSeq) { log('取址已过期跳过 id=' + song.id + ' seq=' + seq); return; }
      if (songKey(queue[cur]) !== key) { log('取址目标已切走跳过 id=' + song.id); return; }
      pushRecent(song);
      requestUrl(song).then(function (res) {
        if (seq !== urlReqSeq || songKey(queue[cur]) !== key) { log('取址响应已过期丢弃 id=' + song.id + ' seq=' + seq); return; }
        try { onUrlOk(res); } catch (e) { onUrlFail(song, e); }
      }, function (e) {
        if (seq !== urlReqSeq || songKey(queue[cur]) !== key) { log('取址失败已过期丢弃 id=' + song.id + ' seq=' + seq); return; }
        onUrlFail(song, e);
      });
    }, 0);
  }

  /** 诊断用：壳播放器状态镜像（不再有 HTML5 audio） */
  function audioState() {
    var s = queue[cur] || {};
    return {
      src: lastUrl || (shell.url || ''), currentTime: position || 0,
      duration: shell.duration ? shell.duration / 1000 : (s.duration || 0),
      volume: 1, muted: false,
      paused: !playing, ended: !!shell.ended, readyState: playing ? 4 : 0,
      error: shell.errorCode || null
    };
  }

  window.VinyllaApp = {
    queue: function () { return queue; },
    currentIndex: function () { return cur; },
    playerState: function () {
      var s = queue[cur] || {};
      return { title: s.title, artist: s.artist, duration: s.duration || 0, position: position,
               playing: playing, degraded: degradedFlag,
               qualityRequested: qReq, qualityActual: qAct,
               pending: !!urlLoading,
               // degraded=true 时把「实际多少」写在脸上（契约要求）
               quality: degradedFlag ? ('实际 ' + (qAct || '128k')) : ('较高 ' + (qAct || qReq)) };
    },
    playIndex: function (i, list, opts) {
      // 一点：没点过任何一首（cur<0）时，「上一首/下一首」不许拿本地假队列去取址。
      // 真机 bug 复现：设置页底栏 st:bottom:0 按 OK → playIndex(-1) → 取 fixture id=6 →
      // 未配置时 code=-2 → 误跳 error.html（核对看到的就是这条）。
      if (!list && cur < 0) { log('无当前曲目，忽略播放控制 i=' + i); return false; }
      opts = opts || {};
      var t0 = (window.performance && performance.now) ? performance.now() : 0;
      if (list) { queue = list.slice(); invalidateQueue(); }
      if (i < 0) i = queue.length - 1;
      if (i >= queue.length) i = 0;
      cur = i; playing = true; position = 0; lastUrl = null;
      resetFailover();
      urlLoading = true;
      persist();
      // 点歌（默认）：先同步跳到播放页，取址留给落地页按 pending 标记异步发起（旧页 fetch 会被导航中断）。
      // 传输控制（底栏上一首/下一首、自动下一首、媒体键）传 {nav:false}：留在当前页异步取址，不抢页面。
      var nav = opts.nav !== false && curPage !== 'player';
      var syncMs = t0 ? (performance.now() - t0).toFixed(1) : '?';
      log('playIndex idx=' + i + ' id=' + ((queue[cur] && queue[cur].id) || '') +
        ' list=' + (list ? list.length : 'keep') + ' nav=' + nav + ' pending=1 syncMs=' + syncMs);
      if (nav) {
        location.href = 'player.html';
        return true;
      }
      notifyTrack();
      startTrack(queue[cur] || {}, 0, { stateSet: true });
      return true;
    },
    togglePlay: function () {
      if (cur < 0) { log('无当前曲目，忽略播放/暂停'); return false; }
      playing = !playing;
      persist();
      if (window.Native) {
        if (playing) { if (window.Native.resume) window.Native.resume(); }
        else { if (window.Native.pause) window.Native.pause(); }
      }
      notifyTrack();
    },
    /** 进度条跳转（顺带给自测用：seek 到尾部可验「播完自动下一首」） */
    seek: function (sec) {
      var s = queue[cur] || {};
      var target = Math.max(0, Math.min(Number(sec) || 0, s.duration || Number(sec) || 0));
      position = Math.round(target);
      if (window.Native && window.Native.seek) window.Native.seek(Math.round(target * 1000));
    },
    audioState: audioState,
    /** 页面上下文：当前页 / 来路页（BACK 回哪、tab 高亮都靠它） */
    session: function () {
      return { page: curPage, from: fromPage, queue: queue, cur: cur, playing: playing };
    },
    currentUrl: function () { return null; },

    // ---- A：随机 / 循环 / 音质（偏好落 localStorage） ----
    nextIndex: function () {
      if (!queue.length) return 0;
      if (shuffleOn && queue.length > 1) {
        var n = cur, t = 0;
        while (n === cur && t++ < 24) n = Math.floor(Math.random() * queue.length);
        return n;
      }
      var nx = cur + 1;
      if (nx >= queue.length) nx = 0;
      return nx;
    },
    nextTrack: function () { if (queue.length) this.playIndex(this.nextIndex(), null, { nav: false }); },
    prevTrack: function () { if (queue.length) this.playIndex(cur <= 0 ? queue.length - 1 : cur - 1, null, { nav: false }); },
    playMode: function () { return playMode; },
    setPlayMode: function (m) {
      if (['order', 'all', 'one', 'shuffle'].indexOf(m) < 0) return playMode;
      playMode = m;
      shuffleOn = m === 'shuffle';
      repeatMode = m === 'all' ? 'all' : (m === 'one' ? 'one' : 'off');
      try {
        localStorage.setItem(PREFIX + 'mode', playMode);
        localStorage.setItem(PREFIX + 'shuffle', shuffleOn ? '1' : '0');
        localStorage.setItem(PREFIX + 'repeat', repeatMode);
      } catch (e) {}
      if (window.Native && window.Native.setMode) try { window.Native.setMode(playMode); } catch (e) {}
      log('mode=' + playMode);
      return playMode;
    },
    cycleMode: function () {
      var order = ['order', 'all', 'one', 'shuffle'];
      var next = order[(order.indexOf(playMode) + 1) % order.length];
      return this.setPlayMode(next);
    },
    toggleShuffle: function () { return this.setPlayMode(playMode === 'shuffle' ? 'order' : 'shuffle'); },
    cycleRepeat: function () {
      return this.setPlayMode(playMode === 'order' ? 'all' : (playMode === 'all' ? 'one' : 'order'));
    },
    /** 当前曲 types[] 里可选的音质档（没有的档不列） */
    qualityOptions: function () {
      var s = queue[cur] || {}; var info = s.info || {}; var types = info.types || [];
      var out = [];
      types.forEach(function (t) {
        var ty = t && t.type;
        if (ty && out.indexOf(ty) < 0 && /^(128k|320k|flac|flac24bit|m4a)$/.test(ty)) out.push(ty);
      });
      if (!out.length) out = ['128k', '320k'];
      return out;
    },
    /** 切音质：重取 /api/song/url，尽量保持当前播放位置（currentTime） */
    setQuality: function (q) {
      qReq = String(q || '320k');
      try { localStorage.setItem(PREFIX + 'quality', qReq); } catch (e) {}
      log('quality -> ' + qReq);
      if (cur >= 0 && queue[cur]) {
        var pos = position || 0;
        resumePos = pos;
        resetFailover();
        startTrack(queue[cur], pos);
      }
      return qReq;
    },
    prefs: function () { return { quality: qReq, shuffle: shuffleOn, repeat: repeatMode, mode: playMode }; },
    /** 歌单详情「加入当前列表」：追加到队尾，不打断当前播放 */
    enqueue: function (list) {
      if (!list || !list.length) return 0;
      var added = 0;
      list.forEach(function (it) {
        if (!it || !it.id) return;
        queue.push(it); added++;
      });
      if (added) { invalidateQueue(); persist(); log('enqueue +' + added + ' queueLen=' + queue.length); }
      return added;
    },
    toast: showToast,
    recent: function () {
      try { return JSON.parse(localStorage.getItem(PREFIX + 'recent') || '[]'); } catch (e) { return []; }
    },
    /** 队列页：移除一项 —— 删当前曲则播同位置下一首（没了就停）；删前面项则 cur-- */
    removeAt: function (i) {
      i = Number(i);
      if (!(i >= 0 && i < queue.length)) return false;
      var wasCur = (i === cur);
      queue.splice(i, 1);
      invalidateQueue();
      if (!queue.length) {
        cur = -1; playing = false; position = 0; persist();
        if (window.Native && window.Native.pause) try { window.Native.pause(); } catch (e) {}
        log('queue removeAt → empty');
        return true;
      }
      if (wasCur) {
        if (cur >= queue.length) cur = queue.length - 1;
        playing = true; position = 0; persist();
        resetFailover();
        log('queue removeAt current → play index ' + cur + ' id=' + queue[cur].id);
        startTrack(queue[cur]);
      } else {
        if (i < cur) cur -= 1;
        persist();
        log('queue removeAt ' + i + ' cur=' + cur);
      }
      return true;
    },
    /** 队列页：清空队列（暂停 + 清） */
    clearQueue: function () {
      queue = []; cur = -1; playing = false; position = 0;
      invalidateQueue();
      persist();
      if (window.Native && window.Native.pause) try { window.Native.pause(); } catch (e) {}
      log('queue cleared');
      return true;
    },
    goSearch: function (kw) {
      if (window.Native && window.Native.api) {
        window.Native.api('/api/search', { kw: kw }).then(function (d) {
          var list = ((d.data && d.data.list) || (d.data && d.data.songs) || d.data || [])
            .map(normalize).filter(Boolean);
          if (list.length) window.VinyllaApp.playIndex(0, list);
        }).catch(function () {});
      } else {
        var hit = songs.filter(function (s) { return s.title.indexOf(kw) >= 0 || s.artist.indexOf(kw) >= 0; });
        window.VinyllaApp.playIndex(0, hit.length ? hit : songs);
      }
    }
  };

  /* 列表页 / 搜索页共用的底部播放条（#np-*）：原来只有 home/settings 有更新，这几页切过来会显示
     「未在播放」——现在统一从同一份 App 状态同步，只写变化的值，避免每 300ms 全量改 DOM 闪动。 */
  var listFootLast = {};
  function listFootSet(id, val, prop) {
    var el = document.getElementById(id);
    if (!el) return;
    var key = id + (prop || 'text');
    if (listFootLast[key] === val) return;
    listFootLast[key] = val;
    if (prop === 'width') el.style.width = val;
    else if (prop === 'src') el.src = val;
    else el.textContent = val;
  }
  function syncListFooter() {
    if (!document.getElementById('np-title') || !window.VinyllaApp) return;
    var st = window.VinyllaApp.playerState();
    var titleText = (st.title || '未在播放') + (st.title && st.degraded ? '（实际 ' + (st.qualityActual || '128k') + '）' : '');
    listFootSet('np-title', titleText);
    listFootSet('np-artist', st.artist || '—');
    var fmtT = function (n) { n = Math.max(0, Math.round(n || 0)); return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'); };
    listFootSet('np-elapsed', fmtT(st.position));
    listFootSet('np-total', fmtT(st.duration));
    var w = (st.duration ? Math.min(100, 100 * (st.position || 0) / st.duration) : 0) + '%';
    listFootSet('np-fill', w, 'width');
    var curSong = queue[cur];
    if (curSong && curSong.img) listFootSet('np-cover', curSong.img, 'src');
    var foot = document.querySelector('footer');
    if (foot) {
      var glyphTxt = st.playing ? 'pause' : 'play_arrow';
      Array.prototype.forEach.call(foot.querySelectorAll('button'), function (b) {
        var aria = b.getAttribute('aria-label') || '';
        if (aria.indexOf('播放') >= 0 || aria.indexOf('暂停') >= 0) {
          var ic = b.querySelector('.material-symbols-outlined');
          if (ic && ic.textContent !== glyphTxt) {
            ic.textContent = glyphTxt;
            ic.style.fontVariationSettings = st.playing ? "'FILL' 1" : "'FILL' 0";
          }
        }
      });
    }
  }
  function wireListFooter() {
    var foot = document.querySelector('footer');
    if (!foot || !document.getElementById('np-title')) return;
    Array.prototype.forEach.call(foot.querySelectorAll('button'), function (b) {
      if (b.onclick) return;   // 页面已接线的不要覆盖
      var aria = b.getAttribute('aria-label') || '';
      if (aria.indexOf('上一首') >= 0) b.onclick = function () { if (window.VinyllaApp) window.VinyllaApp.prevTrack(); };
      else if (aria.indexOf('下一首') >= 0) b.onclick = function () { if (window.VinyllaApp) window.VinyllaApp.nextTrack(); };
      else if (aria.indexOf('播放') >= 0 || aria.indexOf('暂停') >= 0) b.onclick = function () { if (window.VinyllaApp) window.VinyllaApp.togglePlay(); };
    });
  }
  wireListFooter();
  setInterval(syncListFooter, 300);

  /* 失败页（极少数保留出口）的「自动重试」：回到来源页后按正常链路自动换源/下一首 */
  var autoRetryRequested = false;
  try {
    if (sessionStorage.getItem(PREFIX + 'autoRetry') === '1') {
      sessionStorage.removeItem(PREFIX + 'autoRetry');
      if (cur >= 0 && queue[cur]) {
        playing = true; resumePos = 0; resetFailover(); persist(); autoRetryRequested = true;
      }
    }
  } catch (e) {}

  /* 跨页恢复：壳若已在放同一首，直接接回壳的进度/播放态；否则按 session 续播 */
  try { if (window.Native && window.Native.setMode) window.Native.setMode(playMode); } catch (e) {}
  var attachedFromShell = false;
  if (!autoRetryRequested) {
    try {
      if (window.Native && window.Native.playerState) {
        var bootState = window.Native.playerState();
        // 带 pending 的会话 = 刚从列表页点了新歌：绝不能拿壳里旧曲的 trackId 去改 cur（会播成上一首）
        if (bootState && bootState.trackId && applyNativeState(bootState, !urlLoading)) attachedFromShell = true;
      }
    } catch (e) {}
  }
  if (!attachedFromShell && cur >= 0 && queue[cur] && (urlLoading || playing)) {
    // 落地页接管取址：点歌页只落了 pending 标记并跳页，请求在这里发（旧页的 fetch 已被导航中断）
    log('boot fetch id=' + queue[cur].id + ' pending=' + (urlLoading ? 1 : 0) + ' page=' + curPage);
    if (!urlLoading) { urlLoading = true; persist(); }
    startTrack(queue[cur], 0, { stateSet: true });
  }

  // 媒体键（MediaSession/壳广播转发）：next / prev / playpause
  window.__vinyllaMedia = function (cmd) {
    if (!window.VinyllaApp) return;
    if (cmd === 'next') window.VinyllaApp.nextTrack();
    else if (cmd === 'prev') window.VinyllaApp.prevTrack();
    else if (cmd === 'playpause') window.VinyllaApp.togglePlay();
  };
  // MENU 键默认：非 player 页 → 打开队列页（player.js 会覆盖为切换队列面板）
  window.onMenuKey = function () {
    if (pageName() === 'player') return;
    if (pageName() !== 'queue') location.href = 'queue.html';
  };

  // 首屏空闲时预取 5 个一级页（浏览器/WebView 的 <link rel=prefetch>，不影响当前页）
  (function prefetchTopPages() {
    var top = ['home.html', 'playlist.html', 'charts.html', 'search.html', 'settings.html'];
    var here = pageName() + '.html';
    if (top.indexOf(here) < 0) return;
    var run = function () {
      top.forEach(function (h) {
        if (h === here) return;
        var l = document.createElement('link');
        l.rel = 'prefetch';
        l.as = 'document';
        l.href = h;
        document.head.appendChild(l);
      });
      log('prefetch queued: ' + top.filter(function (h) { return h !== here; }).join(','));
    };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 1500);
  })();
})();
