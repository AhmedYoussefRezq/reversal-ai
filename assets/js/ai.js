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

  // ملخص قراءة الشارت من بيانات التحليل نفسها (شموع + متوسطات + نطاقات) عشان الذكاء يدمجه مع التحليل والأخبار
  function chartSummary(a, tick) {
    var arr = a.candles || [];
    var n = arr.length;
    if (!n) return '- لا توجد شموع للرسم.';
    var price = tick && isFinite(tick.bid) ? tick.bid : a.last.price;
    var last = arr[n - 1];
    function rng(k) {
      var s = arr.slice(Math.max(0, n - k));
      var hi = -Infinity, lo = Infinity;
      s.forEach(function (c) { if (c.high > hi) hi = c.high; if (c.low < lo) lo = c.low; });
      return { hi: hi, lo: lo };
    }
    var r20 = rng(20), r60 = rng(60);
    var e20 = a.ema20 && a.ema20[n - 1], e50 = a.ema50 && a.ema50[n - 1];
    var lines = [];
    lines.push('- آخر شمعة مقفولة: افتتاح ' + f(last.open) + ' · أعلى ' + f(last.high) + ' · أدنى ' + f(last.low) + ' · إغلاق ' + f(last.close) + ' (' + (last.close >= last.open ? 'صاعدة' : 'هابطة') + ') · مداها ' + f(last.high - last.low) + ' مقابل ATR ' + f(a.last.atr) + '.');
    var upC = 0;
    for (var i = Math.max(1, n - 6); i < n; i++) if (arr[i].close >= arr[i].open) upC++;
    var total6 = Math.min(6, n - 1);
    lines.push('- آخر ' + total6 + ' شموع: ' + upC + ' صاعدة و' + (total6 - upC) + ' هابطة.');
    if (e20 !== null && e20 !== undefined && isFinite(e20)) {
      var posEma = 'السعر ' + (price > e20 ? 'فوق' : 'تحت') + ' EMA20 (' + f(e20) + ')';
      if (e50 !== null && e50 !== undefined && isFinite(e50)) posEma += ' و' + (price > e50 ? 'فوق' : 'تحت') + ' EMA50 (' + f(e50) + ')';
      lines.push('- ' + posEma + '.');
    }
    lines.push('- أعلى/أدنى آخر 20 شمعة: ' + f(r20.hi) + ' / ' + f(r20.lo) + ' · أعلى/أدنى آخر 60 شمعة: ' + f(r60.hi) + ' / ' + f(r60.lo) + '.');
    if (r60.hi > r60.lo) {
      var pct = Math.round((price - r60.lo) / (r60.hi - r60.lo) * 100);
      lines.push('- موقع السعر داخل نطاق آخر 60 شمعة: ' + pct + '% (0% = أدنى النطاق، 100% = أعلاه).');
    }
    var openNow = (a.setups || []).filter(function (s) { return s.status === 'open'; });
    if (openNow.length) {
      var s = openNow[openNow.length - 1];
      lines.push('- صفقة مفتوحة ظاهرة على الشارت: ' + sideLabel(s.side) + ' ثقة ' + s.score + ' · دخول ' + f(s.entry) + ' · وقف ' + f(s.stop) + ' · هدف ' + f(s.tp2) + '.');
    } else {
      lines.push('- لا توجد صفقة مفتوحة ظاهرة على الشارت حالياً.');
    }
    return lines.join('\n');
  }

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
    lines.push('الهدف: ' + f(setup.tp2) + ' (' + setup.rr2 + 'R) — هدف واحد فقط والعائد 1:' + setup.rr2 + '.');
    lines.push('سياق السوق: الاتجاه العام ' + a.trend.label + ' · الفريم الأعلى ' + (a.trend.htfLabel || '-') + '، RSI ' + (setup.rsi !== null ? setup.rsi.toFixed(1) : '-') + '، ATR ' + f(setup.atr) + '.');
    if (setup.status === 'win') {
      lines.push('نتيجة الاختبار على البيانات: الهدف (' + setup.rr2 + 'R) تحقق أولاً بنتيجة +' + setup.resultR + 'R قبل ضرب الوقف.');
    } else if (setup.status === 'partial') {
      lines.push('نتيجة الاختبار على البيانات: تم جنى نصف الربح عند 1R ونقل الوقف للدخول، والنتيجة +' + setup.resultR + 'R.');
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
      ' · الفريم الأعلى ' + (a.trend.htfLabel || '-') +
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
        ' · وقف ' + f(last.stop) + ' · الهدف (' + last.rr2 + 'R) ' + f(last.tp2) + '.');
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
      'الدخول: ' + f(setup.entry) + ' | الوقف: ' + f(setup.stop) + ' | الهدف (' + setup.rr2 + 'R): ' + f(setup.tp2) + ' | العائد 1:' + setup.rr2,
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
      return '- ' + sideLabel(s.side) + ' ثقة ' + s.score + ' عند ' + f(s.entry) + ' (وقف ' + f(s.stop) + '، هدف ' + s.rr2 + 'R عند ' + f(s.tp2) + ')';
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

  // ===== اختيار الموديل تلقائياً =====
  // لو المستخدم كتب اسم موديل نستخدمه. لو الخانة فاضية، نجيب قائمة الموديلات المتاحة من المزوّد ونختار أفضل واحد.
  var AUTO_MODELS = {
    gemini: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest', 'gemini-1.5-flash'],
    groq: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'moonshotai/kimi-k2-instruct', 'llama-3.1-8b-instant']
  };
  var FALLBACK_MODEL = { gemini: 'gemini-2.5-flash', groq: 'llama-3.3-70b-versatile' };
  var modelListCache = {};

  function discoverModels(provider, key) {
    var cacheKey = provider + '|' + key;
    if (modelListCache[cacheKey]) return modelListCache[cacheKey];
    var p;
    if (provider === 'groq') {
      p = fetch('https://api.groq.com/openai/v1/models', {
        headers: { 'Authorization': 'Bearer ' + key }
      }).then(function (r) {
        if (!r.ok) throw new Error('list');
        return r.json();
      }).then(function (d) {
        return (d && Array.isArray(d.data) ? d.data : []).map(function (m) { return m && m.id; })
          .filter(function (id) { return id && !/whisper|tts|guard|embed/i.test(id); });
      });
    } else {
      p = fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + encodeURIComponent(key)).then(function (r) {
        if (!r.ok) throw new Error('list');
        return r.json();
      }).then(function (d) {
        return (d && Array.isArray(d.models) ? d.models : []).filter(function (m) {
          var methods = (m && m.supportedGenerationMethods) || [];
          if (methods.indexOf('generateContent') < 0) return false;
          return !/embedding|aqa|imagen|veo|tts|learnlm|thinking/i.test(m.name || '');
        }).map(function (m) { return String(m.name || '').replace(/^models\//, ''); });
      });
    }
    p = p.catch(function () { return []; });
    modelListCache[cacheKey] = p;
    return p;
  }

  function pickAutoModel(provider, available, tried) {
    var pref = AUTO_MODELS[provider] || [];
    var untried = available.filter(function (id) { return tried.indexOf(id) < 0; });
    var i;
    for (i = 0; i < pref.length; i++) {
      if (untried.indexOf(pref[i]) >= 0) return pref[i];
    }
    if (untried.length) {
      var generic = provider === 'gemini'
        ? (untried.filter(function (id) { return /^gemini/.test(id) && /flash/.test(id); })[0] || untried[0])
        : (untried.filter(function (id) { return /llama|gpt|qwen|kimi|deepseek|glm|mistral/i.test(id); })[0] || untried[0]);
      return generic;
    }
    // القائمة رجعت فاضية (فشل جلب الموديلات): نجرّب الافتراضي لو لسه متجربش
    if (!available.length) {
      var fb = FALLBACK_MODEL[provider] || pref[0];
      if (fb && tried.indexOf(fb) < 0) return fb;
    }
    return null;
  }

  function configuredModel(provider, cfg) {
    if (cfg && cfg.models && typeof cfg.models === 'object' && cfg.models[provider]) return String(cfg.models[provider]).trim();
    if (cfg && typeof cfg.model === 'string') return cfg.model.trim(); // توافق مع الإعداد القديم
    return '';
  }

  function resolveModel(provider, key, cfg, tried) {
    var manual = configuredModel(provider, cfg);
    if (manual && tried.indexOf(manual) < 0) return Promise.resolve(manual);
    return discoverModels(provider, key).then(function (list) {
      return pickAutoModel(provider, list, tried);
    });
  }

  function parseLLMResponse(res, provider, label, model) {
    return res.text().then(function (txt) {
      var data;
      try { data = JSON.parse(txt); } catch (e) { data = null; }
      if (!res.ok) {
        var msg = data && data.error && data.error.message ? data.error.message : ('HTTP ' + res.status);
        if (res.status === 401 || res.status === 403) msg = 'المفتاح غير صالح أو منتهي (' + msg + ') — راجع مفتاح ' + label + ' في الإعدادات.';
        else if (res.status === 404) msg = 'الموديل "' + model + '" غير متاح على ' + label + '. (' + msg + ')';
        else if (res.status === 429) msg = 'تجاوزت حد الاستخدام المجاني لـ ' + label + ' — استنى شوية وحاول تاني. (' + msg + ')';
        var err = new Error(label + ': ' + msg);
        err.modelNotFound = res.status === 404;
        throw err;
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
  }

  function sendLLM(provider, key, model, prompt, maxTokens) {
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    var url, options;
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
    return fetch(url, options).then(function (res) { return parseLLMResponse(res, provider, label, model); });
  }

  // محادثة: messages = [{role:'system'|'user'|'assistant', content}] — نفس الموديل المختار تلقائياً
  function sendChatLLM(provider, key, model, messages, maxTokens) {
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    var url, options;
    if (provider === 'groq') {
      url = 'https://api.groq.com/openai/v1/chat/completions';
      options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify({
          model: model,
          temperature: 0.4,
          max_tokens: maxTokens || 650,
          messages: messages
        })
      };
    } else {
      // Gemini: التعليمات السياقية تتدمج في أول رسالة للمستخدم
      var sys = '';
      var turns = [];
      messages.forEach(function (m) {
        if (m.role === 'system') { sys += (sys ? '\n\n' : '') + m.content; return; }
        turns.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] });
      });
      if (sys) {
        for (var t = 0; t < turns.length; t++) {
          if (turns[t].role === 'user') {
            turns[t].parts[0].text = sys + '\n\n---\n\n' + turns[t].parts[0].text;
            break;
          }
        }
      }
      url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
      options = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: turns,
          generationConfig: { temperature: 0.4, maxOutputTokens: maxTokens || 650 }
        })
      };
    }
    return fetch(url, options).then(function (res) { return parseLLMResponse(res, provider, label, model); });
  }

  // يحل الموديل (يدوي أو تلقائي) ويجرّب بديل لو الموديل مش متاح
  function withModelFallback(provider, key, cfg, sendFn) {
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    var tried = [];
    function attempt() {
      return resolveModel(provider, key, cfg, tried).then(function (model) {
        if (!model || tried.indexOf(model) >= 0) {
          throw new Error(label + ': مفيش موديل متاح اشتغل. جرّب تحدد اسم الموديل في الإعدادات.');
        }
        tried.push(model);
        return sendFn(model).catch(function (err) {
          if (err && err.modelNotFound && tried.length < 3) return attempt();
          throw err;
        });
      });
    }
    return attempt();
  }

  function requestLLM(prompt, cfg, maxTokens) {
    var provider = cfg.provider === 'groq' ? 'groq' : 'gemini';
    var key = (provider === 'groq' ? cfg.groqKey : cfg.geminiKey) || '';
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    if (!key) return Promise.reject(new Error('أضف مفتاح ' + label + ' من الإعدادات أولاً.'));
    return withModelFallback(provider, key, cfg, function (model) {
      return sendLLM(provider, key, model, prompt, maxTokens);
    });
  }

  // بناء سياق المحادثة من حالة السوق الحالية
  function chatContext(a, tick, meta, newsWarn, extra) {
    var price = tick && isFinite(tick.bid) ? tick.bid : a.last.price;
    var zones = (a.zones || []).slice(0, 5).map(function (z) {
      return '- ' + (z.kind === 'support' ? 'دعم' : (z.kind === 'resistance' ? 'مقاومة' : 'محايدة')) + ' عند ' + f(z.price) + ' (' + z.touches + ' لمسات)';
    }).join('\n') || '- لا توجد مناطق واضحة';
    var setups = (a.setups || []).slice(-4).map(function (s) {
      return '- ' + sideLabel(s.side) + ' ثقة ' + s.score + ' عند ' + f(s.entry) + ' · وقف ' + f(s.stop) + ' · هدف ' + f(s.rr2) + 'R عند ' + f(s.tp2) + ' · الحالة ' + ({ win: 'رابحة', loss: 'خاسرة', open: 'مفتوحة', be: 'تعادل' }[s.status] || s.status);
    }).join('\n') || '- لا توجد إشارات';
    var st = a.stats || {};
    return [
      'أنت مساعد تداول عربي مختصر وواضح داخل موقع تحليل انعكاسات الذهب XAUUSD.',
      'جاوب بالعربية الفصحى المبسطة في نقاط قصيرة (أقل من 170 كلمة). اذكر الأرقام. لا تعطي وعوداً بالربح، ووضح أن التحليل تعليمي وليس نصيحة استثمارية.',
      'مهمتك تدمج 3 مصادر قبل الرد: (1) التحليل الآلي والإشارات والمناطق والإحصائيات، (2) قراءة الشارت والشموع والمتوسطات والنطاقات، (3) الأخبار والتقويم الاقتصادي والعناوين. استخدم الثلاثة معاً في كل رد: وضّح هل التحليل الفني متفق مع الشارت، وهل الأخبار تدعم الفكرة أم تتعارض معها (خبر قوي قريب = حذر أو انتظار)، ثم أعطِ خلاصة عملية واحدة. لو المصادر متعارضة قل ذلك صراحةً بدل اختلاق اتفاق.',
      'قواعد الاستراتيجية الحالية: انعكاس بعد اجتياح سيولة أو شمعة رفض أو ابتلاع مع RSI وبولينجر. الإشارات عكس الاتجاه العام مستبعدة (trendMode=skipAgainst)، وفلتر الفريم الأعلى غير مفروض، والدرجة 50 فأكثر، وتُرفض الإشارات لو ATR أقل من 0.05% من السعر. الوقف خلف ذيل الاجتياح + 0.4 ATR (بحد أدنى 0.3 وأقصى 1.5 ATR). هدف واحد 2R فقط (عائد 1:2). على الفريمات 5m–1h فلتر جلسة نيويورك 12:00–20:00 UTC. الصفقات المفتوحة تُغلق تلقائياً بعد 20 شمعة (5m/15m) أو 30 شمعة (30m/1h) أو 15 شمعة (4h/1d).',
      '',
      '=== بيانات السوق الآن ===',
      'الرمز: ' + (meta.symbol || 'XAUUSD') + ' · الفريم: ' + (meta.interval || '-') + ' · المصدر: ' + (meta.label || '-'),
      'السعر الحالي: ' + f(price) + ' · الاتجاه العام: ' + a.trend.label + ' · الفريم الأعلى: ' + (a.trend.htfLabel || '-') + ' · تغير آخر 24 شمعة: ' + a.trend.changePct.toFixed(2) + '%',
      'RSI: ' + (a.last.rsi !== null ? a.last.rsi.toFixed(1) : '-') + ' · ATR: ' + f(a.last.atr),
      'إحصائيات الاختبار: ' + (st.total || 0) + ' صفقة · نسبة نجاح ' + (st.closed ? (st.winRate || 0).toFixed(1) + '%' : '-') + ' · إجمالي ' + (isFinite(st.totalR) ? st.totalR.toFixed(1) + 'R' : '-'),
      '',
      '=== التحليل الآلي (مناطق وإشارات) ===',
      'مناطق الدعم والمقاومة:\n' + zones,
      'آخر الإشارات المستخرجة:\n' + setups,
      '',
      '=== قراءة الشارت (شموع ومتوسطات ونطاقات) ===',
      chartSummary(a, tick),
      '',
      '=== الأخبار والتقويم ===',
      newsWarn ? 'تنبيه أخبار: ' + newsWarn : 'لا يوجد تنبيه أخبار قريب في الوقت الحالي.',
      extra ? ('تفاصيل إضافية (أخبار وعناوين واتجاه فريمات ومراكز):\n' + extra) : ''
    ].filter(function (l) { return l !== ''; }).join('\n');
  }

  // history: [{role:'user'|'assistant', content}] — ترجع نص رد المساعد
  function chat(history, a, tick, meta, newsWarn, cfg, extra) {
    var provider = cfg.provider === 'groq' ? 'groq' : 'gemini';
    var key = (provider === 'groq' ? cfg.groqKey : cfg.geminiKey) || '';
    var label = provider === 'groq' ? 'Groq' : 'Gemini';
    if (!key) return Promise.reject(new Error('أضف مفتاح ' + label + ' من الإعدادات أولاً.'));
    var sys = chatContext(a, tick, meta, newsWarn, extra);
    var msgs = [{ role: 'system', content: sys }].concat((history || []).map(function (m) {
      return { role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') };
    }).filter(function (m) { return m.content.trim(); }));
    return withModelFallback(provider, key, cfg, function (model) {
      return sendChatLLM(provider, key, model, msgs, 650);
    });
  }

  function externalNarrative(setup, a, meta, cfg) {
    return requestLLM(buildPrompt(setup, a, meta), cfg, 700);
  }

  function externalLiveNarrative(a, tick, meta, newsWarn, cfg) {
    return requestLLM(buildLivePrompt(a, tick, meta, newsWarn), cfg, 600);
  }

  global.ReversalAI = {
    chartSummary: chartSummary,
    localNarrative: localNarrative,
    liveNarrative: liveNarrative,
    externalNarrative: externalNarrative,
    externalLiveNarrative: externalLiveNarrative,
    requestLLM: requestLLM,
    chat: chat
  };
})(window);
