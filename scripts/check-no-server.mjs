// The browser bundle must contain no server code and no unsafe patterns:
// it talks to the backend over HTTP only and never touches tokens.
import { readFileSync } from 'node:fs'

const FORBIDDEN = [
  [/@ssojet\/server-js/, 'imports @ssojet/server-js (server code in the browser)'],
  [/@ssojet\/(hono|node)\b/, 'imports a server adapter'],
  [/from ['"]node:|require\(['"]node:/, 'imports a Node built-in'],
  [/dangerouslySetInnerHTML/, 'uses dangerouslySetInnerHTML'],
  [/\beval\s*\(|new Function\s*\(/, 'evaluates strings as code'],
  [/localStorage/, 'touches localStorage'],
  [/document\.cookie/, 'reads or writes cookies'],
  [/client_secret|clientSecret/, 'mentions a client secret'],
  [/console\.(log|warn|error|info|debug)/, 'logs to the console'],
]

let failed = false
for (const file of ['dist/index.js', 'dist/index.cjs']) {
  const src = readFileSync(file, 'utf8')
  for (const [re, why] of FORBIDDEN) {
    if (re.test(src)) {
      console.log(`FAIL ${file}: ${why}`)
      failed = true
    }
  }
  const deps = Object.keys(JSON.parse(readFileSync('package.json', 'utf8')).dependencies ?? {})
  if (deps.length) {
    console.log(`FAIL package.json has runtime dependencies: ${deps.join(', ')}`)
    failed = true
  }
}
if (!failed)
  console.log('OK: browser bundle has no server code, secrets, unsafe HTML or console output')
process.exit(failed ? 1 : 0)
