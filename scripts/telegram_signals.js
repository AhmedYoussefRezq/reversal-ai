/* فاحص إشارات الذهب — يعمل داخل GitHub Actions ويرسل الإشارات إلى Telegram
 * يستخدم نفس محرك التحليل (assets/js/engine.js) ونفس إعدادات الاستراتيجية في الموقع.
 * الأسرار المطلوبة: TELEGRAM_BOT_TOKEN و TELEGRAM_CHAT_ID (أو TG_BOT_TOKEN / BOT_TOKEN).
 */
'use strict';

var fs = require('fs');
var path = require('path');
var E = require(path.join(__dirname, '..', 'assets', 'js', 'engine.js'));

var SYMBOL = process.env.SYMBOL || 'XAUUSD';
var CLOUD_BASE = process.env.CLOUD_BASE || 'https://biquote.io';
var TFS = String(process.env.TIMEFRAMES || '15m').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
var STATE_FILE = process.env.STATE_FILE || path.join(__dirname, '..', '.tg-state.json');
var DRY_RUN = process.env.DRY_RUN === '1';
var NEWS_WINDOW_MIN = 15;
// وضع البحث المستمر: يفضل يفحص كل LOOP_MS مللي ثانية لمدة أقصاها LOOP_MAX_MS
var LOOP_MS = Math.max(0, parseInt(process.env.LOOP_MS || '0', 10) || 0);
var LOOP_MAX_MS = Math.max(0, parseInt(process.env.LOOP_MAX_MS || '0', 10) || 0);

var TF_LABEL = { '5m': '5 دقائق', '15m': '15 دقيقة', '30m': '30 دقيقة', '1h': 'ساعة', '4h': '4 ساعات', '1d': 'يومي' };

function envFirst(names) {
  for (var i = 0; i < names.length; i++) {
    var v = process.env[names[i]];
    if (v && String(v).trim()) return String(v).trim();
  }
  return '';
}

var BOT_TOKEN = envFirst(['TELEGRAM_BOT_TOKEN', 'TG_BOT_TOKEN', 'BOT_TOKEN', 'TELEGRAM_TOKEN']);
var CHAT_ID = envFirst(['TELEGRAM_CHAT_ID', 'TG_CHAT_ID', 'CHAT_ID', 'TELEGRAM_CHAT']);

function log(msg) { console.log('[' + new Date().toISOString() + '] ' + msg); }

function isIntraday(tf) { return tf === '5m' || tf === '15m' || tf === '30m' || tf === '1h'; }

function horizonFor(tf) {
  if (tf === '5m' || tf === '15m') return 20;
  if (tf === '30m' || tf === '1h') return 30;
  return 15;
}

function strategyOptions(tf) {
  var o = { lookbackBars: 1500, zoneLookback: 240, atrStopMult: 0.6, minRiskAtr: 0.3, maxRiskAtr: 1.5, minScore: 40, htfFilter: 'none', trendMode: 'skipAgainst', strongClose: false, allowCounter: true, minAtrPct: 0.05 };
  if (tf === '15m') o.breakdownSell = true;
  if (isIntraday(tf)) { o.sessionStart = 12; o.sessionEnd = 20; }
  o.horizon = horizonFor(tf);
  return o;
}

function loadState() {
  try {
    var s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (!s || typeof s !== 'object') throw new Error('bad');
    s.lastTime = s.lastTime || {};
    s.sent = s.sent || {};
    s.hist = s.hist || {};
    return s;
  } catch (e) {
    return { lastTime: {}, sent: {}, hist: {} };
  }
}

function saveState(s) {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(s)); } catch (e) { log('تعذر حفظ الحالة: ' + e.message); }
}

function getJson(url, timeoutMs) {
  return fetch(url, { headers: { 'Accept': 'application/json', 'User-Agent': 'reversal-ai-telegram/1.0' }, signal: AbortSignal.timeout(timeoutMs || 20000) })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
}

