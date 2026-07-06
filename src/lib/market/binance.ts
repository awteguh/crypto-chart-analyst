// src/lib/market/binance.ts
//
// Klien endpoint PUBLIK Binance (tanpa API key) untuk data pasar live.
// Prioritas USDⓈ-M Futures (fapi) — memberi mark price + funding rate yang
// relevan untuk trader futures — dengan fallback ke Spot untuk symbol
// yang tidak tersedia di futures.

import type { Candle, MarketSnapshot } from '@/types/market'
import { toBinanceInterval } from '@/types/market'
import { computeIndicators, recentSwing } from './indicators'

const FAPI_BASE = process.env.BINANCE_FAPI_BASE ?? 'https://fapi.binance.com'
const SPOT_BASE = process.env.BINANCE_SPOT_BASE ?? 'https://api.binance.com'

const FETCH_TIMEOUT_MS = 10_000
const KLINE_LIMIT = 400 // cukup untuk warm-up EMA 200

// Quote asset yang dikenal — jika symbol tidak diakhiri salah satunya, tambah USDT
const KNOWN_QUOTES = ['USDT', 'USDC', 'FDUSD', 'TUSD', 'BUSD', 'USD', 'BTC', 'ETH', 'BNB']

/**
 * Normalisasi input symbol user:
 *   "btc"        → "BTCUSDT"
 *   "BTC/USDT"   → "BTCUSDT"
 *   "BTCUSDT.P"  → "BTCUSDT"   (format TradingView perpetual)
 *   "SOLUSDTPERP"→ "SOLUSDT"
 */
