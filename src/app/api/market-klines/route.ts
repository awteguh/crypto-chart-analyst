// src/app/api/market-klines/route.ts
//
// Deret candle OHLCV untuk mode Live Chart — dirender client-side
// dengan lightweight-charts lalu di-capture untuk analisis AI.

import { NextRequest, NextResponse } from 'next/server'
import { getMarketCandles } from '@/lib/market/binance'

export const maxDuration = 15

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol') ?? ''
  const timeframe = req.nextUrl.searchParams.get('tf') ?? undefined

  if (symbol.trim() === '') {
    return NextResponse.json({ error: 'Symbol kosong' }, { status: 400 })
  }

  try {
    const data = await getMarketCandles(symbol, timeframe)
    return NextResponse.json(data)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mengambil data'
    return NextResponse.json({ error: message }, { status: 404 })
  }
}
