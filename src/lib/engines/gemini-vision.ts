// src/lib/engines/gemini-vision.ts

import { GoogleGenAI } from '@google/genai'
import type { AnalysisResult, MtfSynthesis } from '@/types/analysis'
import { buildSingleChartPrompt } from '@/lib/prompts/single-chart'
import { buildMtfSynthesisPrompt } from '@/lib/prompts/mtf-chart'
import { validateConsistency, normalizeOverlay } from './validate'
import { extractJson } from './json'

// gemini-2.0-flash & gemini-1.5-flash: dihapus dari API (June 2026).
// gemini-2.5-flash-lite: paling murah, free quota, sering 503 karena overload.
// gemini-2.5-flash: lebih stabil, free quota ~20 req/day, dipakai saat lite 503.
// Urutan: coba lite dulu (lebih murah), fallback ke flash jika 503/UNAVAILABLE.
const DEFAULT_MODELS = ['gemini-2.5-flash-lite', 'gemini-2.5-flash']

// Override via env GEMINI_MODEL (mis. model 3.x jika tersedia di API akun Anda) —
// model env dicoba paling depan, default tetap jadi fallback.
function getModels(): string[] {
  const envModel = process.env.GEMINI_MODEL
  if (envModel) return [envModel, ...DEFAULT_MODELS.filter((m) => m !== envModel)]
  return DEFAULT_MODELS
}

// Cooldown sederhana per model — hindari spam model yang sedang down.
// Key: model name, Value: timestamp ketika model gagal terakhir kali.
const modelCooldown = new Map<string, number>()
const COOLDOWN_MS = 60_000 // 1 menit cooldown setelah model gagal dengan 503

function isOnCooldown(model: string): boolean {
  const last = modelCooldown.get(model)
  if (!last) return false
  return Date.now() - last < COOLDOWN_MS
}

function setCooldown(model: string): void {
  modelCooldown.set(model, Date.now())
}

function getClient(): GoogleGenAI {
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
}

export async function analyzeWithGemini(
  imageBase64: string,
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp',
  timeframe?: string,
  marketBlock?: string
): Promise<AnalysisResult> {
  const ai = getClient()
  const errors: string[] = []

  for (const model of getModels()) {
    // Skip model yang sedang cooldown (baru gagal 503 dalam 1 menit terakhir)
    if (isOnCooldown(model)) {
      console.warn(`[gemini] Skipping ${model} (cooldown aktif)`)
      errors.push(`[${model}] cooldown — skip`)
      continue
    }

    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType, data: imageBase64 } },
              { text: buildSingleChartPrompt(timeframe, marketBlock) },
            ],
          },
        ],
        config: { responseMimeType: 'application/json', temperature: 0.1 },
      })

      const text = response.text ?? ''
      const parsed = JSON.parse(extractJson(text))

      if (parsed.error) {
        throw new Error(parsed.error)
      }

      parsed.overlay = normalizeOverlay(parsed.overlay ?? null)
      parsed.engine_used = 'gemini-vision'

      return validateConsistency(parsed as AnalysisResult)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // Cek apakah error adalah 503 UNAVAILABLE atau RESOURCE_EXHAUSTED (rate limit) — coba model berikutnya
      const isRetryable =
        msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('RESOURCE_EXHAUSTED')
      console.warn(`[gemini] Model ${model} gagal (retryable=${isRetryable}):`, msg)
      errors.push(`[${model}] ${msg}`)
      if (isRetryable) {
        setCooldown(model) // tandai cooldown supaya request berikutnya langsung skip
      } else {
        break // error permanen (mis. invalid API key) — jangan coba model lain
      }
    }
  }

  throw new Error(errors.join(' | '))
}

export async function synthesizeMtfWithGemini(
  results: Partial<Record<string, AnalysisResult>>
): Promise<MtfSynthesis> {
  const ai = getClient()
  const errors: string[] = []

  for (const model of getModels()) {
    if (isOnCooldown(model)) {
      errors.push(`[${model}] cooldown — skip`)
      continue
    }
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: buildMtfSynthesisPrompt(results) }] }],
        config: { responseMimeType: 'application/json', temperature: 0.1 },
      })
      const text = response.text ?? ''
      return JSON.parse(extractJson(text)) as MtfSynthesis
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`[${model}] ${msg}`)
      const isRetryable = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('RESOURCE_EXHAUSTED')
      if (isRetryable) setCooldown(model)
      else break
    }
  }

  throw new Error(errors.join(' | '))
}
