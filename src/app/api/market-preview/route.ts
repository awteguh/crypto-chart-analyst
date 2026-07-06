// src/app/api/market-preview/route.ts
//
// Preview cepat data pasar untuk validasi kolom symbol di UI —
// user langsung melihat harga live sebelum menjalankan analisis penuh.

import { NextRequest, NextResponse } from 'next/server'
import { getMarketSnapshot, formatPrice } from '@/lib/market/binance'

export const maxDuration = 15

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol') ?? ''
  if (symbol.trim() === '') {
    return NextResponse.json({ error: 'Symbol kosong' }, { status: 400 })
  }

  try {
    const s = await getMarketSnapshot(symbol, '1h')
    return NextResponse.json({
      symbol: s.symbol,
      price: formatPrice(s.last_price),
      source: s.source,
      change_24h_pct: s.price_change_24h_pct,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mengambil data'
    return NextResponse.json({ error: message }, { status: 404 })
  }
}
