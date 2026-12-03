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
  const geminiPrompt = `
${PROFILE}

Сегодня: ${today}
Используй google_search чтобы найти КОНКРЕТНЫЕ активные объявления прямо сейчас.
ФОКУС: ${autoFocus}

Выполни несколько поисковых запросов, например:
- site:upwork.com/jobs "packaging designer" OR "brand identity"
- site:upwork.com/jobs "ugc creator" OR "ugc video"
- site:upwork.com/jobs "landing page" OR "website designer"
- site:kickstarter.com/projects food OR beverage 2026
- site:backerkit.com coming soon food
- site:wefunder.com consumer food OR beauty 2026
- site:collabstr.com ugc campaign 2026
- site:beautyindependent.com "new brand" 2026
- site:bevnet.com "launches" 2026
- "brand designer" OR "packaging designer" site:linkedin.com/jobs

ВАЖНО:
- source_url должна быть реальной ссылкой которую ты нашёл через поиск — НИКОГДА не выдумывай URL
- Если поиск не нашёл конкретную страницу — не включай этот лид вообще
- evidence_quote — точная цитата из найденной страницы

Для каждого найденного объявления:
- company: название компании/бренда из объявления
- source_url: ТОЧНАЯ ссылка которую вернул Google (проверенная)
- evidence_quote: цитата ≤20 слов из этой страницы
- why_needs: почему им нужна помощь
- potential_service: какую услугу предложить и цена
- next_step: куда писать и первая фраза
- confidence: High / Medium

Найди 15-20 реальных объявлений. Отвечай ТОЛЬКО JSON:
[{"company":"...","source_url":"https://...","evidence_quote":"...","why_needs":"...","potential_service":"...","next_step":"...","confidence":"High"}]
`

  if (chat_id) await sendMessage(chat_id, '🔍 Ищу реальные объявления через Google (Gemini)...')

  const geminiRaw = await Promise.allSettled([askGemini(geminiPrompt)])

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

  const geminiLeads = geminiRaw[0].status === 'fulfilled' ? parseLeads(geminiRaw[0].value) : []

  // Deduplicate by company name
  const seen = new Set<string>()
  const unique = geminiLeads.filter(l => {
    const key = (l.company as string ?? '').toLowerCase().trim()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })

  if (unique.length === 0) {
    if (chat_id) await sendMessage(chat_id, '❌ Не удалось найти лиды. Попробуй позже.')
    return NextResponse.json({ found: 0 })
  }

  // Claude synthesizes and scores the combined list
  const synthesisSystem = `${PROFILE}
Ты проверяешь и улучшаешь список лидов найденных агентами.
Правила:
- Убирай дубликаты по смыслу (одна компания под разными именами)
- Убирай лиды где source_url ведёт на главную платформы (upwork.com, collabstr.com) без конкретного объявления — исключение если это реальный сайт компании
- Оставляй до 20 лучших, отсортируй по confidence (High первыми)
- Улучши next_step — он должен быть максимально конкретным: куда именно написать + первая фраза
Отвечай ТОЛЬКО валидным JSON массивом.`

  const synthesisUser = `Вот ${unique.length} возможностей от двух агентов. Проверь, улучши next_step, убери дубликаты и лиды без конкретного URL. Верни лучшие 20 в том же JSON формате:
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
    notes: `Gemini: ${geminiLeads.length}, after dedup+synthesis: ${finalLeads.length}`,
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
