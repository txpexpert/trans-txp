// pages/api/nomenclature/[...chemin].ts
// ─────────────────────────────────────────────────────────────────────────────
// Qualifier, outil 04 « Tarif & SH » (notes explicatives de Bruxelles et avis de l’OMD).
// Protection anti-extraction : un seul passage par appel.
//
//   GET /api/nomenclature/sommaire                 → codes et libellés (aucun texte de note)
//   GET /api/nomenclature/decisions                → désignations des décisions (aucun texte)
//   GET /api/nomenclature/passage?type=…&code=…    → UN passage : position | cg | section | decision
//
// Contrôles : automates déclarés et appels d'un autre site refusés ; rafales limitées
// (lib/decisionsGuard.ts, Upstash) ; quotas horaire et journalier, journal et blocage
// en base (fonction nomenclature_passage, migration 0014). Abonné (lib/compteAbonne.ts) :
// quota élevé. Réponses jamais mises en cache ni indexées.
// ─────────────────────────────────────────────────────────────────────────────
import type { NextApiRequest, NextApiResponse } from 'next'
import crypto from 'crypto'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { compteAbonne } from '../../../lib/compteAbonne'
import { checkRate } from '../../../lib/decisionsGuard'
import sommaire from '../../../data/nomenclature/sommaire.json'
import decisionsListe from '../../../data/nomenclature/decisions_liste.json'

const TYPES: Record<string, RegExp> = {
  position: /^\d{4}$/,
  cg: /^\d{2}$/,
  section: /^[IVX]{1,5}$/,
  decision: /^\d{3,6}(\.\d{1,4}){2,4}$/,
}
const AUTOMATES = /bot|crawl|spider|scrap|curl|wget|python|httpx|axios|node-fetch|go-http|java\/|headless|phantom|selenium|puppeteer|playwright/i

function refuser(res: NextApiResponse, statut: number, erreur: string) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex, noarchive')
  return res.status(statut).json({ erreur })
}

function cleIp(req: NextApiRequest): string {
  const fwd = req.headers['x-forwarded-for']
  const ip = (Array.isArray(fwd) ? fwd[0] : (fwd || '').split(',')[0]).trim() || String(req.headers['x-real-ip'] || 'inconnu')
  const sel = process.env.NESH_SEL || process.env.SUPABASE_SERVICE_KEY || ''
  return 'ip:' + crypto.createHash('sha256').update(sel + ip).digest('hex').slice(0, 32)
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return refuser(res, 405, 'methode') }
  const chemin = ([] as string[]).concat(req.query.chemin || [])
  const action = chemin[0]

  const ua = String(req.headers['user-agent'] || '')
  if (!ua || AUTOMATES.test(ua)) return refuser(res, 403, 'acces')
  if (req.headers['x-nesh'] !== '1') return refuser(res, 403, 'acces')
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin') return refuser(res, 403, 'acces')

  if (action === 'sommaire' || action === 'decisions') {
    res.setHeader('Cache-Control', 'private, max-age=3600')
    res.setHeader('X-Robots-Tag', 'noindex')
    return res.status(200).json(action === 'sommaire' ? sommaire : decisionsListe)
  }
  if (action !== 'passage') return refuser(res, 404, 'absent')

  const type = String(req.query.type || '')
  const code = String(req.query.code || '')
  if (!TYPES[type] || !TYPES[type].test(code)) return refuser(res, 400, 'requete')

  const rafale = await checkRate(req, 'nomenclature')
  if (!rafale.ok) { res.setHeader('Retry-After', '60'); return refuser(res, 429, 'quota') }

  const compte = await compteAbonne(req).catch(() => null)
  const client = compte ? 'u:' + compte.id : cleIp(req)
  const { data, error } = await supabaseAdmin().rpc('nomenclature_passage', {
    p_client: client, p_abonne: !!compte?.abonne, p_type: type, p_code: code,
  })
  if (error) {
    console.error('[nomenclature]', error.message)
    return refuser(res, 502, 'indisponible')
  }
  const d = data as Record<string, unknown> | null
  if (d?.erreur === 'quota') { res.setHeader('Retry-After', '600'); return refuser(res, 429, 'quota') }
  if (d?.erreur === 'absent' || !d) return refuser(res, 404, 'absent')
  if (d.erreur) return refuser(res, 400, String(d.erreur))

  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex, noarchive')
  return res.status(200).json(d)
}
