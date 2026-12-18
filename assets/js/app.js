/* واجهة الموقع: بيانات الذهب السحابية (تعمل من أي جهاز) + جسر Exness المحلي (اختياري) + التحليل والأخبار والذكاء الاصطناعي */
(function () {
  'use strict';

  var E = window.ReversalEngine;
  var AI = window.ReversalAI;
  var CFG_KEY = 'reversal-ai-config';
  var BRIDGE_KEY = 'reversal-ai-bridge';
  var SOURCE_KEY = 'reversal-ai-source';
  var RISK_KEY = 'reversal-ai-risk';
  var HIST_PREFIX = 'reversal-ai-hist2-';
  var NOTIFY_KEY = 'reversal-ai-notify';
  var FAV_KEY = 'reversal-ai-favs';
  var NOTE_KEY = 'reversal-ai-notes';
  var TRACK_KEY = 'reversal-ai-track';
  var THEME_KEY = 'reversal-ai-theme';
  var HELP_KEY = 'reversal-ai-help-seen';

  var DEFAULT_BRIDGE = 'http://127.0.0.1:8766';
  var CLOUD_BASE = 'https://biquote.io';
  var CLOUD_SYMBOL = 'XAUUSD';
  var TF_LABEL = { '5m': '5 دقائق', '15m': '15 دقيقة', '30m': '30 دقيقة', '1h': 'ساعة', '4h': '4 ساعات', '1d': 'يومي' };
  var TF_MS = { '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000 };

  var state = {
    candles: [],
    analysis: null,
    meta: { symbol: 'XAUUSD', interval: '15m', source: 'demo', label: 'ذهب تجريبي · محاكاة' },
    selectedId: null,
    filter: 'all',
    aiCfg: { provider: 'gemini', geminiKey: '', groqKey: '', models: { gemini: '', groq: '' } },
    risk: { balance: 0, riskPct: 1 },
    notify: { tgToken: '', tgChat: '', blockNews: false, soundAlerts: true },
    favs: {},
    notes: {},
    tracked: [],
    lastMtfLoad: 0,
    bridge: DEFAULT_BRIDGE,
    source: 'cloud', // cloud = سحابي (أي جهاز) | local = جسر Exness المحلي
    live: false,
    tick: null,
    prevBid: null,
    tickFailures: 0,
    liveCandle: null,
    liveUpdated: 0,
    auto: true,
    refreshing: false,
    lastSeenSetupTime: 0,
    alertTimer: null,
    audioCtx: null,
    dataBackup: false,
    news: [],
    headlines: [],
    newsWarn: '',
    newsUpdated: 0,
    newsExpanded: false
  };

  var chatState = { history: [], busy: false, started: false };
  var DATA_COUNT = 500;
  var timers = { tick: null, auto: null, clock: null, status: null };
  var chart = null;
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmt(v) {
    if (!isFinite(v)) return '-';
    var a = Math.abs(v);
    if (a >= 1000) return v.toFixed(2);
    if (a >= 10) return v.toFixed(2);
    if (a >= 1) return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return v.toPrecision(5);
  }

  function fmtDate(t) {
    var d = new Date(t);
    if (!isFinite(d.getTime())) return '-';
    var dd = String(d.getDate()).padStart(2, '0');
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var yy = String(d.getFullYear()).slice(2);
    return dd + '/' + mm + '/' + yy;
  }

  function fmtClock(t) {
    var d = new Date(t);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function fmtDuration(ms) {
    var m = Math.round(Math.abs(ms) / 60000);
    if (m < 1) return 'أقل من دقيقة';
    if (m < 60) return m + ' دقيقة';
    var h = Math.floor(m / 60), r = m % 60;
    if (h < 24) return h + ' ساعة' + (r ? ' و' + r + ' دقيقة' : '');
    return Math.floor(h / 24) + ' يوم' + (h % 24 ? ' و' + (h % 24) + ' ساعة' : '');
  }

  function valText(v) {
    if (v === null || v === undefined || v === '') return '';
    return String(v);
  }

  function setStatus(msg, isError) {
    var el = $('statusMsg');
    el.textContent = msg || '';
    el.classList.toggle('error', !!isError);
    el.classList.toggle('hidden', !msg);
  }

  function setLiveDot(on) {
    $('liveDot').classList.toggle('live', !!on);
    $('liveDot').title = on ? 'متصل بمصدر البيانات — الأسعار مباشرة' : 'غير متصل بمصدر البيانات';
  }

  function sourceOfflineText() {
    return state.source === 'local' ? 'غير متصل بجسر Exness' : 'غير متصل بمصدر البيانات';
  }

  // ===================== طلبات الشبكة =====================
  function getJson(url, timeoutMs) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 10000);
    return fetch(url, { signal: ctrl.signal }).then(function (r) {
      clearTimeout(timer);
      return r.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); } catch (e) { throw new Error('رد غير صالح (HTTP ' + r.status + ')'); }
        if (!r.ok) {
          var msg = (data && (data.message || data.error)) || ('HTTP ' + r.status);
          throw new Error(msg);
        }
        return data;
      });
    }, function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new Error('انتهت مهلة الاتصال');
      throw new Error('تعذر الاتصال بالإنترنت أو بمصدر البيانات');
    });
  }

  function bridgeUrl() {
    return String(state.bridge || DEFAULT_BRIDGE).replace(/\/+$/, '');
  }

  function bridgeGet(path, timeoutMs) {
    return getJson(bridgeUrl() + path, timeoutMs || 8000).then(function (data) {
      if (data && data.ok === false) throw new Error(data.error || 'خطأ من الجسر');
      return data;
    }, function (e) {
      throw new Error(e.message === 'تعذر الاتصال بالإنترنت أو بمصدر البيانات' ? ('الجسر غير متاح على ' + bridgeUrl()) : e.message);
    });
  }

  function cloudGet(path, timeoutMs) {
    return getJson(CLOUD_BASE + path, timeoutMs || 12000);
  }

  // ===================== تاريخ أطول: دمج الشموع الجديدة مع المخزنة في المتصفح =====================
  function purgeOldHist() {
    try {
      Object.keys(localStorage).forEach(function (k) {
        if (k.indexOf('reversal-ai-hist-') === 0 && k.indexOf('reversal-ai-hist2-') !== 0) localStorage.removeItem(k);
      });
    } catch (e) { /* تجاهل */ }
  }

  function loadHist(key) {
    try {
      var arr = JSON.parse(localStorage.getItem(HIST_PREFIX + key) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function mergeHist(key, fresh) {
    var map = {};
    loadHist(key).concat(fresh || []).forEach(function (c) {
      if (c && isFinite(c.time) && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close)) map[c.time] = c;
    });
    var all = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.time - b.time; });
    if (all.length > 1500) all = all.slice(-1500);
    try { localStorage.setItem(HIST_PREFIX + key, JSON.stringify(all)); } catch (e) { /* مساحة التخزين ممتلئة */ }
    return all;
  }

  // ===================== المصدر: سحابي (أي جهاز) =====================
  function cloudLabel(tf) {
    return CLOUD_SYMBOL + ' · ' + (TF_LABEL[tf] || tf) + ' · ' + (state.dataBackup ? 'بيانات احتياطية (PAXG معدّلة)' : 'بيانات سحابية');
  }

  // مصدر احتياطي: شموع PAXGUSDT من Binance مع تعديلها لمستوى XAUUSD بسعر الذهب اللحظي من gold-api
  function fetchBackupRates(tf) {
    var iv = TF_MS[tf] ? tf : '15m';
    return Promise.all([
      getJson('https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=' + iv + '&limit=1000', 12000),
      getJson('https://api.gold-api.com/price/XAU', 10000)
    ]).then(function (res) {
      var arr = res[0], spot = res[1] && +res[1].price;
      if (!Array.isArray(arr) || !arr.length) throw new Error('استجابة الاحتياطي غير صالحة');
      if (!isFinite(spot) || spot <= 0) throw new Error('لا يوجد سعر XAU مرجعي');
      var now = Date.now();
      var bars = arr.filter(function (k) { return k && isFinite(+k[0]) && +k[6] < now; }).map(function (k) {
        return { time: +k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +(k[5] || 0) };
      }).filter(function (c) {
        var d = new Date(c.time).getUTCDay();
        return d !== 0 && d !== 6;
      });
      if (bars.length < 80) throw new Error('عدد شموع الاحتياطي قليل (' + bars.length + ')');
      var ratio = spot / bars[bars.length - 1].close;
      bars = bars.map(function (c) {
        return { time: c.time, open: c.open * ratio, high: c.high * ratio, low: c.low * ratio, close: c.close * ratio, volume: c.volume };
      });
      bars.sort(function (a, b) { return a.time - b.time; });
      return bars;
    });
  }

  function fetchCloudRates(tf, count) {
    return cloudGet('/api/' + CLOUD_SYMBOL + '/ohlc?interval=' + encodeURIComponent(tf) + '&limit=' + count, 15000).then(function (data) {
      var bars = data && Array.isArray(data.bars) ? data.bars : [];
      // الشموع ترجع من الأحدث للأقدم، ونستبعد الشمعة المفتوحة (غير المكتملة)
      var closed = bars.filter(function (b) { return b && !b.isOpen; }).map(function (b) {
        return {
          time: Date.parse(b.openTime),
          open: +b.open, high: +b.high, low: +b.low, close: +b.close,
          volume: +(b.tickVolume || 0)
        };
      }).filter(function (c) { return isFinite(c.time) && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close); });
      closed.sort(function (a, b) { return a.time - b.time; });
      if (closed.length < 80) throw new Error('عدد الشموع الراجعة قليل (' + closed.length + ')');
      state.dataBackup = false;
      return mergeHist(tf, closed);
    }).catch(function (err) {
      return fetchBackupRates(tf).then(function (bars) {
        state.dataBackup = true;
        return mergeHist(tf, bars);
      }).catch(function () { throw err; });
    });
  }

  function fetchCloudTick() {
    return cloudGet('/api/' + CLOUD_SYMBOL, 8000).then(function (d) {
      if (!d || !isFinite(d.bid) || !isFinite(d.ask)) throw new Error('لا يوجد سعر مباشر');
      return {
        bid: +d.bid,
        ask: +d.ask,
        spread: isFinite(d.spread) ? +d.spread : (+d.ask - +d.bid),
        digits: 2,
        point: 0.01,
        time: Date.parse(d.timestamp) || Date.now(),
        marketState: d.marketState || 'open',
        stale: !!d.stale,
        dayDiffPercent: d.dayDiffPercent
      };
    }).catch(function () {
      return getJson('https://api.gold-api.com/price/XAU', 8000).then(function (d) {
        var price = d && +d.price;
        if (!isFinite(price) || price <= 0) throw new Error('لا يوجد سعر مباشر');
        return { bid: price, ask: price, spread: 0, digits: 2, point: 0.01, time: Date.parse(d.updatedAt) || Date.now(), marketState: 'open', stale: false };
      });
    });
  }

  function fetchCloudCalendar() {
    return cloudGet('/api/calendar?countries=US&importance=medium&limit=200', 15000).then(function (arr) {
      if (!Array.isArray(arr)) throw new Error('رد غير صالح من التقويم');
      return arr.filter(function (ev) {
        return ev && (ev.currency === 'USD' || ev.countryCode === 'US') && ev.importance !== 'low';
      }).map(function (ev) {
        return {
          title: ev.name || '',
          country: 'USD',
          impact: ev.importance === 'high' ? 'High' : 'Medium',
          date: Date.parse(ev.time),
          forecast: valText(ev.forecast),
          previous: valText(ev.previous),
          actual: valText(ev.actual),
          timeMode: ev.timeMode || 'exact'
        };
      }).filter(function (it) { return isFinite(it.date); });
    });
  }

  function fetchCloudHeadlines() {
    return cloudGet('/api/news/market?symbol=' + CLOUD_SYMBOL + '&maxResults=8', 15000).then(function (arr) {
      return Array.isArray(arr) ? arr : [];
    }).catch(function () { return []; });
  }

  function runCloud() {
    var tf = $('interval').value;
    var count = DATA_COUNT;
    setStatus('جارٍ جلب شموع الذهب XAUUSD...');
    var btn = $('btnAnalyze');
    btn.disabled = true;
    fetchCloudRates(tf, count).then(function (candles) {
      state.live = true;
      state.tickFailures = 0;
      state.tick = null;
      state.prevBid = null;
      applyCandles(candles, {
        symbol: CLOUD_SYMBOL,
        interval: tf,
        source: 'cloud',
        label: cloudLabel(tf)
      });
      startTicker();
      loadNews();
      loadMultiTf();
      setStatus('تم تحليل الذهب XAUUSD على فريم ' + (TF_LABEL[tf] || tf) + ' (' + candles.length + ' شمعة مقفولة) — ' + (state.dataBackup ? 'المصدر الأساسي غير متاح، والبيانات الحالية احتياطية من PAXG معدّلة لمستوى XAUUSD والأسعار تقريبية.' : 'بيانات سحابية مباشرة تعمل من أي جهاز.') + ' التحليل يتحدث تلقائياً' + sessionNote({ interval: tf }) + '.');
    }).catch(function (err) {
      stopTicker();
      state.live = false;
      state.tick = null;
      updateQuote();
      setStatus('تعذر جلب بيانات الذهب (' + err.message + '). تحقق من الإنترنت ثم اضغط "تحليل الذهب الآن".', true);
      if (!state.analysis) runDemo();
    }).then(function () {
      btn.disabled = false;
    });
  }

  // ===================== المصدر: جسر Exness المحلي (اختياري) =====================
  function goldSymbol() {
    if (state.source === 'cloud') return CLOUD_SYMBOL;
    var sel = $('symbol');
    var sym = sel.value || 'XAUUSDm';
    return /^XAU/i.test(sym) ? sym : 'XAUUSDm';
  }

  function loadStatus() {
    if (state.source !== 'local') {
      $('accountBadge').classList.add('hidden');
      return Promise.resolve(null);
    }
    return bridgeGet('/api/status', 15000).then(function (data) {
      setLiveDot(true);
      var syms = (data.symbols || []).filter(function (s) { return /^XAU/i.test(s); });
      var sel = $('symbol');
      var sig = syms.join(',');
      if (syms.length && sel.getAttribute('data-sig') !== sig) {
        var current = sel.value;
        sel.innerHTML = syms.map(function (s) {
          var label = s === 'XAUUSDm' || s === 'XAUUSD' || s === 'XAUUSDc' ? ' — ذهب / دولار' : '';
          return '<option value="' + esc(s) + '">' + esc(s) + label + '</option>';
        }).join('');
        if (syms.indexOf(current) >= 0) sel.value = current;
        else if (syms.indexOf(data.default_symbol) >= 0) sel.value = data.default_symbol;
        sel.setAttribute('data-sig', sig);
      }
      var acc = data.account || {};
      var badge = $('accountBadge');
      if (acc.login) {
        badge.textContent = 'Exness · حساب ' + acc.login + ' (' + (acc.server || '') + ')';
        badge.title = 'الرصيد: ' + (acc.balance !== null && acc.balance !== undefined ? acc.balance : '-') + ' ' + (acc.currency || '') +
          ' · حقوق الملكية: ' + (acc.equity !== null && acc.equity !== undefined ? acc.equity : '-') + ' ' + (acc.currency || '');
        badge.classList.remove('hidden');
      }
      return data;
    }).catch(function () {
      setLiveDot(false);
      $('accountBadge').classList.add('hidden');
      return null;
    });
  }

  function runLocal() {
    var symbol = goldSymbol();
    var tf = $('interval').value;
    var count = DATA_COUNT;
    setStatus('جارٍ جلب شموع الذهب من منصة Exness (' + symbol + ' · ' + TF_LABEL[tf] + ')...');
    var btn = $('btnAnalyze');
    btn.disabled = true;
    bridgeGet('/api/rates?symbol=' + encodeURIComponent(symbol) + '&timeframe=' + encodeURIComponent(tf) + '&count=' + count, 20000).then(function (data) {
      if (!Array.isArray(data.candles) || data.candles.length < 80) throw new Error('عدد الشموع الراجعة من Exness قليل');
      var merged = mergeHist('x' + data.symbol + '_' + data.timeframe, data.candles);
      state.live = true;
      state.tickFailures = 0;
      state.tick = null;
      state.prevBid = null;
      applyCandles(merged, {
        symbol: data.symbol,
        interval: data.timeframe,
        source: 'exness',
        label: data.symbol + ' · ' + (TF_LABEL[data.timeframe] || data.timeframe) + ' · Exness'
      });
      startTicker();
      loadNews();
      loadStatus();
      loadMultiTf();
      setStatus('متصل بمنصة Exness: تم تحليل ' + data.symbol + ' على فريم ' + (TF_LABEL[tf] || tf) + ' (' + merged.length + ' شمعة مقفولة). الشارت حي والتحليل يتحدث تلقائياً' + sessionNote({ interval: tf }) + '.');
    }).catch(function (err) {
      stopTicker();
      state.live = false;
      state.tick = null;
      updateQuote();
      setStatus('تعذر الاتصال بجسر Exness (' + err.message + '). شغّل جسر Exness على جهازك أو غيّر مصدر البيانات إلى "سحابي" من الإعدادات ليعمل الموقع من أي جهاز.', true);
      if (!state.analysis) runDemo();
    }).then(function () {
      btn.disabled = false;
    });
  }

  function runLive() {
    if (state.source === 'local') return runLocal();
    return runCloud();
  }

  // ===================== السعر المباشر =====================
  function startTicker() {
    stopTicker();
    refreshTick();
    timers.tick = setInterval(refreshTick, 2000);
    timers.auto = setInterval(refreshAnalysisNow, 60000);
  }

  function stopTicker() {
    if (timers.tick) { clearInterval(timers.tick); timers.tick = null; }
    if (timers.auto) { clearInterval(timers.auto); timers.auto = null; }
  }

  function refreshTick() {
    if (!state.live) return;
    var req;
    if (state.meta.source === 'cloud') {
      req = fetchCloudTick();
    } else {
      var sym = (state.meta && state.meta.source === 'exness') ? state.meta.symbol : goldSymbol();
      req = bridgeGet('/api/tick?symbol=' + encodeURIComponent(sym), 4000);
    }
    req.then(function (d) {
      state.tickFailures = 0;
      state.tick = d;
      setLiveDot(true);
      updateQuote();
      updateLiveCandle(d);
    }).catch(function () {
      state.tickFailures++;
      if (state.tickFailures >= 3) {
        stopTicker();
        state.live = false;
        state.tick = null;
        setLiveDot(false);
        updateQuote();
        setStatus('انقطع الاتصال بمصدر البيانات. تحقق من الإنترنت ثم اضغط "تحليل الذهب الآن".', true);
      }
    });
  }

  function updateQuote() {
    var t = state.tick;
    if (t && isFinite(t.bid) && isFinite(t.ask)) {
      var digits = isFinite(t.digits) ? t.digits : 2;
      var spread = isFinite(t.spread) ? t.spread : (t.ask - t.bid);
      $('sumBidAsk').textContent = t.bid.toFixed(digits) + ' / ' + t.ask.toFixed(digits);
      if (t.marketState === 'closed') {
        $('sumSpread').textContent = 'السوق مغلق · آخر سعر ' + fmtClock(t.time);
      } else {
        var pts = t.point ? Math.round(spread / t.point) : null;
        $('sumSpread').textContent = 'السبريد ' + spread.toFixed(digits) + (pts !== null ? ' (' + pts + ' نقطة)' : '') + (t.time ? ' · ' + fmtClock(t.time) : '');
      }
      $('sumPrice').textContent = fmt(t.bid);
      var card = $('sumBidAsk').parentElement;
      if (state.prevBid !== null && t.bid !== state.prevBid && t.marketState !== 'closed') {
        card.classList.remove('tick-up', 'tick-down');
        void card.offsetWidth;
        card.classList.add(t.bid > state.prevBid ? 'tick-up' : 'tick-down');
      }
      state.prevBid = t.bid;
    } else {
      $('sumBidAsk').textContent = '—';
      $('sumSpread').textContent = sourceOfflineText();
      if (state.analysis && state.analysis.ok) $('sumPrice').textContent = fmt(state.analysis.last.price);
    }
  }

  // ===================== الشارت الحي والتحليل المباشر =====================
  function updateLiveCandle(tick) {
    if (!state.analysis || !state.analysis.ok) return;
    if (state.meta.source !== 'cloud' && state.meta.source !== 'exness') return;
    var ms = TF_MS[state.meta.interval];
    if (!ms || !tick || !isFinite(tick.bid) || !isFinite(tick.time)) return;
    var closedCandles = state.analysis.candles;
    var last = closedCandles[closedCandles.length - 1];
    var bucket = Math.floor(tick.time / ms) * ms;
    var price = tick.bid;
    if (bucket > last.time && bucket - last.time <= 2 * ms) {
      if (!state.liveCandle || state.liveCandle.time !== bucket) {
        state.liveCandle = { time: bucket, open: price, high: price, low: price, close: price, volume: 0 };
      } else {
        var c = state.liveCandle;
        c.close = price;
        if (price > c.high) c.high = price;
        if (price < c.low) c.low = price;
      }
    } else if (!state.liveCandle || state.liveCandle.time !== bucket) {
      state.liveCandle = null;
    }
    renderChart();
    updateLiveBar();
    updateCountdown();
    updateTrackedLiveR();
  }

  function refreshAnalysisNow() {
    if (!state.auto || state.refreshing || !state.live) return;
    if (state.meta.source !== 'cloud' && state.meta.source !== 'exness') return;
    state.refreshing = true;
    var src = state.meta.source;
    var tf = state.meta.interval;
    var count = DATA_COUNT;
    var req;
    if (src === 'cloud') {
      req = fetchCloudRates(tf, count);
    } else {
      req = bridgeGet('/api/rates?symbol=' + encodeURIComponent(state.meta.symbol) + '&timeframe=' + encodeURIComponent(tf) + '&count=' + count, 20000).then(function (data) {
        if (!Array.isArray(data.candles) || data.candles.length < 80) throw new Error('بيانات قليلة');
        return data.candles;
      });
    }
    req.then(function (candles) {
      if (state.meta.source !== src) return;
      if (src === 'cloud') state.meta.label = cloudLabel(tf);
      applyCandles(candles, state.meta, { keepSelection: true });
      var a = state.analysis;
      if (!a || !a.ok) return;
      var latest = tf === '15m' && a.setups.length ? a.setups[a.setups.length - 1] : null;
      if (latest && latest.time > state.lastSeenSetupTime) {
        state.lastSeenSetupTime = latest.time;
        var newsNear = highImpactNewsNear(15);
        var aiOk = true;
        if (state.notify.aiFilter) {
          var mtfUp = 0, mtfDown = 0;
          if (state.mtfTrends) state.mtfTrends.forEach(function (t) { if (t.dir === 'up') mtfUp++; else if (t.dir === 'down') mtfDown++; });
          var htf = a.trend.htfDir;
          var align = (latest.side === 'buy' && (htf === 'up' || htf === 'range')) || (latest.side === 'sell' && (htf === 'down' || htf === 'range'));
          var newsFar = !highImpactNewsNear(30);
          aiOk = latest.score >= 70 && align && newsFar && !(latest.side === 'buy' && mtfDown > mtfUp + 1) && !(latest.side === 'sell' && mtfUp > mtfDown + 1);
        }
        if (state.notify.blockNews && newsNear) {
          setStatus('إشارة جديدة (' + (latest.side === 'buy' ? 'شراء' : 'بيع') + ') اتأجل تنبيهها: فيه خبر قوي خلال ±15 دقيقة.', true);
        } else if (!aiOk) {
          setStatus('إشارة جديدة (' + (latest.side === 'buy' ? 'شراء' : 'بيع') + ') تُركت بدون تنبيه: فلتر AI (توافق ضعيف).', true);
        } else {
          showLiveAlert(latest, newsNear);
          notifySignal(latest, newsNear);
        }
      }
      if (Date.now() - state.lastMtfLoad > 60000) loadMultiTf();
    }).catch(function () { /* تجاهل فشل التحديث المؤقت */ }).then(function () {
      state.refreshing = false;
    });
  }

  function showLiveAlert(s, newsNear) {
    state.selectedId = s.id;
    renderTable();
    renderChart();
    renderDetail();
    var el = $('liveAlert');
    var dir = s.side === 'buy' ? 'شراء' : (isBreakdown(s) ? 'بيع بالكسر' : 'بيع');
    el.className = 'live-alert ' + s.side;
    el.innerHTML =       '<div class="live-alert-main"><strong>🔔 إشارة جديدة: ' + dir + ' ' + esc(state.meta.symbol) + ' على فريم ' + esc(TF_LABEL[state.meta.interval] || state.meta.interval) + '</strong>' +
      '<span>الثقة ' + s.score + '/100 (' + esc(s.grade) + ') · دخول ' + fmt(s.entry) + ' · وقف ' + fmt(s.stop) + ' · الهدف (2R) ' + fmt(s.tp2) + (newsNear ? ' · ⚠ خبر قوي قريب' : '') + '</span></div>' +
      '<div class="live-alert-actions"><button type="button" class="btn small" data-show-setup="' + s.id + '">اعرض على الشارت</button>' +
      '<button type="button" class="btn ghost small" data-close-alert="1">إغلاق</button></div>';
    el.classList.remove('hidden');
    if (state.alertTimer) clearTimeout(state.alertTimer);
    state.alertTimer = setTimeout(function () { el.classList.add('hidden'); }, 120000);
  }

  function updateLiveBar() {
    var t = state.tick;
    var priceEl = $('livePrice');
    var dirEl = $('liveDir');
    if (!priceEl || !dirEl) return;
    if (t && isFinite(t.bid) && (state.meta.source === 'cloud' || state.meta.source === 'exness')) {
      var digits = isFinite(t.digits) ? t.digits : 2;
      priceEl.textContent = t.bid.toFixed(digits);
      if (state.liveCandle) {
        var up = state.liveCandle.close >= state.liveCandle.open;
        dirEl.textContent = up ? '▲ الشمعة الحالية صاعدة' : '▼ الشمعة الحالية هابطة';
        dirEl.className = 'live-dir ' + (up ? 'up' : 'down');
      } else {
        dirEl.textContent = t.marketState === 'closed' ? 'السوق مغلق' : 'بانتظار بداية شمعة جديدة';
        dirEl.className = 'live-dir muted';
      }
    } else {
      priceEl.textContent = '—';
      dirEl.textContent = 'غير متصل';
      dirEl.className = 'live-dir muted';
    }
    $('liveUpdated').textContent = 'آخر تحديث للتحليل: ' + (state.liveUpdated ? fmtClock(state.liveUpdated) : '—');
    var btn = $('btnAuto');
    if (btn) {
      btn.textContent = state.auto ? 'تحديث تلقائي: يعمل' : 'تحديث تلقائي: موقوف';
      btn.classList.toggle('active', !!state.auto);
    }
  }

  function updateCountdown() {
    var el = $('liveCloseIn');
    if (!el) return;
    var ms = TF_MS[state.meta.interval];
    if (!state.liveCandle || !ms) {
      el.textContent = 'إغلاق الشمعة: —';
      return;
    }
    var remain = state.liveCandle.time + ms - Date.now();
    if (remain < 0) remain = 0;
    var sec = Math.round(remain / 1000);
    var mm = Math.floor(sec / 60), ss = sec % 60;
    el.textContent = 'إغلاق الشمعة بعد ' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  }

  // ===================== الأخبار والتقويم =====================
  function loadNews() {
    var pCal;
    if (state.source === 'local') {
      pCal = bridgeGet('/api/news?hours=72', 15000).then(function (data) {
        return (data.items || []).map(function (it) {
          return { title: it.title, country: it.country, impact: it.impact, date: it.date, forecast: it.forecast || '', previous: it.previous || '', actual: '', timeMode: 'exact' };
        });
      });
    } else {
      pCal = fetchCloudCalendar();
    }
    var pHead = state.source === 'local' ? Promise.resolve([]) : fetchCloudHeadlines();

    Promise.all([pCal, pHead]).then(function (res) {
      state.news = res[0];
      state.headlines = res[1];
      state.newsUpdated = Date.now();
      renderNews();
      renderDetail();
    }).catch(function (err) {
      state.news = [];
      state.headlines = [];
      state.newsWarn = '';
      $('newsWarn').classList.add('hidden');
      $('newsSource').textContent = 'غير متاح';
      $('newsList').innerHTML = '<p class="empty">تعذر تحميل الأخبار: ' + esc(err.message) + '.</p>';
      renderHeadlines();
    });
  }

  function renderNews() {
    var now = Date.now();
    var items = state.news.slice().sort(function (a, b) { return a.date - b.date; });
    $('newsSource').textContent = state.source === 'local' ? 'تقويم USD · مؤثر على الذهب' : 'تقويم USD · Biquote';
    $('newsUpdated').textContent = state.newsUpdated ? 'آخر تحديث ' + fmtClock(state.newsUpdated) : '';

    // تحذير من خبر قوي قريب
    var warn = '';
    var soon = items.filter(function (it) {
      return it.impact === 'High' && it.timeMode === 'exact' && it.date >= now - 10 * 60000 && it.date <= now + 90 * 60000;
    });
    if (soon.length) {
      var w = soon[0];
      if (w.date <= now) {
        warn = '⚠ خبر قوي يُنشر الآن: ' + w.title + ' — توقع تقلباً عالياً في الذهب.';
      } else {
        warn = '⚠ خبر قوي قريب: ' + w.title + ' بعد ' + fmtDuration(w.date - now) + ' (' + fmtClock(w.date) + ') — يفضل الحذر من التقلب.';
      }
    }
    state.newsWarn = warn;
    var warnEl = $('newsWarn');
    warnEl.textContent = warn;
    warnEl.classList.toggle('hidden', !warn);

    var all = items.filter(function (it) { return it.date >= now - 6 * 3600 * 1000 && it.date <= now + 72 * 3600 * 1000; }).slice(0, 40);
    var moreBtn = $('btnMoreNews');
    if (!all.length) {
      $('newsList').innerHTML = '<p class="empty">لا توجد أخبار أمريكية مهمة خلال الفترة القادمة.</p>';
      if (moreBtn) moreBtn.classList.add('hidden');
      renderHeadlines();
      return;
    }
    var shown = state.newsExpanded ? all : all.slice(0, 6);
    if (moreBtn) {
      moreBtn.classList.toggle('hidden', all.length <= 6);
      moreBtn.textContent = state.newsExpanded ? 'عرض أقل' : 'عرض كل الأخبار (' + all.length + ')';
    }
    $('newsList').innerHTML = shown.map(function (it) {
      var impactCls = it.impact === 'High' ? 'high' : 'med';
      var impactTxt = it.impact === 'High' ? 'عالي' : 'متوسط';
      var exact = it.timeMode === 'exact';
      var isToday = new Date(it.date).toDateString() === new Date(now).toDateString();
      var when = exact ? ((isToday ? 'اليوم ' : fmtDate(it.date) + ' ') + fmtClock(it.date)) : (fmtDate(it.date) + ' (طول اليوم)');
      var stateTxt = exact ? (it.date <= now ? 'صدر منذ ' + fmtDuration(now - it.date) : 'بعد ' + fmtDuration(it.date - now)) : '';
      var vals = [];
      if (it.actual) vals.push('الفعلي: ' + it.actual);
      if (it.forecast) vals.push('المتوقع: ' + it.forecast);
      if (it.previous) vals.push('السابق: ' + it.previous);
      return '<div class="news-item ' + (it.date <= now ? 'past' : '') + '">' +
        '<span class="imp ' + impactCls + '">' + impactTxt + '</span>' +
        '<div class="news-main"><div class="news-title">' + esc(it.title) + '</div>' +
        '<div class="news-meta">' + when + (vals.length ? ' · ' + esc(vals.join(' · ')) : '') + '</div></div>' +
        '<span class="news-when">' + stateTxt + '</span>' +
        '</div>';
    }).join('');
    renderHeadlines();
  }

  function renderHeadlines() {
    var wrap = $('headlinesWrap');
    var list = $('headlinesList');
    if (!wrap || !list) return;
    var items = (state.headlines || []).slice(0, 6);
    if (!items.length) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = items.map(function (h) {
      var url = /^https?:\/\//i.test(h.url || '') ? h.url : '#';
      var pub = h.publisher ? esc(h.publisher) : '';
      var dt = h.publishedDate ? fmtDate(Date.parse(h.publishedDate)) + ' ' + fmtClock(Date.parse(h.publishedDate)) : '';
      return '<div class="headline-item">' +
        '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(h.title || '') + '</a>' +
        '<span class="headline-meta">' + pub + (pub && dt ? ' · ' : '') + dt + '</span>' +
        '</div>';
    }).join('');
  }

  // ===================== بيانات تجريبية وتحليل =====================
  function runDemo() {
    var candles = E.buildDemoData(480);
    applyCandles(candles, { symbol: 'XAUUSD تجريبي', interval: '15m', source: 'demo', label: 'ذهب تجريبي · محاكاة' });
  }

  // فلتر جلسة نيويورك للفريمات القصيرة فقط (12:00–20:00 UTC) — الفريمات 4 ساعات ويومي بدون فلتر
  function isIntradayInterval(interval) {
    return interval === '5m' || interval === '15m' || interval === '30m' || interval === '1h';
  }

  function strategyOptions(meta) {
    var o = { lookbackBars: 1500, zoneLookback: 240, atrStopMult: 0.6, minRiskAtr: 0.3, maxRiskAtr: 1.5, minScore: 40, htfFilter: 'none', trendMode: 'skipAgainst', strongClose: false, allowCounter: true, minAtrPct: 0.05 };
    if (meta && meta.interval === '15m') o.breakdownSell = true;
    if (meta && isIntradayInterval(meta.interval)) { o.sessionStart = 12; o.sessionEnd = 20; }
    var h = 60;
    if (meta && (meta.interval === '5m' || meta.interval === '15m')) h = 20;
    else if (meta && (meta.interval === '30m' || meta.interval === '1h')) h = 30;
    else if (meta && (meta.interval === '4h' || meta.interval === '1d')) h = 15;
    o.horizon = h;
    return o;
  }

  function sessionNote(meta) {
    return meta && isIntradayInterval(meta.interval) ? ' · فلتر الجلسة مفعّل: 12:00–20:00 UTC (جلسة نيويورك)' : '';
  }

  function applyCandles(candles, meta, opts) {
    opts = opts || {};
    var a = E.analyze(candles, strategyOptions(meta));
    if (!a.ok) {
      setStatus(a.error, true);
      return;
    }
    // نحفظ الصفقة المختارة بوقتها واتجاهها (مش بالرقم) عشان التحديث التلقائي ميغيّرش اختيار المستخدم
    var prevSelected = null;
    if (opts.keepSelection) {
      var ps = getSelected();
      if (ps) prevSelected = ps.time + '|' + ps.side;
    }
    state.candles = candles;
    state.analysis = a;
    state.meta = meta;
    state.liveUpdated = Date.now();
    state.selectedId = null;
    // نختار صفقة مفتوحة إن وجدت، وإلا آخر صفقة فقط — من غير ما نرجّع صفقات قديمة للشارت
    var pool = a.setups.filter(function (s) { return s.status === 'open'; });
    if (!pool.length && a.setups.length) pool = [a.setups[a.setups.length - 1]];
    var best = null;
    pool.forEach(function (s) {
      if (!best || s.score > best.score || (s.score === best.score && s.index > best.index)) best = s;
    });
    if (best) state.selectedId = best.id;
    if (prevSelected) {
      for (var i = 0; i < a.setups.length; i++) {
        if (a.setups[i].time + '|' + a.setups[i].side === prevSelected) { state.selectedId = a.setups[i].id; break; }
      }
    }
    if (!opts.keepSelection) {
      state.liveCandle = null;
      state.lastSeenSetupTime = a.setups.length ? a.setups[a.setups.length - 1].time : 0;
      var al = $('liveAlert');
      if (al) al.classList.add('hidden');
    } else if (state.liveCandle && a.candles.length && state.liveCandle.time <= a.candles[a.candles.length - 1].time) {
      state.liveCandle = null;
    }
    renderAll();
    updateTracked(candles, meta, a);
  }

  function getSelected() {
    var a = state.analysis;
    if (!a || !a.ok || state.selectedId === null) return null;
    for (var i = 0; i < a.setups.length; i++) if (a.setups[i].id === state.selectedId) return a.setups[i];
    return null;
  }

  function renderAll() {
    renderSummary();
    renderChart();
    renderTable();
    renderDetail();
    renderStats();
    renderZones();
    updateQuote();
    updateLiveBar();
    updateCountdown();
  }

  // ===================== الملخص =====================
  function renderSummary() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var st = a.stats;
    $('sumPrice').textContent = fmt(a.last.price);
    var ch = a.trend.changePct;
    var chEl = $('sumChange');
    chEl.textContent = (ch >= 0 ? '+' : '') + ch.toFixed(2) + '% آخر 24 شمعة';
    chEl.className = 'delta ' + (ch >= 0 ? 'up' : 'down');

    var trEl = $('sumTrend');
    trEl.textContent = a.trend.label;
    trEl.className = 'val ' + (a.trend.dir === 'up' ? 'up' : (a.trend.dir === 'down' ? 'down' : 'neutral'));
    if ($('sumTrendSub')) {
      $('sumTrendSub').textContent = 'الفريم الأعلى (' + (a.trend.htfFactor || 6) + '×): ' + (a.trend.htfLabel || '—');
    }

    $('sumSetups').textContent = st.total;
    $('sumSetupsSub').textContent = st.buys + ' شراء · ' + st.sells + ' بيع';

    $('sumWinRate').textContent = st.closed ? st.winRate.toFixed(1) + '%' : '—';
    $('sumWinRateSub').textContent = st.closed ? '(' + st.wins + ' من ' + st.closed + ')' : '';

    var rEl = $('sumTotalR');
    rEl.textContent = (st.totalR >= 0 ? '+' : '') + st.totalR.toFixed(1) + 'R';
    rEl.className = 'val ' + (st.totalR >= 0 ? 'up' : 'down');
    $('sumTotalRSub').textContent = 'معامل الربح ' + (isFinite(st.profitFactor) ? st.profitFactor.toFixed(2) : '∞');

    $('sourceBadge').textContent = state.meta.label;
    $('chartTitle').textContent = 'شارت الذهب والإشارات — ' + state.meta.label;
  }

  // ===================== الشارت =====================
  function renderChart() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var focus = getSelected();
    if (!chart) chart = new window.ReversalChart($('chart'));
    var data = a.candles;
    if (state.liveCandle) data = data.concat([state.liveCandle]);
    var live = null;
    if (state.tick && isFinite(state.tick.bid) && (state.meta.source === 'cloud' || state.meta.source === 'exness')) {
      live = { price: state.tick.bid, digits: state.tick.digits || 2 };
    }
    chart.setData(data, a, focus, live);
    $('chartLegend').classList.remove('hidden');
  }

  // ===================== جدول الصفقات =====================
  function statusBadge(s) {
    if (s.status === 'win') return '<span class="tag win">ربح +' + s.resultR + 'R</span>';
    if (s.status === 'loss') return '<span class="tag loss">خسارة -1R</span>';
    if (s.status === 'be') return '<span class="tag be">تعادل 0R</span>';
    if (s.status === 'partial') return '<span class="tag win">ربح جزئي +' + s.resultR + 'R</span>';
    if (s.status === 'expired') return '<span class="tag be">منتهية ' + (s.resultR >= 0 ? '+' : '') + s.resultR.toFixed(1) + 'R</span>';
    return '<span class="tag open">مفتوحة ' + (s.resultR >= 0 ? '+' : '') + s.resultR.toFixed(1) + 'R</span>';
  }

  function isBreakdown(s) {
    return !!(s && (s.breakdown || (s.factors || []).some(function (f) { return f.key === 'breakdown' && f.hit; })));
  }

  function renderTable() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var rows = a.setups.slice().sort(function (x, y) { return y.index - x.index; });
    if (state.filter !== 'all') {
      rows = rows.filter(function (s) {
        if (state.filter === 'buy' || state.filter === 'sell') return s.side === state.filter;
        if (state.filter === 'fav') return !!state.favs[setupKey(s)];
        return s.status === state.filter;
      });
    }
    var html = '';
    rows.forEach(function (s) {
      var sel = s.id === state.selectedId ? ' class="selected"' : '';
      var dir = s.side === 'buy' ? '<span class="tag buy">شراء</span>' : '<span class="tag sell">بيع' + (isBreakdown(s) ? ' كسر' : '') + '</span>';
      var gradeCls = s.score >= 80 ? 'g3' : (s.score >= 68 ? 'g2' : 'g1');
      html += '<tr data-id="' + s.id + '"' + sel + ' tabindex="0">' +
        '<td>' + (state.favs[setupKey(s)] ? '<span class="fav-star" title="مفضلة">★</span>' : '') + fmtDate(s.time) + '<div class="sub">' + fmtClock(s.time) + '</div></td>' +
        '<td>' + dir + '</td>' +
        '<td><span class="score ' + gradeCls + '">' + s.score + '</span><div class="sub">' + esc(s.grade) + '</div></td>' +
        '<td class="num">' + fmt(s.entry) + '</td>' +
        '<td class="num down">' + fmt(s.stop) + '</td>' +
        '<td class="num up">' + fmt(s.tp2) + '</td>' +
        '<td>' + statusBadge(s) + '</td>' +
        '</tr>';
    });
    $('setupsBody').innerHTML = html;
    $('setupsEmpty').classList.toggle('hidden', rows.length > 0);
    $('setupsCount').textContent = rows.length + ' صفقة';
  }

  // ===================== لوحة التفاصيل =====================
  function level(name, value, cls) {
    return '<div class="level"><span class="lname">' + name + '</span><span class="lval ' + cls + '">' + value + '</span></div>';
  }

  function renderDetail() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var s = getSelected();
    var body = $('detailBody');
    if (!s) {
      body.innerHTML = '<p class="muted">اضغط على أي صفقة من الجدول لعرض تفاصيلها وخطة الدخول والشرح.</p>';
      return;
    }
    var dir = s.side === 'buy' ? '<span class="tag buy">شراء</span>' : '<span class="tag sell">بيع</span>';
    var isFav = !!state.favs[setupKey(s)];
    var stopPct = Math.abs(s.entry - s.stop) / s.entry * 100;
    var factorsHtml = s.factors.map(function (f) {
      return '<li class="' + (f.hit ? 'hit' : 'miss') + '">' +
        '<span class="mark">' + (f.hit ? '✓' : '✕') + '</span>' +
        '<span class="ftext">' + esc(f.detail) + '</span>' +
        '<span class="fw">' + (f.hit ? '+' + f.weight : '0') + '</span></li>';
    }).join('');

    body.innerHTML =
      '<div class="detail-head"><div>' + dir + ' <span class="dimtime">' + fmtDate(s.time) + ' · ' + fmtClock(s.time) + '</span></div>' +
      '<span class="score ' + (s.score >= 80 ? 'g3' : (s.score >= 68 ? 'g2' : 'g1')) + '">' + s.score + '/100</span></div>' +
      '<div class="levels">' +
        level('الدخول', fmt(s.entry), '') +
        level('وقف الخسارة', fmt(s.stop), 'down') +
        level('الهدف (' + s.rr2 + 'R)', fmt(s.tp2), 'up') +
        level('المخاطرة', stopPct.toFixed(2) + '%', '') +
        suggestedLotHtml(s) +
      '</div>' +
      '<div class="detail-row"><span class="muted">الحالة:</span> ' + statusBadge(s) + '</div>' +
      '<h4>محفزات الانعكاس</h4><ul class="factors">' + factorsHtml + '</ul>' +
      '<div class="detail-tools"><button id="btnFav" class="btn small ' + (isFav ? 'primary' : 'ghost') + '" type="button">' + (isFav ? '★ محفوظة في المفضلة' : '☆ حفظ في المفضلة') + '</button>' +
      '<button id="btnExplain" class="btn small ghost" type="button">شرح AI</button></div>' +
      '<label class="field note-field"><span>ملاحظاتك على الصفقة</span><textarea id="noteInput" rows="2" placeholder="اكتب ملاحظتك هنا...">' + esc(state.notes[setupKey(s)] || '') + '</textarea></label>';
  }

  // ===================== الإحصائيات =====================
  // حجم العقد المقترح حسب رصيد الحساب ونسبة المخاطرة (لوت الذهب: 1 لوت = 100 أونصة → كل 1$ حركة = 100$)
  function suggestedLot(s) {
    var r = state.risk || {};
    var bal = +r.balance || 0;
    var pct = +r.riskPct || 0;
    if (!(bal > 0) || !(pct > 0) || !(s.risk > 0)) return null;
    var riskUsd = bal * pct / 100;
    var lots = riskUsd / (s.risk * 100);
    return { riskUsd: riskUsd, lots: lots };
  }

  function suggestedLotHtml(s) {
    var lot = suggestedLot(s);
    if (!lot) return '';
    var txt = lot.lots < 0.01 ? 'أقل من 0.01 لوت' : lot.lots.toFixed(2) + ' لوت';
    var html = level('حجم العقد المقترح', txt + ' ($' + lot.riskUsd.toFixed(2) + ')', '') +
      level('الربح المتوقع عند 2R', '+$' + (lot.riskUsd * 2).toFixed(2), 'up');
    if ((+state.risk.riskPct || 0) > 3) {
      html += '<div class="risk-warn">⚠ نسبة المخاطرة ' + state.risk.riskPct + '% عالية — يفضل 1–2% لكل صفقة.</div>';
    }
    return html;
  }

  function renderStats() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var st = a.stats;
    var hasClosed = st.closed > 0;
    var items = [
      ['صفقات مستخرجة', st.total],
      [st.breakevens ? 'مكتملة (ربح / خسارة / تعادل)' : 'مكتملة (ربح / خسارة)', st.wins + ' / ' + st.losses + (st.breakevens ? ' / ' + st.breakevens : '')],
      ['نسبة النجاح', st.closed ? st.winRate.toFixed(1) + '%' : '—'],
      ['إجمالي النتائج', hasClosed ? (st.totalR >= 0 ? '+' : '') + st.totalR.toFixed(1) + 'R' : '—'],
      ['متوسط الربح', st.wins ? '+' + st.avgWinR.toFixed(2) + 'R' : '—'],
      ['متوسط الخسارة', st.losses ? '-' + st.avgLossR.toFixed(2) + 'R' : '—'],
      ['معامل الربح', st.losses > 0 ? (isFinite(st.profitFactor) ? st.profitFactor.toFixed(2) : '∞') : (st.wins ? '∞' : '—')],
      ['التوقع لكل صفقة', hasClosed ? (st.expectancy >= 0 ? '+' : '') + st.expectancy.toFixed(2) + 'R' : '—'],
      ['أقصى تراجع', hasClosed ? '-' + st.maxDD.toFixed(1) + 'R' : '—']
    ];
    $('statGrid').innerHTML = items.map(function (it) {
      return '<div class="stat"><span class="slabel">' + it[0] + '</span><span class="sval">' + it[1] + '</span></div>';
    }).join('');
    window.drawEquity($('equityCanvas'), a.equity);
  }

  // ===================== مناطق الدعم والمقاومة =====================
  function renderZones() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var zones = a.zones || [];
    if (!zones.length) {
      $('zonesList').innerHTML = '<p class="muted">لا توجد مناطق واضحة حالياً.</p>';
      return;
    }
    $('zonesList').innerHTML = zones.map(function (z) {
      var cls = z.kind === 'support' ? 'sup' : (z.kind === 'resistance' ? 'res' : 'mix');
      var name = z.kind === 'support' ? 'دعم' : (z.kind === 'resistance' ? 'مقاومة' : 'محايدة');
      var dist = ((z.price - a.last.price) / a.last.price * 100);
      return '<div class="zone ' + cls + '"><span class="zname">' + name + '</span>' +
        '<span class="zprice">' + fmt(z.price) + '</span>' +
        '<span class="zdist">' + (dist >= 0 ? '+' : '') + dist.toFixed(2) + '%</span>' +
        '<span class="ztouch">' + z.touches + ' لمسات</span></div>';
    }).join('');
  }

  // ===================== الإعدادات =====================
  function activeKey() {
    return state.aiCfg.provider === 'groq' ? state.aiCfg.groqKey : state.aiCfg.geminiKey;
  }

  function providerLabel() {
    return state.aiCfg.provider === 'groq' ? 'Groq' : 'Gemini';
  }

  function defaultModel() {
    return state.aiCfg.provider === 'groq' ? 'llama-3.3-70b-versatile' : 'gemini-2.5-flash';
  }

  function currentModel() {
    return (state.aiCfg.models && state.aiCfg.models[state.aiCfg.provider]) || '';
  }

  function loadAiCfg() {
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        var c = JSON.parse(raw);
        var geminiKey = typeof c.geminiKey === 'string' ? c.geminiKey : '';
        var groqKey = typeof c.groqKey === 'string' ? c.groqKey : '';
        // توافق مع الإعداد القديم (مفتاح واحد)
        if (typeof c.key === 'string' && c.key && !geminiKey && !groqKey) {
          if (c.provider === 'groq') groqKey = c.key;
          else if (c.provider === 'gemini') geminiKey = c.key;
        }
        var provider = c.provider === 'groq' ? 'groq' : 'gemini';
        // موديل منفصل لكل مزوّد + توافق مع الإعداد القديم (موديل واحد)
        var models = { gemini: '', groq: '' };
        if (c.models && typeof c.models === 'object') {
          models.gemini = typeof c.models.gemini === 'string' ? c.models.gemini : '';
          models.groq = typeof c.models.groq === 'string' ? c.models.groq : '';
        } else if (typeof c.model === 'string' && c.model) {
          if (provider === 'groq') models.groq = c.model; else models.gemini = c.model;
        }
        state.aiCfg = {
          provider: provider,
          geminiKey: geminiKey.replace(/\s+/g, ''),
          groqKey: groqKey.replace(/\s+/g, ''),
          models: models
        };
      }
    } catch (e) { /* تجاهل */ }
    loadRiskCfg();
    loadNotifyCfg();
    syncAiUi();
  }

  function loadRiskCfg() {
    try {
      var raw = localStorage.getItem(RISK_KEY);
      if (raw) {
        var r = JSON.parse(raw);
        var bal = parseFloat(r.balance);
        var pct = parseFloat(r.riskPct);
        state.risk = { balance: isFinite(bal) && bal > 0 ? bal : 0, riskPct: isFinite(pct) && pct > 0 && pct <= 10 ? pct : 1 };
      }
    } catch (e) { state.risk = { balance: 0, riskPct: 1 }; }
    if ($('accBalance')) $('accBalance').value = state.risk.balance > 0 ? state.risk.balance : '';
    if ($('accRisk')) $('accRisk').value = state.risk.riskPct;
  }

  function loadSourceCfg() {
    try {
      var b = localStorage.getItem(BRIDGE_KEY);
      if (b && /^https?:\/\//i.test(b)) state.bridge = b;
      var s = localStorage.getItem(SOURCE_KEY);
      if (s === 'local' || s === 'cloud') state.source = s;
    } catch (e) { /* تجاهل */ }
    $('bridgeUrl').value = state.bridge;
    $('dataSource').value = state.source;
    applySourceUi();
  }

  function applySourceUi() {
    var sel = $('symbol');
    var symField = $('symbolField');
    if (symField) symField.style.display = state.source === 'cloud' ? 'none' : 'flex';
    if (state.source === 'cloud') {
      if (sel.getAttribute('data-sig') !== 'cloud') {
        sel.innerHTML = '<option value="XAUUSD">XAUUSD — ذهب / دولار</option>';
        sel.value = 'XAUUSD';
        sel.setAttribute('data-sig', 'cloud');
      }
      sel.disabled = true;
      $('accountBadge').classList.add('hidden');
    } else {
      sel.disabled = false;
      if (sel.getAttribute('data-sig') === 'cloud') {
        sel.setAttribute('data-sig', '');
        sel.innerHTML = '<option value="XAUUSDm">XAUUSDm — ذهب / دولار</option><option value="XAUUSD">XAUUSD — ذهب / دولار</option>';
      }
    }
  }

  function syncAiUi() {
    $('aiProvider').value = state.aiCfg.provider;
    $('aiKeyGemini').value = state.aiCfg.geminiKey;
    $('aiKeyGroq').value = state.aiCfg.groqKey;
    $('aiModel').value = currentModel();
    $('aiModel').placeholder = 'تلقائي — يختار أفضل موديل متاح';
    var badge = $('aiBadge');
    var chatBadge = $('chatModeBadge');
    var chatHint = $('chatHint');
    if (activeKey()) {
      badge.textContent = 'ذكاء اصطناعي: ' + providerLabel() + ' مفعّل';
      badge.classList.add('on');
      if (chatBadge) { chatBadge.textContent = providerLabel() + ' · جاهز'; chatBadge.classList.add('on'); }
      if (chatHint) chatHint.textContent = 'اكتب سؤالك عن الذهب أو عن أي صفقة. الردود تيجي من ' + providerLabel() + '.';
    } else {
      badge.textContent = 'محرك محلي';
      badge.classList.remove('on');
      if (chatBadge) { chatBadge.textContent = 'محلي · بدون مفتاح'; chatBadge.classList.remove('on'); }
      if (chatHint) chatHint.textContent = 'الشرح المحلي شغال بدون مفتاح. عشان الأسئلة الحرة، أضف مفتاح Gemini أو Groq من الإعدادات.';
    }
  }

  function openSettings() {
    $('aiPanel').classList.remove('hidden');
    (state.aiCfg.provider === 'groq' ? $('aiKeyGroq') : $('aiKeyGemini')).focus();
  }

  function saveAiCfg() {
    var provider = $('aiProvider').value === 'groq' ? 'groq' : 'gemini';
    var models = {
      gemini: (state.aiCfg.models && state.aiCfg.models.gemini) || '',
      groq: (state.aiCfg.models && state.aiCfg.models.groq) || ''
    };
    models[provider] = $('aiModel').value.trim();
    state.aiCfg = {
      provider: provider,
      geminiKey: $('aiKeyGemini').value.replace(/\s+/g, ''),
      groqKey: $('aiKeyGroq').value.replace(/\s+/g, ''),
      models: models
    };
    var url = $('bridgeUrl').value.trim().replace(/\/+$/, '');
    if (url && /^https?:\/\//i.test(url)) {
      state.bridge = url;
      try { localStorage.setItem(BRIDGE_KEY, url); } catch (e) { /* تجاهل */ }
    }
    var newSource = $('dataSource').value === 'local' ? 'local' : 'cloud';
    var sourceChanged = newSource !== state.source;
    state.source = newSource;
    try { localStorage.setItem(SOURCE_KEY, state.source); } catch (e) { /* تجاهل */ }
    try { localStorage.setItem(CFG_KEY, JSON.stringify(state.aiCfg)); } catch (e) { /* تجاهل */ }
    var bal = parseFloat($('accBalance').value);
    var pct = parseFloat($('accRisk').value);
    state.risk = { balance: isFinite(bal) && bal > 0 ? bal : 0, riskPct: isFinite(pct) && pct > 0 && pct <= 10 ? pct : 1 };
    try { localStorage.setItem(RISK_KEY, JSON.stringify(state.risk)); } catch (e) { /* تجاهل */ }
    state.notify = {
      tgToken: $('tgToken').value.trim(),
      tgChat: $('tgChat').value.trim(),
      blockNews: !!$('blockNews').checked,
      aiFilter: !!$('aiFilter').checked,
      soundAlerts: $('soundAlerts') ? !!$('soundAlerts').checked : true
    };
    try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(state.notify)); } catch (e) { /* تجاهل */ }
    syncNotifyUi();
    syncAiUi();
    applySourceUi();
    $('aiPanel').classList.add('hidden');
    setStatus('تم حفظ الإعدادات في متصفحك فقط.');
    renderDetail();
    if (sourceChanged) {
      stopTicker();
      state.live = false;
      state.tick = null;
      updateQuote();
      if (state.source === 'cloud') {
        runLive();
      } else {
        loadStatus().then(function (d) {
          if (d) runLive();
          else setStatus('جسر Exness غير متصل. شغّل exness-bridge/run_bridge.bat على جهازك ثم اضغط "تحليل الذهب الآن".', true);
        });
      }
    }
  }

  // ===================== رفع CSV =====================
  function parseTime(v) {
    if (v === undefined || v === null) return NaN;
    var s = String(v).trim().replace(/^["']|["']$/g, '');
    if (/^\d+(\.\d+)?$/.test(s)) {
      var num = parseFloat(s);
      if (num > 1e14) return num / 1000;
      if (num > 1e11) return num;
      if (num > 1e8) return num * 1000;
    }
    var cleaned = s.replace(/^(\d{4})\.(\d{1,2})\.(\d{1,2})/, '$1-$2-$3');
    var t = Date.parse(cleaned);
    if (isNaN(t)) t = Date.parse(cleaned.replace(' ', 'T'));
    return t;
  }

  function parseCsv(text) {
    var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l && l[0] !== '#'; });
    if (lines.length < 30) throw new Error('الملف صغير جداً — محتاج 80 شمعة على الأقل.');
    var first = lines[0];
    var delim = ',';
    var counts = { ',': (first.match(/,/g) || []).length, ';': (first.match(/;/g) || []).length, '\t': (first.match(/\t/g) || []).length };
    if (counts[';'] > counts[delim]) delim = ';';
    if (counts['\t'] > counts[delim]) delim = '\t';
    function split(l) {
      return l.split(delim).map(function (c) { return c.trim().replace(/^["']|["']$/g, ''); });
    }
    var cols = split(first);
    var map = { time: 0, open: 1, high: 2, low: 3, close: 4, volume: 5 };
    var hasHeader = /open|close|high|low|time|date|timestamp|فتح|اغلاق|إغلاق|وقت|تاريخ/i.test(first);
    if (hasHeader) {
      map = {};
      cols.forEach(function (col, idx) {
        var k = col.toLowerCase().trim();
        if (map.time === undefined && /^(time|date|datetime|timestamp|open.?time|gmt.?time|تاريخ|الوقت|وقت)/.test(k)) map.time = idx;
        else if (map.open === undefined && /^(open|فتح|الافتتاح)/.test(k)) map.open = idx;
        else if (map.high === undefined && /^(high|اعلى|أعلى|القمة)/.test(k)) map.high = idx;
        else if (map.low === undefined && /^(low|ادنى|أدنى|القاع)/.test(k)) map.low = idx;
        else if (map.close === undefined && /^(close|price|اغلاق|إغلاق|الاغلاق|سعر)/.test(k)) map.close = idx;
        else if (map.volume === undefined && /^(volume|vol|tick.?vol|حجم|الحجم)/.test(k)) map.volume = idx;
      });
      lines = lines.slice(1);
    }
    if (map.time === undefined || map.open === undefined || map.high === undefined || map.low === undefined || map.close === undefined) {
      throw new Error('لم أتعرف على الأعمدة. استخدم أعمدة: time, open, high, low, close (و volume اختياري).');
    }
    var out = [], seen = {};
    lines.forEach(function (line) {
      var c = split(line);
      if (c.length <= Math.max(map.open, map.high, map.low, map.close, map.time)) return;
      var t = parseTime(c[map.time]);
      var o = +c[map.open], h = +c[map.high], l = +c[map.low], cl = +c[map.close];
      var v = map.volume !== undefined ? parseFloat(c[map.volume]) : 0;
      if (!isFinite(t) || !(o > 0 && h > 0 && l > 0 && cl > 0)) return;
      if (h < l) return;
      if (seen[t]) return;
      seen[t] = true;
      out.push({ time: t, open: o, high: h, low: l, close: cl, volume: isFinite(v) ? v : 0 });
    });
    out.sort(function (a, b) { return a.time - b.time; });
    if (out.length < 30) throw new Error('عدد الشموع الصالحة قليل (' + out.length + ').');
    if (out.length > 3000) out = out.slice(-3000);
    return out;
  }

  function handleCsvFile(file) {
    if (!file) return;
    setStatus('جارٍ قراءة الملف ' + file.name + '...');
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var candles = parseCsv(String(reader.result));
        stopTicker();
        state.live = false;
        setLiveDot(false);
        applyCandles(candles, { symbol: file.name.replace(/\.[^.]+$/, ''), interval: 'CSV', source: 'csv', label: file.name });
        setStatus('تم تحليل ملفك: ' + file.name + ' (' + candles.length + ' شمعة · من ' + fmtDate(candles[0].time) + ' إلى ' + fmtDate(candles[candles.length - 1].time) + ').');
      } catch (err) {
        setStatus('مشكلة في الملف: ' + err.message, true);
      }
    };
    reader.onerror = function () { setStatus('تعذر قراءة الملف.', true); };
    reader.readAsText(file);
  }

  // ===================== ملء شاشة الشارت =====================
  function isChartFullscreen() {
    var card = $('chartCard');
    return !!(card && card.classList.contains('is-fullscreen'));
  }

  function setChartFullscreen(on) {
    var card = $('chartCard');
    if (!card) return;
    card.classList.toggle('is-fullscreen', on);
    document.body.classList.toggle('chart-fullscreen-on', on);
    $('btnFullscreen').textContent = on ? '✕ إنهاء ملء الشاشة' : '⛶ ملء الشاشة';
    if (on) {
      if (card.requestFullscreen && !document.fullscreenElement) {
        try {
          var p = card.requestFullscreen();
          if (p && p.catch) p.catch(function () { /* نكتفي بالوضع الممتد */ });
        } catch (e) { /* نكتفي بالوضع الممتد */ }
      }
    } else if (document.fullscreenElement && document.exitFullscreen) {
      try {
        var q = document.exitFullscreen();
        if (q && q.catch) q.catch(function () {});
      } catch (e) { /* تجاهل */ }
    }
    if (chart) chart.schedule();
    setTimeout(function () { if (chart) chart.schedule(); }, 150);
  }

  // ===================== الإشعارات =====================
  function loadNotifyCfg() {
    try {
      var n = JSON.parse(localStorage.getItem(NOTIFY_KEY) || '{}') || {};
      state.notify = { tgToken: String(n.tgToken || '').trim(), tgChat: String(n.tgChat || '').trim(), blockNews: !!n.blockNews, aiFilter: !!n.aiFilter, soundAlerts: n.soundAlerts !== false };
    } catch (e) { state.notify = { tgToken: '', tgChat: '', blockNews: false, soundAlerts: true }; }
    syncNotifyUi();
  }

  function syncNotifyUi() {
    if ($('tgToken')) $('tgToken').value = state.notify.tgToken;
    if ($('tgChat')) $('tgChat').value = state.notify.tgChat;
    if ($('blockNews')) $('blockNews').checked = !!state.notify.blockNews;
    if ($('aiFilter')) $('aiFilter').checked = !!state.notify.aiFilter;
    if ($('soundAlerts')) $('soundAlerts').checked = state.notify.soundAlerts !== false;
    var b = $('btnNotifPerm');
    if (b) {
      var granted = typeof Notification !== 'undefined' && Notification.permission === 'granted';
      b.textContent = granted ? 'إشعارات المتصفح: مفعّلة ✓' : 'تفعيل إشعارات المتصفح';
    }
  }

  function requestNotifPerm() {
    if (typeof Notification === 'undefined') { setStatus('المتصفح ده مش بيدعم الإشعارات.', true); return; }
    Notification.requestPermission().then(function () { syncNotifyUi(); });
  }

  function sendTelegram(text) {
    var n = state.notify || {};
    if (!n.tgToken || !n.tgChat) return Promise.resolve(false);
    return fetch('https://api.telegram.org/bot' + encodeURIComponent(n.tgToken) + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: n.tgChat, text: text })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) { return !!(r.ok && j && j.ok); });
    }).catch(function () { return false; });
  }

  function testAiKey() {
    var msg = $('aiTestMsg');
    var provider = $('aiProvider').value === 'groq' ? 'groq' : 'gemini';
    var gemKey = ($('aiKeyGemini').value || '').replace(/\s+/g, '');
    var groqKey = ($('aiKeyGroq').value || '').replace(/\s+/g, '');
    var key = provider === 'groq' ? groqKey : gemKey;
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    if (!key) {
      if (msg) { msg.textContent = 'اكتب مفتاح ' + label + ' الأول.'; msg.className = 'error small-text'; }
      return;
    }
    if (!state.analysis || !state.analysis.ok) {
      if (msg) { msg.textContent = 'استنى تحليل البيانات يظهر الأول.'; msg.className = 'error small-text'; }
      return;
    }
    var cfg = {
      provider: provider,
      geminiKey: gemKey,
      groqKey: groqKey,
      models: { gemini: '', groq: '' }
    };
    cfg.models[provider] = ($('aiModel').value || '').trim();
    if (msg) { msg.textContent = 'جارٍ اختبار الاتصال...'; msg.className = 'muted small-text'; }
    AI.chat([{ role: 'user', content: 'اختبار اتصال مختصر: رد بكلمة واحدة فقط: جاهز' }], state.analysis, state.tick, state.meta, state.newsWarn || '', cfg)
      .then(function (txt) {
        if (msg) { msg.textContent = 'اتصال AI شغال ✓ — ' + String(txt || '').trim().slice(0, 80); msg.className = 'up small-text'; }
      })
      .catch(function (e) {
        if (msg) { msg.textContent = 'فشل الاتصال: ' + (e && e.message ? e.message : e); msg.className = 'error small-text'; }
      });
  }

  function testTelegramSend() {
    var msg = $('tgTestMsg');
    var token = ($('tgToken').value || '').trim();
    var chat = ($('tgChat').value || '').trim();
    if (!token || !chat) {
      if (msg) { msg.textContent = 'اكتب التوكن ورقم الشات الأول.'; msg.className = 'error small-text'; }
      return;
    }
    state.notify.tgToken = token;
    state.notify.tgChat = chat;
    try { localStorage.setItem(NOTIFY_KEY, JSON.stringify(state.notify)); } catch (e) { /* تجاهل */ }
    if (msg) { msg.textContent = 'جارٍ الإرسال...'; msg.className = 'muted small-text'; }
    sendTelegram('✅ تجربة إرسال من موقع محلل انعكاسات الذهب — الإشعارات شغالة.').then(function (ok) {
      if (msg) {
        msg.textContent = ok ? 'تم الإرسال بنجاح ✓' : 'فشل الإرسال — راجع التوكن ورقم الشات.';
        msg.className = (ok ? 'up' : 'error') + ' small-text';
      }
    });
  }

  // ===================== الصوت: تفعيل من أول لمسة =====================
  function getAudioCtx() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!state.audioCtx) state.audioCtx = new AC();
      return state.audioCtx;
    } catch (e) { return null; }
  }

  function syncAudioUi() {
    var el = $('audioStatus');
    var ctx = state.audioCtx;
    var label = !ctx ? 'الصوت هيتفعّل تلقائيًا من أول لمسة في الصفحة'
      : (ctx.state === 'running' ? 'الصوت جاهز ✓' : 'جارٍ تفعيل الصوت...');
    if (el) { el.textContent = label; el.className = (ctx && ctx.state === 'running' ? 'up' : 'muted') + ' small-text'; }
    try { document.documentElement.setAttribute('data-audio', ctx ? ctx.state : 'none'); } catch (e) { /* تجاهل */ }
  }

  // يتنفذ داخل أول لمسة/ضغطة/لمسة مفتاح من المستخدم عشان المتصفح يسمح بالصوت
  function unlockAudio() {
    var ctx = getAudioCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && ctx.resume) {
        ctx.resume().then(syncAudioUi).catch(function () {});
      }
      // نبضة صامتة قصيرة: تفتح الصوت على سفاري/آيفون بعد أول لمسة
      var buf = ctx.createBuffer(1, 1, 22050);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch (e) { /* تجاهل */ }
    syncAudioUi();
  }

  function installAudioUnlock() {
    var handler = function () { unlockAudio(); };
    ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'click'].forEach(function (ev) {
      var opts = { capture: true, passive: true };
      window.addEventListener(ev, handler, opts);
      document.addEventListener(ev, handler, opts);
    });
    syncAudioUi();
  }

  function playAlertSound() {
    var n = state.notify || {};
    if (n.soundAlerts === false) return;
    var ctx = getAudioCtx();
    if (!ctx) return;
    function beep() {
      if (!ctx || ctx.state !== 'running') return;
      try {
        var now = ctx.currentTime + 0.02;
        [880, 1175].forEach(function (freq, i) {
          var o = ctx.createOscillator(), g = ctx.createGain();
          o.type = 'sine';
          o.frequency.value = freq;
          g.gain.setValueAtTime(0.0001, now + i * 0.18);
          g.gain.exponentialRampToValueAtTime(0.25, now + i * 0.18 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.16);
          o.connect(g); g.connect(ctx.destination);
          o.start(now + i * 0.18); o.stop(now + i * 0.18 + 0.17);
        });
      } catch (e) { /* تجاهل */ }
    }
    try {
      if (ctx.state === 'suspended' && ctx.resume) {
        ctx.resume().then(function () { syncAudioUi(); beep(); }).catch(function () {});
      } else {
        beep();
      }
    } catch (e) { /* تجاهل */ }
  }

  function notifySignal(s, newsNear) {
    playAlertSound();
    var dir = s.side === 'buy' ? 'شراء' : (isBreakdown(s) ? 'بيع بالكسر مع الاتجاه الهابط' : 'بيع');
    var title = 'إشارة ' + dir + ' ' + state.meta.symbol + ' · ' + (TF_LABEL[state.meta.interval] || state.meta.interval);
    var body = 'دخول ' + fmt(s.entry) + ' · وقف ' + fmt(s.stop) + ' · هدف 2R ' + fmt(s.tp2) + ' · ثقة ' + s.score + '/100' + (newsNear ? ' · ⚠ خبر قوي قريب' : '');
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try { new Notification(title, { body: body, tag: 'reversal-' + s.time + s.side }); } catch (e) { /* تجاهل */ }
    }
    sendTelegram('🔔 ' + title + '\n' + body);
  }

  function notifyTradeResult(t) {
    playAlertSound();
    var win = t.status === 'win';
    var title = (win ? '✅ تحقق الهدف +2R' : '❌ ضرب الوقف -1R') + ' · ' + (t.side === 'buy' ? 'شراء' : 'بيع') + ' ' + t.symbol + ' · ' + (TF_LABEL[t.interval] || t.interval);
    var body = 'دخول ' + fmt(t.entry) + ' · وقف ' + fmt(t.stop) + ' · هدف ' + fmt(t.target);
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try { new Notification(title, { body: body, tag: 'reversal-result-' + t.key }); } catch (e) { /* تجاهل */ }
    }
    sendTelegram('🔔 ' + title + '\n' + body);
    showResultAlert(t, title, body);
  }

  function showResultAlert(t, title, body) {
    var el = $('liveAlert');
    if (!el) return;
    el.className = 'live-alert ' + (t.status === 'win' ? 'win' : 'loss');
    el.innerHTML = '<div class="live-alert-main"><strong>🔔 ' + esc(title) + '</strong>' +
      '<span>' + esc(body) + '</span></div>' +
      '<div class="live-alert-actions"><button type="button" class="btn ghost small" data-close-alert="1">إغلاق</button></div>';
    el.classList.remove('hidden');
    if (state.alertTimer) clearTimeout(state.alertTimer);
    state.alertTimer = setTimeout(function () { el.classList.add('hidden'); }, 120000);
  }

  function highImpactNewsNear(minutes) {
    var now = Date.now(), w = (minutes || 15) * 60000;
    return (state.news || []).some(function (it) {
      return it && it.impact === 'High' && it.timeMode === 'exact' && it.date >= now - w && it.date <= now + w;
    });
  }

  // ===================== اتجاه الفريمات =====================
  function computeTrend(candles) {
    if (!candles || candles.length < 30) return null;
    var closes = candles.map(function (c) { return c.close; });
    var e20 = E.ema(closes, 20), e50 = E.ema(closes, 50), e200 = E.ema(closes, Math.min(200, closes.length - 1));
    var li = closes.length - 1;
    var dir = 'range', label = 'عرضي';
    if (e200[li] !== null && e50[li] !== null && e20[li] !== null) {
      if (e20[li] > e50[li] && e50[li] > e200[li] && closes[li] > e50[li]) { dir = 'up'; label = 'صاعد'; }
      else if (e20[li] < e50[li] && e50[li] < e200[li] && closes[li] < e50[li]) { dir = 'down'; label = 'هابط'; }
    }
    var ch = closes.length > 24 ? (closes[li] - closes[li - 24]) / closes[li - 24] * 100 : 0;
    return { dir: dir, label: label, changePct: ch };
  }

  function loadMultiTf() {
    var grid = $('mtfGrid');
    if (!grid) return;
    if (state.meta.source !== 'cloud' && state.meta.source !== 'exness') {
      grid.innerHTML = '<p class="muted small-text">اتجاه الفريمات متاح مع البيانات الحية (سحابي أو Exness).</p>';
      var ms0 = $('mtfScore'); if (ms0) ms0.textContent = 'توافق الفريمات: غير متاح (بيانات تجريبية)';
      return;
    }
    state.lastMtfLoad = Date.now();
    var src = state.meta.source;
    var sym = state.meta.symbol;
    var tfs = ['15m', '1h', '4h', '1d'];
    var jobs = tfs.map(function (tf) {
      var req = src === 'cloud'
        ? fetchCloudRates(tf, DATA_COUNT)
        : bridgeGet('/api/rates?symbol=' + encodeURIComponent(sym) + '&timeframe=' + encodeURIComponent(tf) + '&count=' + DATA_COUNT, 20000).then(function (d) { return d.candles || []; });
      return req.then(function (c) { return { tf: tf, t: computeTrend(c) }; }).catch(function () { return { tf: tf, t: null }; });
    });
    Promise.all(jobs).then(function (res) {
      if (state.meta.source !== src) return;
      state.mtfTrends = res.map(function (r) { return r.t; }).filter(Boolean);
      // توافق الفريمات
      var up = state.mtfTrends.filter(function (t) { return t.dir === 'up'; }).length;
      var down = state.mtfTrends.filter(function (t) { return t.dir === 'down'; }).length;
      var score = Math.round((up + down ? Math.max(up, down) / state.mtfTrends.length * 100 : 50));
      if (state.mtfTrends.length && state.analysis && state.analysis.trend && state.analysis.trend.htfDir) {
        if ((state.analysis.trend.htfDir === 'up' && up >= down) || (state.analysis.trend.htfDir === 'down' && down >= up)) score = Math.min(100, score + 10);
      }
      var el = $('mtfScore');
      if (el) el.textContent = 'توافق الفريمات: ' + score + '/100' + (up === down ? ' (متضارب)' : (up > down ? ' (صعود)' : ' (هبوط)'));
      grid.innerHTML = res.map(function (r) {
        if (!r.t) return '<div class="mtf-item"><span class="mtf-tf">' + TF_LABEL[r.tf] + '</span><span class="mtf-trend muted">—</span></div>';
        var cls = r.t.dir === 'up' ? 'up' : (r.t.dir === 'down' ? 'down' : 'neutral');
        return '<div class="mtf-item"><span class="mtf-tf">' + TF_LABEL[r.tf] + '</span>' +
          '<span class="mtf-trend ' + cls + '">' + r.t.label + '</span>' +
          '<span class="mtf-chg ' + (r.t.changePct >= 0 ? 'up' : 'down') + '">' + (r.t.changePct >= 0 ? '+' : '') + r.t.changePct.toFixed(2) + '%</span></div>';
      }).join('');
      $('mtfUpdated').textContent = 'آخر تحديث ' + fmtClock(Date.now());
    });
  }

  // ===================== سجل الإشارات الحية =====================
  function loadTracked() {
    try {
      var arr = JSON.parse(localStorage.getItem(TRACK_KEY) || '[]');
      state.tracked = Array.isArray(arr) ? arr : [];
    } catch (e) { state.tracked = []; }
  }

  function saveTracked() {
    if (state.tracked.length > 200) state.tracked = state.tracked.slice(0, 200);
    try { localStorage.setItem(TRACK_KEY, JSON.stringify(state.tracked)); } catch (e) { /* تجاهل */ }
  }

  function trackKey(meta, s) {
    return [meta.symbol, meta.interval, s.time, s.side].join('|');
  }

  function updateTracked(candles, meta, a) {
    if (!meta || (meta.source !== 'cloud' && meta.source !== 'exness')) return;
    if (!a || !a.ok || !Array.isArray(candles)) return;
    var changed = false;
    var newKeys = {};
    var minTime = Date.now() - 2 * 86400000;
    var byKey = {};
    state.tracked.forEach(function (t) { byKey[t.key] = t; });
    a.setups.forEach(function (s) {
      if (s.time < minTime) return;
      var k = trackKey(meta, s);
      if (byKey[k]) return;
      var item = {
        key: k, symbol: meta.symbol, interval: meta.interval, time: s.time, side: s.side,
        score: s.score, entry: s.entry, stop: s.stop, target: s.tp2, status: 'open', resultR: 0, addedAt: Date.now()
      };
      state.tracked.unshift(item);
      byKey[k] = item;
      newKeys[k] = true;
      changed = true;
    });
    state.tracked.forEach(function (t) {
      if (t.status !== 'open') return;
      if (t.symbol !== meta.symbol || t.interval !== meta.interval) return;
      // إغلاق تلقائي للصفقات المعلقة أكثر من 24 ساعة بسعر السوق
      if (Date.now() - t.time > 24 * 3600000) {
        var lastC = candles[candles.length - 1];
        var risk = Math.abs(t.entry - t.stop) || 1;
        var r = t.side === 'buy' ? (lastC.close - t.entry) / risk : (t.entry - lastC.close) / risk;
        t.status = 'expired';
        t.resultR = Math.round(r * 100) / 100;
        t.closedAt = lastC.time;
        t.review = tradeReview(t);
        changed = true;
        return;
      }
      var closedNow = false;
      for (var i = 0; i < candles.length; i++) {
        var c = candles[i];
        if (c.time <= t.time) continue;
        if (t.side === 'buy') {
          if (c.low <= t.stop) { t.status = 'loss'; t.resultR = -1; t.closedAt = c.time; t.review = tradeReview(t); changed = true; closedNow = true; break; }
          if (c.high >= t.target) { t.status = 'win'; t.resultR = 2; t.closedAt = c.time; t.review = tradeReview(t); changed = true; closedNow = true; break; }
        } else {
          if (c.high >= t.stop) { t.status = 'loss'; t.resultR = -1; t.closedAt = c.time; t.review = tradeReview(t); changed = true; closedNow = true; break; }
          if (c.low <= t.target) { t.status = 'win'; t.resultR = 2; t.closedAt = c.time; t.review = tradeReview(t); changed = true; closedNow = true; break; }
        }
      }
      if (closedNow && !newKeys[t.key]) notifyTradeResult(t);
    });
    if (changed) saveTracked();
    renderTracked();
  }

  function renderTracked() {
    var list = $('trackList');
    if (!list) return;
    var items = state.tracked || [];
    var closed = items.filter(function (t) { return t.status !== 'open'; });
    var wins = closed.filter(function (t) { return t.resultR > 0; }).length;
    var losses = closed.filter(function (t) { return t.resultR < 0; }).length;
    var totalR = closed.reduce(function (sum, t) { return sum + (t.resultR || 0); }, 0);
    var grossWin = closed.reduce(function (sum, t) { return sum + Math.max(t.resultR || 0, 0); }, 0);
    var grossLoss = Math.abs(closed.reduce(function (sum, t) { return sum + Math.min(t.resultR || 0, 0); }, 0));
    var pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0);
    var eq = 0, peak = 0, maxDD = 0;
    closed.slice().sort(function (x, y) { return (x.closedAt || x.time) - (y.closedAt || y.time); }).forEach(function (t) {
      eq += t.resultR || 0;
      if (eq > peak) peak = eq;
      if (peak - eq > maxDD) maxDD = peak - eq;
    });
    $('trackBadge').textContent = items.length + ' إشارة';
    $('trackStats').innerHTML = [
      ['إجمالي الإشارات', items.length],
      ['ربح / خسارة', wins + ' / ' + losses],
      ['نسبة النجاح', closed.length ? (wins / closed.length * 100).toFixed(1) + '%' : '—'],
      ['إجمالي النتائج', closed.length ? (totalR >= 0 ? '+' : '') + totalR.toFixed(1) + 'R' : '—'],
      ['معامل الربح', closed.length ? (isFinite(pf) ? pf.toFixed(2) : '∞') : '—'],
      ['أقصى هبوط', closed.length ? maxDD.toFixed(1) + 'R' : '—']
    ].map(function (it) { return '<div class="stat"><span class="slabel">' + it[0] + '</span><span class="sval">' + it[1] + '</span></div>'; }).join('');
    if (!items.length) {
      list.innerHTML = '<p class="empty">لسه مفيش إشارات مسجلة. أي إشارة جديدة تظهر على الموقع هتتسجل هنا تلقائياً.</p>';
      return;
    }
    list.innerHTML = items.slice(0, 10).map(function (t) {
      var dir = t.side === 'buy' ? '<span class="tag buy">شراء</span>' : '<span class="tag sell">بيع</span>';
      var st = t.status === 'win' ? '<span class="tag win">ربح +' + t.resultR + 'R</span>' : (t.status === 'loss' ? '<span class="tag loss">خسارة -1R</span>' : (t.status === 'expired' ? '<span class="tag be">منتهية ' + (t.resultR >= 0 ? '+' : '') + t.resultR.toFixed(1) + 'R</span>' : '<span class="tag open">مفتوحة</span>'));
      var closeBtn = t.status === 'open' ? '<button class="btn ghost small" data-close-track="' + t.key + '" type="button">إغلاق الآن</button>' : '';
      var liveEl = t.status === 'open' ? '<span class="t-live" data-track-live="' + esc(t.key) + '"></span>' : '';
      return '<div class="track-item">' + dir +
        '<span class="t-time">' + fmtDate(t.time) + ' ' + fmtClock(t.time) + ' · ' + esc(TF_LABEL[t.interval] || t.interval) + '</span>' +
        '<span class="t-price">' + fmt(t.entry) + ' → ' + fmt(t.target) + '</span>' +
        '<span class="t-res">' + st + '</span>' + closeBtn + liveEl +
        (t.review ? '<div class="track-review muted small-text">' + esc(t.review).replace(/\n/g, '<br>') + '</div>' : '') + '</div>';
    }).join('');
    updateTrackedLiveR();
    riskAdvice();
  }

  // ربح/خسارة الصفقات المفتوحة لحظيًا حسب آخر سعر
  function updateTrackedLiveR() {
    var els = document.querySelectorAll('[data-track-live]');
    if (!els.length) return;
    var price = (state.tick && isFinite(state.tick.bid)) ? state.tick.bid : null;
    if (price === null && state.analysis && state.analysis.ok) price = state.analysis.last.price;
    if (price === null) return;
    var byKey = {};
    (state.tracked || []).forEach(function (t) { byKey[t.key] = t; });
    Array.prototype.forEach.call(els, function (el) {
      var t = byKey[el.getAttribute('data-track-live')];
      if (!t || t.status !== 'open') { el.textContent = ''; return; }
      var risk = Math.abs(t.entry - t.stop) || 1;
      var r = t.side === 'buy' ? (price - t.entry) / risk : (t.entry - price) / risk;
      el.textContent = 'الآن ' + (r >= 0 ? '+' : '') + r.toFixed(2) + 'R · السعر ' + fmt(price);
      el.className = 't-live ' + (r >= 0 ? 'up' : 'down');
    });
  }

  function closeTracked(key) {
    var t = (state.tracked || []).filter(function (x) { return x.key === key; })[0];
    if (!t || t.status !== 'open') return;
    var price = (state.tick && isFinite(state.tick.bid)) ? state.tick.bid : (state.analysis && state.analysis.ok ? state.analysis.last.price : NaN);
    if (!isFinite(price)) return;
    var risk = Math.abs(t.entry - t.stop) || 1;
    var r = t.side === 'buy' ? (price - t.entry) / risk : (t.entry - price) / risk;
    t.status = 'closed';
    t.resultR = Math.round(r * 100) / 100;
    t.closedAt = Date.now();
    t.review = tradeReview(t);
    saveTracked();
    renderTracked();
  }

  // ===================== المفضلة والملاحظات والتصدير =====================
  function setupKey(s) {
    return [state.meta.symbol, state.meta.interval, s.time, s.side].join('|');
  }

  function loadFavNotes() {
    try { state.favs = JSON.parse(localStorage.getItem(FAV_KEY) || '{}') || {}; } catch (e) { state.favs = {}; }
    try { state.notes = JSON.parse(localStorage.getItem(NOTE_KEY) || '{}') || {}; } catch (e) { state.notes = {}; }
  }

  function exportCsv() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var rows = a.setups.slice().sort(function (x, y) { return y.index - x.index; });
    if (state.filter !== 'all') {
      rows = rows.filter(function (s) {
        if (state.filter === 'buy' || state.filter === 'sell') return s.side === state.filter;
        if (state.filter === 'fav') return !!state.favs[setupKey(s)];
        return s.status === state.filter;
      });
    }
    var lines = ['time,side,score,entry,stop,target_2R,status,resultR'];
    rows.forEach(function (s) {
      lines.push([new Date(s.time).toISOString(), s.side, s.score, s.entry, s.stop, s.tp2, s.status, s.resultR].join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var aEl = document.createElement('a');
    aEl.href = url;
    aEl.download = 'gold-signals-' + (state.meta.interval || 'tf') + '-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(aEl);
    aEl.click();
    document.body.removeChild(aEl);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }

  // ===================== الوضع النهاري والدليل =====================
  function loadTheme() {
    var t = '';
    try { t = localStorage.getItem(THEME_KEY) || ''; } catch (e) { /* تجاهل */ }
    document.body.classList.toggle('light', t === 'light');
    syncThemeBtn();
  }

  function syncThemeBtn() {
    var b = $('btnTheme');
    if (b) b.textContent = document.body.classList.contains('light') ? '🌙 ليلي' : '☀ نهاري';
  }

  function toggleTheme() {
    var light = !document.body.classList.contains('light');
    document.body.classList.toggle('light', light);
    try { localStorage.setItem(THEME_KEY, light ? 'light' : 'dark'); } catch (e) { /* تجاهل */ }
    syncThemeBtn();
    if (chart) chart.schedule();
    renderStats();
  }

  function showHelp() {
    if ($('helpModal')) $('helpModal').classList.remove('hidden');
  }

  function hideHelp() {
    if ($('helpModal')) $('helpModal').classList.add('hidden');
    try { localStorage.setItem(HELP_KEY, '1'); } catch (e) { /* تجاهل */ }
  }

  // ===================== memory cross-session للشات =====================
  var CHAT_KEY = 'reversal-ai-chat';
  function saveChatHistory() {
    try { localStorage.setItem(CHAT_KEY, JSON.stringify(chatState.history.slice(-50))); } catch (e) { /* تجاهل */ }
  }
  function loadChatHistory() {
    try {
      var arr = JSON.parse(localStorage.getItem(CHAT_KEY) || '[]');
      if (Array.isArray(arr)) chatState.history = arr.slice(-50);
    } catch (e) { chatState.history = []; }
  }

  // ===================== AI: لخص يومي =====================
  function buildDailyBrief() {
    var a = state.analysis;
    if (!a || !a.ok) return 'التحليل لسه بيتحمل.';
    var price = state.tick && isFinite(state.tick.bid) ? state.tick.bid : a.last.price;
    var trends = state.mtfTrends || [];
    var up = trends.filter(function (t) { return t.dir === 'up'; }).length;
    var down = trends.filter(function (t) { return t.dir === 'down'; }).length;
    var ls = a.setups.length ? a.setups[a.setups.length - 1] : null;
    var tracked = state.tracked || [];
    var closed = tracked.filter(function (t) { return t.status !== 'open'; });
    var wins = closed.filter(function (t) { return t.resultR > 0; }).length;
    var highNews = (state.news || []).filter(function (n) { return n.impact === 'High' && n.date >= Date.now() && n.date <= Date.now() + 24 * 3600000; });
    var lines = [
      '📅 لخص يومي — ' + new Date().toLocaleDateString('ar-IQ'),
      '1) الاتجاه: ' + a.trend.label + ' على الفريم الحالي، والفريم الأعلى ' + (a.trend.htfLabel || '-') + '، السعر ' + fmt(price) + '، RSI ' + (a.last.rsi !== null ? a.last.rsi.toFixed(1) : '-') + '.',
      '2) توافق الفريمات: ' + (trends.length ? (up + ' صعود / ' + down + ' هبوط') : 'غير متوفر') + ' · ATR ' + fmt(a.last.atr) + '.',
      '3) آخر إشارة: ' + (ls ? (ls.side === 'buy' ? 'شراء' : 'بيع') + ' ثقة ' + ls.score + ' عند ' + fmt(ls.entry) + ' · هدف 2R ' + fmt(ls.tp2) + ' · ' + ls.status : 'لا توجد إشارة حالياً.') + '.',
      '4) سجل الإشارات: ' + tracked.length + ' إشارة، ' + closed.length + ' مكتملة، ' + wins + ' ربح، إجمالي ' + (closed.reduce(function (s, t) { return s + (t.resultR || 0); }, 0)).toFixed(1) + 'R.',
      '5) أخبار قوية (24h): ' + (highNews.length ? highNews.slice(0, 3).map(function (n) { return n.title; }).join(' · ') : 'لا توجد.') + '.',
      '6) خطة: ' + (a.trend.label === 'صاعد' ? 'ابحث عن شراء عند دعم' : (a.trend.label === 'هابط' ? 'ابحث عن بيع عند مقاومة' : 'انتظر كسر/رفض واضح')) + '، وتجنب الدخول ±15 min من خبر قوي.',
      'ده تحليل تعليمي مش نصيحة استثمارية.'
    ];
    return lines.join('\n');
  }

  // ===================== AI: Risk Advisor =====================
  function riskAdvice() {
    var banner = $('riskBanner');
    if (!banner) return;
    var tracked = state.tracked || [];
    var closed = tracked.filter(function (t) { return t.status !== 'open'; });
    var last3 = closed.slice(0, 3);
    var losses3 = last3.length === 3 && last3.every(function (t) { return t.resultR < 0; });
    var highRisk = (+state.risk.riskPct || 0) > 3;
    var msgs = [];
    if (losses3) msgs.push('⚠️ 3 خسائر متتالية — خفّض حجم العقد أو توقف مؤقتاً.');
    if (highRisk) msgs.push('⚠️ نسبة المخاطرة ' + state.risk.riskPct + '% عالية (يفضل 1–2%).');
    if (msgs.length) { banner.textContent = msgs.join(' '); banner.classList.remove('hidden'); }
    else { banner.classList.add('hidden'); }
  }

  // ===================== AI: Backtest Assistant =====================
  function backtestAdvice() {
    var a = state.analysis;
    if (!a || !a.ok) return 'التحليل لسه بيتحمل.';
    var st = a.stats || {};
    var lines = ['📊 اقتراحات تحسين (بناءً على الإحصائيات):'];
    if ((st.winRate || 0) < 45) lines.push('- نسبة النجاح منخفضة: ارفع minScore إلى 68–70 أو فعّل فلتر الفريم الأعلى (align).');
    else lines.push('- نسبة النجاح جيدة: حافظ على المعايير الحالية.');
    if ((st.profitFactor || 0) < 1.5 && isFinite(st.profitFactor)) lines.push('- معامل الربح < 1.5: شدّد فلتر ATR (minAtrPct 0.1) وتجنب الفريمات 30m/1h في الجلسات الضعيفة.');
    if ((st.maxDD || 0) > 8) lines.push('- أقصى تراجع ' + st.maxDD.toFixed(1) + 'R: خفّض maxRiskAtr إلى 1.2 وفعّل فلتر AI.');
    if ((st.open || 0) > 5) lines.push('- ' + st.open + ' صفقات مفتوحة: horizon قصير (15–20) يغلقها تلقائياً.');
    if (st.total < 30) lines.push('- بيانات قليلة: فعّل cache التاريخ (تم) وانتظر تراكم الشموع.');
    lines.push('• هذه اقتراحات تعليمية، اختبرها على بياناتك قبل الاعتماد.');
    return lines.join('\n');
  }

  // ===================== AI: News Summarizer =====================
  function summarizeNews() {
    var news = (state.news || []).filter(function (n) { return n.date >= Date.now() - 3600000 && n.date <= Date.now() + 24 * 3600000; });
    if (!news.length) return 'لا توجد أخبار (24h).';
    var high = news.filter(function (n) { return n.impact === 'High'; });
    var lines = ['📰 ملخص أخبار (24h):'];
    if (high.length) lines.push('• أخبار قوية: ' + high.slice(0, 4).map(function (n) { return n.title + ' (' + new Date(n.date).toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit' }) + ')'; }).join(' · ') + '.');
    else lines.push('• لا أخبار قوية — بيئة مناسبة للتداول.');
    lines.push('• متوسط/منخفض: ' + (news.length - high.length) + ' خبر.');
    lines.push('• توصية: ' + (high.length ? 'تجنب الدخول ±15 min من كل خبر قوي.' : 'تابع الخطة (2R).'));
    return lines.join('\n');
  }

  // ===================== AI: Explain setup =====================
  function explainSetup() {
    var s = getSelected() || (state.analysis && state.analysis.setups.length ? state.analysis.setups[state.analysis.setups.length - 1] : null);
    if (!s) return 'اختر صفقة أولاً.';
    var a = state.analysis;
    var lines = [
      '📖 شرح الصفقة (' + (s.side === 'buy' ? 'شراء' : 'بيع') + '):',
      '• الثقة ' + s.score + '/100 (' + s.grade + ') — ' + (s.score >= 80 ? 'قوية جداً' : (s.score >= 68 ? 'قوية' : 'متوسطة')) + '.',
      '• الدخول ' + fmt(s.entry) + ' · وقف ' + fmt(s.stop) + ' (' + (Math.abs(s.entry - s.stop) / s.entry * 100).toFixed(2) + '%) · هدف 2R ' + fmt(s.tp2) + '.',
      '• RSI ' + (s.rsi !== null ? s.rsi.toFixed(1) : '-') + ' · ATR ' + fmt(s.atr) + ' · الاتجاه ' + (a.trend.label) + ' · الفريم الأعلى ' + (a.trend.htfLabel || '-') + '.',
      '• الحالة: ' + s.status + (s.resultR ? ' (' + (s.resultR >= 0 ? '+' : '') + s.resultR.toFixed(1) + 'R)' : '') + '.',
      '• ' + (s.factors && s.factors.filter(function (f) { return f.hit; }).map(function (f) { return f.detail; }).slice(0, 3).join(' · ') || 'عوامل الانعكاس: اجتياح سيولة/رفض.')
    ];
    return lines.join('\n');
  }

  // ===================== AI: What-if =====================
  function whatIf(text) {
    var m = String(text || '').match(/([0-9]+(?:\.[0-9]+)?)/);
    if (!m) return null;
    var price = +m[1];
    var a = state.analysis;
    if (!a || !a.ok) return null;
    var zones = a.zones || [];
    var above = zones.filter(function (z) { return z.price > price; }).slice(0, 2);
    var below = zones.filter(function (z) { return z.price <= price; }).slice(-2);
    var lines = ['🔮 إذا كسر السعر ' + fmt(price) + ':'];
    if (above.length) lines.push('• مقاومات فوق: ' + above.map(function (z) { return fmt(z.price); }).join(' · ') + '.');
    if (below.length) lines.push('• دعوم تحت: ' + below.map(function (z) { return fmt(z.price); }).join(' · ') + '.');
    lines.push('• الاتجاه ' + a.trend.label + ' · راقب شمعة رفض/اجتياح سيولة قبل الدخول.');
    lines.push('ده تحليل تعليمي مش نصيحة استثمارية.');
    return lines.join('\n');
  }

  // ===================== AI: Trade Review =====================
  function tradeReview(t) {
    if (!t) return '';
    var r = t.resultR || 0;
    var lines = ['📝 تقييم الصفقة (' + (t.side === 'buy' ? 'شراء' : 'بيع') + ' ' + (TF_LABEL[t.interval] || t.interval) + '):'];
    if (r > 0) lines.push('• ربح +' + r.toFixed(1) + 'R — الإشارة مطابقة للشروط (ثقة ' + (t.score || '-') + '). استمر على نفس المعايير.');
    else if (r < 0) lines.push('• خسارة ' + r.toFixed(1) + 'R — راجع: هل كان خبر قوي؟ هل عاكس الاتجاه؟ شدّد فلتر AI/minScore.');
    else lines.push('• منتهية ' + r.toFixed(1) + 'R — السوق لم يصل للهدف؛ قصّر horizon أو انتظر تأكيد أقوى.');
    lines.push('• دخول ' + fmt(t.entry) + ' · وقف ' + fmt(t.stop) + ' · هدف ' + fmt(t.target) + '.');
    return lines.join('\n');
  }

  // ===================== المساعد الذكي (شات) =====================
  function chatScroll() {
    var box = $('chatMessages');
    if (box) box.scrollTop = box.scrollHeight;
  }

  function chatPush(role, text, cls) {
    var box = $('chatMessages');
    var row = document.createElement('div');
    row.className = 'chat-msg ' + role + (cls ? ' ' + cls : '');
    var bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.textContent = text;
    row.appendChild(bubble);
    box.appendChild(row);
    chatScroll();
    if (!cls && (role === 'user' || role === 'assistant')) saveChatHistory();
    return row;
  }

  function setChatBusy(on) {
    chatState.busy = !!on;
    $('chatInput').disabled = !!on;
    $('btnChatSend').disabled = !!on;
    $('chatCard').classList.toggle('busy', !!on);
  }

  function selectedSummary() {
    var s = getSelected();
    if (!s && state.analysis && state.analysis.ok && state.analysis.setups.length) {
      s = state.analysis.setups[state.analysis.setups.length - 1];
    }
    if (!s) return '';
    var lot = suggestedLot(s);
    var lotTxt = lot ? ' حجم العقد المقترح: ' + (lot.lots < 0.01 ? 'أقل من 0.01' : lot.lots.toFixed(2)) + ' لوت بمخاطرة $' + lot.riskUsd.toFixed(2) + '.' : '';
    return 'الصفقة المختارة: ' + (s.side === 'buy' ? 'شراء' : 'بيع') + ' بثقة ' + s.score + '/100، دخول ' + fmt(s.entry) + '، وقف ' + fmt(s.stop) + '، الهدف (' + s.rr2 + 'R) ' + fmt(s.tp2) + '، الحالة ' + s.status + '، النتيجة ' + s.resultR.toFixed(2) + 'R.' + lotTxt;
  }

  // ===== سياق إضافي للذكاء: الأخبار + العناوين + اتجاه الفريمات + الصفقات المتتبعة =====
  function aiMtfText() {
    var t = state.mtfTrends || [];
    if (!t.length) return '';
    var up = 0, down = 0, range = 0;
    t.forEach(function (x) { if (x.dir === 'up') up++; else if (x.dir === 'down') down++; else range++; });
    return 'اتجاه الفريمات (15m/1h/4h/1d): ' + up + ' صعود · ' + down + ' هبوط · ' + range + ' عرضي · توافق ' + (state.analysis && state.analysis.trend ? (state.analysis.trend.label || '-') : '-') + '.';
  }

  function aiNewsText() {
    var now = Date.now();
    var lines = [];
    var cal = (state.news || []).slice().sort(function (x, y) { return x.date - y.date; });
    var upcoming = cal.filter(function (n) { return n.date >= now - 30 * 60000 && n.date <= now + 24 * 3600000; }).slice(0, 8);
    var pastHigh = cal.filter(function (n) { return n.impact === 'High' && n.date < now && n.date >= now - 6 * 3600000; }).slice(-4);
    if (upcoming.length) {
      lines.push('أحداث التقويم الأمريكي القريبة (آخر 30 دقيقة وحتى 24 ساعة):');
      upcoming.forEach(function (n) {
        var when = n.date <= now ? 'صدر منذ ' + fmtDuration(now - n.date) : ('بعد ' + fmtDuration(n.date - now) + ' (' + fmtClock(n.date) + ')');
        var vals = [];
        if (n.actual) vals.push('الفعلي ' + n.actual);
        if (n.forecast) vals.push('المتوقع ' + n.forecast);
        if (n.previous) vals.push('السابق ' + n.previous);
        lines.push('- ' + n.title + ' [' + (n.impact === 'High' ? 'عالي' : 'متوسط') + '] ' + when + (vals.length ? ' · ' + vals.join(' · ') : ''));
      });
    } else {
      lines.push('لا توجد أحداث اقتصادية أمريكية مهمة خلال 24 ساعة القادمة.');
    }
    if (pastHigh.length) {
      lines.push('أخبار قوية صدرت خلال آخر 6 ساعات: ' + pastHigh.map(function (n) { return n.title + (n.actual ? ' (فعلي ' + n.actual + ')' : ''); }).join(' · ') + '.');
    }
    var heads = (state.headlines || []).slice(0, 5);
    if (heads.length) {
      lines.push('عناوين أخبار السوق:');
      heads.forEach(function (h) { lines.push('- ' + (h.title || '') + (h.publisher ? ' (' + h.publisher + ')' : '')); });
    }
    return lines.join('\n');
  }

  function aiTrackedText() {
    var open = (state.tracked || []).filter(function (t) { return t.status === 'open'; });
    if (!open.length) return '';
    return 'صفقات متتبعة مفتوحة: ' + open.slice(0, 4).map(function (t) {
      return (t.side === 'buy' ? 'شراء' : 'بيع') + ' ' + (TF_LABEL[t.interval] || t.interval) + ' دخول ' + fmt(t.entry) + ' وقف ' + fmt(t.stop) + ' هدف ' + fmt(t.target) + ' (' + ((t.resultR || 0) >= 0 ? '+' : '') + (t.resultR || 0).toFixed(2) + 'R)';
    }).join(' · ') + '.';
  }

  function aiExtraContext() {
    return [selectedSummary(), aiMtfText(), aiNewsText(), aiTrackedText()].filter(function (x) { return x; }).join('\n\n');
  }

  // تحليل محلي مدمج (من غير مفتاح AI): يجمع التحليل + الشارت + الأخبار
  function combinedLocalAnalysis() {
    var a = state.analysis;
    if (!a || !a.ok) return 'التحليل لسه بيتحمل. استنى ثانية وحاول تاني.';
    var price = state.tick && isFinite(state.tick.bid) ? state.tick.bid : a.last.price;
    var zones = a.zones || [];
    var sup = null, res = null;
    zones.forEach(function (z) {
      if (z.price <= price && (!sup || z.price > sup.price)) sup = z;
      if (z.price >= price && (!res || z.price < res.price)) res = z;
    });
    var chartLines = AI.chartSummary(a, state.tick).split('\n').slice(0, 4).map(function (l) { return l.replace(/^[-•]\s*/, ''); }).join(' ');
    var newsBrief = (state.newsWarn ? state.newsWarn + ' ' : '') + aiNewsText().split('\n').slice(0, 4).map(function (l) { return l.replace(/^[-•]\s*/, ''); }).join(' · ');
    var lines = [
      '🧠 تحليل مدمج (تحليل + شارت + أخبار):',
      '١) التحليل: الاتجاه ' + a.trend.label + ' · الفريم الأعلى ' + (a.trend.htfLabel || '-') + ' · RSI ' + (a.last.rsi !== null ? a.last.rsi.toFixed(1) : '-') + ' · السعر ' + fmt(price) + '.',
      '٢) الشارت: ' + chartLines,
      '٣) المناطق: ' + (sup ? 'دعم ' + fmt(sup.price) : 'لا دعم قريب') + ' · ' + (res ? 'مقاومة ' + fmt(res.price) : 'لا مقاومة قريبة') + '.',
      '٤) الأخبار: ' + (newsBrief || 'لا توجد أخبار مهمة حالياً.'),
      '٥) خلاصة: ' + (a.trend.label === 'صاعد' ? 'ميل الشراء من الدعوم' : (a.trend.label === 'هابط' ? 'ميل البيع من المقاومات' : 'تداول من حدود النطاق')) + (state.newsWarn ? ' مع الحذر من الخبر القريب.' : ' مع مراقبة أقرب خبر قوي.'),
      'ده تحليل تعليمي مش نصيحة استثمارية.'
    ];
    return lines.join('\n');
  }

  function chatLocalAnswer(q) {
    var a = state.analysis;
    if (!a || !a.ok) return 'التحليل لسه بيتحمل. استنى ثانية وحاول تاني.';
    var text = String(q || '');
    if (/مدمج|كامل|شامل|دمج|كل حاجة|حلل السوق/.test(text)) {
      return combinedLocalAnalysis();
    }
    if (/ماذا لو|what if|إذا كسر|اذا كسر/i.test(text)) {
      var w = whatIf(text);
      if (w) return w;
    }
    if (/لخص يومي|daily brief|لخص لي السوق/i.test(text)) return buildDailyBrief();
    if (/اقترح تحسينات|backtest ai|تحسينات/i.test(text)) return backtestAdvice();
    if (/لخص.*أخبار|summarize news|ملخص.*أخبار/i.test(text)) return summarizeNews();
    if (/شرح.*صفقة|explain/i.test(text)) return explainSetup();
    if (/مخاطرة|risk advisor|مخاطر/i.test(text)) { riskAdvice(); return 'تم تحديث لافتة المخاطرة. ' + ($('riskBanner').classList.contains('hidden') ? 'لا توجد تحذيرات حالياً.' : $('riskBanner').textContent); }
    if (/لخص|3 نقاط|ثلاث/.test(text)) {
      var p0 = state.tick && isFinite(state.tick.bid) ? state.tick.bid : a.last.price;
      var ls = a.setups.length ? a.setups[a.setups.length - 1] : null;
      return [
        '1) الاتجاه: ' + a.trend.label + ' على الفريم الحالي، والفريم الأعلى ' + (a.trend.htfLabel || '-') + '، والسعر ' + fmt(p0) + '.',
        '2) الزخم: RSI ' + (a.last.rsi !== null ? a.last.rsi.toFixed(1) : '-') + ' وATR ' + fmt(a.last.atr) + '.',
        '3) آخر إشارة: ' + (ls ? (ls.side === 'buy' ? 'شراء' : 'بيع') + ' بثقة ' + ls.score + ' عند ' + fmt(ls.entry) + ' وهدف 2R عند ' + fmt(ls.tp2) + '.' : 'لا توجد إشارة حالياً.'),
        'ده ملخص تعليمي مش نصيحة استثمارية.'
      ].join('\n');
    }
    if (/دعم|مقاومة|مناطق|منطقة/.test(text)) {
      var price = state.tick && isFinite(state.tick.bid) ? state.tick.bid : a.last.price;
      var zones = a.zones || [];
      var above = zones.filter(function (z) { return z.price > price; }).slice(0, 3);
      var below = zones.filter(function (z) { return z.price <= price; }).slice(-3);
      var lines = ['السعر الحالي ' + fmt(price) + ' والاتجاه العام ' + a.trend.label + '.'];
      if (below.length) lines.push('أقرب مناطق تحت السعر: ' + below.map(function (z) { return fmt(z.price); }).join(' · ') + '.');
      if (above.length) lines.push('أقرب مناطق فوق السعر: ' + above.map(function (z) { return fmt(z.price); }).join(' · ') + '.');
      if (!above.length && !below.length) lines.push('لا توجد مناطق واضحة حالياً.');
      lines.push('راقب شمعة رفض أو اجتياح سيولة عند أي منطقة قبل الدخول.');
      lines.push('ده تحليل تعليمي مش نصيحة استثمارية.');
      return lines.join('\n');
    }
    if (/صفقة|إشارة|شراء|بيع|خطة|دخول|وقف/.test(text)) {
      var s = getSelected() || (a.setups.length ? a.setups[a.setups.length - 1] : null);
      if (!s) return 'مفيش إشارة انعكاس مطابقة للشروط على الفريم الحالي دلوقتي.';
      return AI.localNarrative(s, a, state.meta);
    }
    return AI.liveNarrative(a, state.tick, state.meta, state.newsWarn);
  }

  function sendChat(text) {
    text = String(text || '').trim();
    if (!text || chatState.busy) return;
    if (!state.analysis || !state.analysis.ok) {
      chatPush('assistant', 'التحليل لسه بيتحمل. استنى ثانية وحاول تاني.');
      return;
    }
    chatPush('user', text);
    chatState.history.push({ role: 'user', content: text });
    if (chatState.history.length > 20) chatState.history = chatState.history.slice(-20);
    if (!activeKey()) {
      var ans = chatLocalAnswer(text);
      chatPush('assistant', ans);
      chatState.history.push({ role: 'assistant', content: ans });
      saveChatHistory();
      return;
    }
    setChatBusy(true);
    var typing = chatPush('assistant', 'جارٍ الكتابة...', 'typing');
    var hist = chatState.history.slice();
    AI.chat(hist, state.analysis, state.tick, state.meta, state.newsWarn, state.aiCfg, aiExtraContext()).then(function (reply) {
      if (typing.parentNode) typing.parentNode.removeChild(typing);
      chatPush('assistant', reply);
      chatState.history.push({ role: 'assistant', content: reply });
      saveChatHistory();
    }).catch(function (err) {
      if (typing.parentNode) typing.parentNode.removeChild(typing);
      chatState.history.pop();
      chatPush('assistant', 'مقدرتش أرد: ' + err.message, 'error');
    }).then(function () {
      setChatBusy(false);
    });
  }

  function initChat() {
    if (chatState.started) return;
    chatState.started = true;
    loadChatHistory();
    $('chatMessages').innerHTML = '';
    if (chatState.history.length) {
      chatState.history.forEach(function (m) { chatPush(m.role === 'assistant' ? 'assistant' : 'user', m.content); });
    } else {
      chatPush('assistant', 'أهلاً 👋 أنا مساعدك للذهب. اضغط أحد الأزرار السريعة أو اسألني عن السوق أو عن أي صفقة.');
    }
  }

  function clearChat() {
    chatState.history = [];
    try { localStorage.removeItem(CHAT_KEY); } catch (e) { /* تجاهل */ }
    $('chatMessages').innerHTML = '';
    chatPush('assistant', 'أهلاً 👋 أنا مساعدك للذهب. اضغط أحد الأزرار السريعة أو اسألني عن السوق أو عن أي صفقة.');
  }

  // ===================== ربط الأحداث =====================
  function selectSetup(id) {
    state.selectedId = id;
    renderTable();
    renderChart();
    renderDetail();
    if (window.innerWidth < 1050) {
      var el = $('detailCard');
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      var c = $('chartCard');
      if (c && c.scrollIntoView) c.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function bind() {
    $('formControls').addEventListener('submit', function (e) { e.preventDefault(); runLive(); });

    ['symbol', 'interval'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        if (state.meta.source === 'cloud' || state.meta.source === 'exness' || state.live) runLive();
      });
    });

    $('btnMoreNews').addEventListener('click', function () {
      state.newsExpanded = !state.newsExpanded;
      renderNews();
    });

    // ===== المساعد الذكي (شات) =====
    $('chatForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var input = $('chatInput');
      var text = input.value.trim();
      if (!text) return;
      input.value = '';
      sendChat(text);
    });
    $('chatChips').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip[data-q]');
      if (chip) sendChat(chip.getAttribute('data-q'));
    });
    $('askSelectedBtn').addEventListener('click', function () {
      var s = getSelected();
      if (!s && state.analysis && state.analysis.ok && state.analysis.setups.length) {
        s = state.analysis.setups[state.analysis.setups.length - 1];
      }
      if (!s) { sendChat('اقرأ السوق الآن'); return; }
      sendChat('حلل الصفقة ' + (s.side === 'buy' ? 'الشراء' : 'البيع') + ' عند ' + fmt(s.entry));
    });
    if ($('btnClearChat')) $('btnClearChat').addEventListener('click', clearChat);
    if ($('btnDailyBrief')) $('btnDailyBrief').addEventListener('click', function () { sendChat('لخص يومي'); });
    if ($('btnBacktestAi')) $('btnBacktestAi').addEventListener('click', function () { sendChat('اقترح تحسينات'); });
    if ($('btnSumNews')) $('btnSumNews').addEventListener('click', function () { sendChat('لخص الأخبار'); });

    $('btnDemo').addEventListener('click', function () {
      stopTicker();
      state.live = false;
      state.tick = null;
      updateQuote();
      setLiveDot(false);
      runDemo();
      setStatus('بيانات تجريبية للذهب (محاكاة عشوائية) لعرض طريقة عمل الموقع. اضغط "تحليل الذهب الآن" لتحليل بيانات الذهب الحقيقية.');
    });

    $('btnRefreshNews').addEventListener('click', function () {
      $('newsUpdated').textContent = 'جارٍ التحديث...';
      loadNews();
    });
    // شرح AI على الصفقة المختارة (delegation)
    if ($('detailBody')) $('detailBody').addEventListener('click', function (e) {
      if (!e.target.closest('#btnExplain')) return;
      sendChat('شرح الصفقة');
    });

    $('btnPickCsv').addEventListener('click', function () { $('csvInput').click(); });
    $('csvInput').addEventListener('change', function (e) {
      handleCsvFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });

    $('btnAuto').addEventListener('click', function () {
      state.auto = !state.auto;
      updateLiveBar();
      if (state.auto) refreshAnalysisNow();
    });
    if ($('btnFindTrade')) $('btnFindTrade').addEventListener('click', function () {
      setStatus('جارٍ البحث عن صفقة جديدة...', true);
      runLive();
      setTimeout(function () {
        var n = state.analysis && state.analysis.setups ? state.analysis.setups.length : 0;
        var open = state.analysis && state.analysis.setups ? state.analysis.setups.filter(function (s) { return s.status === 'open'; }).length : 0;
        setStatus('تم البحث: ' + n + ' إشارة (' + open + ' مفتوحة).', true);
        var el = $('setupsCard') || $('setupsBody');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 4000);
    });

    if ($('btnChartReset')) $('btnChartReset').addEventListener('click', function () {
      if (chart) chart.resetView();
    });
    $('btnFullscreen').addEventListener('click', function () {
      setChartFullscreen(!isChartFullscreen());
    });
    document.addEventListener('fullscreenchange', function () {
      if (!document.fullscreenElement && isChartFullscreen()) setChartFullscreen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && isChartFullscreen() && !document.fullscreenElement) setChartFullscreen(false);
    });

    $('liveAlert').addEventListener('click', function (e) {
      var show = e.target.closest('[data-show-setup]');
      if (show) {
        var id = +show.getAttribute('data-show-setup');
        this.classList.add('hidden');
        selectSetup(id);
        return;
      }
      if (e.target.closest('[data-close-alert]')) this.classList.add('hidden');
    });

    $('btnSettings').addEventListener('click', function () {
      $('aiPanel').classList.toggle('hidden');
    });
    $('btnCloseAi').addEventListener('click', function () { $('aiPanel').classList.add('hidden'); });
    $('btnSaveAi').addEventListener('click', saveAiCfg);
    $('aiProvider').addEventListener('change', function () {
      var p = this.value === 'groq' ? 'groq' : 'gemini';
      $('aiModel').placeholder = 'تلقائي — يختار أفضل موديل متاح';
      $('aiModel').value = (state.aiCfg.models && state.aiCfg.models[p]) || '';
    });

    $('setupsBody').addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      selectSetup(+tr.getAttribute('data-id'));
    });
    $('setupsBody').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      e.preventDefault();
      selectSetup(+tr.getAttribute('data-id'));
    });

    $('filterChips').addEventListener('click', function (e) {
      var chip = e.target.closest('.chip');
      if (!chip) return;
      state.filter = chip.getAttribute('data-filter');
      Array.prototype.forEach.call(this.querySelectorAll('.chip'), function (c) {
        c.classList.toggle('active', c === chip);
      });
      renderTable();
    });

    // ===== المفضلة والملاحظات =====
    $('detailBody').addEventListener('click', function (e) {
      if (!e.target.closest('#btnFav')) return;
      var s = getSelected();
      if (!s) return;
      var k = setupKey(s);
      if (state.favs[k]) delete state.favs[k]; else state.favs[k] = 1;
      try { localStorage.setItem(FAV_KEY, JSON.stringify(state.favs)); } catch (err) { /* تجاهل */ }
      renderDetail();
      renderTable();
    });
    $('detailBody').addEventListener('input', function (e) {
      if (e.target.id !== 'noteInput') return;
      var s = getSelected();
      if (!s) return;
      var k = setupKey(s);
      var v = e.target.value;
      if (v.trim()) state.notes[k] = v; else delete state.notes[k];
      try { localStorage.setItem(NOTE_KEY, JSON.stringify(state.notes)); } catch (err) { /* تجاهل */ }
    });
    $('btnExportCsv').addEventListener('click', exportCsv);

    // ===== سجل الإشارات الحية =====
    $('btnClearTrack').addEventListener('click', function () {
      state.tracked = [];
      saveTracked();
      renderTracked();
    });
    $('trackList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-close-track]');
      if (!btn) return;
      closeTracked(btn.getAttribute('data-close-track'));
    });

    // ===== الإشعارات =====
    $('btnNotifPerm').addEventListener('click', requestNotifPerm);
    if ($('btnTestTg')) $('btnTestTg').addEventListener('click', testTelegramSend);
    if ($('btnTestAi')) $('btnTestAi').addEventListener('click', testAiKey);

    // ===== الوضع النهاري والدليل =====
    $('btnTheme').addEventListener('click', toggleTheme);
    $('btnHelp').addEventListener('click', showHelp);
    $('btnCloseHelp').addEventListener('click', hideHelp);
    $('helpModal').addEventListener('click', function (e) {
      if (e.target === this) hideHelp();
    });

    // ===== تثبيت التطبيق (PWA) =====
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.installPrompt = e;
      $('btnInstall').classList.remove('hidden');
    });
    $('btnInstall').addEventListener('click', function () {
      if (!state.installPrompt) return;
      state.installPrompt.prompt();
      state.installPrompt.userChoice.then(function () {
        state.installPrompt = null;
        $('btnInstall').classList.add('hidden');
      });
    });
    window.addEventListener('appinstalled', function () {
      $('btnInstall').classList.add('hidden');
    });
  }

  function startStatusPolling() {
    if (timers.status) return;
    timers.status = setInterval(function () {
      loadStatus().then(function (d) {
        if (d) {
          clearInterval(timers.status);
          timers.status = null;
          runLive();
        }
      });
    }, 15000);
  }

  function boot() {
    installAudioUnlock();
    loadTheme();
    purgeOldHist();
    loadAiCfg();
    loadSourceCfg();
    loadFavNotes();
    loadTracked();
    renderTracked();
    bind();
    initChat();
    timers.clock = setInterval(updateCountdown, 1000);
    runDemo();
    var helpSeen = '';
    try { helpSeen = localStorage.getItem(HELP_KEY) || ''; } catch (e) { /* تجاهل */ }
    if (!helpSeen) showHelp();
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(function () { /* تجاهل */ });
    }
    if (state.source === 'cloud') {
      runLive();
    } else {
      loadStatus().then(function (data) {
        if (data) {
          runLive();
        } else {
          setStatus('جسر Exness غير متصل. شغّل exness-bridge/run_bridge.bat على جهازك ثم اضغط "تحليل الذهب الآن"، أو غيّر مصدر البيانات إلى "سحابي" من الإعدادات ليعمل الموقع من أي جهاز.', true);
          startStatusPolling();
        }
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
