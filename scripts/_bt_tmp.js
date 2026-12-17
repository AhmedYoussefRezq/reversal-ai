'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const dir = path.join(os.tmpdir(), 'gold');
const TFS = ['5m', '15m', '30m', '1h', '4h', '1d'];
const INTRA = { '5m': 1, '15m': 1, '30m': 1, '1h': 1 };

function loadDs(file) {
  const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  let arr;
  if (Array.isArray(raw)) arr = raw;
  else {
    const bars = raw.bars || raw.candles || [];
    arr = bars.filter(function (b) { return b && !b.isOpen; }).map(function (b) {
      return { time: Date.parse(b.openTime), open: +b.open, high: +b.high, low: +b.low, close: +b.close, volume: +(b.tickVolume || 0) };
    });
  }
  return arr.filter(function (c) { return c && isFinite(c.time) && isFinite(c.open) && isFinite(c.high) && isFinite(c.low) && isFinite(c.close); }).sort(function (a, b) { return a.time - b.time; });
}

const datasets = [];
['paxg', 'bq'].forEach(function (pre) {
  TFS.forEach(function (tf) {
    const f = pre + '_' + tf + '.json';
    if (fs.existsSync(path.join(dir, f))) datasets.push({ name: pre + '_' + tf, tf: tf, candles: loadDs(f) });
  });
});

const enginePath = process.argv[2] || path.join(__dirname, '..', 'assets', 'js', 'engine.js');
const E = require(enginePath);

function run(label, opts) {
  let n = 0, wins = 0, losses = 0, totalR = 0, gw = 0, gl = 0, open = 0;
  let stopPctSum = 0, posDs = 0; const per = [];
  datasets.forEach(function (ds) {
    const o = Object.assign({ lookbackBars: 1500 }, opts);
    if (INTRA[ds.tf]) { o.sessionStart = 12; o.sessionEnd = 20; }
    const a = E.analyze(ds.candles, o);
    if (!a.ok) return;
    a.setups.forEach(function (s) {
      if (s.status === 'open') { open++; return; }
      n++;
      if (s.resultR > 0) { wins++; gw += s.resultR; } else if (s.resultR < 0) { losses++; gl += Math.abs(s.resultR); }
      totalR += s.resultR;
      stopPctSum += Math.abs(s.entry - s.stop) / s.entry * 100;
    });
    const dsR = a.setups.reduce(function (x, s) { return x + (s.status === 'open' ? 0 : s.resultR); }, 0);
    if (dsR > 0) posDs++;
    per.push(ds.name.replace('paxg_', 'P').replace('bq_', 'B') + ':' + a.setups.length + '/' + dsR.toFixed(0) + 'R');
  });
  const wr = n ? wins / n * 100 : 0;
  const pf = gl > 0 ? gw / gl : (gw > 0 ? Infinity : 0);
  console.log(label.padEnd(34), 'trades=' + n, 'open=' + open, 'win%=' + wr.toFixed(1), 'R=' + (totalR >= 0 ? '+' : '') + totalR.toFixed(1), 'PF=' + (pf === Infinity ? 'inf' : pf.toFixed(2)), 'stop%=' + (n ? (stopPctSum / n).toFixed(2) : '0'), 'posDs=' + posDs + '/' + datasets.length, '|', per.join(' '));
}

const mode = process.argv[3] || 'sweep';
if (mode === 'baseline') {
  run('baseline 0.6/h60/min0.4', {});
} else {
  [0.3, 0.35, 0.4, 0.45, 0.5, 0.6].forEach(function (m) {
    [15, 20, 30, 60].forEach(function (h) {
      run('mult=' + m + ' h=' + h, { atrStopMult: m, minRiskAtr: Math.min(0.4, m), horizon: h });
    });
  });
}
