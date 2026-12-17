/* واجهة الموقع: جلب البيانات، التحليل، الجدول، التفاصيل، الذكاء الاصطناعي */
(function () {
  'use strict';

  var E = window.ReversalEngine;
  var AI = window.ReversalAI;
  var CFG_KEY = 'reversal-ai-config';

  var state = {
    candles: [],
    analysis: null,
    meta: { symbol: 'BTCUSDT', interval: '1h', source: 'live', label: 'BTCUSDT · Binance' },
    selectedId: null,
    filter: 'all',
    aiCfg: { provider: 'gemini', key: '', model: '' }
  };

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

  function fmtTime(t) {
    var d = new Date(t);
    if (!isFinite(d.getTime())) return '-';
    try {
      return d.toLocaleString('ar-EG-u-nu-latn', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return d.toISOString().slice(0, 16).replace('T', ' ');
    }
  }

  function fmtDate(t) {
    var d = new Date(t);
    if (!isFinite(d.getTime())) return '-';
    var dd = String(d.getDate()).padStart(2, '0');
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var yy = String(d.getFullYear()).slice(2);
    return dd + '/' + mm + '/' + yy;
  }

  function setStatus(msg, isError) {
    var el = $('statusMsg');
    el.textContent = msg || '';
    el.classList.toggle('error', !!isError);
    el.classList.toggle('hidden', !msg);
  }

  // ===================== جلب البيانات =====================
  function fetchWithTimeout(url, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms);
    return fetch(url, { signal: ctrl.signal }).then(function (r) {
      clearTimeout(timer);
      return r;
    }, function (e) {
      clearTimeout(timer);
      throw e;
    });
  }

  function fetchKlines(symbol, interval, limit) {
    var hosts = ['https://data-api.binance.vision', 'https://api.binance.com', 'https://api1.binance.com'];
    var idx = 0;
    function tryNext() {
      if (idx >= hosts.length) return Promise.reject(new Error('كل مصادر البيانات غير متاحة'));
      var url = hosts[idx++] + '/api/v3/klines?symbol=' + encodeURIComponent(symbol) + '&interval=' + encodeURIComponent(interval) + '&limit=' + limit;
      return fetchWithTimeout(url, 9000).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(function (arr) {
        if (!Array.isArray(arr) || arr.length < 80) throw new Error('بيانات غير كافية');
        return arr.map(function (k) {
          return { time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] };
        });
      }).catch(function () { return tryNext(); });
    }
    return tryNext();
  }

  function runLive() {
    setStatus('جارٍ تحميل بيانات السوق الحقيقية من Binance...');
    var btn = $('btnAnalyze');
    btn.disabled = true;
    var symbol = $('symbol').value;
    var interval = $('interval').value;
    var limit = +$('limit').value || 500;
    fetchKlines(symbol, interval, limit).then(function (candles) {
      applyCandles(candles, { symbol: symbol, interval: interval, source: 'live', label: symbol + ' · ' + interval + ' · Binance' });
      setStatus('تم تحليل بيانات حقيقية: ' + symbol + ' على فريم ' + interval + ' (' + candles.length + ' شمعة).');
    }).catch(function (err) {
      setStatus('تعذر تحميل البيانات الحقيقية (' + err.message + '). الموقع يعرض بيانات تجريبية — جرّب زر "تحليل" مرة أخرى أو ارفع ملف CSV.', true);
      if (!state.analysis) runDemo();
    }).then(function () {
      btn.disabled = false;
    });
  }

  function runDemo() {
    var candles = E.buildDemoData(480);
    applyCandles(candles, { symbol: 'ذهب تجريبي', interval: '1h', source: 'demo', label: 'بيانات تجريبية · محاكاة' });
    setStatus('بيانات تجريبية (محاكاة عشوائية) لعرض طريقة عمل الموقع. اضغط "تحليل السوق" لتحليل سوق حقيقي.');
  }

  // ===================== تحليل البيانات =====================
  function applyCandles(candles, meta) {
    var a = E.analyze(candles);
    if (!a.ok) {
      setStatus(a.error, true);
      return;
    }
    state.candles = candles;
    state.analysis = a;
    state.meta = meta;
    state.selectedId = null;
    var best = null;
    a.setups.forEach(function (s) {
      if (!best || s.score > best.score || (s.score === best.score && s.index > best.index)) best = s;
    });
    if (best) state.selectedId = best.id;
    renderAll();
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
  }

  // ===================== الملخص العلوي =====================
  function renderSummary() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var st = a.stats;
    $('sumPrice').textContent = fmt(a.last.price);
    var ch = a.trend.changePct;
    var chEl = $('sumChange');
    chEl.textContent = (ch >= 0 ? '+' : '') + ch.toFixed(2) + '%';
    chEl.className = 'delta ' + (ch >= 0 ? 'up' : 'down');
    $('sumChange').title = 'تغير آخر 24 شمعة';

    var trEl = $('sumTrend');
    trEl.textContent = a.trend.label;
    trEl.className = 'val ' + (a.trend.dir === 'up' ? 'up' : (a.trend.dir === 'down' ? 'down' : 'neutral'));

    $('sumSetups').textContent = st.total;
    $('sumSetupsSub').textContent = st.buys + ' شراء · ' + st.sells + ' بيع';

    $('sumWinRate').textContent = st.closed ? st.winRate.toFixed(1) + '%' : '—';
    $('sumWinRateSub').textContent = st.closed ? st.wins + ' ربح من ' + st.closed + ' مكتملة' : 'لا توجد نتائج مكتملة';

    var rEl = $('sumTotalR');
    rEl.textContent = (st.totalR >= 0 ? '+' : '') + st.totalR.toFixed(1) + 'R';
    rEl.className = 'val ' + (st.totalR >= 0 ? 'up' : 'down');
    $('sumTotalRSub').textContent = 'معامل الربح ' + (isFinite(st.profitFactor) ? st.profitFactor.toFixed(2) : '∞');

    $('sourceBadge').textContent = state.meta.label;
    $('chartTitle').textContent = 'شارت السعر والإشارات — ' + state.meta.label;
  }

  // ===================== الشارت =====================
  function renderChart() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var focus = getSelected();
    if (!chart) chart = new window.ReversalChart($('chart'));
    chart.setData(a.candles, a, focus);
    $('chartLegend').classList.remove('hidden');
  }

  // ===================== جدول الصفقات =====================
  function statusBadge(s) {
    if (s.status === 'win') return '<span class="tag win">ربح +' + s.resultR + 'R</span>';
    if (s.status === 'loss') return '<span class="tag loss">خسارة -1R</span>';
    return '<span class="tag open">مفتوحة ' + (s.resultR >= 0 ? '+' : '') + s.resultR.toFixed(1) + 'R</span>';
  }

  function renderTable() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var rows = a.setups.slice().sort(function (x, y) { return y.index - x.index; });
    if (state.filter !== 'all') {
      rows = rows.filter(function (s) {
        if (state.filter === 'buy' || state.filter === 'sell') return s.side === state.filter;
        return s.status === state.filter;
      });
    }
    var html = '';
    rows.forEach(function (s) {
      var sel = s.id === state.selectedId ? ' class="selected"' : '';
      var dir = s.side === 'buy' ? '<span class="tag buy">شراء</span>' : '<span class="tag sell">بيع</span>';
      var gradeCls = s.score >= 80 ? 'g3' : (s.score >= 68 ? 'g2' : 'g1');
      html += '<tr data-id="' + s.id + '"' + sel + ' tabindex="0">' +
        '<td>' + fmtDate(s.time) + '<div class="sub">' + fmtTime(s.time).split('،').pop().trim() + '</div></td>' +
        '<td>' + dir + '</td>' +
        '<td><span class="score ' + gradeCls + '">' + s.score + '</span><div class="sub">' + esc(s.grade) + '</div></td>' +
        '<td class="num">' + fmt(s.entry) + '</td>' +
        '<td class="num down">' + fmt(s.stop) + '</td>' +
        '<td class="num up">' + fmt(s.tp1) + '</td>' +
        '<td class="num up">' + fmt(s.tp2) + '</td>' +
        '<td class="num">1:' + s.rr3 + '</td>' +
        '<td>' + statusBadge(s) + '</td>' +
        '</tr>';
    });
    $('setupsBody').innerHTML = html;
    $('setupsEmpty').classList.toggle('hidden', rows.length > 0);
    $('setupsCount').textContent = rows.length + ' صفقة';
  }

  // ===================== لوحة التفاصيل =====================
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
    var stopPct = Math.abs(s.entry - s.stop) / s.entry * 100;
    var factorsHtml = s.factors.map(function (f) {
      return '<li class="' + (f.hit ? 'hit' : 'miss') + '">' +
        '<span class="mark">' + (f.hit ? '✓' : '✕') + '</span>' +
        '<span class="ftext">' + esc(f.detail) + '</span>' +
        '<span class="fw">' + (f.hit ? '+' + f.weight : '0') + '</span></li>';
    }).join('');

    body.innerHTML =
      '<div class="detail-head"><div>' + dir + ' <span class="dimtime">' + fmtDate(s.time) + ' · ' + fmtTime(s.time) + '</span></div>' +
      '<span class="score ' + (s.score >= 80 ? 'g3' : (s.score >= 68 ? 'g2' : 'g1')) + '">' + s.score + '/100</span></div>' +
      '<div class="levels">' +
        level('الدخول', fmt(s.entry), '') +
        level('وقف الخسارة', fmt(s.stop), 'down') +
        level('الهدف الأول (1R)', fmt(s.tp1), 'up') +
        level('الهدف الثاني (2R)', fmt(s.tp2), 'up') +
        level('الهدف الثالث (' + s.rr3 + 'R)', fmt(s.tp3), 'up') +
        level('المخاطرة', stopPct.toFixed(2) + '%', '') +
      '</div>' +
      '<div class="detail-row"><span class="muted">الحالة:</span> ' + statusBadge(s) + '</div>' +
      '<h4>محفزات الانعكاس</h4><ul class="factors">' + factorsHtml + '</ul>' +
      '<div class="ai-box">' +
        '<div class="ai-box-head"><h4>الشرح الذكي</h4>' +
        '<button id="aiExplainBtn" class="btn small" type="button">' + (state.aiCfg.key ? 'اسأل الذكاء الاصطناعي الخارجي' : 'الشرح المحلي') + '</button></div>' +
        '<pre id="aiLocal" class="narrative"></pre>' +
        '<div id="aiExternalWrap" class="hidden"><div class="ai-sep"></div><pre id="aiOutput" class="narrative ext"></pre></div>' +
      '</div>';

    $('aiLocal').textContent = AI.localNarrative(s, a, state.meta);
    wireAiButton();
  }

  function level(name, value, cls) {
    return '<div class="level"><span class="lname">' + name + '</span><span class="lval ' + cls + '">' + value + '</span></div>';
  }

  function wireAiButton() {
    var btn = $('aiExplainBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var s = getSelected();
      if (!s) return;
      if (!state.aiCfg.key) {
        openSettings();
        setStatus('أضف مفتاح API من إعدادات الذكاء الاصطناعي أولاً لاستخدام التحليل الخارجي. الشرح المحلي يعمل بدون مفتاح.', true);
        return;
      }
      var wrap = $('aiExternalWrap');
      var out = $('aiOutput');
      wrap.classList.remove('hidden');
      out.textContent = 'جارٍ الاتصال بالذكاء الاصطناعي...';
      btn.disabled = true;
      AI.externalNarrative(s, state.analysis, state.meta, state.aiCfg).then(function (text) {
        out.textContent = text;
      }).catch(function (err) {
        out.textContent = 'فشل الاتصال: ' + err.message + '\nتأكد من المفتاح واسم الموديل واتصالك بالإنترنت.';
      }).then(function () {
        btn.disabled = false;
      });
    });
  }

  // ===================== الإحصائيات =====================
  function renderStats() {
    var a = state.analysis;
    if (!a || !a.ok) return;
    var st = a.stats;
    var items = [
      ['صفقات مستخرجة', st.total],
      ['مكتملة (ربح / خسارة)', st.wins + ' / ' + st.losses],
      ['نسبة النجاح', st.closed ? st.winRate.toFixed(1) + '%' : '—'],
      ['إجمالي النتائج', (st.totalR >= 0 ? '+' : '') + st.totalR.toFixed(1) + 'R'],
      ['متوسط الربح', '+' + st.avgWinR.toFixed(2) + 'R'],
      ['متوسط الخسارة', '-' + st.avgLossR.toFixed(2) + 'R'],
      ['معامل الربح', isFinite(st.profitFactor) ? st.profitFactor.toFixed(2) : '∞'],
      ['التوقع لكل صفقة', (st.expectancy >= 0 ? '+' : '') + st.expectancy.toFixed(2) + 'R'],
      ['أقصى تراجع', '-' + st.maxDD.toFixed(1) + 'R']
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

  // ===================== إعدادات الذكاء الاصطناعي =====================
  function loadAiCfg() {
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        var c = JSON.parse(raw);
        state.aiCfg = {
          provider: c.provider === 'openai' ? 'openai' : 'gemini',
          key: typeof c.key === 'string' ? c.key : '',
          model: typeof c.model === 'string' ? c.model : ''
        };
      }
    } catch (e) { /* تجاهل */ }
    syncAiUi();
  }

  function syncAiUi() {
    $('aiProvider').value = state.aiCfg.provider;
    $('aiKey').value = state.aiCfg.key;
    $('aiModel').value = state.aiCfg.model;
    $('aiModel').placeholder = state.aiCfg.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash';
    var badge = $('aiBadge');
    if (state.aiCfg.key) {
      badge.textContent = 'ذكاء اصطناعي: ' + (state.aiCfg.provider === 'openai' ? 'OpenAI' : 'Gemini') + ' مفعّل';
      badge.classList.add('on');
    } else {
      badge.textContent = 'محرك ذكي محلي';
      badge.classList.remove('on');
    }
    var btn = $('aiExplainBtn');
    if (btn) btn.textContent = state.aiCfg.key ? 'اسأل الذكاء الاصطناعي الخارجي' : 'الشرح المحلي';
  }

  function openSettings() {
    $('aiPanel').classList.remove('hidden');
    $('aiKey').focus();
  }

  function saveAiCfg() {
    state.aiCfg = {
      provider: $('aiProvider').value,
      key: $('aiKey').value.trim(),
      model: $('aiModel').value.trim()
    };
    try { localStorage.setItem(CFG_KEY, JSON.stringify(state.aiCfg)); } catch (e) { /* تجاهل */ }
    syncAiUi();
    $('aiPanel').classList.add('hidden');
    setStatus(state.aiCfg.key ? 'تم حفظ إعدادات الذكاء الاصطناعي في متصفحك فقط.' : 'تم مسح المفتاح. الشرح المحلي يعمل بدون إنترنت.');
    renderDetail();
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
        applyCandles(candles, { symbol: file.name.replace(/\.[^.]+$/, ''), interval: 'CSV', source: 'csv', label: file.name, });
        setStatus('تم تحليل ملفك: ' + file.name + ' (' + candles.length + ' شمعة · من ' + fmtDate(candles[0].time) + ' إلى ' + fmtDate(candles[candles.length - 1].time) + ').');
      } catch (err) {
        setStatus('مشكلة في الملف: ' + err.message, true);
      }
    };
    reader.onerror = function () { setStatus('تعذر قراءة الملف.', true); };
    reader.readAsText(file);
  }

  // ===================== ربط الأحداث =====================
  function bind() {
    $('btnAnalyze').addEventListener('click', runLive);
    $('formControls').addEventListener('submit', function (e) { e.preventDefault(); runLive(); });

    $('btnDemo').addEventListener('click', runDemo);

    $('btnPickCsv').addEventListener('click', function () { $('csvInput').click(); });
    $('csvInput').addEventListener('change', function (e) {
      handleCsvFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });

    $('btnSettings').addEventListener('click', function () {
      $('aiPanel').classList.toggle('hidden');
    });
    $('btnCloseAi').addEventListener('click', function () { $('aiPanel').classList.add('hidden'); });
    $('btnSaveAi').addEventListener('click', saveAiCfg);
    $('aiProvider').addEventListener('change', function () {
      $('aiModel').placeholder = this.value === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash';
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
  }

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

  function boot() {
    loadAiCfg();
    bind();
    runDemo();
    runLive();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
