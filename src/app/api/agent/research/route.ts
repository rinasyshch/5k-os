import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { askClaude, askGemini } from '@/lib/ai-clients'
import { sendMessage } from '@/lib/telegram'

const PROFILE = `
Ты помогаешь фрилансеру из Южной Кореи (Рина) найти конкретных клиентов и заказы прямо сейчас.

УСЛУГИ И ЦЕНЫ:
- Бренд-айдентика (лого, цвета, типографика, гайдлайн): $700–$1200
- Дизайн упаковки / SKU extensions: $400–$800
- Лендинг / сайт-визитка: $500–$1000
- UGC-видео (вертикальное, 15–60 сек, usage rights): $75–$200 за ролик
- Мини-пакет дизайна (соцсети, шаблоны, мелкая айдентика): $350

ПРИОРИТЕТ КЛИЕНТОВ (от высшего к низшему):
1. Venture studios / brand factories — запускают серийно consumer brands, нужен partner-дизайнер
2. Pre-launch founders (pre-seed/seed) — готовят CPG, food, beauty, wellness продукт к запуску
3. Малые бренды с новыми SKU или выходом в retail — нужно расширить упаковку
4. Веб-клиенты: специалисты (психологи, коучи, юристы, нутрициологи), малый бизнес в Корее, e-commerce бренды без нормального сайта
5. UGC-кампании: бренды платят $75+ за ролик, категории любые (travel, apps, beauty, food, crypto, lifestyle)

СТРАТЕГИЯ ПОИСКА — ГДЕ ИСКАТЬ:

BRAND DESIGN — venture studios и pre-launch:
- launchlab.studio, brandissimo.us, prospexbrands.com, catalystbrandcollective.com, bangerventures.com, revurge.com
- SKU cohorts: sku.is — новые когорты consumer brands
- startupcpg.com — emerging CPG community, новые бренды
- lvlup.vc/post/the-lvlup-cpg-100-early-stage-brands-were-watching-fall-2026 — 100 брендов
- backerkit.com/c/feeds/coming_soon?category=food — pre-launch campaigns
- kickstarter.com/discover/categories/food/small%20batch — small batch founders
- wefunder.com/explore — consumer goods раунды
- beautyindependent.com — новые beauty founders
- bevnet.com/pr?searchText=launch — новые напитки
- cpg-latest.com — launch / funding signals
- thedieline.com — брендинг кейсы, кто запустился
- LinkedIn: поиск "serial founder consumer brand" "pre-launch" "packaging designer needed"
- Корея: seoulstartuphub.com, dcamp.kr, k-startup.go.kr, ищи "패키지 리뉴얼" "신규 브랜드 런칭"

WEB DEVELOPMENT клиенты:
- Google: "psychologist website Seoul" "coach website Korea" "nutritionist site 소개" без нормального сайта
- Shopify App Store: новые корейские и азиатские магазины без профессионального дизайна
- Upwork job posts: "landing page designer" "website for small business" "Webflow" posted this week
- Contra, Toptal, Fiverr: новые заявки на лендинги
- LinkedIn: малый бизнес в Сеуле/Корее ищет "web designer"
- Product Hunt: DTC e-commerce запуски без нормального сайта

UGC — платные кампании:
- collabstr.com — открытые UGC campaigns $75+, любые категории
- backstage.com — UGC creator roles, USA/worldwide
- billo.app — UGC marketplace
- trend.io — paid UGC briefs
- Upwork: "ugc creator" "video testimonial" "product video" posted this week
- TikTok Creator Marketplace — brand campaigns
- Instagram: бренды с хэштегами #ugccreator #paidugc #ugcjobs
- Корея: ищи "UGC creator Korea" "콘텐츠 크리에이터 모집" на wanted.co.kr, jobkorea.kr

SERIAL BRAND BUILDERS (как Snow7/Nico Schneeweis):
- LinkedIn: "serial entrepreneur" + "consumer brand" "FMCG" "CPG"
- AngelList/Wellfound: founders с несколькими портфельными проектами
- Crunchbase: "consumer brand" multiple founded companies
- Instagram DM: founders с 2+ брендами в bio

СИГНАЛЫ ВЫСОКОЙ ПОТРЕБНОСТИ (ищи именно эти):
- Анонс запуска через 1-6 месяцев
- "Seeking packaging designer" / "co-packer"
- Pre-seed / seed funding announcement
- Выход в retail (Whole Foods, Target, Sephora)
- Расширение SKU / новый продукт
- Слабая непоследовательная упаковка при сильном продукте

СКОРИНГ (обязательно указывай):
- High: явный триггер потребности + бюджет понятен + decision maker доступен
- Medium: есть триггер, но бюджет или контакт неясен
- Low: пропускать
`

