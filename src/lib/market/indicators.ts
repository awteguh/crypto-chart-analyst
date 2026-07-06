// src/lib/market/indicators.ts
//
// Indikator teknikal dihitung eksak dari OHLCV — fungsi murni tanpa dependensi.
// Konvensi: input array berurutan dari candle TERLAMA ke TERBARU.
// Return null jika data tidak cukup untuk periode yang diminta.

import type { Candle, MarketIndicators, MacdValue, BollingerValue, StochValue } from '@/types/market'

export function sma(values: number[], period: number): number | null {
  if (values.length < period) return null
  let sum = 0
  for (let i = values.length - period; i < values.length; i++) sum += values[i]
  return sum / period
}

/** Deret EMA penuh (index sejajar input; null sebelum warm-up). Seed = SMA periode pertama. */
export function emaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null)
  if (values.length < period) return out
  let seed = 0
  for (let i = 0; i < period; i++) seed += values[i]
  seed /= period
  out[period - 1] = seed
  const k = 2 / (period + 1)
  let prev = seed
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

export function ema(values: number[], period: number): number | null {
  const series = emaSeries(values, period)
  return series[series.length - 1] ?? null
}

/** RSI dengan smoothing Wilder. */
export function rsi(values: number[], period = 14): number | null {
  if (values.length < period + 1) return null
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1]
    if (diff >= 0) gain += diff
    else loss -= diff
  }
  let avgGain = gain / period
  let avgLoss = loss / period
  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1]
    avgGain = (avgGain * (period - 1) + Math.max(0, diff)) / period
    avgLoss = (avgLoss * (period - 1) + Math.max(0, -diff)) / period
  }
  if (avgLoss === 0) return 100
  const rs = avgGain / avgLoss
  return 100 - 100 / (1 + rs)
}

export function macd(values: number[], fast = 12, slow = 26, signalPeriod = 9): MacdValue | null {
  if (values.length < slow + signalPeriod) return null
  const emaFast = emaSeries(values, fast)
  const emaSlow = emaSeries(values, slow)
  // Deret MACD hanya valid mulai index slow-1
  const macdLine: number[] = []
  for (let i = slow - 1; i < values.length; i++) {
    macdLine.push((emaFast[i] as number) - (emaSlow[i] as number))
  }
  const signalSeries = emaSeries(macdLine, signalPeriod)
  const m = macdLine[macdLine.length - 1]
  const s = signalSeries[signalSeries.length - 1]
  if (s === null || s === undefined) return null
  return { macd: m, signal: s, histogram: m - s }
}

export function bollinger(values: number[], period = 20, mult = 2): BollingerValue | null {
  const middle = sma(values, period)
  if (middle === null) return null
  let variance = 0
  for (let i = values.length - period; i < values.length; i++) {
    variance += (values[i] - middle) ** 2
  }
  const sd = Math.sqrt(variance / period)
  return { upper: middle + mult * sd, middle, lower: middle - mult * sd }
}

/** Stochastic fast %K + %D (SMA 3 dari %K). */
export function stochastic(
  highs: number[], lows: number[], closes: number[], kPeriod = 14, dPeriod = 3
): StochValue | null {
  if (closes.length < kPeriod + dPeriod - 1) return null
  const kValues: number[] = []
  for (let i = kPeriod - 1; i < closes.length; i++) {
    let hh = -Infinity
    let ll = Infinity
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j]
      if (lows[j] < ll) ll = lows[j]
    }
    kValues.push(hh === ll ? 50 : ((closes[i] - ll) / (hh - ll)) * 100)
  }
  const d = sma(kValues, dPeriod)
  if (d === null) return null
  return { k: kValues[kValues.length - 1], d }
}

/** ATR dengan smoothing Wilder. */
export function atr(highs: number[], lows: number[], closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null
  const trs: number[] = []
  for (let i = 1; i < closes.length; i++) {
    trs.push(Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1]),
    ))
  }
  let value = 0
  for (let i = 0; i < period; i++) value += trs[i]
  value /= period
  for (let i = period; i < trs.length; i++) {
    value = (value * (period - 1) + trs[i]) / period
  }
  return value
}

/** Swing high/low: ekstrem dari `lookback` candle terakhir (tanpa candle berjalan). */
export function recentSwing(
  highs: number[], lows: number[], lookback = 30
): { recent_high: number; recent_low: number } | null {
  // Butuh minimal 3 candle historis agar "swing" bermakna
  if (highs.length < 4) return null
  const end = highs.length - 1 // exclude candle terakhir (masih berjalan)
  const start = Math.max(0, end - lookback)
  let hi = -Infinity
  let lo = Infinity
  for (let i = start; i < end; i++) {
    if (highs[i] > hi) hi = highs[i]
    if (lows[i] < lo) lo = lows[i]
  }
  return { recent_high: hi, recent_low: lo }
}

/** Hitung semua indikator dari deret candle (terlama → terbaru). */
export function computeIndicators(candles: Candle[]): MarketIndicators {
  const closes = candles.map((c) => c.close)
  const highs = candles.map((c) => c.high)
  const lows = candles.map((c) => c.low)
  const volumes = candles.map((c) => c.volume)

  return {
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema200: ema(closes, 200),
    rsi14: rsi(closes, 14),
    macd: macd(closes),
    bb: bollinger(closes),
    stoch: stochastic(highs, lows, closes),
    atr14: atr(highs, lows, closes),
    volume: volumes.length >= 21
      ? { last: volumes[volumes.length - 1], avg20: sma(volumes.slice(0, -1), 20) as number }
      : null,
  }
}
