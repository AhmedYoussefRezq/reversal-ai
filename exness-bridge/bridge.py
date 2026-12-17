"""جسر Exness المحلي — يشغل خدمة صغيرة على جهازك تجيب بيانات الذهب من منصة Exness MT5.

الاستخدام:
    python -m pip install MetaTrader5
    python bridge.py

الخدمة تعمل على http://127.0.0.1:8766 فقط (جهازك) وتوفر:
    /api/status   حالة الاتصال والحساب ورموز الذهب المتاحة
    /api/rates    شموع الذهب لتحليلها على الموقع
    /api/tick     السعر المباشر (بيع / شراء / سبريد)
    /api/news     التقويم الاقتصادي الأمريكي المؤثر على الذهب
"""
import json
import os
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

try:
    import MetaTrader5 as mt5
except ImportError:
    print("حزمة MetaTrader5 غير مثبتة. شغّل: python -m pip install MetaTrader5")
    sys.exit(1)

HOST = "127.0.0.1"
PORT = int(os.environ.get("BRIDGE_PORT", "8766"))
DEFAULT_TIMEOUT = 8

TERMINAL_CANDIDATES = [
    os.environ.get("MT5_PATH"),
    r"C:\Program Files\MetaTrader 5 EXNESS\terminal64.exe",
    r"C:\Program Files\MetaTrader 5\terminal64.exe",
]

TIMEFRAMES = {
    "1m": mt5.TIMEFRAME_M1,
    "5m": mt5.TIMEFRAME_M5,
    "15m": mt5.TIMEFRAME_M15,
    "30m": mt5.TIMEFRAME_M30,
    "1h": mt5.TIMEFRAME_H1,
    "4h": mt5.TIMEFRAME_H4,
    "1d": mt5.TIMEFRAME_D1,
}

lock = threading.RLock()
state = {"connected": False, "symbols": []}
news_cache = {"time": 0, "items": []}


def log(msg):
    print("[bridge] " + msg, flush=True)


def is_gold(symbol):
    return bool(symbol) and symbol.upper().startswith("XAU")


def connect():
    """الاتصال بمنصة Exness. لو المنصة مقفولة، البايثون يفتحها."""
    with lock:
        candidates = [None] + [p for p in TERMINAL_CANDIDATES if p and os.path.exists(p)]
        for path in candidates:
            try:
                ok = mt5.initialize(path=path) if path else mt5.initialize()
            except Exception as exc:  # noqa: BLE001
                log("فشل initialize: %s" % exc)
                continue
            if not ok:
                continue
            for _ in range(20):
                acc = mt5.account_info()
                term = mt5.terminal_info()
                if acc is not None and term is not None and term.connected:
                    syms = sorted({s.name for s in (mt5.symbols_get("*XAU*") or [])})
                    state["connected"] = True
                    state["symbols"] = syms
                    log("متصل بـ %s · حساب %s (%s) · رموز الذهب: %s" % (
                        term.company, acc.login, acc.server, ", ".join(syms) or "لا يوجد"))
                    return True
                time.sleep(0.5)
            mt5.shutdown()
        state["connected"] = False
        return False


def ensure():
    if state["connected"]:
        with lock:
            term = mt5.terminal_info()
            acc = mt5.account_info()
            if term is not None and term.connected and acc is not None:
                return True
        state["connected"] = False
    return connect()


def pick_symbol(requested):
    sym = (requested or os.environ.get("MT5_SYMBOL", "XAUUSDm")).strip()
    if not is_gold(sym):
        raise ValueError("الجسر يدعم الذهب فقط (رموز XAU).")
    with lock:
        info = mt5.symbol_info(sym)
        if info is None:
            syms = state.get("symbols") or []
            if not syms:
                syms = sorted({s.name for s in (mt5.symbols_get("*XAU*") or [])})
                state["symbols"] = syms
            if sym not in syms:
                raise ValueError("الرمز %s غير موجود على Exness. المتاح: %s" % (sym, ", ".join(syms)))
            info = mt5.symbol_info(sym)
        if info is None:
            raise ValueError("تعذر قراءة بيانات الرمز %s" % sym)
        if not info.visible:
            mt5.symbol_select(sym, True)
        return sym


