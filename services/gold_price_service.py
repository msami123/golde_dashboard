import hmac
import json
import math
import time
from datetime import date, datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile

import requests
import streamlit as st

from config import (
    CACHE_FILE,
    GOLD_PRICE_WORKER_URL,
    HISTORY_CACHE_FILE,
    PROJECTION_START,
    get_gold_api_key,
)
from utils.formatting import SAUDI_TZ, round_num

_EMPTY_QUOTE = {
    "current_ounce_price": 0.0,
    "current_gram_price": 0.0,
    "ounce_change": 0.0,
    "gram_change": 0.0,
    "change_pct": 0.0,
    "currency": "SAR",
    "metal": "XAU",
    "fetched_at": None,
}


def _read_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _write_cache(data: dict) -> None:
    # Streamlit sessions share this file. Publish a complete snapshot atomically.
    CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = NamedTemporaryFile("w", dir=CACHE_FILE.parent, encoding="utf-8", delete=False)
    try:
        with tmp:
            json.dump(data, tmp, ensure_ascii=False, allow_nan=False)
        Path(tmp.name).replace(CACHE_FILE)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def get_api_usage_stats(price_data: dict | None = None) -> dict:
    # The Worker counts actual GoldAPI attempts across both apps.
    data = price_data if price_data is not None else _read_json(CACHE_FILE)
    usage = data.get("usage")
    counts = ("month_total", "month_success", "month_failed", "all_time")
    if isinstance(usage, dict) and all(type(usage.get(k)) is int for k in counts):
        last = usage.get("last")
        return {**usage, "last": last if isinstance(last, dict) else None}
    return {"month_total": 0, "month_success": 0, "month_failed": 0, "all_time": 0, "last": None}


def _quote_time(data: dict) -> datetime | None:
    try:
        stamp = datetime.fromisoformat(data["fetched_at"].replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return stamp.astimezone(SAUDI_TZ)
    except (KeyError, AttributeError, TypeError, ValueError, OverflowError):
        return None


def _valid_quote(data: dict) -> bool:
    fields = ("current_gram_price", "current_ounce_price", "gram_change", "ounce_change", "change_pct")
    return (
        data.get("currency") == "SAR" and data.get("metal") == "XAU"
        and all(type(data.get(k)) in (int, float) and math.isfinite(data[k]) for k in fields)
        and data["current_gram_price"] > 0 and data["current_ounce_price"] > 0
        and _quote_time(data) is not None
    )


def _cache_is_fresh(data: dict) -> bool:
    stamp = _quote_time(data)
    return bool(stamp and stamp.date() == datetime.now(SAUDI_TZ).date()
                and not data.get("stale") and not data.get("error"))


def _fetch_worker() -> dict:
    key = get_gold_api_key().strip()
    if not key:
        return {"error": "missing_key"}
    timestamp = str(int(time.time()))
    signature = hmac.digest(key.encode("utf-8"), f"gold-price:v1:{timestamp}".encode("utf-8"), "sha256")
    try:
        response = requests.get(
            GOLD_PRICE_WORKER_URL,
            headers={"X-Gold-Timestamp": timestamp, "X-Gold-Signature": signature.hex()},
            timeout=15,
            allow_redirects=False,
        )
        if response.status_code in (401, 403):
            return {"error": "invalid_key"}
        if response.status_code != 200:
            return {"error": f"http_{response.status_code}"}
        payload = response.json()
        if isinstance(payload, dict):
            return payload
    except ValueError:
        pass
    except requests.RequestException:
        return {"error": "network_error"}
    return {"error": "invalid_response"}


def get_gold_price(force_refresh: bool = False) -> dict:
    cache = _read_json(CACHE_FILE)
    cached = _valid_quote(cache)
    # Pre-migration quotes can be fallbacks. Only Worker quotes include usage.
    if not force_refresh and cached and "usage" in cache and _cache_is_fresh(cache):
        return {**cache, "source": "cache"}

    payload = _fetch_worker()
    valid = _valid_quote(payload)
    stale = not valid or not _cache_is_fresh(payload)
    quote = payload if valid else _EMPTY_QUOTE
    if stale and cached and (not valid or _quote_time(cache) > _quote_time(payload)):
        quote = cache
    source = "cache" if stale else payload.get("source", "api")
    result = {
        **{field: quote[field] for field in _EMPTY_QUOTE},
        "source": "none" if quote is _EMPTY_QUOTE else source,
        "stale": stale,
        "error": (payload.get("error") or "invalid_response") if stale else None,
        "usage": get_api_usage_stats(payload if "usage" in payload else cache),
    }
    # Pending and failed refreshes are always rechecked on the next Streamlit run.
    if not stale or "usage" in payload:
        try:
            _write_cache(result)
        except OSError:
            pass  # A read-only filesystem should not prevent showing a valid quote.
    return result


def get_cached_gold_price(force_refresh: bool = False) -> dict:
    return get_gold_price(force_refresh=force_refresh)


def _month_starts(start: date, end: date) -> list[date]:
    months: list[date] = []
    year, month = start.year, start.month
    while date(year, month, 1) <= end:
        months.append(date(year, month, 1))
        month += 1
        if month > 12:
            month = 1
            year += 1
    return months


def get_historical_gram_price(target_date: date) -> float | None:
    # Historical projections can use existing local records only.
    value = _read_json(HISTORY_CACHE_FILE).get(target_date.strftime("%Y%m%d"))
    try:
        return round_num(float(value)) if value is not None else None
    except (TypeError, ValueError):
        return None


@st.cache_data(ttl=3600, show_spinner=False)
def get_monthly_gram_prices(
    start: date,
    end: date,
    current_price: float,
) -> dict[str, float | None]:
    today = datetime.now(SAUDI_TZ).date()
    current_month_start = date(today.year, today.month, 1)
    prices: dict[str, float | None] = {}

    for month_start in _month_starts(start, end):
        key = month_start.isoformat()
        if month_start == current_month_start and current_price > 0:
            prices[key] = round_num(current_price)
        else:
            prices[key] = get_historical_gram_price(month_start)

    return prices


def get_projection_monthly_prices(current_price: float) -> dict[str, float | None]:
    end = datetime.now(SAUDI_TZ).date().replace(day=1)
    return get_monthly_gram_prices(PROJECTION_START, end, current_price)
