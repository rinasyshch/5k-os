import { NextRequest, NextResponse } from 'next/server'

// Called by Vercel Cron every morning at 00:00 UTC = 09:00 KST
export async function GET(req: NextRequest) {
  // Verify it's a Vercel cron call
  const authHeader = req.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!chatId) {
    return NextResponse.json({ error: 'TELEGRAM_CHAT_ID not set' }, { status: 500 })
  }

  // Call the existing research endpoint
  const baseUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'https://5k-os-iota.vercel.app'

  const res = await fetch(`${baseUrl}/api/agent/research`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.AGENT_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ chat_id: Number(chatId) }),
  })

  const data = await res.json().catch(() => ({}))
  return NextResponse.json({ ok: res.ok, ...data })
}
