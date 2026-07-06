// src/components/livechart/LiveChart.tsx
//
// Chart candlestick live dari data Binance, dirender dengan lightweight-charts
// (library open source TradingView). Menyediakan fungsi capture → PNG dataURL
// yang dikirim ke pipeline analisis vision menggantikan screenshot manual.

'use client'

import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { emaSeries } from '@/lib/market/indicators'
import type { Candle } from '@/types/market'

export interface LiveChartCapture {
  /** PNG dataURL dari chart saat ini, atau null jika chart belum siap. */
  capture: () => string | null
}

interface LiveChartProps {
  symbol: string
  timeframe: string // timeframe app: "15m" | "1h" | "4h" | "1D"
  captureRef: MutableRefObject<LiveChartCapture | null>
  /** Dipanggil saat data selesai dimuat (sumber + jumlah candle) atau gagal. */
  onLoaded?: (info: { source: string; candles: number } | null, error?: string) => void
}

interface KlinesResponse {
  symbol: string
  source: string
  interval: string
  candles: Candle[]
  error?: string
}

const EMA_CONFIGS = [
  { period: 20, color: '#06b6d4' },  // cyan
  { period: 50, color: '#f59e0b' },  // amber
  { period: 200, color: '#a855f7' }, // purple
] as const

export function LiveChart({ symbol, timeframe, captureRef, onLoaded }: LiveChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorMsg, setErrorMsg] = useState('')

  // onLoaded disimpan di ref agar perubahan callback tidak me-rebuild chart
  const onLoadedRef = useRef(onLoaded)
  useEffect(() => {
    onLoadedRef.current = onLoaded
  }, [onLoaded])

  useEffect(() => {
    const container = containerRef.current
    if (!container || !symbol.trim()) return

    let cancelled = false
    setStatus('loading')
    captureRef.current = null

    async function build() {
      let data: KlinesResponse
      try {
        const res = await fetch(
          `/api/market-klines?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(timeframe)}`
        )
        data = await res.json()
        if (!res.ok || data.error) throw new Error(data.error || 'Gagal memuat data')
      } catch (err) {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : 'Gagal memuat data'
        setStatus('error')
        setErrorMsg(msg)
        onLoadedRef.current?.(null, msg)
        return
      }
      if (cancelled || !container) return

      const chart = createChart(container, {
        autoSize: true,
        layout: {
          background: { color: '#0b1120' },
          textColor: '#94a3b8',
          fontSize: 11,
        },
        grid: {
          vertLines: { color: 'rgba(255,255,255,0.04)' },
          horzLines: { color: 'rgba(255,255,255,0.04)' },
        },
        rightPriceScale: { borderColor: 'rgba(255,255,255,0.1)' },
        timeScale: { borderColor: 'rgba(255,255,255,0.1)', timeVisible: true },
        crosshair: { mode: 0 },
      })
      chartRef.current = chart

      const candleData = data.candles.map((c) => ({
        time: (c.openTime / 1000) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))

      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#22c55e',
        downColor: '#ef4444',
        borderUpColor: '#22c55e',
        borderDownColor: '#ef4444',
        wickUpColor: '#22c55e80',
        wickDownColor: '#ef444480',
      })
      candleSeries.setData(candleData)

      // Volume histogram di panel bawah (skala terpisah)
      const volumeSeries = chart.addSeries(HistogramSeries, {
        priceScaleId: 'volume',
        priceFormat: { type: 'volume' },
      })
      chart.priceScale('volume').applyOptions({
        scaleMargins: { top: 0.85, bottom: 0 },
      })
      volumeSeries.setData(
        data.candles.map((c) => ({
          time: (c.openTime / 1000) as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(34,197,94,0.35)' : 'rgba(239,68,68,0.35)',
        }))
      )

      // Overlay EMA 20/50/200 — dihitung dari data yang sama dengan analisis
      const closes = data.candles.map((c) => c.close)
      for (const { period, color } of EMA_CONFIGS) {
        const values = emaSeries(closes, period)
        const lineData = values
          .map((v, i) =>
            v === null ? null : { time: (data.candles[i].openTime / 1000) as UTCTimestamp, value: v }
          )
          .filter((p): p is { time: UTCTimestamp; value: number } => p !== null)
        if (lineData.length === 0) continue
        const line = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        })
        line.setData(lineData)
      }

      // Tampilkan ~120 candle terakhir agar pattern terbaca jelas
      const from = Math.max(0, candleData.length - 120)
      chart.timeScale().setVisibleRange({
        from: candleData[from].time,
        to: candleData[candleData.length - 1].time,
      })

      captureRef.current = {
        capture: () => {
          try {
            return chart.takeScreenshot().toDataURL('image/png')
          } catch {
            return null
          }
        },
      }

      setStatus('ready')
      onLoadedRef.current?.({ source: data.source, candles: data.candles.length })
    }

    build()

    return () => {
      cancelled = true
      captureRef.current = null
      if (chartRef.current) {
        chartRef.current.remove()
        chartRef.current = null
      }
    }
  }, [symbol, timeframe, captureRef])

  return (
    <div className="relative rounded-xl overflow-hidden border border-white/[0.08] bg-[#0b1120]">
      <div ref={containerRef} className="w-full h-[380px]" />

      {/* Legend EMA */}
      {status === 'ready' && (
        <div className="absolute top-2 left-2 flex gap-2 z-10 pointer-events-none">
          {EMA_CONFIGS.map(({ period, color }) => (
            <span
              key={period}
              className="text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded bg-black/50"
              style={{ color }}
            >
              EMA {period}
            </span>
          ))}
        </div>
      )}

      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b1120]">
          <p className="text-slate-500 text-sm animate-pulse">⏳ Memuat data {symbol}…</p>
        </div>
      )}
      {status === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b1120] px-6">
          <p className="text-rose-400 text-sm text-center">✗ {errorMsg}</p>
        </div>
      )}
    </div>
  )
}
