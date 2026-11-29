import console from "node:console"
import process from "node:process"
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

function collect(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...collect(full))
    else if (entry.endsWith(".test.ts")) out.push(full)
  }
  return out
}

const files = collect(join(root, "src"))
if (files.length === 0) {
  console.log("no tests found")
  process.exit(0)
}

const args = ["--import", "tsx", "--test", ...files]
const envFile = join(root, ".env")
if (existsSync(envFile)) args.push(`--env-file=${envFile}`)

const res = spawnSync(process.execPath, args, { stdio: "inherit", cwd: root })
process.exit(res.status ?? 1)