function fetchCandles(tf) {
  return getJson(CLOUD_BASE + '/api/' + SYMBOL + '/ohlc?interval=' + encodeURIComponent(tf) + '&limit=500', 20000).then(function (data) {
    var bars = data && Array.isArray(data.bars) ? data.bars : [];
    var closed = bars.filter(function (b) { return b && !b.isOpen; }).map(function (b) {
      return {
        time: Date.parse(b.openTime),
        open: +b.open, high: +b.high, low: +b.low, close: +b.close,
        volume: +(b.tickVolume || 0)
      };
    }).filter(function (c) { return isFinite(c.time) && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close); });
    return closed;
  });
}

function mergeHist(oldArr, fresh) {
  var map = {};
  (oldArr || []).concat(fresh || []).forEach(function (c) {
    if (c && isFinite(c.time)) map[c.time] = { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 };
  });
  var all = Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.time - b.time; });
  if (all.length > 1500) all = all.slice(-1500);
  return all;
}

function fetchHighImpactNews() {
  return getJson(CLOUD_BASE + '/api/calendar?countries=US&importance=high&limit=50', 15000).then(function (arr) {
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (ev) {
      return ev && (ev.currency === 'USD' || ev.countryCode === 'US') && ev.importance === 'high' && (ev.timeMode || 'exact') === 'exact';
    }).map(function (ev) {
      return { title: ev.name || 'خبر اقتصادي', date: Date.parse(ev.time) };
    }).filter(function (it) { return isFinite(it.date); });
  }).catch(function () { return []; });
}

function newsNear(news) {
  var now = Date.now(), w = NEWS_WINDOW_MIN * 60000;
  for (var i = 0; i < news.length; i++) {
    if (news[i].date >= now - w && news[i].date <= now + w) return news[i];
  }
  return null;
}

function fmtPrice(v) { return (Math.round(v * 100) / 100).toFixed(2); }

function fmtCairo(ts) {
  try {
    var parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(new Date(ts));
    var o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return o.year + '-' + o.month + '-' + o.day + ' ' + o.hour + ':' + o.minute;
  } catch (e) { return new Date(ts).toISOString().slice(0, 16).replace('T', ' '); }
}

function signalKey(tf, s) { return [SYMBOL, tf, s.time, s.side].join('|'); }

function dirAr(side) { return side === 'buy' ? 'شراء' : 'بيع'; }

function isBreakdown(s) {
  return !!(s && (s.breakdown || (s.factors || []).some(function (f) { return f.key === 'breakdown' && f.hit; })));
}

function newSignalText(tf, s, news) {
  var stopDistPct = Math.abs(s.entry - s.stop) / s.entry * 100;
  var lines = [
    '🔔 إشارة جديدة: ' + dirAr(s.side) + (isBreakdown(s) ? ' بالكسر مع الاتجاه الهابط ' : ' ') + SYMBOL,
    '📊 الفريم: ' + (TF_LABEL[tf] || tf),
    '⭐ الثقة: ' + s.score + '/100 (' + s.grade + ')',
    '🎯 الدخول: ' + fmtPrice(s.entry),
    '🛑 وقف الخسارة: ' + fmtPrice(s.stop),
    '✅ الهدف (2R): ' + fmtPrice(s.tp2),
    '📏 مسافة الوقف: ' + stopDistPct.toFixed(2) + '%',
    '🕒 وقت الشمعة: ' + fmtCairo(s.time) + ' (القاهرة)'
  ];
  if (isBreakdown(s)) lines.splice(2, 0, '🧭 النوع: بيع بالكسر مع الاتجاه الهابط (استمرار للهبوط)');
  if (news) lines.push('⚠️ فيه خبر قوي قريب: ' + news.title + ' — خد بالك.');
  lines.push('— تحليل تعليمي وليس نصيحة استثمارية');
  return lines.join('\n');
}

function resultText(tf, t) {
  var win = t.status === 'win';
  var lines = [
    (win ? '✅ تحقق الهدف +2R' : '❌ ضرب الوقف -1R') + ': ' + dirAr(t.side) + ' ' + SYMBOL,
    '📊 الفريم: ' + (TF_LABEL[tf] || tf),
    '🎯 الدخول: ' + fmtPrice(t.entry),
    '🛑 الوقف: ' + fmtPrice(t.stop),
    '✅ الهدف (2R): ' + fmtPrice(t.target),
    '🕒 وقت الإشارة: ' + fmtCairo(t.time) + ' (القاهرة)'
  ];
  return lines.join('\n');
}

