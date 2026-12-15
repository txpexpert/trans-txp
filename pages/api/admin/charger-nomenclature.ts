// pages/api/admin/charger-nomenclature.ts
// ─────────────────────────────────────────────────────────────────────────────
// Chargement (ou rechargement complet) des tables de la Bibliothèque
// « Tarif & SH » (notes explicatives de Bruxelles et avis de l’OMD, migration 0014) :
//   notes      → public.notes_explicatives_sh            (data/nomenclature/source/notes.json)
//   decisions  → public.decisions_classement_internationales (data/nomenclature/source/decisions.json)
//
//   GET                         → nombre de lignes en base et dans les fichiers
//   POST { table, lot }         → lot 0 : vide la table puis insère le premier lot ; lots suivants : insère
// Accès : super-administrateur (session backoffice).
// ─────────────────────────────────────────────────────────────────────────────
import type { NextApiRequest, NextApiResponse } from 'next'
import { getAdminSessionFromReq } from '../../../lib/adminAuth'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import notes from '../../../data/nomenclature/source/notes.json'
import decisions from '../../../data/nomenclature/source/decisions.json'

export const config = { maxDuration: 60 }

export const TAILLE_LOT = 250
const TABLES = {
  notes: { nom: 'notes_explicatives_sh', lignes: notes as Record<string, unknown>[] },
  decisions: { nom: 'decisions_classement_internationales', lignes: decisions as Record<string, unknown>[] },
} as const
type Cle = keyof typeof TABLES

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await getAdminSessionFromReq(req, 'backoffice')
  if (!admin) return res.status(401).json({ error: 'Session administrateur expirée : reconnectez-vous.' })
  const sb = supabaseAdmin()

  if (req.method === 'GET') {
    const etat: Record<string, { base: number | null; fichier: number; lots: number }> = {}
    for (const [cle, t] of Object.entries(TABLES)) {
      const { count } = await sb.from(t.nom).select('id', { count: 'exact', head: true })
      etat[cle] = { base: count ?? null, fichier: t.lignes.length, lots: Math.ceil(t.lignes.length / TAILLE_LOT) }
    }
    return res.status(200).json(etat)
  }

  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Method not allowed' }) }
  const { table, lot } = (req.body || {}) as { table?: string; lot?: number }
  if (!table || !(table in TABLES)) return res.status(400).json({ error: 'table « notes » ou « decisions » requise.' })
  const t = TABLES[table as Cle]
  const n = Number(lot) || 0
  const tranche = t.lignes.slice(n * TAILLE_LOT, (n + 1) * TAILLE_LOT)
  if (!tranche.length) return res.status(400).json({ error: 'Lot hors limites.' })

  if (n === 0) {
    const { error } = await sb.from(t.nom).delete().gte('id', 0)
    if (error) return res.status(500).json({ error: error.message })
  }
  const { error } = await sb.from(t.nom).insert(tranche)
  if (error) {
    console.error('[charger-nomenclature]', table, n, error.message)
    return res.status(500).json({ error: error.message })
  }
  return res.status(200).json({ table, lot: n, inseres: tranche.length, termine: (n + 1) * TAILLE_LOT >= t.lignes.length })
}
