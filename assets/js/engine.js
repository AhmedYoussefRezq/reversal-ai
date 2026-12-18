/* محرك تحليل الانعكاسات — يعمل في المتصفح وفي Node بدون مكتبات */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ReversalEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULTS = {
    swingStrength: 2,
    lookbackBars: 500,
    minScore: 45,
    cooldown: 6,
    breakdownSell: false,
    horizon: 60,
    targetR: 2,
    atrStopMult: 0.4,
    allowCounter: true,
    trendMode: 'skipAgainst',
    requireRsi: false,
    strongClose: false,
    sessionStart: null,
    sessionEnd: null,
    exitMode: 'fixed',
    beAtR: 0.8,
    htfFilter: 'align',
    htfFactor: 6,
    htfFast: 8,
    htfSlow: 16,
    htfSkipRange: false,
    minAtrPct: 0.08,
    maxAtrPct: 0,
    minRiskAtr: 0.3,
    maxRiskAtr: 1.5,
    zoneLookback: 240
  };

  function ema(values, period) {
    var out = new Array(values.length).fill(null);
    if (values.length < period || period <= 0) return out;
    var sum = 0, i;
    for (i = 0; i < period; i++) sum += values[i];
    out[period - 1] = sum / period;
    var k = 2 / (period + 1);
    for (i = period; i < values.length; i++) out[i] = values[i] * k + out[i - 1] * (1 - k);
    return out;
  }

  function sma(values, period) {
    var out = new Array(values.length).fill(null);
    var sum = 0;
    for (var i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function stdev(values, period) {
    var out = new Array(values.length).fill(null);
    for (var i = period - 1; i < values.length; i++) {
      var mean = 0, j;
      for (j = i - period + 1; j <= i; j++) mean += values[j];
      mean /= period;
      var v = 0;
      for (j = i - period + 1; j <= i; j++) { var d = values[j] - mean; v += d * d; }
      out[i] = Math.sqrt(v / period);
    }
    return out;
  }

  function rsi(closes, period) {
    period = period || 14;
    var out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    var gain = 0, loss = 0, i, d;
    for (i = 1; i <= period; i++) {
      d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    var ag = gain / period, al = loss / period;
    out[period] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    for (i = period + 1; i < closes.length; i++) {
      d = closes[i] - closes[i - 1];
      ag = (ag * (period - 1) + Math.max(d, 0)) / period;
      al = (al * (period - 1) + Math.max(-d, 0)) / period;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
    return out;
  }

  function atr(candles, period) {
    period = period || 14;
    var out = new Array(candles.length).fill(null);
    if (candles.length <= period) return out;
    var trs = [0];
    for (var i = 1; i < candles.length; i++) {
      var c = candles[i], p = candles[i - 1];
      trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
    }
    var sum = 0;
    for (i = 1; i <= period; i++) sum += trs[i];
    out[period] = sum / period;
    for (i = period + 1; i < candles.length; i++) out[i] = (out[i - 1] * (period - 1) + trs[i]) / period;
    return out;
  }

  function findSwings(candles, strength) {
    var highs = [], lows = [];
    for (var i = strength; i < candles.length - strength; i++) {
      var isH = true, isL = true;
      for (var j = i - strength; j <= i + strength; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isH = false;
        if (candles[j].low <= candles[i].low) isL = false;
      }
      if (isH) highs.push({ index: i, price: candles[i].high });
      if (isL) lows.push({ index: i, price: candles[i].low });
    }
    return { highs: highs, lows: lows };
  }

  function buildZones(swings, atrLast, lastPrice) {
    var pts = [];
    swings.highs.forEach(function (s) { pts.push({ price: s.price, kind: 'resistance' }); });
    swings.lows.forEach(function (s) { pts.push({ price: s.price, kind: 'support' }); });
    pts.sort(function (a, b) { return a.price - b.price; });
    var tol = Math.max((atrLast || 1) * 0.5, pts.length ? Math.abs(pts[pts.length - 1].price) * 0.0005 : 0);
    var clusters = [];
    pts.forEach(function (p) {
      var last = clusters[clusters.length - 1];
      if (last && p.price - last.sum / last.count <= tol) {
        last.sum += p.price; last.count++;
        last.highs += p.kind === 'resistance' ? 1 : 0;
        last.lows += p.kind === 'support' ? 1 : 0;
      } else {
        clusters.push({ sum: p.price, count: 1, highs: p.kind === 'resistance' ? 1 : 0, lows: p.kind === 'support' ? 1 : 0 });
      }
    });
    var zones = clusters.map(function (c) {
      var center = c.sum / c.count;
      var kind = c.highs > c.lows ? 'resistance' : (c.lows > c.highs ? 'support' : 'mixed');
      return { price: center, low: center - tol * 0.35, high: center + tol * 0.35, kind: kind, touches: c.count };
    }).filter(function (z) { return z.touches >= 2; });
    // keep the zones closest to current price (fresh reversal zones)
    zones.sort(function (a, b) {
      return Math.abs(a.price - lastPrice) - Math.abs(b.price - lastPrice);
    });
    zones = zones.slice(0, 8);
    zones.sort(function (a, b) { return b.price - a.price; });
    return zones;
  }

  function pct(a, b) { return b ? ((a - b) / Math.abs(b)) * 100 : 0; }

  function analyze(input, options) {
    var opts = Object.assign({}, DEFAULTS, options || {});
    var candles = (input || []).filter(function (c) {
      return c && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close);
    }).sort(function (a, b) { return a.time - b.time; });

    var n = candles.length;
    if (n < 80) {
      return { ok: false, error: 'عدد الشموع قليل. محتاج 80 شمعة على الأقل (عندك ' + n + ').' };
    }
    var start = Math.max(0, n - opts.lookbackBars);
    candles = candles.slice(start);
    n = candles.length;

    var closes = candles.map(function (c) { return c.close; });
    var vols = candles.map(function (c) { return c.volume || 0; });
    var ema20 = ema(closes, 20);
    var ema50 = ema(closes, 50);
    var ema200 = ema(closes, Math.min(200, n - 1));
    // متوسط طويل لإشارة الكسر البيعي: EMA200 لو البيانات كفاية، وإلا EMA100 كبديل
    var breakdownEma = n >= 220 ? ema200 : ema(closes, Math.min(100, Math.max(20, n - 1)));
    var rsi14 = rsi(closes, 14);
    var atr14 = atr(candles, 14);
    var volSma = sma(vols, 20);
    var bbMid = sma(closes, 20);
    var bbSd = stdev(closes, 20);
    var bbUpper = bbMid.map(function (m, i) { return m === null || bbSd[i] === null ? null : m + 2 * bbSd[i]; });
    var bbLower = bbMid.map(function (m, i) { return m === null || bbSd[i] === null ? null : m - 2 * bbSd[i]; });
    var swings = findSwings(candles, opts.swingStrength);

    // مناطق الدعم والمقاومة من الشموع recent فقط (تحديث لمناطق الانعكاس)
    var zoneStart = Math.max(0, n - (opts.zoneLookback || 240));
    var recentSwings = { highs: swings.highs.filter(function (s) { return s.index >= zoneStart; }), lows: swings.lows.filter(function (s) { return s.index >= zoneStart; }) };
    if (!recentSwings.highs.length && !recentSwings.lows.length) recentSwings = swings;

    // اتجاه الفريم الأعلى (تجميع كل htfFactor شمعة في شمعة واحدة)
    var htfCloses = [];
    for (var hc = 0; hc < n; hc += opts.htfFactor) {
      htfCloses.push(candles[Math.min(n - 1, hc + opts.htfFactor - 1)].close);
    }
    var htfEmaFast = ema(htfCloses, opts.htfFast);
    var htfEmaSlow = ema(htfCloses, opts.htfSlow);

    var setupCounter = 0;
    var setups = [];
    var lastSetup = -999;

    for (var i = Math.max(60, 30); i < n; i++) {
      var c = candles[i], prev = candles[i - 1];
      var A = atr14[i];
      if (!A || A <= 0 || rsi14[i] === null) continue;
      if (i - lastSetup < opts.cooldown) continue;
      if (opts.minAtrPct && (A / c.close) * 100 < opts.minAtrPct) continue;
      if (opts.maxAtrPct && (A / c.close) * 100 > opts.maxAtrPct) continue;

      var inSession = true;
      if (opts.sessionStart !== null && opts.sessionStart !== undefined) {
        var hUTC = new Date(c.time).getUTCHours();
        inSession = opts.sessionEnd >= opts.sessionStart
          ? (hUTC >= opts.sessionStart && hUTC < opts.sessionEnd)
          : (hUTC >= opts.sessionStart || hUTC < opts.sessionEnd);
        // الكسر البيعي مع الاتجاه مسموح طول اليوم؛ الانعكاس يلتزم بالجلسة
        if (!inSession && !opts.breakdownSell) continue;
      }

      var range = Math.max(c.high - c.low, 1e-9);
      var body = Math.abs(c.close - c.open);
      var lowerWick = Math.min(c.open, c.close) - c.low;
      var upperWick = c.high - Math.max(c.open, c.close);
      var bull = c.close > c.open;
      var bear = c.close < c.open;

      var rLows = swings.lows.filter(function (s) { return s.index <= i - opts.swingStrength - 1 && s.index >= i - 70; });
      var rHighs = swings.highs.filter(function (s) { return s.index <= i - opts.swingStrength - 1 && s.index >= i - 70; });

      // ===== إشارة شراء (انعكاس صاعد) =====
      var buy = inSession ? evaluateSide('buy') : null;
      // ===== إشارة بيع (انعكاس هابط) =====
      var sell = inSession ? evaluateSide('sell') : null;
      // ===== إشارة بيع بالكسر مع الاتجاه الهابط (15 دقيقة فقط) =====
      var breakdown = opts.breakdownSell ? evaluateBreakdown(c, i, A) : null;

      var pick = null;
      if (buy && sell) pick = buy.score >= sell.score ? buy : sell;
      else pick = buy || sell;
      if (breakdown && (!pick || pick.side === 'buy' || breakdown.score >= pick.score)) pick = breakdown;
      if (!pick || pick.score < opts.minScore) continue;

      var isBuy = pick.side === 'buy';
      var entry = c.close;
      var stopBase = pick.sweepPrice !== null ? Math.min(c.low, pick.sweepPrice) : c.low;
      var stop, risk;
      if (isBuy) {
        stop = stopBase - opts.atrStopMult * A;
        risk = entry - stop;
        if (risk < opts.minRiskAtr * A) { stop = entry - opts.minRiskAtr * A; risk = entry - stop; }
        if (risk > opts.maxRiskAtr * A) { stop = entry - opts.maxRiskAtr * A; risk = entry - stop; }
      } else {
        stopBase = pick.sweepPrice !== null ? Math.max(c.high, pick.sweepPrice) : c.high;
        stop = stopBase + opts.atrStopMult * A;
        risk = stop - entry;
        if (risk < opts.minRiskAtr * A) { stop = entry + opts.minRiskAtr * A; risk = stop - entry; }
        if (risk > opts.maxRiskAtr * A) { stop = entry + opts.maxRiskAtr * A; risk = stop - entry; }
      }
      if (!(risk > 0)) continue;

      var dir = isBuy ? 1 : -1;
      var rr1 = 1, rr2 = opts.targetR, rr3 = Math.max(3, opts.targetR + 1);
      var tp1 = entry + dir * risk * rr1;
      var tp2 = entry + dir * risk * rr2;
      var tp3 = entry + dir * risk * rr3;

      // اختبار خلفي: الهدف مقابل الوقف
      // exitMode: fixed = هدف كامل | be = نقل الوقف للدخول بعد ربح معين | partial = جنى نصف الربح عند 1R ونقل الوقف للدخول والباقي للهدف
      var target = tp2;
      var status = 'open', resultR = 0, exitIndex = null, exitPrice = null, mfeR = 0, maeR = 0;
      var curStop = stop;
      var beDone = false;
      var partialDone = false;
      var partialFrac = 0.5;
      var end = Math.min(i + opts.horizon, n - 1);
      for (var j = i + 1; j <= end; j++) {
        var b = candles[j];
        var fav = isBuy ? (b.high - entry) / risk : (entry - b.low) / risk;
        var adv = isBuy ? (entry - b.low) / risk : (b.high - entry) / risk;
        if (fav > mfeR) mfeR = fav;
        if (adv > maeR) maeR = adv;
        var hitStop = isBuy ? b.low <= curStop : b.high >= curStop;
        var hitTp = isBuy ? b.high >= target : b.low <= target;
        if (hitStop) {
          if (partialDone) { status = 'partial'; resultR = partialFrac * rr1; }
          else if (beDone) { status = 'be'; resultR = 0; }
          else { status = 'loss'; resultR = -1; }
          exitIndex = j; exitPrice = curStop; break;
        }
        if (hitTp) {
          status = 'win';
          resultR = partialDone ? partialFrac * rr1 + (1 - partialFrac) * rr2 : rr2;
          exitIndex = j; exitPrice = target; break;
        }
        if (opts.exitMode === 'partial' && !partialDone && fav >= rr1) {
          partialDone = true;
          curStop = entry;
        }
        if (opts.exitMode === 'be' && !beDone && fav >= opts.beAtR) {
          beDone = true;
          curStop = entry;
        }
      }
      if (status === 'open' && i + opts.horizon < n - 1) {
        var hC = candles[i + opts.horizon];
        status = 'expired';
        exitIndex = i + opts.horizon;
        exitPrice = hC.close;
        resultR = isBuy ? (hC.close - entry) / risk : (entry - hC.close) / risk;
        if (partialDone) resultR = partialFrac * rr1 + (1 - partialFrac) * resultR;
      } else if (status === 'open') {
        var lastC = candles[n - 1];
        var openR = isBuy ? (lastC.close - entry) / risk : (entry - lastC.close) / risk;
        resultR = partialDone ? partialFrac * rr1 + (1 - partialFrac) * openR : openR;
      }

      var score = Math.min(100, Math.round(pick.score));
      var grade = score >= 80 ? 'قوية جداً' : (score >= 68 ? 'قوية' : 'متوسطة');

      setups.push({
        id: ++setupCounter,
        index: i,
        time: c.time,
        side: pick.side,
        grade: grade,
        score: score,
        entry: entry,
        stop: stop,
        risk: risk,
        tp1: tp1, tp2: tp2, tp3: tp3,
        rr2: rr2, rr3: rr3,
        atr: A,
        rsi: rsi14[i],
        factors: pick.factors,
        status: status,
        resultR: resultR,
        exitIndex: exitIndex,
        exitPrice: exitPrice,
        mfeR: mfeR,
        maxAdverseR: maeR
      });
      lastSetup = i;
    }

    // ===== الإحصائيات =====
    var closed = setups.filter(function (s) { return s.status !== 'open'; });
    var wins = closed.filter(function (s) { return s.resultR > 0; });
    var losses = closed.filter(function (s) { return s.resultR < 0; });
    var breakevens = closed.filter(function (s) { return s.resultR === 0; });
    var grossWin = wins.reduce(function (a, s) { return a + s.resultR; }, 0);
    var grossLoss = Math.abs(losses.reduce(function (a, s) { return a + s.resultR; }, 0));
    var totalR = closed.reduce(function (a, s) { return a + s.resultR; }, 0);
    var equity = [];
    var cum = 0, peak = 0, maxDD = 0;
    setups.forEach(function (s) {
      if (s.status !== 'open') {
        cum += s.resultR;
        if (cum > peak) peak = cum;
        if (peak - cum > maxDD) maxDD = peak - cum;
      }
      equity.push({ time: s.time, r: cum, status: s.status });
    });
    var stats = {
      total: setups.length,
      closed: closed.length,
      wins: wins.length,
      losses: losses.length,
      breakevens: breakevens.length,
      open: setups.length - closed.length,
      buys: setups.filter(function (s) { return s.side === 'buy'; }).length,
      sells: setups.filter(function (s) { return s.side === 'sell'; }).length,
      winRate: closed.length ? (wins.length / closed.length) * 100 : 0,
      avgWinR: wins.length ? grossWin / wins.length : 0,
      avgLossR: losses.length ? grossLoss / losses.length : 0,
      totalR: totalR,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0),
      expectancy: closed.length ? totalR / closed.length : 0,
      maxDD: maxDD,
      highScore: setups.reduce(function (m, s) { return Math.max(m, s.score); }, 0)
    };

    // ===== الاتجاه العام =====
    var li = n - 1;
    var trendDir = 'range', trendLabel = 'عرضي';
    if (ema200[li] !== null && ema50[li] !== null && ema20[li] !== null) {
      if (ema20[li] > ema50[li] && ema50[li] > ema200[li] && closes[li] > ema50[li]) { trendDir = 'up'; trendLabel = 'صاعد'; }
      else if (ema20[li] < ema50[li] && ema50[li] < ema200[li] && closes[li] < ema50[li]) { trendDir = 'down'; trendLabel = 'هابط'; }
    }
    var lookbackChange = n > 24 ? pct(closes[li], closes[li - 24]) : 0;
    var htfD = htfDirAt(li);
    var htfLabel = htfD === 'up' ? 'صاعد' : (htfD === 'down' ? 'هابط' : 'عرضي');

    var zones = buildZones(recentSwings, atr14[li], closes[li]);

    return {
      ok: true,
      candles: candles,
      setups: setups,
      stats: stats,
      equity: equity,
      ema20: ema20,
      ema50: ema50,
      ema200: ema200,
      rsi14: rsi14,
      atr14: atr14,
      bbUpper: bbUpper,
      bbLower: bbLower,
      zones: zones,
      swings: swings,
      trend: { dir: trendDir, label: trendLabel, changePct: lookbackChange, htfDir: htfD, htfLabel: htfLabel, htfFactor: opts.htfFactor },
      last: {
        time: candles[n - 1].time,
        price: closes[n - 1],
        rsi: rsi14[li],
        atr: atr14[li],
        ema20: ema20[li],
        ema50: ema50[li],
        ema200: ema200[li]
      },
      options: opts
    };

    // إشارة بيع بالكسر مع الاتجاه الهابط: اتجاه هابط + إغلاق تحت أدنى قاع 10 شموع + شمعة بيعية قوية
    function evaluateBreakdown(c, i, A) {
      if (ema20[i] === null || ema50[i] === null || breakdownEma[i] === null) return null;
      var isTrendDown = n >= 220
        ? (ema20[i] < ema50[i] && ema50[i] < breakdownEma[i])
        : (ema20[i] < ema50[i] && c.close < breakdownEma[i]);
      if (!isTrendDown) return null;
      if (i < 12) return null;
      var lowK = Infinity;
      for (var k = i - 10; k < i; k++) {
        if (candles[k].low < lowK) lowK = candles[k].low;
      }
      if (!(c.close < lowK)) return null;
      var range = Math.max(c.high - c.low, 1e-9);
      var body = Math.abs(c.close - c.open);
      var strongBear = c.close < c.open && body / range >= 0.5 && (c.high - c.close) / range >= 0.5;
      if (!strongBear) return null;
      var factors = [];
      var score = 0;
      score += 25;
      factors.push({ key: 'breakdown', weight: 25, hit: true, detail: 'كسر بيعي مع الاتجاه الهابط: أغلقت الشمعة تحت أدنى قاع آخر 10 شموع عند ' + fmt(lowK) });
      score += 12;
      factors.push({ key: 'trend', weight: 12, hit: true, detail: 'الإشارة مع الاتجاه العام (هابط) — استمرار للهبوط مش انعكاس' });
      score += 15;
      factors.push({ key: 'strongClose', weight: 15, hit: true, detail: 'شمعة بيعية قوية أغلقت قرب أدنى مستوى لها' });
      var volHit = !!(volSma[i] && vols[i] > 1.1 * volSma[i]);
      if (volHit) score += 6;
      factors.push({ key: 'volume', weight: 6, hit: volHit, detail: volHit ? 'حجم تداول أعلى من المتوسط بنسبة ' + Math.round((vols[i] / volSma[i] - 1) * 100) + '%' : 'لا يوجد تأكيد واضح من الحجم' });
      return { side: 'sell', score: score, factors: factors, sweepPrice: null, breakdown: true };
    }

    function evaluateSide(side) {
      var isBuy = side === 'buy';
      if (opts.strongClose) {
        if (isBuy && (c.close - c.low) / range < 0.5) return null;
        if (!isBuy && (c.high - c.close) / range < 0.5) return null;
      }
      var factors = [];
      var score = 0;
      var sweepPrice = null;

      // 1) اجتياح سيولة / اختراق كاذب لمستوى سابق
      var level = null;
      if (isBuy) {
        for (var a = 0; a < rLows.length; a++) {
          var L = rLows[a];
          if (c.low < L.price && c.close > L.price) {
            if (!level || L.price > level.price) level = L;
          }
        }
      } else {
        for (var b2 = 0; b2 < rHighs.length; b2++) {
          var H = rHighs[b2];
          if (c.high > H.price && c.close < H.price) {
            if (!level || H.price < level.price) level = H;
          }
        }
      }
      if (level) {
        sweepPrice = level.price;
        var w = 25;
        score += w;
        factors.push({
          key: 'sweep', weight: w, hit: true,
          detail: isBuy
            ? 'اجتياح سيولة: كسرت الشمعة قاعاً سابقاً عند ' + fmt(level.price) + ' وأغلقت فوقه'
            : 'اجتياح سيولة: كسرت الشمعة قمة سابقة عند ' + fmt(level.price) + ' وأغلقت تحتها'
        });
      } else {
        factors.push({ key: 'sweep', weight: 25, hit: false, detail: 'لا يوجد اجتياح سيولة واضح' });
      }

      // 2) شمعة رفض (ذيل طويل)
      var rejection = isBuy
        ? (lowerWick / range >= 0.4 && (c.close - c.low) / range >= 0.5)
        : (upperWick / range >= 0.4 && (c.high - c.close) / range >= 0.5);
      if (rejection) {
        score += 15;
        factors.push({ key: 'rejection', weight: 15, hit: true, detail: isBuy ? 'شمعة رفض بذيل سفلي طويل (رفض للأسعار المنخفضة)' : 'شمعة رفض بذيل علوي طويل (رفض للأسعار المرتفعة)' });
      } else {
        factors.push({ key: 'rejection', weight: 15, hit: false, detail: 'لا توجد شمعة رفض واضحة' });
      }

      // 3) ابتلاع / زخم عكسي
      var engulf = isBuy
        ? (bull && body / range >= 0.4 && prev.close < prev.open && c.close >= prev.open && c.open <= prev.close)
        : (bear && body / range >= 0.4 && prev.close > prev.open && c.close <= prev.open && c.open >= prev.close);
      var impulse = !engulf && (isBuy ? (bull && body / range >= 0.5 && c.close > prev.high) : (bear && body / range >= 0.5 && c.close < prev.low));
      if (engulf || impulse) {
        score += 12;
        factors.push({ key: 'engulf', weight: 12, hit: true, detail: engulf ? (isBuy ? 'شمعة ابتلاع شرائية قوية' : 'شمعة ابتلاع بيعية قوية') : (isBuy ? 'شمعة اندفاع صاعدة أغلقت فوق قمة السابقة' : 'شمعة اندفاع هابطة أغلقت تحت قاع السابقة') });
      } else {
        factors.push({ key: 'engulf', weight: 12, hit: false, detail: 'لا يوجد ابتلاع أو اندفاع عكسي' });
      }

      // 4) مؤشر RSI: تشبع أو ديفرجنس
      var rNow = rsi14[i], rPrev = rsi14[i - 1];
      var oversold = isBuy ? (rNow <= 42 && rNow >= rPrev - 1) : (rNow >= 58 && rNow <= rPrev + 1);
      var diverg = false;
      if (isBuy && rLows.length) {
        var lastL = rLows[rLows.length - 1];
        if (c.low < lastL.price && rsi14[lastL.index] !== null && rNow > rsi14[lastL.index] + 1) diverg = true;
      }
      if (!isBuy && rHighs.length) {
        var lastH = rHighs[rHighs.length - 1];
        if (c.high > lastH.price && rsi14[lastH.index] !== null && rNow < rsi14[lastH.index] - 1) diverg = true;
      }
      var rsiHit = !!(oversold || diverg);
      if (!rsiHit && opts.requireRsi) return null;
      if (rsiHit) {
        score += 20;
        factors.push({
          key: 'rsi', weight: 20, hit: true,
          detail: diverg
            ? (isBuy ? 'ديفرجنس إيجابي: قاع سعري أدنى مع قاع أعلى في RSI' : 'ديفرجنس سلبي: قمة سعرية أعلى مع قمة أدنى في RSI')
            : (isBuy ? 'RSI في منطقة تشبع بيعي وبدأ يرتد (' + (rNow ? rNow.toFixed(1) : '') + ')' : 'RSI في منطقة تشبع شرائي وبدأ يهبط (' + (rNow ? rNow.toFixed(1) : '') + ')')
        });
      } else {
        factors.push({ key: 'rsi', weight: 20, hit: false, detail: 'لا يوجد تشبع أو ديفرجنس مؤكد' });
      }

      // 5) ابتعاد عن النطاق / بولينجر
      var bbHit = false;
      if (isBuy && bbLower[i] !== null) bbHit = c.low <= bbLower[i] && c.close > bbLower[i];
      if (!isBuy && bbUpper[i] !== null) bbHit = c.high >= bbUpper[i] && c.close < bbUpper[i];
      if (!bbHit) {
        var stretch = isBuy ? (ema20[i] - c.low) / A : (c.high - ema20[i]) / A;
        bbHit = stretch >= 1.8;
      }
      if (bbHit) {
        score += 12;
        factors.push({ key: 'band', weight: 12, hit: true, detail: isBuy ? 'السعر ابتعد أسفل النطاق الطبيعي وعاد داخل النطاق (انعكاس متوسط)' : 'السعر ابتعد أعلى النطاق الطبيعي وعاد داخل النطاق (انعكاس متوسط)' });
      } else {
        factors.push({ key: 'band', weight: 12, hit: false, detail: 'السعر ليس بعيداً عن منطقه الطبيعي' });
      }

      // 6) الاتجاه العام (فلتر)
      var withTrend = isBuy ? trendDirAt(i) === 'up' : trendDirAt(i) === 'down';
      var neutralTrend = trendDirAt(i) === 'range';
      if (opts.trendMode === 'withOnly' && !withTrend) return null;
      if (opts.trendMode === 'skipAgainst' && !withTrend && !neutralTrend) return null;
      if (opts.allowCounter === false && opts.trendMode === 'all' && !withTrend && !neutralTrend) return null;
      if (opts.htfFilter === 'align') {
        var hd = htfDirAt(i);
        if (hd === 'range') { if (opts.htfSkipRange) return null; }
        else if ((isBuy && hd !== 'up') || (!isBuy && hd !== 'down')) return null;
      }
      if (withTrend) {
        score += 12;
        factors.push({ key: 'trend', weight: 12, hit: true, detail: 'الإشارة مع الاتجاه العام (' + (isBuy ? 'صاعد' : 'هابط') + ')' + htfFactorLabel() + ' — انعكاس مؤقت داخل اتجاه' });
      } else if (neutralTrend) {
        score += 6;
        factors.push({ key: 'trend', weight: 12, hit: true, detail: 'السوق عرضي — الانعكاس من حدود النطاق' });
      } else {
        factors.push({ key: 'trend', weight: 12, hit: false, detail: 'الإشارة عكس الاتجاه العام — تحتاج حذراً أكبر' });
      }

      // 7) تأكيد الحجم
      if (volSma[i] && vols[i] > 1.1 * volSma[i]) {
        score += 6;
        factors.push({ key: 'volume', weight: 6, hit: true, detail: 'حجم تداول أعلى من المتوسط بنسبة ' + Math.round((vols[i] / volSma[i] - 1) * 100) + '%' });
      } else {
        factors.push({ key: 'volume', weight: 6, hit: false, detail: 'لا يوجد تأكيد واضح من الحجم' });
      }

      // شرط أساسي: يكفي أي محفز انعكاس (اجتياح/رفض/ابتلاع/اندفاع/بعّد عن النطاق/RSI)
      var trigger = !!(level || rejection || engulf || impulse || bbHit || rsiHit);
      if (!trigger) return null;

      return { side: side, score: score, factors: factors, sweepPrice: sweepPrice };
    }

    function trendDirAt(idx) {
      if (ema50[idx] === null || ema200[idx] === null || ema20[idx] === null) return 'range';
      if (ema20[idx] > ema50[idx] && ema50[idx] > ema200[idx]) return 'up';
      if (ema20[idx] < ema50[idx] && ema50[idx] < ema200[idx]) return 'down';
      return 'range';
    }

    function htfDirAt(idx) {
      var hb = Math.min(htfCloses.length - 1, Math.floor(idx / opts.htfFactor));
      if (htfEmaFast[hb] === null || htfEmaSlow[hb] === null) return 'range';
      return htfEmaFast[hb] > htfEmaSlow[hb] ? 'up' : 'down';
    }

    function htfFactorLabel() {
      if (opts.htfFilter !== 'align' || !opts.htfFactor) return '';
      var hd = htfDirAt(i);
      return hd === 'range' ? '' : ' ومتوافق مع الفريم الأعلى (' + (hd === 'up' ? 'صاعد' : 'هابط') + ')';
    }
  }

  function fmt(v) {
    if (!isFinite(v)) return '-';
    var a = Math.abs(v);
    if (a >= 1000) return v.toFixed(2);
    if (a >= 10) return v.toFixed(2);
    if (a >= 1) return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return v.toPrecision(5);
  }

  // بيانات تجريبية ثابتة (نفس النتيجة كل مرة) لعرض الموقع بدون إنترنت
  function buildDemoData(count, seed) {
    count = count || 420;
    var s = (seed || 20261217) >>> 0;
    function rnd() {
      s += 0x6D2B79F5;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function gauss() {
      var u = Math.max(rnd(), 1e-9), v = rnd();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }
    var price = 2340;
    var now = Date.now();
    var step = 3600 * 1000;
    var out = [];
    var drift = 0.0004, regimeLeft = 50;
    for (var i = 0; i < count; i++) {
      if (regimeLeft-- <= 0) {
        var r = rnd();
        drift = r < 0.35 ? 0.0012 : (r < 0.7 ? -0.0011 : 0);
        regimeLeft = 35 + Math.floor(rnd() * 40);
      }
      var open = price;
      var vol = 0.0032;
      var ret = drift + gauss() * vol;
      var close = open * (1 + ret);
      // ذيول صناعية
      var hi = Math.max(open, close) * (1 + Math.abs(gauss()) * vol * 0.55);
      var lo = Math.min(open, close) * (1 - Math.abs(gauss()) * vol * 0.55);
      out.push({
        time: now - (count - i) * step,
        open: round2(open), high: round2(hi), low: round2(lo), close: round2(close),
        volume: Math.round(800 + rnd() * 2500)
      });
      price = close;
    }
    return out;
    function round2(x) { return Math.round(x * 100) / 100; }
  }

  return {
    analyze: analyze,
    ema: ema,
    sma: sma,
    rsi: rsi,
    atr: atr,
    findSwings: findSwings,
    buildDemoData: buildDemoData
  };
});
