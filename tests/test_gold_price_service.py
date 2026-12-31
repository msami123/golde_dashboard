import hmac
import os
import unittest
from datetime import date, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import requests

# Never read project credentials or connect to the actual database during tests.
with patch("dotenv.load_dotenv"), patch.dict(os.environ, {"DATABASE_URL": "sqlite:///:memory:"}):
    from services import gold_price_service as prices


class DailyPriceTest(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(TemporaryDirectory())
        self.cache = Path(tmp) / "price.json"
        self.history = Path(tmp) / "history.json"
        self.enterContext(patch.object(prices, "CACHE_FILE", self.cache))
        self.enterContext(patch.object(prices, "HISTORY_CACHE_FILE", self.history))
        self.key = self.enterContext(patch.object(prices, "get_gold_api_key", return_value=" test-key "))
        self.get = self.enterContext(patch.object(prices.requests, "get"))
        self.clock = self.enterContext(patch.object(prices, "datetime", wraps=datetime))
        self.clock.now.return_value = datetime(2027, 1, 2, 2, tzinfo=prices.SAUDI_TZ)
        self.usage = {
            "month_total": 2, "month_success": 2, "month_failed": 0, "all_time": 20,
            "last": {"success": True}, "limit": 100,
        }
        self.quote = {
            "current_gram_price": 500, "current_ounce_price": 15551.7,
            "gram_change": 1.0, "ounce_change": 31.1, "change_pct": 0.2,
            "fetched_at": "2027-01-01T21:00:00.000Z", "currency": "SAR", "metal": "XAU",
            "stale": False, "error": None, "source": "api", "usage": self.usage,
        }
        self.get.return_value.status_code = 200
        self.get.return_value.json.return_value = self.quote

    def test_signed_get_daily_cache_and_forced_recheck(self):
        with patch.object(prices.time, "time", return_value=1800000000.1):
            self.assertEqual(prices.get_gold_price()["current_gram_price"], 500)
            self.assertEqual(prices.get_gold_price()["source"], "cache")
            signature = hmac.new(b"test-key", b"gold-price:v1:1800000000", "sha256").hexdigest()
            self.get.assert_called_once_with(
                prices.GOLD_PRICE_WORKER_URL, timeout=15, allow_redirects=False,
                headers={"X-Gold-Timestamp": "1800000000", "X-Gold-Signature": signature},
            )
            prices.get_cached_gold_price(force_refresh=True)
        self.assertEqual(self.get.call_args_list, [self.get.call_args_list[0]] * 2)
        self.assertEqual(prices.get_api_usage_stats(), self.usage)
        self.assertNotIn("test-key", self.cache.read_text())

    def test_riyadh_midnight_pending_then_recovery(self):
        prices.get_gold_price()
        self.clock.now.return_value = datetime(2027, 1, 3, 0, tzinfo=prices.SAUDI_TZ)
        pending = {**self.usage, "month_total": 3, "last": None}
        self.get.return_value.json.return_value = {
            **self.quote, "stale": True, "error": "refresh_pending", "usage": pending,
        }
        self.assertTrue(prices.get_gold_price()["stale"])
        self.assertEqual(prices.get_api_usage_stats(), pending)
        self.get.return_value.json.return_value = {
            **self.quote, "current_gram_price": 510, "fetched_at": "2027-01-02T21:00:01Z",
        }
        self.assertEqual(prices.get_gold_price()["current_gram_price"], 510)
        self.assertFalse(prices.get_gold_price()["stale"])
        self.assertEqual(self.get.call_count, 3)

    def test_legacy_quote_is_replaced_by_shared_worker_quote(self):
        legacy = {**self.quote, "current_gram_price": 490, "fetched_at": "2027-01-01T22:00:00Z"}
        del legacy["usage"]
        prices._write_cache(legacy)
        self.assertEqual(prices.get_gold_price()["current_gram_price"], 500)
        self.get.assert_called_once()
        self.assertEqual(prices.get_api_usage_stats(), self.usage)

    def test_failure_preserves_price_and_retries(self):
        prices.get_gold_price()
        self.clock.now.return_value = datetime(2027, 1, 3, 1, tzinfo=prices.SAUDI_TZ)
        self.get.side_effect = [requests.Timeout(), Mock(status_code=302), self.get.return_value]
        self.get.return_value.json.return_value = {
            **self.quote, "fetched_at": "2027-01-02T21:30:00Z", "current_gram_price": 550,
        }
        for error in ("network_error", "http_302"):
            result = prices.get_gold_price()
            self.assertEqual(result["error"], error)
            self.assertTrue(result["stale"])
            self.assertEqual(result["current_gram_price"], 500)
        self.assertEqual(prices.get_gold_price()["current_gram_price"], 550)

    def test_no_price_and_no_history_network_fallback(self):
        self.key.return_value = " "
        self.assertEqual(prices.get_gold_price()["error"], "missing_key")
        self.key.return_value = "test-key"
        self.history.write_text('{"20270101": 490}')
        self.assertEqual(prices.get_historical_gram_price(date(2027, 1, 1)), 490)
        self.assertIsNone(prices.get_historical_gram_price(date(2026, 12, 1)))
        self.get.assert_not_called()
        self.get.return_value.json.return_value = {"error": "refresh_pending", "usage": self.usage}
        self.assertEqual(prices.get_gold_price()["current_gram_price"], 0)
        self.get.return_value.json.return_value = self.quote
        self.assertEqual(prices.get_gold_price()["current_gram_price"], 500)