export function normalizeSymbol(input: string): string {
  let s = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  // Quote hanya dianggap ada jika masih tersisa base asset di depannya —
  // "BTC" sendirian adalah base (→ BTCUSDT), bukan quote.
  const hasQuote = (v: string) => KNOWN_QUOTES.some((q) => v.endsWith(q) && v.length > q.length)
  if (s.endsWith('PERP')) s = s.slice(0, -4)
  // "BTCUSDTP" hasil strip "BTCUSDT.P" → buang P tunggal setelah quote
  if (s.endsWith('P') && hasQuote(s.slice(0, -1))) {
    s = s.slice(0, -1)
  }
  if (!hasQuote(s)) s += 'USDT'
  return s
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`)
    }
    return await res.json()
  } finally {
    clearTimeout(timeout)
  }
}

// Format kline Binance: array posisi [openTime, open, high, low, close, volume, ...]
function parseKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) throw new Error('Respons klines bukan array')
  return raw.map((k) => {
    const row = k as unknown[]
    return {
      openTime: Number(row[0]),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }
  }).filter((c) => Number.isFinite(c.close) && c.close > 0)
}

interface FetchedMarket {
  source: 'binance-futures' | 'binance-spot'
  candles: Candle[]
  markPrice: number | null
  fundingRate: number | null
  priceChange24hPct: number | null
}

async function fetchFutures(symbol: string, interval: string): Promise<FetchedMarket> {
  const klinesUrl = `${FAPI_BASE}/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${KLINE_LIMIT}`
  const premiumUrl = `${FAPI_BASE}/fapi/v1/premiumIndex?symbol=${symbol}`
  const tickerUrl = `${FAPI_BASE}/fapi/v1/ticker/24hr?symbol=${symbol}`

  const candles = parseKlines(await fetchJson(klinesUrl))
  if (candles.length === 0) throw new Error('Klines futures kosong')

  // Data pelengkap — kegagalan tidak menggagalkan snapshot
  let markPrice: number | null = null
  let fundingRate: number | null = null
  let priceChange24hPct: number | null = null
  try {
    const premium = await fetchJson(premiumUrl) as { markPrice?: string; lastFundingRate?: string }
    markPrice = premium.markPrice ? Number(premium.markPrice) : null
    fundingRate = premium.lastFundingRate ? Number(premium.lastFundingRate) : null
  } catch { /* opsional */ }
  try {
    const ticker = await fetchJson(tickerUrl) as { priceChangePercent?: string }
    priceChange24hPct = ticker.priceChangePercent ? Number(ticker.priceChangePercent) : null
  } catch { /* opsional */ }

  return { source: 'binance-futures', candles, markPrice, fundingRate, priceChange24hPct }
}

async function fetchSpot(symbol: string, interval: string): Promise<FetchedMarket> {
  const klinesUrl = `${SPOT_BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${KLINE_LIMIT}`
  const tickerUrl = `${SPOT_BASE}/api/v3/ticker/24hr?symbol=${symbol}`

  const candles = parseKlines(await fetchJson(klinesUrl))
  if (candles.length === 0) throw new Error('Klines spot kosong')

  let priceChange24hPct: number | null = null
  try {
    const ticker = await fetchJson(tickerUrl) as { priceChangePercent?: string }
    priceChange24hPct = ticker.priceChangePercent ? Number(ticker.priceChangePercent) : null
  } catch { /* opsional */ }

  return { source: 'binance-spot', candles, markPrice: null, fundingRate: null, priceChange24hPct }
}

// Cache in-memory 30 detik per symbol:interval — MTF menganalisis 4 TF
// sekaligus dan retry engine bisa memicu fetch berulang.
const snapshotCache = new Map<string, { at: number; snapshot: MarketSnapshot }>()
const CACHE_TTL_MS = 30_000

/**
 * Ambil deret candle mentah (untuk render chart live di UI).
 * Fallback futures → spot sama seperti getMarketSnapshot.
 */
export async function getMarketCandles(
  symbolInput: string,
  timeframe?: string
): Promise<{ symbol: string; source: 'binance-futures' | 'binance-spot'; interval: string; candles: Candle[] }> {
  const symbol = normalizeSymbol(symbolInput)
  const interval = toBinanceInterval(timeframe)

  let fetched: FetchedMarket
  try {
    fetched = await fetchFutures(symbol, interval)
  } catch (futuresErr) {
    try {
      fetched = await fetchSpot(symbol, interval)
    } catch (spotErr) {
      const fMsg = futuresErr instanceof Error ? futuresErr.message : String(futuresErr)
      const sMsg = spotErr instanceof Error ? spotErr.message : String(spotErr)
      throw new Error(`Symbol ${symbol} tidak ditemukan — futures: ${fMsg} | spot: ${sMsg}`)
    }
  }

  return { symbol, source: fetched.source, interval, candles: fetched.candles }
}

/**
 * Ambil snapshot pasar live untuk symbol + timeframe app.
 * Throw jika symbol tidak ditemukan di futures MAUPUN spot.
 */
export async function getMarketSnapshot(
  symbolInput: string,
  timeframe?: string
): Promise<MarketSnapshot> {
  const symbol = normalizeSymbol(symbolInput)
  const interval = toBinanceInterval(timeframe)
  const cacheKey = `${symbol}:${interval}`

  const cached = snapshotCache.get(cacheKey)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.snapshot

  let fetched: FetchedMarket
  try {
    fetched = await fetchFutures(symbol, interval)
  } catch (futuresErr) {
    try {
      fetched = await fetchSpot(symbol, interval)
    } catch (spotErr) {
      const fMsg = futuresErr instanceof Error ? futuresErr.message : String(futuresErr)
      const sMsg = spotErr instanceof Error ? spotErr.message : String(spotErr)
      throw new Error(`Symbol ${symbol} tidak ditemukan — futures: ${fMsg} | spot: ${sMsg}`)
    }
  }

  const { candles } = fetched
  const snapshot: MarketSnapshot = {
    symbol,
    source: fetched.source,
    interval,
    last_price: candles[candles.length - 1].close,
    mark_price: fetched.markPrice,
    funding_rate: fetched.fundingRate,
    price_change_24h_pct: fetched.priceChange24hPct,
    candles: candles.length,
    fetched_at: new Date().toISOString(),
    indicators: computeIndicators(candles),
    swings: recentSwing(candles.map((c) => c.high), candles.map((c) => c.low)),
  }

  snapshotCache.set(cacheKey, { at: Date.now(), snapshot })
  return snapshot
}

/** Format harga dengan presisi adaptif (BTC 6 digit ≠ memecoin 8 desimal). */
export function formatPrice(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '?'
  const abs = Math.abs(p)
  if (abs >= 1000) return p.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (abs >= 1) return p.toFixed(4)
  if (abs >= 0.001) return p.toFixed(6)
  return p.toPrecision(4)
}

/** Susun blok teks DATA PASAR untuk disuntikkan ke prompt AI. */
export function formatMarketBlock(s: MarketSnapshot): string {
  const ind = s.indicators
  const lines: string[] = []

  const sourceLabel = s.source === 'binance-futures' ? 'Binance USDⓈ-M Futures' : 'Binance Spot'
  lines.push(`Symbol: ${s.symbol} (${sourceLabel}) | Interval: ${s.interval} | Diambil: ${s.fetched_at}`)
  lines.push(`Harga terakhir: ${formatPrice(s.last_price)}`)
  if (s.mark_price !== null) lines.push(`Mark price: ${formatPrice(s.mark_price)}`)
  if (s.funding_rate !== null) lines.push(`Funding rate: ${(s.funding_rate * 100).toFixed(4)}%`)
  if (s.price_change_24h_pct !== null) lines.push(`Perubahan 24 jam: ${s.price_change_24h_pct.toFixed(2)}%`)

  const emaParts: string[] = []
  if (ind.ema20 !== null) emaParts.push(`EMA20 ${formatPrice(ind.ema20)}`)
  if (ind.ema50 !== null) emaParts.push(`EMA50 ${formatPrice(ind.ema50)}`)
  if (ind.ema200 !== null) emaParts.push(`EMA200 ${formatPrice(ind.ema200)}`)
  if (emaParts.length > 0) lines.push(emaParts.join(' | '))

  if (ind.rsi14 !== null) lines.push(`RSI(14): ${ind.rsi14.toFixed(1)}`)
  if (ind.macd) {
    lines.push(
      `MACD(12,26,9): ${formatPrice(ind.macd.macd)} | Signal: ${formatPrice(ind.macd.signal)} | Histogram: ${formatPrice(ind.macd.histogram)}`
    )
  }
  if (ind.bb) {
    lines.push(`Bollinger(20,2): Upper ${formatPrice(ind.bb.upper)} | Mid ${formatPrice(ind.bb.middle)} | Lower ${formatPrice(ind.bb.lower)}`)
  }
  if (ind.stoch) lines.push(`Stochastic(14,3): %K ${ind.stoch.k.toFixed(1)} | %D ${ind.stoch.d.toFixed(1)}`)
  if (ind.atr14 !== null) lines.push(`ATR(14): ${formatPrice(ind.atr14)}`)
  if (s.swings) {
    lines.push(`Swing high terakhir (30 candle): ${formatPrice(s.swings.recent_high)} | Swing low terakhir: ${formatPrice(s.swings.recent_low)}`)
  }
  if (ind.volume) {
    const ratio = ind.volume.avg20 > 0 ? (ind.volume.last / ind.volume.avg20).toFixed(2) : '?'
    lines.push(`Volume candle terakhir: ${ratio}x rata-rata 20 candle`)
  }

  return lines.join('\n')
}