function sendTelegram(text) {
  if (DRY_RUN) { log('DRY_RUN رسالة:\n' + text); return Promise.resolve(true); }
  return fetch('https://api.telegram.org/bot' + encodeURIComponent(BOT_TOKEN) + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT_ID, text: text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(20000)
  }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok || !j.ok) throw new Error('Telegram: ' + (j.description || ('HTTP ' + r.status)));
      return true;
    });
  });
}

function processTf(tf, state, news, messages) {
  return fetchCandles(tf).then(function (fresh) {
    if (fresh.length < 80) { log(tf + ': شموع قليلة (' + fresh.length + ')'); return; }
    var candles = mergeHist(state.hist[tf], fresh);
    state.hist[tf] = candles;
    var a = E.analyze(candles, strategyOptions(tf));
    if (!a || !a.ok) { log(tf + ': التحليل غير متاح — ' + (a && a.error)); return; }
    var setups = a.setups || [];
    var latest = setups.length ? setups[setups.length - 1] : null;
    var lastSeen = state.lastTime[tf];
    log(tf + ': ' + candles.length + ' شمعة، ' + setups.length + ' إشارة في التاريخ، آخر إشارة: ' + (latest ? new Date(latest.time).toISOString() + ' ' + latest.side + ' ' + latest.status : 'لا يوجد'));

    var sent = state.sent;
    var changed = false;

    // 1) تحديث نتائج الإشارات التي أُرسلت وما زالت مفتوحة (+ إغلاق القديمة)
    Object.keys(sent).forEach(function (k) {
      var t = sent[k];
      if (t.tf !== tf || t.symbol !== SYMBOL || t.status !== 'open') return;
      // إغلاق تلقائي للصفقات المعلقة أكثر من 24 ساعة
      if (Date.now() - t.time > 24 * 3600000) {
        var risk = Math.abs(t.entry - t.stop) || 1;
        var lastClose = candles[candles.length - 1].close;
        var r = t.side === 'buy' ? (lastClose - t.entry) / risk : (t.entry - lastClose) / risk;
        t.status = 'expired';
        t.resultR = Math.round(r * 100) / 100;
        t.closedAt = Date.now();
        changed = true;
        messages.push({ key: k, text: resultText(tf, t).replace('✅ تحقق الهدف +2R', '⏹ تم إغلاق الصفقة (منتهية)').replace('❌ ضرب الوقف -1R', '⏹ تم إغلاق الصفقة (منتهية)') });
        return;
      }
      for (var i = 0; i < setups.length; i++) {
        var s = setups[i];
        if (s.time !== t.time || s.side !== t.side) continue;
        if (s.status === 'win' || s.status === 'loss' || s.status === 'expired') {
          t.status = s.status;
          t.resultR = s.resultR;
          t.closedAt = Date.now();
          changed = true;
          if (s.status === 'win' || s.status === 'loss') messages.push({ key: k, text: resultText(tf, t) });
        }
        break;
      }
    });

    // 2) الإشارات الجديدة (أول تشغيل: لا نبعت إشارات قديمة، فقط نسجل watermark)
    if (lastSeen === undefined) {
      state.lastTime[tf] = latest ? latest.time : 0;
      changed = true;
    } else {
      setups.forEach(function (s) {
        if (s.time <= lastSeen) return;
        if (s.status !== 'open') return; // إشارة قديمة اتحسمت خلاص — مش هينفع نبعتلها تنبيه جديد
        var k = signalKey(tf, s);
        if (sent[k]) return;
        sent[k] = { symbol: SYMBOL, tf: tf, time: s.time, side: s.side, entry: s.entry, stop: s.stop, target: s.tp2, score: s.score, status: 'open', resultR: 0 };
        messages.push({ key: k, text: newSignalText(tf, s, newsNear(news)) });
        changed = true;
      });
      var newLast = latest ? latest.time : lastSeen;
      if (newLast > lastSeen) { state.lastTime[tf] = newLast; changed = true; }
    }

    // 3) تقليم السجل القديم
    var keys = Object.keys(sent);
    if (keys.length > 300) {
      keys.sort(function (x, y) { return sent[x].time - sent[y].time; });
      keys.slice(0, keys.length - 300).forEach(function (k) { delete sent[k]; });
      changed = true;
    }
    state._changed = state._changed || changed;
  }).catch(function (e) {
    log(tf + ': فشل — ' + e.message);
  });
}

