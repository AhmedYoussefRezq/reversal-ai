/* طبقة الذكاء الاصطناعي: شرح محلي فوري + تحليل خارجي اختياري بمفتاح المستخدم */
(function (global) {
  'use strict';

  function f(v) {
    if (!isFinite(v)) return '-';
    var a = Math.abs(v);
    if (a >= 1000) return v.toFixed(2);
    if (a >= 10) return v.toFixed(2);
    if (a >= 1) return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return v.toPrecision(5);
  }

  function sideLabel(s) { return s === 'buy' ? 'شراء (انعكاس صاعد)' : 'بيع (انعكاس هابط)'; }

  function localNarrative(setup, a, meta) {
    var lines = [];
    lines.push('قراءة الصفقة: ' + sideLabel(setup.side) + ' بثقة ' + setup.score + '/100 — إشارة ' + setup.grade + '.');
    lines.push('المحفزات التي تحققت:');
    setup.factors.filter(function (x) { return x.hit; }).forEach(function (x) {
      lines.push('• ' + x.detail + ' (+' + x.weight + ')');
    });
    var missed = setup.factors.filter(function (x) { return !x.hit; });
    if (missed.length) {
      lines.push('عوامل غير متوفرة: ' + missed.map(function (x) { return x.detail; }).join('، ') + '.');
    }
    var stopPct = Math.abs(setup.entry - setup.stop) / setup.entry * 100;
    lines.push('خطة الدخول: عند ' + f(setup.entry) + '.');
    lines.push('وقف الخسارة: ' + f(setup.stop) + ' (بُعد ' + stopPct.toFixed(2) + '% عن الدخول).');
    lines.push('الأهداف: ' + f(setup.tp1) + ' (1R) ثم ' + f(setup.tp2) + ' (2R) ثم ' + f(setup.tp3) + ' (' + setup.rr3 + 'R).');
    lines.push('سياق السوق: الاتجاه العام ' + a.trend.label + '، RSI ' + (setup.rsi !== null ? setup.rsi.toFixed(1) : '-') + '، ATR ' + f(setup.atr) + '.');
    if (setup.status === 'win') {
      lines.push('نتيجة الاختبار على البيانات: الهدف الثاني تحقق أولاً بنتيجة +' + setup.resultR + 'R قبل ضرب الوقف.');
    } else if (setup.status === 'loss') {
      lines.push('نتيجة الاختبار على البيانات: الوقف ضُرب أولاً بنتيجة -1R. ده احتمال وارد في أي استراتيجية.');
    } else {
      lines.push('نتيجة الاختبار على البيانات: الصفقة لسه مفتوحة، والعائد الحالي ' + (setup.resultR >= 0 ? '+' : '') + setup.resultR.toFixed(2) + 'R.');
    }
    lines.push('تنبيه: ده تحليل آلي لأغراض تعليمية، وليس نصيحة استثمارية. جرّب على حساب تجريبي أولاً.');
    return lines.join('\n');
  }

  function buildPrompt(setup, a, meta) {
    var factors = setup.factors.filter(function (x) { return x.hit; }).map(function (x) { return '- ' + x.detail; }).join('\n');
    var missed = setup.factors.filter(function (x) { return !x.hit; }).map(function (x) { return x.detail; }).join('؛ ');
    return [
      'أنت محلل فني محترف. حلّل إشارة تداول مستخرجة من استراتيجية "انعكاسات" واكتب تقريراً مختصراً بالعربية الفصحى المبسطة.',
      'الرمز: ' + (meta.symbol || '-') + ' · الفريم: ' + (meta.interval || '-') + ' · المصدر: ' + (meta.label || '-'),
      'الإشارة: ' + sideLabel(setup.side),
      'درجة الثقة الآلية: ' + setup.score + '/100 (' + setup.grade + ')',
      'الدخول: ' + f(setup.entry) + ' | الوقف: ' + f(setup.stop) + ' | الأهداف: ' + f(setup.tp1) + ' / ' + f(setup.tp2) + ' / ' + f(setup.tp3),
      'الاتجاه العام: ' + a.trend.label + ' | RSI: ' + (setup.rsi !== null ? setup.rsi.toFixed(1) : '-') + ' | ATR: ' + f(setup.atr),
      'المحفزات المتحققة:\n' + factors,
      'عوامل غير متوفرة: ' + (missed || 'لا شيء'),
      'نتيجة الاختبار التاريخي: ' + setup.status + ' (' + setup.resultR.toFixed(2) + 'R)',
      '',
      'اكتب بأسلوب منظم من 5 نقاط قصيرة: 1) قراءة الانعكاس 2) قوة الإشارة ومدى اتفاقها مع الاتجاه العام 3) خطة الدخول وإدارة المخاطر 4) شرط إلغاء الفكرة 5) تحذير مخاطر موجز. لا تزيد عن 180 كلمة، ولا تعِد صياغة الأرقام فقط.'
    ].join('\n');
  }

  function externalNarrative(setup, a, meta, cfg) {
    var prompt = buildPrompt(setup, a, meta);
    var provider = cfg.provider === 'groq' ? 'groq' : 'gemini';
    var key = provider === 'groq' ? cfg.groqKey : cfg.geminiKey;
    var model = cfg.model || (provider === 'groq' ? 'llama-3.3-70b-versatile' : 'gemini-2.5-flash');
    var url, options;

    if (!key) return Promise.reject(new Error(provider === 'groq' ? 'أضف مفتاح Groq من الإعدادات أولاً.' : 'أضف مفتاح Gemini من الإعدادات أولاً.'));

    if (provider === 'groq') {
      // Groq متوافق مع صيغة OpenAI
      url = 'https://api.groq.com/openai/v1/chat/completions';
      options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify({
          model: model,
          temperature: 0.4,
          max_tokens: 700,
          messages: [
            { role: 'system', content: 'أنت محلل فني عربي مختصر وواضح. لا تعطي وعوداً بالربح.' },
            { role: 'user', content: prompt }
          ]
        })
      };
    } else {
      url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
      options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 900 }
        })
      };
    }

    return fetch(url, options).then(function (res) {
      return res.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        if (!res.ok) {
          var msg = data && data.error && data.error.message ? data.error.message : ('HTTP ' + res.status);
          throw new Error(msg);
        }
        if (!data) throw new Error('رد غير صالح من الخدمة.');
        if (provider === 'groq') {
          var out = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
          if (!out) throw new Error('رد فارغ من الخدمة.');
          return out.trim();
        }
        var parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
        if (!parts || !parts.length) throw new Error('رد فارغ من الخدمة.');
        return parts.map(function (p) { return p.text || ''; }).join('').trim();
      });
    });
  }

  global.ReversalAI = {
    localNarrative: localNarrative,
    externalNarrative: externalNarrative
  };
})(window);
