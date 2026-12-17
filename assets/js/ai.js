/* طبقة الذكاء الاصطناعي: قراءة محلية فورية (للإشارة وللسوق المباشر) + تحليل خارجي اختياري بمفاتيح Gemini أو Groq */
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
    lines.push('الأهداف: ' + f(setup.tp1) + ' (1R) ثم ' + f(setup.tp2) + ' (' + setup.rr2 + 'R) ثم ' + f(setup.tp3) + ' (' + setup.rr3 + 'R).');
    lines.push('سياق السوق: الاتجاه العام ' + a.trend.label + '، RSI ' + (setup.rsi !== null ? setup.rsi.toFixed(1) : '-') + '، ATR ' + f(setup.atr) + '.');
    if (setup.status === 'win') {
      lines.push('نتيجة الاختبار على البيانات: الهدف الثاني (' + setup.rr2 + 'R) تحقق أولاً بنتيجة +' + setup.resultR + 'R قبل ضرب الوقف.');
    } else if (setup.status === 'loss') {
      lines.push('نتيجة الاختبار على البيانات: الوقف ضُرب أولاً بنتيجة -1R. ده احتمال وارد في أي استراتيجية.');
    } else if (setup.status === 'be') {
      lines.push('نتيجة الاختبار على البيانات: الصفقة خرجت عند نقطة التعادل 0R بعد نقل الوقف لنقطة الدخول.');
    } else {
      lines.push('نتيجة الاختبار على البيانات: الصفقة لسه مفتوحة، والعائد الحالي ' + (setup.resultR >= 0 ? '+' : '') + setup.resultR.toFixed(2) + 'R.');
    }
    lines.push('تنبيه: ده تحليل آلي لأغراض تعليمية، وليس نصيحة استثمارية. جرّب على حساب تجريبي أولاً.');
    return lines.join('\n');
  }

  // قراءة مباشرة للسوق الحالي (بدون مفتاح) تتحدث مع كل تحديث للتحليل أو السعر
  function liveNarrative(a, tick, meta, newsWarn) {
    var lines = [];
    var price = tick && isFinite(tick.bid) ? tick.bid : a.last.price;
    lines.push('القراءة الآن: ' + (meta.symbol || 'XAUUSD') + ' عند ' + f(price) +
      ' · الاتجاه العام ' + a.trend.label +
      ' · RSI ' + (a.last.rsi !== null ? a.last.rsi.toFixed(1) : '-') +
      ' · ATR ' + f(a.last.atr) + '.');

    var sup = null, res = null;
    (a.zones || []).forEach(function (z) {
      if (z.price <= price && (!sup || z.price > sup.price)) sup = z;
      if (z.price >= price && (!res || z.price < res.price)) res = z;
    });
    var zl = [];
    if (sup) zl.push('أقرب دعم ' + f(sup.price) + ' (' + ((sup.price - price) / price * 100).toFixed(2) + '%)');
    if (res) zl.push('أقرب مقاومة ' + f(res.price) + ' (' + ((res.price - price) / price * 100).toFixed(2) + '%)');
    if (zl.length) lines.push('المناطق: ' + zl.join(' · ') + '.');

    var last = a.setups.length ? a.setups[a.setups.length - 1] : null;
    if (last) {
      lines.push('آخر إشارة: ' + sideLabel(last.side) + ' بثقة ' + last.score + '/100 (' + last.grade + ') عند ' + f(last.entry) +
        ' · وقف ' + f(last.stop) + ' · هدف 1 ' + f(last.tp1) + ' · هدف 2 ' + f(last.tp2) + '.');
    } else {
      lines.push('آخر إشارة: لا توجد إشارة انعكاس قوية على الشموع المقفولة.');
    }

    var rsi = a.last.rsi;
    var read;
    if (a.trend.dir === 'up') {
      read = (rsi !== null && rsi >= 68)
        ? 'الاتجاه صاعد لكن الزخم مرتفع — الأفضل انتظار ارتداد هابط قصير قبل التفكير في الشراء.'
        : 'الاتجاه صاعد — الانعكاسات الشرائية من الدعوم أقوى، والبيع المضاد يحتاج حذراً.';
    } else if (a.trend.dir === 'down') {
      read = (rsi !== null && rsi <= 32)
        ? 'الاتجاه هابط لكن الزخم منخفض — الأفضل انتظار ارتداد صاعد قصير قبل التفكير في البيع.'
        : 'الاتجاه هابط — الانعكاسات البيعية من المقاومات أقوى، والشراء المضاد يحتاج حذراً.';
    } else {
      read = 'السوق عرضي — التداول من حدود النطاق (دعم للشراء / مقاومة للبيع) أفضل من ملاحقة السعر.';
    }
    lines.push('الخلاصة: ' + read);
    var near = [];
    if (sup && Math.abs(sup.price - price) / price * 100 <= 0.35) near.push('السعر قريب من الدعم ' + f(sup.price) + ' — راقب شمعة رفض أو اجتياح سيولة لإشارة شراء.');
    if (res && Math.abs(res.price - price) / price * 100 <= 0.35) near.push('السعر قريب من المقاومة ' + f(res.price) + ' — راقب شمعة رفض أو اجتياح سيولة لإشارة بيع.');
    if (near.length) lines.push('تنبيه لحظي: ' + near.join(' '));
    if (newsWarn) lines.push(newsWarn);
    lines.push('تنبيه: قراءة آلية تعليمية وليست نصيحة استثمارية.');
    return lines.join('\n');
  }

  function buildPrompt(setup, a, meta) {
    var factors = setup.factors.filter(function (x) { return x.hit; }).map(function (x) { return '- ' + x.detail; }).join('\n');
    var missed = setup.factors.filter(function (x) { return !x.hit; }).map(function (x) { return x.detail; }).join('؛ ');
    return [
      'أنت محلل فني محترف. حلّل إشارة تداول مستخرجة من استراتيجية "انعكاسات" على الذهب واكتب تقريراً مختصراً بالعربية الفصحى المبسطة.',
      'الرمز: ' + (meta.symbol || '-') + ' · الفريم: ' + (meta.interval || '-') + ' · المصدر: ' + (meta.label || '-'),
      'الإشارة: ' + sideLabel(setup.side),
      'درجة الثقة الآلية: ' + setup.score + '/100 (' + setup.grade + ')',
      'الدخول: ' + f(setup.entry) + ' | الوقف: ' + f(setup.stop) + ' | الأهداف: ' + f(setup.tp1) + ' / ' + f(setup.tp2) + ' / ' + f(setup.tp3),
      'الاتجاه العام: ' + a.trend.label + ' | RSI: ' + (setup.rsi !== null ? setup.rsi.toFixed(1) : '-') + ' | ATR: ' + f(setup.atr),
      'المحفزات المتحققة:\n' + factors,
      'عوامل غير متوفرة: ' + (missed || 'لا شيء'),
      'نتيجة الاختبار التاريخي: ' + ({ win: 'ربح', loss: 'خسارة', be: 'تعادل', open: 'مفتوحة' }[setup.status] || setup.status) + ' (' + setup.resultR.toFixed(2) + 'R)',
      '',
      'اكتب بأسلوب منظم من 5 نقاط قصيرة: 1) قراءة الانعكاس 2) قوة الإشارة ومدى اتفاقها مع الاتجاه العام 3) خطة الدخول وإدارة المخاطر 4) شرط إلغاء الفكرة 5) تحذير مخاطر موجز. لا تزيد عن 180 كلمة، ولا تعِد صياغة الأرقام فقط.'
    ].join('\n');
  }

  function buildLivePrompt(a, tick, meta, newsWarn) {
    var price = tick && isFinite(tick.bid) ? tick.bid : a.last.price;
    var zones = (a.zones || []).map(function (z) {
      return '- ' + (z.kind === 'support' ? 'دعم' : (z.kind === 'resistance' ? 'مقاومة' : 'محايدة')) + ' عند ' + f(z.price) + ' (' + z.touches + ' لمسات)';
    }).join('\n');
    var recent = a.setups.slice(-3).map(function (s) {
      return '- ' + sideLabel(s.side) + ' ثقة ' + s.score + ' عند ' + f(s.entry) + ' (وقف ' + f(s.stop) + '، هدف1 ' + f(s.tp1) + ')';
    }).join('\n');
    return [
      'أنت محلل فني محترف للذهب XAUUSD. اكتب "قراءة مباشرة" قصيرة للسوق الآن بالعربية الفصحى المبسطة.',
      'الرمز: ' + (meta.symbol || 'XAUUSD') + ' · الفريم: ' + (meta.interval || '-') + ' · المصدر: ' + (meta.label || '-'),
      'السعر الحالي: ' + f(price) + ' | الاتجاه العام: ' + a.trend.label + ' | تغير آخر 24 شمعة: ' + a.trend.changePct.toFixed(2) + '%',
      'RSI: ' + (a.last.rsi !== null ? a.last.rsi.toFixed(1) : '-') + ' | ATR: ' + f(a.last.atr),
      'مناطق الدعم والمقاومة:\n' + (zones || '- لا توجد'),
      'آخر إشارات الانعكاس المستخرجة:\n' + (recent || '- لا توجد'),
      newsWarn ? 'تنبيه أخبار: ' + newsWarn : 'لا يوجد تنبيه أخبار قريب.',
      '',
      'اكتب 4 نقاط قصيرة فقط: 1) قراءة الاتجاه والزخم الآن 2) أقرب مستويين مهمين للسعر 3) سيناريو شراء مشروط بمستوى ووقف واضح 4) سيناريو بيع مشروط بمستوى ووقف واضح. أقل من 160 كلمة، واذكر الأرقام بالأرقام. لا تعطي وعوداً بالربح.'
    ].join('\n');
  }

  function requestLLM(prompt, cfg, maxTokens) {
    var provider = cfg.provider === 'groq' ? 'groq' : 'gemini';
    var key = (provider === 'groq' ? cfg.groqKey : cfg.geminiKey) || '';
    var model = '';
    if (cfg.models && typeof cfg.models === 'object' && cfg.models[provider]) model = cfg.models[provider];
    if (!model && typeof cfg.model === 'string') model = cfg.model; // توافق مع الإعداد القديم
    if (!model) model = provider === 'groq' ? 'llama-3.3-70b-versatile' : 'gemini-2.5-flash';
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    var url, options;

    if (!key) return Promise.reject(new Error('أضف مفتاح ' + label + ' من الإعدادات أولاً.'));

    if (provider === 'groq') {
      // Groq متوافق مع صيغة OpenAI
      url = 'https://api.groq.com/openai/v1/chat/completions';
      options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify({
          model: model,
          temperature: 0.4,
          max_tokens: maxTokens || 700,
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
          generationConfig: { temperature: 0.4, maxOutputTokens: maxTokens || 900 }
        })
      };
    }

    return fetch(url, options).then(function (res) {
      return res.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        if (!res.ok) {
          var msg = data && data.error && data.error.message ? data.error.message : ('HTTP ' + res.status);
          if (res.status === 401 || res.status === 403) msg = 'المفتاح غير صالح أو منتهي (' + msg + ') — راجع مفتاح ' + label + ' في الإعدادات.';
          else if (res.status === 404) msg = 'الموديل "' + model + '" غير متاح على ' + label + ' — غيّر اسم الموديل أو اتركه فاضي للموديل الافتراضي. (' + msg + ')';
          else if (res.status === 429) msg = 'تجاوزت حد الاستخدام المجاني لـ ' + label + ' — استنى شوية وحاول تاني. (' + msg + ')';
          throw new Error(label + ': ' + msg);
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

  function externalNarrative(setup, a, meta, cfg) {
    return requestLLM(buildPrompt(setup, a, meta), cfg, 700);
  }

  function externalLiveNarrative(a, tick, meta, newsWarn, cfg) {
    return requestLLM(buildLivePrompt(a, tick, meta, newsWarn), cfg, 600);
  }

  global.ReversalAI = {
    localNarrative: localNarrative,
    liveNarrative: liveNarrative,
    externalNarrative: externalNarrative,
    externalLiveNarrative: externalLiveNarrative
  };
})(window);
