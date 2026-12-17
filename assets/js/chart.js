/* رسم الشارت والمنحنى — Canvas بدون مكتبات */
(function (global) {
  'use strict';

  var C = {
    grid: 'rgba(148,163,184,0.08)',
    axis: '#7d8ea6',
    up: '#22c55e',
    down: '#ef4444',
    upDim: 'rgba(34,197,94,0.55)',
    downDim: 'rgba(239,68,68,0.55)',
    ema20: '#f5b942',
    ema50: '#4f8cff',
    text: '#e6edf7',
    bg: '#0d1526'
  };

  function applyTheme() {
    var light = !!(document.body && document.body.classList.contains('light'));
    C.grid = light ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.08)';
    C.axis = light ? '#64748b' : '#7d8ea6';
    C.text = light ? '#0f172a' : '#e6edf7';
    C.bg = light ? '#ffffff' : '#0d1526';
  }

  function fmtPrice(v) {
    if (!isFinite(v)) return '-';
    var a = Math.abs(v);
    if (a >= 1000) return v.toFixed(1);
    if (a >= 10) return v.toFixed(2);
    if (a >= 1) return v.toFixed(3);
    return v.toPrecision(4);
  }

  function fmtTime(t, withTime) {
    var d = new Date(t);
    if (!isFinite(d.getTime())) return '';
    var dd = String(d.getDate()).padStart(2, '0');
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var hh = String(d.getHours()).padStart(2, '0');
    var mi = String(d.getMinutes()).padStart(2, '0');
    return withTime ? dd + '/' + mm + ' ' + hh + ':' + mi : dd + '/' + mm;
  }

  function setupCanvas(canvas) {
    var parent = canvas.parentElement;
    var rect = parent.getBoundingClientRect();
    var w = Math.max(280, Math.floor(rect.width));
    var h = Math.max(150, Math.floor(rect.height));
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }

  function ReversalChart(canvas) {
    this.canvas = canvas;
    this.candles = null;
    this.analysis = null;
    this.focus = null;
    this.live = null;
    this.raf = null;
    var self = this;
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(function () { self.schedule(); });
      this.ro.observe(canvas.parentElement);
    } else {
      window.addEventListener('resize', function () { self.schedule(); });
    }
  }

  ReversalChart.prototype.schedule = function () {
    var self = this;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(function () { self.raf = null; self.draw(); });
  };

  ReversalChart.prototype.setData = function (candles, analysis, focus, live) {
    this.candles = candles;
    this.analysis = analysis;
    this.focus = focus || null;
    this.live = live || null;
    this.schedule();
  };

  ReversalChart.prototype.draw = function () {
    applyTheme();
    var box = setupCanvas(this.canvas);
    var ctx = box.ctx, w = box.w, h = box.h;
    ctx.clearRect(0, 0, w, h);

    var a = this.analysis;
    var candles = this.candles || (a && a.candles);
    if (!a || !a.ok || !candles || !candles.length) {
      ctx.fillStyle = C.axis;
      ctx.font = '14px "Segoe UI", Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('لا توجد بيانات للرسم', w / 2, h / 2);
      return;
    }

    var n = candles.length;
    var focus = this.focus;
    // عدد الشموع المعروضة يتقل على الشاشات الصغيرة عشان الشموع تبقى واضحة
    var visible = w < 480 ? 56 : (w < 720 ? 84 : 120);
    var focusSpan = Math.max(36, Math.round(visible * 0.9));
    var start, end;
    if (focus && focus.index < n) {
      end = Math.min(n - 1, focus.index + Math.round(focusSpan * 0.35));
      start = Math.max(0, end - focusSpan + 1);
      if (start === 0) end = Math.min(n - 1, focusSpan - 1);
    } else {
      end = n - 1;
      start = Math.max(0, end - visible + 1);
    }

    var padL = 8, padR = w < 420 ? 62 : 78, padT = 16, padB = 26;
    var plotL = padL, plotT = padT;
    var plotW = w - padL - padR, plotH = h - padT - padB;
    var count = end - start + 1;

    // حدود السعر
    var pMin = Infinity, pMax = -Infinity;
    for (var i = start; i <= end; i++) {
      if (candles[i].low < pMin) pMin = candles[i].low;
      if (candles[i].high > pMax) pMax = candles[i].high;
      [a.ema20[i], a.ema50[i]].forEach(function (v) { if (v !== null && isFinite(v)) { if (v < pMin) pMin = v; if (v > pMax) pMax = v; } });
    }
    if (this.live && isFinite(this.live.price)) {
      if (this.live.price < pMin) pMin = this.live.price;
      if (this.live.price > pMax) pMax = this.live.price;
    }
    if (focus) {
      [focus.entry, focus.stop, focus.tp2].forEach(function (v) {
        if (isFinite(v)) { if (v < pMin) pMin = v; if (v > pMax) pMax = v; }
      });
    }
    if (!isFinite(pMin) || !isFinite(pMax) || pMax <= pMin) return;
    var padP = (pMax - pMin) * 0.06;
    pMin -= padP; pMax += padP;

    function x(idx) { return plotL + ((idx - start) + 0.5) * (plotW / count); }
    function y(p) { return plotT + (pMax - p) / (pMax - pMin) * plotH; }

    // شبكة أفقية وأسعار
    ctx.font = '11px "Segoe UI", Tahoma, sans-serif';
    ctx.textBaseline = 'middle';
    var rows = 5;
    for (var r = 0; r <= rows; r++) {
      var py = plotT + (plotH / rows) * r;
      var price = pMax - (pMax - pMin) * (r / rows);
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(plotL, Math.round(py) + 0.5); ctx.lineTo(plotL + plotW, Math.round(py) + 0.5); ctx.stroke();
      ctx.fillStyle = C.axis;
      ctx.textAlign = 'left';
      ctx.fillText(fmtPrice(price), plotL + plotW + 8, py);
    }

    // تواريخ أسفل
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    var labelCount = w < 420 ? 4 : 6;
    var stepX = Math.max(1, Math.ceil(count / labelCount));
    for (var xi = start; xi <= end; xi += stepX) {
      var lx = x(xi);
      if (lx < plotL + 28 || lx > plotL + plotW - 28) continue;
      ctx.fillStyle = C.axis;
      ctx.fillText(fmtTime(candles[xi].time, true), lx, plotT + plotH + 8);
    }

    // مناطق الدعم والمقاومة
    ctx.save();
    ctx.beginPath(); ctx.rect(plotL, plotT, plotW, plotH); ctx.clip();
    (a.zones || []).forEach(function (z) {
      if (z.high < pMin || z.low > pMax) return;
      var y1 = y(z.high), y2 = y(z.low);
      if (y2 - y1 < 2) y2 = y1 + 2;
      ctx.fillStyle = z.kind === 'support' ? 'rgba(34,197,94,0.07)' : (z.kind === 'resistance' ? 'rgba(239,68,68,0.07)' : 'rgba(148,163,184,0.06)');
      ctx.fillRect(plotL, y1, plotW, y2 - y1);
      ctx.strokeStyle = z.kind === 'support' ? 'rgba(34,197,94,0.22)' : 'rgba(239,68,68,0.22)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(plotL, y(z.price)); ctx.lineTo(plotL + plotW, y(z.price)); ctx.stroke();
      ctx.setLineDash([]);
    });

    // متوسطات
    function drawLine(arr, color, width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      var started = false;
      for (var k = start; k <= end; k++) {
        var v = arr[k];
        if (v === null || !isFinite(v)) { started = false; continue; }
        if (!started) { ctx.moveTo(x(k), y(v)); started = true; } else ctx.lineTo(x(k), y(v));
      }
      ctx.stroke();
    }
    drawLine(a.ema50, C.ema50, 1.4);
    drawLine(a.ema20, C.ema20, 1.4);

    // شموع
    var cw = Math.max(2, Math.min(14, (plotW / count) * 0.62));
    for (var c = start; c <= end; c++) {
      var cd = candles[c];
      var up = cd.close >= cd.open;
      var cx = x(c);
      ctx.strokeStyle = up ? C.upDim : C.downDim;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, y(cd.high));
      ctx.lineTo(cx, y(cd.low));
      ctx.stroke();
      var yo = y(cd.open), yc = y(cd.close);
      var top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yo - yc));
      ctx.fillStyle = up ? C.up : C.down;
      ctx.fillRect(cx - cw / 2, top, cw, bh);
    }

    // علامات الصفقات
    var self = this;
    (a.setups || []).forEach(function (s) {
      if (s.index < start || s.index > end) return;
      var isFocus = focus && s.id === focus.id;
      var sx = x(s.index);
      if (s.side === 'buy') {
        var by = y(candles[s.index].low) + 10 + (isFocus ? 4 : 0);
        tri(ctx, sx, by, isFocus ? 9 : 6, true, isFocus ? '#22c55e' : 'rgba(34,197,94,0.65)');
        if (isFocus) label(ctx, 'شراء ' + s.score, sx, by + 22, '#22c55e');
      } else {
        var sy = y(candles[s.index].high) - 10 - (isFocus ? 4 : 0);
        tri(ctx, sx, sy, isFocus ? 9 : 6, false, isFocus ? '#ef4444' : 'rgba(239,68,68,0.65)');
        if (isFocus) label(ctx, 'بيع ' + s.score, sx, sy - 22, '#ef4444');
      }
    });

    // مستويات الصفقة المختارة
    if (focus) {
      ctx.strokeStyle = 'rgba(230,237,247,0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x(focus.index), plotT); ctx.lineTo(x(focus.index), plotT + plotH); ctx.stroke();
      ctx.setLineDash([]);

      var levels = [
        { price: focus.tp2, color: '#22c55e', text: 'هدف 2R ' + fmtPrice(focus.tp2) },
        { price: focus.entry, color: C.text, text: 'دخول ' + fmtPrice(focus.entry) },
        { price: focus.stop, color: '#f05252', text: 'وقف ' + fmtPrice(focus.stop) }
      ].sort(function (p, q) { return q.price - p.price; });

      var lastLabelY = -999;
      levels.forEach(function (lv) {
        var ly = y(lv.price);
        ctx.strokeStyle = lv.color;
        ctx.lineWidth = lv.price === focus.entry ? 1.6 : 1.1;
        ctx.setLineDash(lv.price === focus.entry ? [6, 4] : [3, 3]);
        ctx.beginPath(); ctx.moveTo(plotL, ly); ctx.lineTo(plotL + plotW, ly); ctx.stroke();
        ctx.setLineDash([]);
        var ty = Math.max(plotT + 7, Math.min(plotT + plotH - 7, ly));
        if (ty - lastLabelY < 15) ty = lastLabelY + 15;
        lastLabelY = ty;
        ctx.fillStyle = C.bg;
        ctx.fillRect(plotL + plotW + 3, ty - 7, padR - 6, 14);
        ctx.fillStyle = lv.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.font = '10.5px "Segoe UI", Tahoma, sans-serif';
        ctx.fillText(lv.text, plotL + plotW + 6, ty);
      });
    }
    ctx.restore();

    // خط السعر المباشر + نقطة نابضة على آخر شمعة
    if (this.live && isFinite(this.live.price)) {
      var lp = this.live.price;
      var lpy = y(lp);
      if (lpy >= plotT - 2 && lpy <= plotT + plotH + 2) {
        var lastC = candles[candles.length - 1];
        var prevC = candles[Math.max(0, candles.length - 2)];
        var lcol = lastC.close >= prevC.close ? '#22c55e' : '#ef4444';
        ctx.strokeStyle = lcol;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(plotL, lpy);
        ctx.lineTo(plotL + plotW, lpy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = lcol;
        ctx.fillRect(plotL + plotW + 2, lpy - 8, padR - 4, 16);
        ctx.fillStyle = '#06140c';
        ctx.font = 'bold 10.5px "Segoe UI", Tahoma, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(fmtPrice(lp), plotL + plotW + 7, lpy);
        var lx = x(candles.length - 1);
        var ly = y(lastC.close);
        ctx.fillStyle = lcol;
        ctx.beginPath();
        ctx.arc(lx, ly, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = lcol;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(lx, ly, 7.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
  };

  function tri(ctx, x, y, size, up, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (up) {
      ctx.moveTo(x, y - size);
      ctx.lineTo(x - size * 0.8, y + size * 0.6);
      ctx.lineTo(x + size * 0.8, y + size * 0.6);
    } else {
      ctx.moveTo(x, y + size);
      ctx.lineTo(x - size * 0.8, y - size * 0.6);
      ctx.lineTo(x + size * 0.8, y - size * 0.6);
    }
    ctx.closePath();
    ctx.fill();
  }

  function label(ctx, text, x, y, color) {
    ctx.font = 'bold 11px "Segoe UI", Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var w = ctx.measureText(text).width + 12;
    ctx.fillStyle = 'rgba(10,16,28,0.9)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    roundRect(ctx, x - w / 2, y - 9, w, 18, 5);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(text, x, y + 0.5);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // منحنى الأرباح والخسائر التراكمي بوحدة R
  function drawEquity(canvas, equity) {
    applyTheme();
    var box = setupCanvas(canvas);
    var ctx = box.ctx, w = box.w, h = box.h;
    ctx.clearRect(0, 0, w, h);
    var hasClosed = equity && equity.some(function (e) { return e.status !== 'open'; });
    if (!equity || !equity.length || !hasClosed) {
      ctx.fillStyle = C.axis;
      ctx.font = '12px "Segoe UI", Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('لا توجد صفقات مكتملة بعد', w / 2, h / 2);
      return;
    }
    var padL = 34, padR = 12, padT = 10, padB = 18;
    var plotW = w - padL - padR, plotH = h - padT - padB;
    var vals = equity.map(function (e) { return e.r; });
    var min = Math.min.apply(null, vals.concat([0]));
    var max = Math.max.apply(null, vals.concat([0]));
    if (max === min) { max += 1; min -= 1; }
    var pad = (max - min) * 0.12;
    min -= pad; max += pad;
    function x(i) { return equity.length === 1 ? padL + plotW / 2 : padL + (i / (equity.length - 1)) * plotW; }
    function y(v) { return padT + (max - v) / (max - min) * plotH; }

    // خط الصفر
    ctx.strokeStyle = 'rgba(148,163,184,0.25)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(padL, y(0)); ctx.lineTo(padL + plotW, y(0)); ctx.stroke();
    ctx.setLineDash([]);

    var last = vals[vals.length - 1];
    var col = last >= 0 ? '#22c55e' : '#ef4444';
    var fill = last >= 0 ? 'rgba(34,197,94,0.16)' : 'rgba(239,68,68,0.16)';

    // تعبئة
    ctx.beginPath();
    ctx.moveTo(x(0), y(0));
    equity.forEach(function (e, i) { ctx.lineTo(x(i), y(e.r)); });
    ctx.lineTo(x(equity.length - 1), y(0));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    // الخط
    ctx.beginPath();
    equity.forEach(function (e, i) {
      if (i === 0) ctx.moveTo(x(i), y(e.r)); else ctx.lineTo(x(i), y(e.r));
    });
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // نقاط
    equity.forEach(function (e, i) {
      if (e.status === 'open') return;
      ctx.beginPath();
      ctx.arc(x(i), y(e.r), 2.6, 0, Math.PI * 2);
      ctx.fillStyle = (e.status === 'win' || e.status === 'partial') ? '#22c55e' : (e.status === 'be' ? '#94a3b8' : '#ef4444');
      ctx.fill();
    });

    // محور
    ctx.fillStyle = C.axis;
    ctx.font = '11px "Segoe UI", Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText((max.toFixed(1)) + 'R', padL - 5, y(max) + 4);
    ctx.fillText((min.toFixed(1)) + 'R', padL - 5, y(min) - 4);
    ctx.fillText('0', padL - 5, y(0));
  }

  global.ReversalChart = ReversalChart;
  global.drawEquity = drawEquity;
})(window);
