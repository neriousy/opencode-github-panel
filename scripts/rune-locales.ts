// Merges rune/locales/src/*.json into rune/locales/en.json: one flat catalog per feature, sorted
// keys, and an error when two catalogs define the same key.
import { Glob } from "bun"

const root = `${import.meta.dir}/../rune/locales`
const files = [...new Glob("*.json").scanSync(`${root}/src`)].sort()
const merged: Record<string, string> = {}
let failed = false

for (const file of files) {
  const catalog = (await Bun.file(`${root}/src/${file}`).json()) as Record<string, unknown>
  for (const [key, value] of Object.entries(catalog)) {
    if (typeof value !== "string") {
      console.error(`rune-locales: ${file}: ${key} is not a string`)
      failed = true
      continue
    }
    if (key in merged) {
      console.error(`rune-locales: duplicate key ${key} in ${file}`)
      failed = true
      continue
    }
    merged[key] = value
  }
}

if (failed) {
  process.exit(1)
}

const sorted = Object.fromEntries(Object.keys(merged).sort().map((key) => [key, merged[key]]))
await Bun.write(`${root}/en.json`, `${JSON.stringify(sorted, null, 2)}\n`)
console.log(`rune-locales: ${Object.keys(sorted).length} keys from ${files.length} catalogs`)