function sentPerformance(sent) {
  var list = Object.keys(sent || {}).map(function (k) { return sent[k]; }).filter(function (t) {
    return t && t.status !== 'open' && isFinite(t.resultR);
  });
  var wins = list.filter(function (t) { return t.resultR > 0; });
  var losses = list.filter(function (t) { return t.resultR < 0; });
  var grossWin = wins.reduce(function (a, t) { return a + t.resultR; }, 0);
  var grossLoss = Math.abs(losses.reduce(function (a, t) { return a + t.resultR; }, 0));
  var totalR = list.reduce(function (a, t) { return a + t.resultR; }, 0);
  var eq = 0, peak = 0, maxDD = 0;
  list.slice().sort(function (x, y) { return (x.closedAt || x.time) - (y.closedAt || y.time); }).forEach(function (t) {
    eq += t.resultR;
    if (eq > peak) peak = eq;
    if (peak - eq > maxDD) maxDD = peak - eq;
  });
  return { closed: list.length, wins: wins.length, losses: losses.length, totalR: totalR, pf: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0), maxDD: maxDD };
}

function logSentPerformance(state) {
  var p = sentPerformance(state.sent);
  if (!p.closed) return;
  log('أداء الإشارات المرسلة: مكتملة ' + p.closed + ' (ربح ' + p.wins + ' / خسارة ' + p.losses + ')، صافي ' + (p.totalR >= 0 ? '+' : '') + p.totalR.toFixed(2) + 'R، معامل الربح ' + (isFinite(p.pf) ? p.pf.toFixed(2) : '∞') + '، أقصى هبوط ' + p.maxDD.toFixed(2) + 'R');
}

function scanOnce() {
  if (!DRY_RUN && (!BOT_TOKEN || !CHAT_ID)) {
    log('⚠️ مفيش Telegram secrets متاحة. أضف TELEGRAM_BOT_TOKEN و TELEGRAM_CHAT_ID في GitHub: Settings → Secrets and variables → Actions.');
    return Promise.resolve();
  }
  if (DRY_RUN) log('وضع التجربة DRY_RUN — الرسائل هتطبع في اللوج ومش هتتبعت.');
  var state = loadState();
  state._changed = false;
  var messages = [];
  return fetchHighImpactNews().then(function (news) {
    return TFS.reduce(function (p, tf) {
      return p.then(function () { return processTf(tf, state, news, messages); });
    }, Promise.resolve());
  }).then(function () {
    return messages.reduce(function (p, m) {
      return p.then(function () {
        return sendTelegram(m.text).then(function () {
          log('تم إرسال رسالة: ' + m.key);
        }).catch(function (e) {
          log('فشل إرسال ' + m.key + ': ' + e.message);
          // لو الإرسال فشل نرجع آخر وقت لخطوة قبل الإشارة عشان تتبعت في التشغيل الجاي
          var t = state.sent[m.key];
          if (t && t.status === 'open' && /إشارة جديدة/.test(m.text)) {
            delete state.sent[m.key];
            if (state.lastTime[t.tf] === t.time) state.lastTime[t.tf] = t.time - 1;
          }
        });
      });
    }, Promise.resolve());
  }).then(function () {
    logSentPerformance(state);
    if (DRY_RUN) return;
    if (state._changed || messages.length) {
      delete state._changed;
      saveState(state);
    }
    log('خلص الفحص. رسائل: ' + messages.length);
  });
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function main() {
  if (LOOP_MS <= 0) return scanOnce();
  var start = Date.now();
  function step() {
    return scanOnce().catch(function (e) { log('فشل الفحص: ' + (e && e.message)); }).then(function () {
      if (Date.now() - start + LOOP_MS > LOOP_MAX_MS) return;
      return sleep(LOOP_MS).then(step);
    });
  }
  return step();
}

main().catch(function (e) {
  log('خطأ غير متوقع: ' + (e && e.message));
  process.exitCode = 1;
});
