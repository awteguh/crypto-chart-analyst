// src/types/market.ts
//
// Tipe data pasar live dari exchange (Binance) — dipakai sebagai ground truth
// angka harga untuk sinyal futures, menggantikan pembacaan pixel sumbu Y.

export interface Candle {
  openTime: number // epoch ms
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface MacdValue {
  macd: number
  signal: number
  histogram: number
}

export interface BollingerValue {
  upper: number
  middle: number
  lower: number
}

export interface StochValue {
  k: number
  d: number
}

export interface MarketIndicators {
  ema20: number | null
  ema50: number | null
  ema200: number | null
  rsi14: number | null
  macd: MacdValue | null
  bb: BollingerValue | null
  stoch: StochValue | null
  atr14: number | null
  volume: { last: number; avg20: number } | null
}

export interface MarketSnapshot {
  symbol: string
  source: 'binance-futures' | 'binance-spot'
  interval: string // interval Binance, mis. "1h"
  last_price: number
  mark_price: number | null    // futures saja
  funding_rate: number | null  // futures saja, desimal (0.0001 = 0.01%)
  price_change_24h_pct: number | null
  candles: number              // jumlah kline yang dianalisis
  fetched_at: string           // ISO timestamp
  indicators: MarketIndicators
  swings: { recent_high: number; recent_low: number } | null
}

/** Map timeframe app ("15m" | "1h" | "4h" | "1D" | bebas) → interval Binance. */
export function toBinanceInterval(timeframe?: string): string {
  const tf = (timeframe ?? '').trim().toLowerCase()
  const map: Record<string, string> = {
    '1m': '1m', '3m': '3m', '5m': '5m', '15m': '15m', '30m': '30m',
    '1h': '1h', '2h': '2h', '4h': '4h', '6h': '6h', '8h': '8h', '12h': '12h',
    '1d': '1d', '3d': '3d', '1w': '1w',
  }
  return map[tf] ?? '1h' // default 1h jika timeframe tidak diketahui
}
