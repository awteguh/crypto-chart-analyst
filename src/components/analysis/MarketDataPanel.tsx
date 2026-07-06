// src/components/analysis/MarketDataPanel.tsx
//
// Panel data pasar live (Binance) yang dipakai sebagai ground truth angka
// pada analisis — supaya user tahu sinyal ini berbasis data nyata, bukan
// pembacaan pixel gambar.

import type { MarketSnapshot } from '@/types/market'
import { formatPrice } from '@/lib/market/binance'

function Stat({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="bg-white/[0.03] border border-white/[0.06] rounded-lg px-2.5 py-1.5">
      <div className="text-[8px] font-bold tracking-widest uppercase text-slate-600">{label}</div>
      <div className={`text-[11px] font-mono font-semibold tabular-nums ${valueClass ?? 'text-slate-300'}`}>
        {value}
      </div>
    </div>
  )
}

export function MarketDataPanel({ market }: { market: MarketSnapshot }) {
  const ind = market.indicators
  const change = market.price_change_24h_pct

  return (
    <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.04] px-3 py-2.5">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-[9px] font-bold tracking-[1.5px] uppercase text-emerald-400/90">
          📡 Data Live — {market.symbol}
        </h4>
        <span className="text-[9px] text-slate-500">
          {market.source === 'binance-futures' ? 'Binance Futures' : 'Binance Spot'} · {market.interval}
        </span>
      </div>

      <div className="flex items-baseline gap-2 mb-2">
        <span className="text-xl font-black font-mono tabular-nums text-[#e2e8f0]">
          {formatPrice(market.last_price)}
        </span>
        {change !== null && (
          <span className={`text-[11px] font-semibold ${change >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
            {change >= 0 ? '+' : ''}{change.toFixed(2)}% (24j)
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {ind.rsi14 !== null && <Stat label="RSI 14" value={ind.rsi14.toFixed(1)} />}
        {ind.atr14 !== null && <Stat label="ATR 14" value={formatPrice(ind.atr14)} />}
        {market.funding_rate !== null && (
          <Stat
            label="Funding"
            value={`${(market.funding_rate * 100).toFixed(4)}%`}
            valueClass={market.funding_rate >= 0 ? 'text-emerald-400' : 'text-rose-400'}
          />
        )}
        {ind.ema20 !== null && <Stat label="EMA 20" value={formatPrice(ind.ema20)} />}
        {ind.ema50 !== null && <Stat label="EMA 50" value={formatPrice(ind.ema50)} />}
        {ind.ema200 !== null && <Stat label="EMA 200" value={formatPrice(ind.ema200)} />}
        {market.swings && <Stat label="Swing High" value={formatPrice(market.swings.recent_high)} />}
        {market.swings && <Stat label="Swing Low" value={formatPrice(market.swings.recent_low)} />}
        {ind.macd && (
          <Stat
            label="MACD Hist"
            value={formatPrice(ind.macd.histogram)}
            valueClass={ind.macd.histogram >= 0 ? 'text-emerald-400' : 'text-rose-400'}
          />
        )}
      </div>

      <p className="text-[9px] text-slate-600 mt-2">
        Angka Entry/SL/TP pada sinyal dijangkarkan ke data live ini, bukan pembacaan gambar.
      </p>
    </div>
  )
}
