// src/lib/engines/json.ts
//
// Util bersama: ambil JSON dari respons model AI.
// Model sering membungkus JSON dengan ```json ... ``` atau menambah teks lain
// di sekitar objek — ambil dari kurung kurawal pertama sampai terakhir.

export function extractJson(text: string): string {
  let t = text.trim()
  if (t.startsWith('```')) {
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  }
  const first = t.indexOf('{')
  const last = t.lastIndexOf('}')
  if (first !== -1 && last !== -1) {
    t = t.slice(first, last + 1)
  }
  return t.trim()
}
