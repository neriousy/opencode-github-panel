// Checks that every relative require in the plugin folder resolves to a file: every .js under
// rune/ (the modules the Rune host loads, and the ones they load in turn).
import { Glob } from "bun"
import { dirname, join } from "node:path"

const root = `${import.meta.dir}/../rune`
const files = [...new Glob("**/*.js").scanSync(root)].sort()
const relative = /require\(\s*["'](\.\/[^"']+)["']\s*\)/g
const candidates = (path: string) => [path, `${path}.js`, `${path}.json`, join(path, "index.js"), join(path, "index.json")]
let failed = false

for (const file of files) {
  const source = await Bun.file(`${root}/${file}`).text()
  for (const match of source.matchAll(relative)) {
    const specifier = match[1]
    const path = join(dirname(`${root}/${file}`), specifier)
    const exists = await Promise.all(candidates(path).map((candidate) => Bun.file(candidate).exists()))
    if (exists.some(Boolean)) {
      continue
    }
    console.error(`rune-requires: ${file}: require("${specifier}") does not resolve`)
    failed = true
  }
}

if (failed) {
  process.exit(1)
}
console.log(`rune-requires: ${files.length} files checked`)