// pages/backoffice/nomenclature.tsx
// ─────────────────────────────────────────────────────────────────────────────
// Chargement des Notes explicatives du SH et des décisions de classement
// internationales (Bibliothèque, /espaces/bibliotheque/tarif-sh).
// Les données viennent du dépôt (data/nomenclature/source) ; un clic recharge
// entièrement la table, par lots (pages/api/admin/charger-nomenclature.ts).
// ─────────────────────────────────────────────────────────────────────────────
import type { GetServerSideProps } from 'next'
import { useEffect, useState } from 'react'
import { requireAdminSSR } from '../../lib/adminAuth'
import BackofficeLayout from '../../components/BackofficeLayout'

export const getServerSideProps: GetServerSideProps = requireAdminSSR

type Etat = Record<'notes' | 'decisions', { base: number | null; fichier: number; lots: number }>
const NOMS = { notes: 'Notes explicatives du SH', decisions: 'Décisions de classement internationales' }

export default function BackofficeNomenclature() {
  const [etat, setEtat] = useState<Etat | null>(null)
  const [encours, setEncours] = useState<string | null>(null)
  const [msg, setMsg] = useState('')

  const lire = () => fetch('/api/admin/charger-nomenclature').then(r => r.json()).then(setEtat).catch(() => setMsg('Lecture impossible.'))
  useEffect(() => { lire() }, [])

  async function charger(table: 'notes' | 'decisions') {
    if (!etat) return
    setEncours(table); setMsg('')
    for (let lot = 0; lot < etat[table].lots; lot++) {
      setMsg(`${NOMS[table]} : lot ${lot + 1} sur ${etat[table].lots}…`)
      const r = await fetch('/api/admin/charger-nomenclature', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ table, lot }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg(`Erreur au lot ${lot + 1} : ${j.error || r.status}`); setEncours(null); return }
    }
    setMsg(`${NOMS[table]} : chargement terminé.`); setEncours(null); lire()
  }

  return (
    <BackofficeLayout title="Nomenclature SH">
      <div style={{ maxWidth: 760 }}>
        <p style={{ color: '#5b6168', marginTop: 0 }}>
          Tables de la page Bibliothèque « Tarif & SH » (notes explicatives de Bruxelles et avis de l’OMD).
          Un chargement vide la table puis la remplit à partir des fichiers du site. Il ne touche pas aux décisions marocaines.
        </p>
        {(['notes', 'decisions'] as const).map(t => (
          <div key={t} style={{ border: '1px solid #e3e6e8', borderRadius: 10, padding: 18, marginBottom: 14, display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 280px' }}>
              <b>{NOMS[t]}</b>
              <div style={{ fontSize: 14, color: '#5b6168' }}>
                {etat ? `En base : ${etat[t].base ?? '—'} lignes · fichier : ${etat[t].fichier} lignes` : 'Lecture…'}
              </div>
            </div>
            <button disabled={!etat || !!encours} onClick={() => charger(t)}
              style={{ padding: '10px 18px', borderRadius: 8, border: 0, background: '#0b5d63', color: '#fff', fontWeight: 600, cursor: 'pointer', opacity: encours ? .6 : 1 }}>
              {etat && etat[t].base ? 'Recharger' : 'Charger'}
            </button>
          </div>
        ))}
        {msg && <p role="status" style={{ fontSize: 14 }}>{msg}</p>}
      </div>
    </BackofficeLayout>
  )
}
