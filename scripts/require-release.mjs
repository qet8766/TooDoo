// Run after a release is published: npm run release:require -- windows 0.3.0
// Uses the operator's existing Supabase CLI login. No admin token ships in the app.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [platform, version] = process.argv.slice(2)
if (!['windows', 'android'].includes(platform) || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? '')) {
  throw new Error('Usage: npm run release:require -- <windows|android> <x.y.z>')
}
const response = await fetch('https://api.github.com/repos/qet8766/TooDoo/releases/latest')
if (!response.ok) throw new Error(`Release lookup failed: ${response.status}`)
const release = await response.json()
const expected = platform === 'windows' ? `TooDoo-${version}-Setup.exe` : `TooDoo-${version}.apk`
if (release.draft || release.prerelease || !release.assets.some((a) => a.name === expected && a.size > 0)) {
  throw new Error(`The latest public release must contain ${expected} before it can be required.`)
}
if (platform === 'windows') {
  const feed = release.assets.find((a) => a.name === 'latest.yml')
  if (!feed) throw new Error('The release is missing its automatic update feed.')
  const result = await fetch(feed.browser_download_url)
  if (!result.ok || !(await result.text()).includes(`version: ${version}`))
    throw new Error('Update feed version mismatch.')
}
const dir = mkdtempSync(join(tmpdir(), 'toodoo-release-'))
try {
  const file = join(dir, 'require.sql')
  writeFileSync(
    file,
    `
    update public.app_release_policy set minimum_version = '${version}'
    where platform = '${platform}'
      and string_to_array(minimum_version, '.')::numeric[] <= string_to_array('${version}', '.')::numeric[];
    select platform, minimum_version from public.app_release_policy where platform = '${platform}';
  `,
  )
  execFileSync(
    process.execPath,
    ['node_modules/supabase/dist/supabase.js', 'db', 'query', '--linked', '--file', file],
    { stdio: 'inherit' },
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