function authOk(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  return token === process.env.AGENT_TOKEN
}

export async function POST(req: NextRequest) {
  if (!authOk(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { chat_id, focus } = await req.json().catch(() => ({}))
  const focusHint = focus ?? 'brand design, web/landing pages, UGC video, freelance'

  // Run Gemini and Claude searches in parallel
  // Rotate focus areas daily so we don't repeat the same sources every day
  const dayOfWeek = new Date().getDay() // 0=Sun, 1=Mon, ...
  const focusAreas = [
    'brand design venture studios CPG pre-launch founders packaging designer',
    'UGC creator paid campaigns collabstr billo brand video',
    'web design landing page small business freelance Upwork',
    'Korea beauty food startup brand identity packaging',
    'serial entrepreneurs consumer brand new SKU product launch',
  ]
  const autoFocus = focusHint !== 'brand design, web/landing pages, UGC video, freelance'
    ? focusHint
    : focusAreas[dayOfWeek % focusAreas.length]

  const today = new Date().toISOString().split('T')[0]

  // ONLY Gemini searches — it has real Google Search tool and returns real URLs
  // Claude does NOT generate leads (it hallucinates URLs from training data)
  const geminiPrompt = `You help a freelance brand designer from Korea find real client leads today (${today}).

Services: brand identity $700-1200, packaging $400-800, landing page $500-1000, UGC video $75-200.

Use google_search to find REAL current job postings and opportunities. Search for:
1. site:upwork.com/jobs "packaging designer" OR "brand identity" OR "brand designer"
2. site:upwork.com/jobs "ugc creator" OR "ugc video" posted this week
3. site:upwork.com/jobs "landing page" small business
4. site:kickstarter.com food OR beverage OR beauty 2026
5. site:wefunder.com "consumer" OR "food" OR "beauty" 2026
6. site:beautyindependent.com 2026 new brand launch
7. site:bevnet.com launch 2026

For each result you find, return:
- company: brand/company name from the posting
- source_url: the EXACT URL Google returned (do not make up URLs)
- evidence_quote: exact quote ≤15 words from that page
- potential_service: what to offer and price
- next_step: exactly where to apply/message and opening line
- confidence: High or Medium

Return ONLY valid JSON array (15-20 items):
[{"company":"...","source_url":"https://...","evidence_quote":"...","potential_service":"...","next_step":"...","confidence":"High"}]`

  if (chat_id) await sendMessage(chat_id, '🔍 Ищу реальные объявления...')

  // Claude fallback: real company URLs + real platform search URLs only
  const claudeFallbackSystem = `You help a freelance brand designer from Korea find specific client leads.
Services: brand identity $700-1200, packaging $400-800, landing page $500-1000, UGC video $75-200.

CRITICAL URL RULES — only 2 types of URLs allowed:
1. Official company/brand website (e.g. revurge.com, launchlab.studio, startupcpg.com)
2. Platform search URL with specific query params that returns real results, e.g.:
   - https://www.upwork.com/nx/search/jobs/?q=packaging+designer&sort=recency
   - https://www.upwork.com/nx/search/jobs/?q=ugc+creator+video&sort=recency
   - https://www.upwork.com/nx/search/jobs/?q=landing+page+designer&sort=recency
   - https://collabstr.com/find-ugc-creators
   - https://www.kickstarter.com/discover/categories/food/small%20batch?sort=newest
   - https://wefunder.com/explore?category=consumer-goods
   - https://backerkit.com/c/feeds/coming_soon?category=food

NEVER invent: specific job posting URLs, /in/person-name LinkedIn profiles, /campaigns/xyz, /projects/abc

For each lead include:
- company: specific brand name (not "packaging designer on Upwork")
- source_url: one of the 2 allowed URL types above
- evidence_quote: why they need help (from your knowledge of this company/platform)
- potential_service: specific service + price
- next_step: exact URL to visit + first message to send
- confidence: High / Medium

Return 15-20 leads as valid JSON array only.`

  const claudeFallbackUser = `Date: ${today}. Focus: ${autoFocus}. Find specific companies that need brand design, web, or UGC services. For venture studios and known CPG platforms, use their official URLs. For job platforms (Upwork, Collabstr, Kickstarter), use search URLs with specific query params.`

  const [geminiRaw, claudeFallbackRaw] = await Promise.allSettled([
    askGemini(geminiPrompt),
    askClaude(claudeFallbackSystem, claudeFallbackUser),
  ])

  // Parse results
  function parseLeads(raw: string): Record<string, unknown>[] {
    try {
      const match = raw.match(/\[[\s\S]*\]/)
      if (!match) return []
      return JSON.parse(match[0])
    } catch {
      return []
    }
  }

  const geminiLeads = geminiRaw.status === 'fulfilled' ? parseLeads(geminiRaw.value) : []
  const claudeLeads = claudeFallbackRaw.status === 'fulfilled' ? parseLeads(claudeFallbackRaw.value) : []

  // Gemini results take priority (real Google search), Claude fills the rest
  const allLeads = [...geminiLeads, ...claudeLeads]

  // Deduplicate by company name
  const seen = new Set<string>()
  const unique = allLeads.filter(l => {
    const key = (l.company as string ?? '').toLowerCase().trim()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })

  if (unique.length === 0) {
    const rawGemini = geminiRaw.status === 'fulfilled' ? geminiRaw.value.slice(0, 500) : String((geminiRaw as PromiseRejectedResult).reason)
    if (chat_id) await sendMessage(chat_id, '❌ Не удалось найти лиды. Попробуй позже.')
    return NextResponse.json({ found: 0, debug_gemini_raw: rawGemini })
  }

  // Claude synthesizes and scores the combined list
  const synthesisSystem = `You are filtering and improving a list of freelance leads for a brand designer from Korea.
Rules:
- Remove obvious duplicates (same company different name)
- Keep up to 20 best leads, sort by confidence (High first)
- Improve next_step to be maximally specific: exact URL to apply + opening message line
- Keep source_url exactly as given — do not change or invent URLs
- Add why_needs field if missing (1 sentence why they need help now)
Reply ONLY with valid JSON array.`

  const synthesisUser = `Here are ${unique.length} leads found by Gemini (real Google search results). Clean up duplicates, improve next_step specificity, sort High confidence first. Keep all source_urls unchanged. Return up to 20 best in same JSON format:
${JSON.stringify(unique, null, 2)}`

  let finalLeads = unique
  try {
    const synthesisRaw = await askClaude(synthesisSystem, synthesisUser)
    const parsed = parseLeads(synthesisRaw)
    if (parsed.length > 0) finalLeads = parsed
  } catch {
    // keep original if synthesis fails
  }

  // Write to Supabase
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  )

  const toInsert = finalLeads.map(l => ({
    company: l.company,
    source_url: l.source_url ?? '',
    evidence_quote: l.evidence_quote ?? '',
    why_needs_design: l.why_needs ?? '',
    potential_service: l.potential_service ?? '',
    next_step: l.next_step ?? '',
    confidence: (l.confidence as string) ?? 'Medium',
    status: 'pending',
    source: 'agent',
    verified_at: new Date().toISOString(),
  }))

  const { error } = await supabase.from('opportunities').insert(toInsert)

  if (error) {
    if (chat_id) await sendMessage(chat_id, `❌ Ошибка записи в трекер: ${error.message}`)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // Log agent run
  await supabase.from('agent_run_log').insert({
    agent: 'research-dual',
    status: 'success',
    proposals_created: finalLeads.length,
    notes: `Gemini: ${geminiLeads.length}, Claude: ${claudeLeads.length}, after dedup+synthesis: ${finalLeads.length}`,
  })

  if (chat_id) {
    const high = finalLeads.filter(l => l.confidence === 'High').length

    // Header message
    await sendMessage(chat_id,
      `🔍 <b>Лиды на ${today}</b> — ${finalLeads.length} шт (${high} High)\n─────────────────`
    )

    // Send leads in chunks of 5 to avoid Telegram message length limit
    const chunkSize = 5
    for (let i = 0; i < finalLeads.length; i += chunkSize) {
      const chunk = finalLeads.slice(i, i + chunkSize)
      const lines = chunk.map((l, idx) => {
        const num = i + idx + 1
        const badge = l.confidence === 'High' ? '🟢' : '🟡'
        const rawUrl = String(l.source_url ?? '')
        const url = rawUrl ? `\n🔗 <a href="${rawUrl}">${rawUrl.replace(/^https?:\/\//, '').slice(0, 60)}</a>` : ''
        return `${badge} <b>${num}. ${l.company}</b>\n💼 ${l.potential_service}\n👉 ${l.next_step}${url}`
      }).join('\n\n')
      await sendMessage(chat_id, lines)
    }
  }

  return NextResponse.json({ found: finalLeads.length, leads: finalLeads })
}
