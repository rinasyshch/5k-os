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

  const geminiPrompt = `
${PROFILE}

Сегодня: ${new Date().toISOString().split('T')[0]}
Используй Google Search чтобы найти реальные свежие возможности.
ФОКУС СЕГОДНЯ: ${autoFocus}

Обязательно ищи на конкретных источниках из стратегии (backerkit, kickstarter, startupcpg, collabstr, upwork, beautyindependent, bevnet, LinkedIn и т.д.)

Найди 5-8 конкретных возможностей. Для каждой укажи:
- company: название компании/проекта/бренда или имя клиента
- source_url: реальная ссылка где ты это нашёл (не выдумывай!)
- evidence_quote: цитата ≤25 слов с этой страницы подтверждающая потребность
- why_needs: почему им нужна помощь прямо сейчас
- potential_service: какую услугу предложить и примерная цена
- next_step: конкретное первое действие (куда написать, что сказать)
- confidence: High/Medium (Low — не включай)
- category: brand_design / web / ugc

Отвечай ТОЛЬКО валидным JSON массивом:
[{"company":"...","source_url":"...","evidence_quote":"...","why_needs":"...","potential_service":"...","next_step":"...","confidence":"High","category":"brand_design"}]
`

  const claudeSystem = `${PROFILE}

Ты агент по поиску клиентов. Ищи реальные актуальные лиды.
ФОКУС СЕГОДНЯ: ${autoFocus}

Используй знания о конкретных платформах из профиля — называй реальные компании, бренды, профили на Upwork/Collabstr/Kickstarter которые соответствуют критериям.
Не выдумывай несуществующие компании — лучше назови реальный тип лида с конкретным источником для поиска.

Найди 5-8 конкретных возможностей. Отвечай ТОЛЬКО валидным JSON массивом:
[{"company":"...","source_url":"...","evidence_quote":"...","why_needs":"...","potential_service":"...","next_step":"...","confidence":"High","category":"brand_design"}]`

  const claudeUser = `Найди актуальные возможности. Дата: ${new Date().toISOString().split('T')[0]}. Фокус: ${autoFocus}. Называй конкретные компании, бренды, профили с реальными ссылками на источники.`

  if (chat_id) await sendMessage(chat_id, '🔍 Запускаю двойной поиск (Gemini + Claude)...')

  const [geminiRaw, claudeRaw] = await Promise.allSettled([
    askGemini(geminiPrompt),
    askClaude(claudeSystem, claudeUser),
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
  const claudeLeads = claudeRaw.status === 'fulfilled' ? parseLeads(claudeRaw.value) : []

  // Combine and deduplicate by company name
  const allLeads = [...geminiLeads, ...claudeLeads]
  const seen = new Set<string>()
  const unique = allLeads.filter(l => {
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
Ты анализируешь список потенциальных лидов и выбираешь лучшие.
Критерии: реальная компания, платёжеспособность, соответствие услугам, доступность для контакта.
Отвечай ТОЛЬКО валидным JSON массивом.`

  const synthesisUser = `Вот ${unique.length} найденных возможностей (из двух агентов).
Оцени каждую, убери слабые (confidence=Low без явной причины), улучши описание.
Верни финальный список в том же JSON формате:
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
    category: (l.category as string) ?? 'brand_design',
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
    const categoryEmoji: Record<string, string> = { brand_design: '🎨', web: '🌐', ugc: '📹' }

    const lines = finalLeads.slice(0, 6).map((l, i) => {
      const emoji = categoryEmoji[(l.category as string) ?? ''] ?? '🔍'
      const url = l.source_url ? `\n   🔗 ${l.source_url}` : ''
      return `${i + 1}. ${emoji} <b>${l.company}</b>\n   ${l.potential_service}\n   👉 ${l.next_step}${url}`
    }).join('\n\n')

    await sendMessage(chat_id,
      `✅ <b>Найдено ${finalLeads.length} лидов</b> (${high} High)\n\n${lines}\n\n→ Все в трекере: Opportunities`
    )
  }

  return NextResponse.json({ found: finalLeads.length, leads: finalLeads })
}