def api_status():
    if not ensure():
        return {"ok": False, "error": "تعذر الاتصال بمنصة Exness. افتح برنامج MetaTrader 5 EXNESS وسجّل الدخول ثم أعد المحاولة."}
    with lock:
        term = mt5.terminal_info()
        acc = mt5.account_info()
        syms = state.get("symbols") or []
        if not syms:
            syms = sorted({s.name for s in (mt5.symbols_get("*XAU*") or [])})
            state["symbols"] = syms
        return {
            "ok": True,
            "connected": bool(term and term.connected),
            "company": getattr(term, "company", "") if term else "",
            "terminal": getattr(term, "name", "") if term else "",
            "account": {
                "login": acc.login if acc else None,
                "server": acc.server if acc else None,
                "currency": acc.currency if acc else None,
                "balance": acc.balance if acc else None,
                "equity": acc.equity if acc else None,
                "leverage": acc.leverage if acc else None,
                "name": acc.name if acc else None,
                "trade_mode": acc.trade_mode if acc else None,
            },
            "symbols": syms,
            "default_symbol": os.environ.get("MT5_SYMBOL", "XAUUSDm"),
            "server_time": int(time.time() * 1000),
        }


def api_rates(query):
    if not ensure():
        return {"ok": False, "error": "تعذر الاتصال بمنصة Exness. افتح برنامج MetaTrader 5 EXNESS وسجّل الدخول."}
    tf_key = (query.get("timeframe") or ["15m"])[0]
    if tf_key not in TIMEFRAMES:
        raise ValueError("الفريم غير مدعوم. المتاح: " + ", ".join(TIMEFRAMES.keys()))
    try:
        count = int((query.get("count") or ["500"])[0])
    except ValueError:
        count = 500
    count = max(100, min(2000, count))
    with lock:
        sym = pick_symbol((query.get("symbol") or [None])[0])
        info = mt5.symbol_info(sym)
        # نبدأ من الشمعة المقفولة (1) حتى لا تظهر إشارات على شمعة لم تكتمل
        rates = mt5.copy_rates_from_pos(sym, TIMEFRAMES[tf_key], 1, count)
        if rates is None or len(rates) == 0:
            raise ValueError("لا توجد شموع للرمز %s على فريم %s (%s)" % (sym, tf_key, mt5.last_error()))
        candles = [
            {
                "time": int(r["time"]) * 1000,
                "open": float(r["open"]),
                "high": float(r["high"]),
                "low": float(r["low"]),
                "close": float(r["close"]),
                "volume": float(r["tick_volume"]),
            }
            for r in rates
        ]
        tick = mt5.symbol_info_tick(sym)
        return {
            "ok": True,
            "symbol": sym,
            "timeframe": tf_key,
            "source": "Exness",
            "candles": candles,
            "spec": {
                "digits": int(getattr(info, "digits", 2)),
                "point": float(getattr(info, "point", 0.01)),
                "spread_points": int(getattr(info, "spread", 0)),
            },
            "tick": {
                "bid": float(tick.bid) if tick else None,
                "ask": float(tick.ask) if tick else None,
                "time": int(tick.time_msc) if tick and getattr(tick, "time_msc", 0) else (int(tick.time) * 1000 if tick else None),
            },
            "server_time": int(time.time() * 1000),
        }


def api_tick(query):
    if not ensure():
        return {"ok": False, "error": "تعذر الاتصال بمنصة Exness."}
    with lock:
        sym = pick_symbol((query.get("symbol") or [None])[0])
        tick = mt5.symbol_info_tick(sym)
        info = mt5.symbol_info(sym)
        if tick is None or not tick.bid:
            raise ValueError("لا يوجد سعر مباشر للرمز %s الآن." % sym)
        bid = float(tick.bid)
        ask = float(tick.ask)
        return {
            "ok": True,
            "symbol": sym,
            "bid": bid,
            "ask": ask,
            "spread": round(ask - bid, 6),
            "point": float(getattr(info, "point", 0.01)),
            "digits": int(getattr(info, "digits", 2)),
            "time": int(tick.time_msc) if getattr(tick, "time_msc", 0) else int(tick.time) * 1000,
            "server_time": int(time.time() * 1000),
        }


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (reversal-ai bridge)"})
    with urllib.request.urlopen(req, timeout=DEFAULT_TIMEOUT) as res:
        return json.loads(res.read().decode("utf-8", errors="replace"))


