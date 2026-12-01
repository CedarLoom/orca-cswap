// Regenerates the listing images (assets/cover.png, assets/screenshot-*.png) from panel shots of the
// fixture scenarios in src/panel.check.ts, so no real account data reaches them.
// Run from the repository root with Orca's window hidden or minimized (`orca plugin shot --scenario`
// needs that); rsvg-convert (librsvg) renders the layouts, with Avenir Next where it is installed.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync } from 'node:fs'

const GREEN = '#3f8f72'
const RUST = '#c95a3e'
const FONT = "'Avenir Next', 'Helvetica Neue', Arial, sans-serif"
const WIDTH = 1600
const HEIGHT = 1000
const PANEL_CSS_WIDTH = 480
const SHOT_DIR = '.orca/shots/listing'
const KB = 1024

const THEMES = {
  light: { background: '#f1f6f3', text: '#1f2b26', frame: '#d5e2dc' },
  dark: { background: '#131b18', text: '#e6eeea', frame: '#2c3a34' }
}

const SCREENSHOTS = [
  { scenario: 'accounts', caption: 'Every cswap account, its 5-hour usage and the active one' },
  { scenario: 'error', caption: 'A plain error when cswap cannot list the accounts' }
]

const COVER_LINES = ['Your active Claude account', 'and its 5-hour usage,', 'right inside Orca.']

/** Shoots one scenario in one theme and returns the PNG as a data URL with its size in pixels. */
function shoot(scenario, theme) {
  mkdirSync(SHOT_DIR, { recursive: true })
  const out = `${SHOT_DIR}/${scenario}-${theme}.png`
  const args = ['plugin', 'shot', '.', '--scenario', scenario, '--theme', theme, '--width', String(PANEL_CSS_WIDTH), '--out', out, '--json']
  const answer = JSON.parse(execFileSync('orca', args, { encoding: 'utf8' }))
  if (!answer.ok) throw new Error(`shot ${scenario} ${theme}: ${answer.error.message}`)
  if (!answer.result.themeApplied) throw new Error(`shot ${scenario} ${theme}: theme not applied (${answer.result.themeReason})`)
  if (answer.result.errors.length > 0) throw new Error(`shot ${scenario} ${theme}: ${JSON.stringify(answer.result.errors)}`)
  const png = readFileSync(out)
  return { href: `data:image/png;base64,${png.toString('base64')}`, width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

/** The panel at 2x of its CSS size, scaled down to fit the box, in a rounded frame with a soft shadow. */
function panel(shot, colors, box) {
  const scale = Math.min((PANEL_CSS_WIDTH * 2) / shot.width, box.width / shot.width, box.height / shot.height)
  const w = Math.round(shot.width * scale)
  const h = Math.round(shot.height * scale)
  const x = Math.round(box.x + (box.width - w) / 2)
  const y = Math.round(box.y + (box.height - h) / 2)
  return `<defs><clipPath id="frame"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18"/></clipPath>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="12" stdDeviation="18" flood-color="#000" flood-opacity="0.18"/></filter></defs>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${colors.background}" filter="url(#shadow)"/>
  <image x="${x}" y="${y}" width="${w}" height="${h}" href="${shot.href}" clip-path="url(#frame)" preserveAspectRatio="none"/>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="none" stroke="${colors.frame}" stroke-width="2"/>`
}

function svg(body, background) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="${background}"/>
  <rect y="${HEIGHT - 12}" width="${WIDTH / 2}" height="12" fill="${GREEN}"/><rect x="${WIDTH / 2}" y="${HEIGHT - 12}" width="${WIDTH / 2}" height="12" fill="${RUST}"/>
  ${body}</svg>`
}

function render(file, markup, maxKb) {
  execFileSync('rsvg-convert', ['--format', 'png', '-o', file], { input: markup })
  const kb = statSync(file).size / KB
  if (kb > maxKb) throw new Error(`${file} is ${kb.toFixed(0)} KB, over ${maxKb} KB`)
  console.log(`${file} ${WIDTH}x${HEIGHT} ${kb.toFixed(0)} KB`)
}

function cover(shot) {
  const colors = THEMES.light
  const icon = `data:image/png;base64,${readFileSync('assets/icon.png').toString('base64')}`
  const lines = COVER_LINES.map((line, i) => `<tspan x="310" dy="${i === 0 ? 0 : 48}">${line}</tspan>`).join('')
  const body = `<image x="110" y="150" width="400" height="400" href="${icon}"/>
  <text x="310" y="640" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="500" fill="${colors.text}">${lines}</text>
  ${panel(shot, colors, { x: 660, y: 100, width: 840, height: 788 })}`
  render('assets/cover.png', svg(body, colors.background), 1024)
}

function screenshot(entry, theme, shot) {
  const colors = THEMES[theme]
  const body = `<text x="${WIDTH / 2}" y="120" text-anchor="middle" font-family="${FONT}" font-size="46" font-weight="600" fill="${colors.text}">${entry.caption}</text>
  ${panel(shot, colors, { x: 120, y: 190, width: WIDTH - 240, height: 740 })}`
  render(`assets/screenshot-${entry.scenario}-${theme}.png`, svg(body, colors.background), 1536)
}

for (const entry of SCREENSHOTS) {
  for (const theme of Object.keys(THEMES)) {
    const shot = shoot(entry.scenario, theme)
    if (entry.scenario === 'accounts' && theme === 'light') cover(shot)
    screenshot(entry, theme, shot)
  }
}