def api_news(query):
    """التقويم الاقتصادي الأمريكي (المؤثر على الذهب) من مزود مجاني عام."""
    now = time.time()
    if now - news_cache["time"] < 600 and news_cache["items"]:
        items = news_cache["items"]
    else:
        items = []
        errors = []
        for feed in (
            "https://nfs.faireconomy.media/ff_calendar_thisweek.json",
            "https://nfs.faireconomy.media/ff_calendar_nextweek.json",
        ):
            try:
                data = fetch_json(feed)
            except Exception as exc:  # noqa: BLE001
                errors.append(str(exc))
                continue
            if not isinstance(data, list):
                continue
            for ev in data:
                try:
                    if (ev.get("country") or "").upper() != "USD":
                        continue
                    impact = (ev.get("impact") or "").capitalize()
                    if impact not in ("High", "Medium"):
                        continue
                    dt = ev.get("date")
                    # التاريخ بصيغة ISO مع منطقة زمنية
                    from datetime import datetime
                    ts = int(datetime.fromisoformat(dt).timestamp() * 1000)
                except Exception:  # noqa: BLE001
                    continue
                items.append({
                    "title": ev.get("title") or "",
                    "country": "USD",
                    "impact": impact,
                    "date": ts,
                    "forecast": ev.get("forecast") or "",
                    "previous": ev.get("previous") or "",
                })
        if items:
            # إزالة التكرار
            seen = set()
            uniq = []
            for it in sorted(items, key=lambda x: x["date"]):
                key = (it["title"], it["date"])
                if key in seen:
                    continue
                seen.add(key)
                uniq.append(it)
            items = uniq
            news_cache["time"] = now
            news_cache["items"] = items
        elif news_cache["items"]:
            items = news_cache["items"]
        elif errors:
            return {"ok": False, "error": "تعذر تحميل التقويم الاقتصادي: " + errors[0]}

    try:
        hours = float((query.get("hours") or ["48"])[0])
    except ValueError:
        hours = 48.0
    now_ms = int(now * 1000)
    lo = now_ms - 6 * 3600 * 1000
    hi = now_ms + max(1.0, min(168.0, hours)) * 3600 * 1000
    filtered = [it for it in items if lo <= it["date"] <= hi]
    return {"ok": True, "source": "Forex Factory calendar (USD)", "server_time": now_ms, "items": filtered}


class Handler(BaseHTTPRequestHandler):
    server_version = "ExnessGoldBridge/1.0"

    def _send(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):  # noqa: N802
        self._send(204, {})

    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)
        try:
            if path in ("/", "/api"):
                self._send(200, {
                    "ok": True,
                    "service": "Exness Gold Bridge",
                    "endpoints": ["/api/status", "/api/rates", "/api/tick", "/api/news"],
                })
                return
            if path == "/api/status":
                self._send(200, api_status())
                return
            if path == "/api/rates":
                self._send(200, api_rates(query))
                return
            if path == "/api/tick":
                self._send(200, api_tick(query))
                return
            if path == "/api/news":
                self._send(200, api_news(query))
                return
            self._send(404, {"ok": False, "error": "المسار غير موجود: " + path})
        except ValueError as exc:
            self._send(400, {"ok": False, "error": str(exc)})
        except Exception as exc:  # noqa: BLE001
            log("خطأ في %s: %s" % (path, exc))
            self._send(500, {"ok": False, "error": "خطأ داخلي في الجسر: " + str(exc)})

    def log_message(self, fmt, *args):  # noqa: A003
        log("%s - %s" % (self.address_string(), fmt % args))


def main():
    log("تشغيل جسر Exness على http://%s:%d" % (HOST, PORT))
    log("الاتصال بمنصة Exness...")
    if not connect():
        log("تحذير: لم يتم الاتصال بالمنصة الآن. هيعيد المحاولة مع أول طلب من الموقع.")
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    log("جاهز. سيب الشاشة دي مفتوحة وافتح الموقع.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("إيقاف الجسر...")
    finally:
        try:
            mt5.shutdown()
        except Exception:  # noqa: BLE001
            pass


if __name__ == "__main__":
    main()
