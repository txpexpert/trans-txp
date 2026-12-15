// components/Nomenclature.tsx — Bibliothèque, « Tarif & SH » (/espaces/bibliotheque/tarif-sh) :
// selon les notes explicatives de Bruxelles (SH) et les avis de l'OMD.
// Deux onglets : Notes explicatives (par chapitre et par position) et Décisions internationales
// (avis de l'OMD et décisions suisses). Même mise en page que les étapes et les Textes officiels :
// tuiles à gauche, passage au centre (classes x-esp-*).
// Anti-extraction : les listes ne contiennent que des codes et des libellés ; le texte n'est demandé
// au serveur qu'à l'ouverture d'un passage, un seul à la fois (pages/api/nomenclature/[...chemin].ts).
// Adresses : #ch-04 (chapitre), #p-0404 (note), #cg-04, #s-XVI, #decisions, #dc-85, #dp-8544,
// #d-710108-24-2024-6 (décision), #liste-omd | #liste-suisse | #liste-toutes.
import Link from 'next/link'
import { Fragment, ReactNode, useEffect, useMemo, useState } from 'react'
import SiteShell from './SiteShell'

type Position = { code: string; libelle: string; sp: string[] }
type Chapitre = { numero: number; disponible: boolean; titre?: string; edition?: string; cg?: boolean; positions?: Position[]; section?: string }
type Section = { section: string; titre: string; chapitres_de: number; chapitres_a: number; considerations_disponibles: boolean; chapitres: Chapitre[] }
type Sommaire = { source: string; source_decisions: string; sections: Section[] }
type Ligne = [string, string, 'OMD' | 'Suisse', string, string, number]   // désignation, référence, source, positions, mots-clés, chapitre
type Filtre = 'tous' | 'OMD' | 'Suisse'

const API = '/api/nomenclature'
const two = (n: number) => String(n).padStart(2, '0')
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const did = (r: string) => 'd-' + r.replace(/\./g, '-')
const pl = (n: number, s: string) => `${n.toLocaleString('fr-FR')} ${s}${n > 1 ? 's' : ''}`
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const dateLisible = (d?: string) => { if (!d) return ''; const [j, m, y] = d.split('.'); return `${j === '1' ? '1er' : j} ${MOIS[+m - 1]} ${y}` }
const titreCourt = (s?: string) => (s || '').split(';')[0]

async function lire(chemin: string) {
  const r = await fetch(API + chemin, { credentials: 'same-origin', headers: { 'X-Nesh': '1' } })
  if (r.status === 429) throw Object.assign(new Error('quota'), { reprise: Math.ceil((Number(r.headers.get('Retry-After')) || 600) / 60) })
  if (!r.ok) throw new Error('absent')
  return r.json()
}

// ── Texte léger → éléments React (paragraphes, listes indentées, sous-titres, renvois cliquables) ──
function Liens({ t, pos }: { t: string; pos: Record<string, string> }) {
  const out: ReactNode[] = []
  let last = 0, k = 0
  const re = /n°s?\s[0-9.,\sàetou]+|\b(Chapitres?)\s(\d{1,2})\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(t))) {
    out.push(t.slice(last, m.index))
    if (m[1]) {
      const n = +m[2]
      out.push(n >= 1 && n <= 97 ? <Fragment key={k++}>{m[1]} <a href={`#ch-${two(n)}`}>{m[2]}</a></Fragment> : m[0])
    } else {
      const seg = m[0]; let l2 = 0; const re2 = /\b(\d{4})(?:\.\d{2,4})?\b/g; let c: RegExpExecArray | null
      while ((c = re2.exec(seg))) {
        out.push(seg.slice(l2, c.index))
        out.push(pos[c[1]] ? <a key={k++} href={`#p-${c[1]}`}>{c[0]}</a> : c[0])
        l2 = c.index + c[0].length
      }
      out.push(seg.slice(l2))
    }
    last = m.index + m[0].length
  }
  out.push(t.slice(last))
  return <>{out}</>
}
function Texte({ t, pos }: { t: string; pos: Record<string, string> }) {
  if (!t) return null
  return <>{t.split('\n\n').map((b, i) => {
    if (b.startsWith('### ')) return <h3 key={i} className="nx-st"><Liens t={b.slice(4)} pos={pos} /></h3>
    const ls = b.split('\n')
    if (ls.length > 1 || /^\s*(?:[a-z]{1,2}\)|[A-Z]\)|\d{1,2}\)|[ivxIVX]{1,5}\)|\d{1,2}°|[-–•]|[A-Z]\.)\s/.test(b))
      return <div key={i} className="nx-liste">{ls.map((l, j) => <div key={j} className="nx-li" style={{ paddingLeft: `${(l.match(/^ */)![0].length / 2) * 1.4}em` }}><Liens t={l.trim()} pos={pos} /></div>)}</div>
    return <p key={i}><Liens t={b} pos={pos} /></p>
  })}</>
}

export default function Nomenclature() {
  const [S, setS] = useState<Sommaire | null>(null)
  const [DL, setDL] = useState<Ligne[]>([])
  const [hash, setHash] = useState('')
  const [filtre, setFiltre] = useState<Filtre>('tous')
  const [passage, setPassage] = useState<any>(null)
  const [etat, setEtat] = useState<'' | 'charge' | 'quota' | 'absent'>('')
  const [reprise, setReprise] = useState(10)
  const [limite, setLimite] = useState(150)
  const [q, setQ] = useState('')
  const [erreurInit, setErreurInit] = useState(false)

  useEffect(() => {
    Promise.all([lire('/sommaire'), lire('/decisions')])
      .then(([s, d]) => { setS(s); setDL(d.decisions) })
      .catch(() => setErreurInit(true))
    const h = () => { setHash(decodeURIComponent(location.hash.slice(1))); setQ('') }
    h(); addEventListener('hashchange', h)
    return () => removeEventListener('hashchange', h)
  }, [])

  // Index dérivés (codes, libellés, désignations — aucun texte)
  const { CH, POS, DPOS, DCH, DREF } = useMemo(() => {
    const CH: Chapitre[] = S ? S.sections.flatMap(x => x.chapitres.map(c => ({ ...c, section: x.section }))) : []
    const POS: Record<string, string> = {}
    for (const c of CH) if (c.disponible) for (const p of c.positions!) POS[p.code] = p.libelle
    const DPOS: Record<string, Ligne[]> = {}, DCH: Record<number, Ligne[]> = {}, DREF: Record<string, Ligne> = {}
    for (const r of DL) {
      DREF[r[1]] = r
      for (const p of r[3].split(',').filter(Boolean)) (DPOS[p] = DPOS[p] || []).push(r)
      for (const c of r[3] ? Array.from(new Set(r[3].split(',').map(p => +p.slice(0, 2)))) : [r[5]]) (DCH[c] = DCH[c] || []).push(r)
    }
    return { CH, POS, DPOS, DCH, DREF }
  }, [S, DL])

  // Route courante
  const route = useMemo(() => {
    let m: RegExpMatchArray | null
    const h = hash
    if ((m = h.match(/^ch-(\d{2})$/))) return { tab: 'notes', vue: 'ch', n: +m[1] }
    if ((m = h.match(/^p-(\d{4})$/))) return { tab: 'notes', vue: 'p', n: +m[1].slice(0, 2), code: m[1] }
    if ((m = h.match(/^cg-(\d{2})$/))) return { tab: 'notes', vue: 'cg', n: +m[1], code: m[1] }
    if ((m = h.match(/^s-([IVX]+)$/))) return { tab: 'notes', vue: 's', code: m[1] }
    if (h === 'decisions') return { tab: 'dec', vue: 'dhome' }
    if ((m = h.match(/^liste-(omd|suisse|toutes)$/))) return { tab: 'dec', vue: 'liste', code: m[1] }
    if ((m = h.match(/^dc-(\d{2})$/))) return { tab: 'dec', vue: 'dc', n: +m[1] }
    if ((m = h.match(/^dp-(\d{4})$/))) return { tab: 'dec', vue: 'dp', n: +m[1].slice(0, 2), code: m[1] }
    if ((m = h.match(/^d-([\d-]+)$/))) { const ref = m[1].replace(/-/g, '.'); const r = DREF[ref]; const p = r?.[3].split(',')[0]; return { tab: 'dec', vue: 'd', code: ref, pos: p, n: p ? +p.slice(0, 2) : r?.[5] } }
    return { tab: 'notes', vue: 'home' }
  }, [hash, DREF])

  useEffect(() => { if (route.vue === 'liste') setFiltre(({ omd: 'OMD', suisse: 'Suisse', toutes: 'tous' } as const)[route.code as 'omd']) }, [route.vue, route.code])
  useEffect(() => { setLimite(150) }, [hash])

  // Chargement d'un seul passage
  useEffect(() => {
    const type = route.vue === 'p' ? 'position' : route.vue === 'cg' ? 'cg' : route.vue === 's' ? 'section' : route.vue === 'd' ? 'decision' : null
    setPassage(null)
    if (!type || !S) { setEtat(''); return }
    setEtat('charge')
    lire(`/passage?type=${type}&code=${encodeURIComponent(route.code!)}`)
      .then(p => { setPassage(p); setEtat('') })
      .catch((e: any) => { if (e.message === 'quota') { setReprise(e.reprise || 10); setEtat('quota') } else setEtat('absent') })
    if (typeof window !== 'undefined') window.scrollTo(0, 0)
  }, [route.vue, route.code, S])

  // Toute copie d'un extrait emporte sa source
  useEffect(() => {
    const f = (e: ClipboardEvent) => {
      const sel = window.getSelection(); const art = sel?.anchorNode?.parentElement?.closest('[data-ref]') as HTMLElement | null
      if (!art || !sel?.toString()) return
      e.clipboardData?.setData('text/plain', `${sel.toString()}\n\nSource : ${art.dataset.ref} — Import-eXPert, consulté le ${new Date().toLocaleDateString('fr-FR')}.`)
      e.preventDefault()
    }
    document.addEventListener('copy', f)
    return () => document.removeEventListener('copy', f)
  }, [])

  const okF = (d: Ligne) => filtre === 'tous' || d[2] === filtre
  const chap = route.n ? CH.find(c => c.numero === route.n) : undefined
  const aujourdhui = typeof window !== 'undefined' ? new Date().toLocaleDateString('fr-FR') : ''

  // ── Recherche (codes, libellés, désignations) ──
  const resultats = useMemo(() => {
    const v = q.trim(); if (!v || !S) return null
    const code = v.replace(/\s/g, '').match(/^(\d{2,4})/)
    if (code) {
      const c = code[1]
      return {
        P: Object.keys(POS).filter(p => p.startsWith(c)).slice(0, 15),
        D: DL.filter(d => d[3].split(',').some(p => p.startsWith(c))).slice(0, 20),
      }
    }
    const w = norm(v).split(/\s+/).filter(x => x.length > 1)
    if (!w.length) return null
    return {
      P: Object.keys(POS).filter(p => w.every(x => norm(p + ' ' + POS[p]).includes(x))).slice(0, 12),
      D: DL.filter(d => w.every(x => norm(d[0] + ' ' + d[4]).includes(x))).slice(0, 20),
    }
  }, [q, S, POS, DL])

  const tuileChap = (c: Chapitre, dec: boolean) => {
    if (dec) {
      const n = (DCH[c.numero] || []).filter(okF).length
      if (!n) return null
      return <a key={c.numero} href={`#dc-${two(c.numero)}`} className="x-esp-tile" aria-current={route.n === c.numero ? 'true' : undefined}>
        <span className="x-esp-n">{two(c.numero)}</span><span className="x-esp-tx"><b>{titreCourt(c.titre) || `Chapitre ${c.numero}`}</b><small>{pl(n, 'décision')}</small></span></a>
    }
    if (!c.disponible) return null
    return <a key={c.numero} href={`#ch-${two(c.numero)}`} className="x-esp-tile" aria-current={route.n === c.numero ? 'true' : undefined}>
      <span className="x-esp-n">{two(c.numero)}</span><span className="x-esp-tx"><b>{titreCourt(c.titre)}</b></span></a>
  }

  // ── Colonne de gauche ──
  function Gauche() {
    if (!S) return null
    if (route.tab === 'notes' && chap && chap.disponible) {
      return <>
        <div className="x-esp-side-hd"><span>Chapitre {chap.numero}</span><span>{chap.positions!.length}</span></div>
        <a href="#notes" className="x-esp-tile"><span className="x-esp-n">←</span><span className="x-esp-tx"><b>Tous les chapitres</b></span></a>
        {chap.cg && <a href={`#cg-${two(chap.numero)}`} className="x-esp-tile" aria-current={route.vue === 'cg' ? 'true' : undefined}><span className="x-esp-n">{two(chap.numero)}</span><span className="x-esp-tx"><b>Considérations générales du chapitre</b></span></a>}
        {chap.positions!.map(p => {
          const k = (DPOS[p.code] || []).length
          return <a key={p.code} href={`#p-${p.code}`} className="x-esp-tile" aria-current={route.code === p.code ? 'true' : undefined}>
            <span className="x-esp-n">{p.code}</span><span className="x-esp-tx"><b>{p.libelle.length > 110 ? p.libelle.slice(0, 108) + '…' : p.libelle}</b>{k ? <small>{pl(k, 'décision')}</small> : null}</span></a>
        })}
      </>
    }
    if (route.tab === 'dec' && (route.vue === 'dc' || route.vue === 'dp' || route.vue === 'd') && chap) {
      const liste = (route.vue === 'dp' ? DPOS[route.code!] || [] : route.vue === 'd' && route.pos ? DPOS[route.pos] || [] : DCH[chap.numero] || []).filter(okF)
      return <>
        <div className="x-esp-side-hd"><span>{route.vue === 'dc' ? `Chapitre ${chap.numero}` : `Position ${route.vue === 'dp' ? route.code : route.pos}`}</span><span>{liste.length}</span></div>
        <a href={route.vue === 'dc' ? '#decisions' : `#dc-${two(chap.numero)}`} className="x-esp-tile"><span className="x-esp-n">←</span><span className="x-esp-tx"><b>{route.vue === 'dc' ? 'Toutes les décisions' : `Tout le chapitre ${chap.numero}`}</b></span></a>
        {liste.map(d => <a key={d[1]} href={'#' + did(d[1])} className="x-esp-tile" aria-current={route.code === d[1] ? 'true' : undefined}>
          <span className="x-esp-n">{d[3].split(',')[0] || '—'}</span><span className="x-esp-tx"><b>{d[0]}</b><small>{d[2] === 'OMD' ? 'Avis OMD' : 'Décision suisse'}</small></span></a>)}
      </>
    }
    const dec = route.tab === 'dec'
    return <>
      <div className="x-esp-side-hd"><span>{dec ? 'Chapitres' : 'Sections et chapitres'}</span><span /></div>
      {S.sections.map(s => {
        const tuiles = s.chapitres.map(c => tuileChap({ ...c, section: s.section }, dec)).filter(Boolean)
        const sec = !dec && s.considerations_disponibles
        if (!tuiles.length && !sec) return null
        return <Fragment key={s.section}>
          <div className="nx-sec">Section {s.section} · {titreCourt(s.titre)}</div>
          {sec && <a href={`#s-${s.section}`} className="x-esp-tile" aria-current={route.code === s.section ? 'true' : undefined}><span className="x-esp-n">{s.section}</span><span className="x-esp-tx"><b>Considérations générales de la section</b></span></a>}
          {tuiles}
        </Fragment>
      })}
    </>
  }

  const Filtres = () => <div className="x-tabs nx-filtres" role="group" aria-label="Source">
    {([['tous', 'Toutes'], ['OMD', 'Avis OMD'], ['Suisse', 'Décisions suisses']] as [Filtre, string][]).map(([k, l]) =>
      <button key={k} className={'x-tab' + (filtre === k ? ' on' : '')} aria-pressed={filtre === k}
        onClick={() => { setFiltre(k); if (route.vue === 'liste') location.hash = 'liste-' + { tous: 'toutes', OMD: 'omd', Suisse: 'suisse' }[k] }}>
        {l} <span className="nx-mut">{DL.filter(d => k === 'tous' || d[2] === k).length.toLocaleString('fr-FR')}</span></button>)}
  </div>
  const AVERT = <p className="nx-note">Les <b>avis OMD</b> s'appliquent tels quels au code SH à 6 chiffres. Les <b>décisions suisses</b> sont des précédents classés dans le tarif suisse à 8 chiffres : seuls les 6 premiers chiffres sont communs au Maroc.</p>
  const Filigrane = ({ r }: { r: string }) => <div className="nx-wm">Extrait consulté sur Import-eXPert le {aujourdhui} · {r} · reproduction et extraction automatisée interdites.</div>
  const Ligne = ({ d }: { d: Ligne }) => <a href={'#' + did(d[1])} className="nx-ligne"><b>{d[3].split(',')[0] || '—'}</b><span>{d[0]}</span><i className={'nx-tag' + (d[2] === 'OMD' ? ' omd' : '')}>{d[2] === 'OMD' ? 'Avis OMD' : 'Suisse'}</i></a>

  // ── Centre ──
  function Centre() {
    if (erreurInit) return <div className="x-txt-alerte" role="alert">Le contenu n'a pas pu être chargé. Rechargez la page.</div>
    if (!S) return <div className="x-esp-intro"><p className="x-lead" style={{ margin: 0 }}>Chargement…</p></div>
    if (etat === 'quota') return <div className="x-esp-intro"><div className="x-eyebrow">Consultation suspendue</div>
      <h2 className="nx-h2">Limite de consultation atteinte</h2>
      <p className="x-lead" style={{ margin: 0 }}>Pour protéger ces contenus contre l'extraction automatique, le nombre de passages consultés est limité. La consultation reprend dans environ {reprise} minute{reprise > 1 ? 's' : ''}. Les abonnés disposent d'une limite plus élevée.</p>
      <p style={{ marginBottom: 0 }}><Link href="/tarifs">Voir les offres</Link></p></div>
    if (etat === 'absent') return <div className="x-esp-intro"><h2 className="nx-h2">Passage introuvable</h2><p style={{ margin: 0 }}>Vérifiez le code ou revenez à la liste.</p></div>
    if (etat === 'charge') return <div className="x-esp-intro"><p style={{ margin: 0 }}>Chargement du passage…</p></div>

    const v = route.vue
    if (v === 'home') return <div className="x-esp-intro">
      <div className="x-eyebrow">Notes explicatives</div>
      <h2 className="nx-h2">Ce que couvre chaque position du Système harmonisé</h2>
      <p className="x-lead">Choisissez un chapitre, puis la position qui vous concerne : sa note s'affiche seule, avec ses sous-positions et les décisions de classement qui s'y rattachent.</p>
      <div className="nx-stats"><div><strong>{CH.filter(c => c.disponible).length}</strong>chapitres</div><div><strong>{Object.keys(POS).length.toLocaleString('fr-FR')}</strong>positions commentées</div><div><strong>{S.sections.filter(s => s.considerations_disponibles).length}</strong>notes de section</div></div>
      <p className="nx-src">{S.source}</p></div>

    if (v === 'ch' && chap) return chap.disponible ? <div className="x-esp-intro">
      <div className="x-eyebrow">Section {chap.section} · Chapitre {chap.numero}</div>
      <h2 className="nx-h2">{chap.titre}</h2>
      <p className="x-lead">{pl(chap.positions!.length, 'position')} · état au {dateLisible(chap.edition)}. Choisissez dans la colonne de gauche la position à lire.</p>
      {(DCH[chap.numero] || []).length ? <a className="nx-xref" href={`#dc-${two(chap.numero)}`}>{pl((DCH[chap.numero] || []).length, 'décision')} internationale{(DCH[chap.numero] || []).length > 1 ? 's' : ''} pour ce chapitre →</a> : null}
    </div> : <div className="x-esp-intro"><h2 className="nx-h2">Chapitre {chap.numero}</h2><p>Les notes explicatives de ce chapitre ne sont pas disponibles.</p>
      {(DCH[chap.numero] || []).length ? <a className="nx-xref" href={`#dc-${two(chap.numero)}`}>Voir ses {pl((DCH[chap.numero] || []).length, 'décision')} →</a> : null}</div>

    if (v === 'p' && passage) {
      const k = DPOS[route.code!] || [], o = k.filter(d => d[2] === 'OMD').length
      const ps = chap?.positions || [], i = ps.findIndex(x => x.code === route.code)
      return <article className="x-esp-outil" data-ref={`Note explicative du SH, position ${route.code}`}>
        <div className="x-txt-avert">Note explicative · position {route.code} · état au {dateLisible(passage.edition)}</div>
        <header className="x-txt-hd"><div className="x-eyebrow">Chapitre {route.n} · {titreCourt(chap?.titre)}</div><h1><span className="nx-code">{route.code}</span> {passage.libelle}</h1>
          {k.length ? <a className="nx-xref" href={`#dp-${route.code}`}>{pl(k.length, 'décision')} de classement internationale{k.length > 1 ? 's' : ''}{o ? ` · dont ${o} avis OMD` : ''} →</a> : null}</header>
        <div className="x-txt-corps nx-corps"><Texte t={passage.texte} pos={POS} />
          {passage.sous_positions.map((s: any) => <div key={s.codes} className="nx-sp"><b>Sous-position{/,|et/.test(s.codes) ? 's' : ''} {s.codes}</b><Texte t={s.texte} pos={POS} /></div>)}
          <Filigrane r={`Note explicative du SH, position ${route.code}`} />
          <nav className="nx-pn">{ps[i - 1] ? <a href={`#p-${ps[i - 1].code}`}>← {ps[i - 1].code}</a> : <span />}{ps[i + 1] ? <a href={`#p-${ps[i + 1].code}`}>{ps[i + 1].code} →</a> : null}</nav>
        </div></article>
    }
    if ((v === 'cg' || v === 's') && passage) {
      const ref = v === 'cg' ? `Considérations générales du chapitre ${route.n}` : `Considérations générales de la section ${route.code}`
      return <article className="x-esp-outil" data-ref={ref}>
        <div className="x-txt-avert">{ref} · état au {dateLisible(passage.edition)}</div>
        <header className="x-txt-hd"><h1>{ref}</h1><p className="x-txt-meta">{passage.titre}</p></header>
        <div className="x-txt-corps nx-corps"><Texte t={passage.texte} pos={POS} /><Filigrane r={ref} /></div></article>
    }

    if (v === 'dhome') {
      const omd = DL.filter(d => d[2] === 'OMD').slice().sort((a, b) => (+b[1].split('.')[2] - +a[1].split('.')[2]) || (+b[1].split('.')[1] - +a[1].split('.')[1])).slice(0, 12)
      return <div className="x-esp-intro">
        <div className="x-eyebrow">Décisions internationales</div>
        <h2 className="nx-h2">Des produits réels, décrits et classés</h2>
        <p className="x-lead">Pour vérifier un classement par analogie. Ces décisions complètent les décisions marocaines du module <Link href="/modules/decisions-classement">Décisions de classement</Link>.</p>
        <div className="nx-stats"><a href="#liste-toutes"><strong>{DL.length.toLocaleString('fr-FR')}</strong>décisions</a><a href="#liste-omd"><strong>{DL.filter(d => d[2] === 'OMD').length}</strong>avis OMD</a><a href="#liste-suisse"><strong>{DL.filter(d => d[2] === 'Suisse').length.toLocaleString('fr-FR')}</strong>décisions suisses</a></div>
        {AVERT}<Filtres />
        <h3 className="nx-h3">Avis OMD les plus récents</h3>
        <div className="nx-lignes">{omd.map(d => <Ligne key={d[1]} d={d} />)}</div>
        <p><a className="nx-xref" href="#liste-omd">Voir les {DL.filter(d => d[2] === 'OMD').length} avis OMD →</a> <a className="nx-xref" href="#liste-suisse">Voir les {DL.filter(d => d[2] === 'Suisse').length.toLocaleString('fr-FR')} décisions suisses →</a></p>
        <p className="nx-src">{S.source_decisions}</p></div>
    }
    if (v === 'liste') {
      const L = DL.filter(okF).slice().sort((a, b) => (a[3] || '9999').localeCompare(b[3] || '9999') || a[0].localeCompare(b[0], 'fr'))
      const vis = L.slice(0, limite)
      const groupes: [number, Ligne[]][] = []
      for (const d of vis) { const c = d[3] ? +d[3].slice(0, 2) : d[5]; const g = groupes[groupes.length - 1]; if (g && g[0] === c) g[1].push(d); else groupes.push([c, [d]]) }
      return <div className="x-esp-intro">
        <div className="x-eyebrow"><a href="#decisions">Décisions internationales</a></div>
        <h2 className="nx-h2">{{ OMD: "Avis de classement de l'OMD", Suisse: 'Décisions de classement suisses', tous: 'Toutes les décisions internationales' }[filtre]}</h2>
        <p className="x-txt-meta">{pl(L.length, 'décision')}, classées par position · ouvrez une décision pour lire son texte</p>
        {AVERT}<Filtres />
        {groupes.map(([c, l]) => <Fragment key={c}><h3 className="nx-h3"><a href={`#dc-${two(c)}`}>Chapitre {c}{CH.find(x => x.numero === c)?.titre ? ' · ' + titreCourt(CH.find(x => x.numero === c)!.titre) : ''}</a></h3>
          <div className="nx-lignes">{l.map(d => <Ligne key={d[1]} d={d} />)}</div></Fragment>)}
        {L.length > limite && <button className="x-btn x-btn-line" style={{ marginTop: 18 }} onClick={() => setLimite(limite + 150)}>Afficher {Math.min(150, L.length - limite)} de plus ({vis.length} sur {L.length.toLocaleString('fr-FR')})</button>}
      </div>
    }
    if ((v === 'dc' || v === 'dp') && chap) {
      const L = (v === 'dp' ? DPOS[route.code!] || [] : DCH[chap.numero] || []).filter(okF)
      const parPos: Record<string, number> = {}
      for (const d of L) for (const p of (d[3] ? d[3].split(',').filter(p => +p.slice(0, 2) === chap.numero) : ['—'])) parPos[p] = (parPos[p] || 0) + 1
      return <div className="x-esp-intro">
        <div className="x-eyebrow">Décisions internationales · Chapitre {chap.numero}</div>
        <h2 className="nx-h2">{v === 'dp' ? `Position ${route.code}` : (chap.titre || `Chapitre ${chap.numero}`)}</h2>
        {v === 'dp' && POS[route.code!] && <p className="x-txt-meta">{POS[route.code!]}</p>}
        <p className="x-lead">{pl(L.length, 'décision')}. Ouvrez une décision dans la colonne de gauche pour lire son texte.</p>
        {v === 'dp' && POS[route.code!] && <a className="nx-xref" href={`#p-${route.code}`}>Lire la note explicative de la position {route.code} →</a>}
        {v === 'dc' && chap.disponible && <a className="nx-xref" href={`#ch-${two(chap.numero)}`}>Lire les notes explicatives du chapitre →</a>}
        {AVERT}<Filtres />
        {v === 'dc' && <div className="nx-lignes">{Object.keys(parPos).sort().map(p => <a key={p} href={p === '—' ? `#dc-${two(chap.numero)}` : `#dp-${p}`} className="nx-ligne"><b>{p}</b><span>{POS[p] || (p === '—' ? 'Ensemble du chapitre' : `Position ${p}`)}</span><i className="nx-mut">{pl(parPos[p], 'décision')}</i></a>)}</div>}
      </div>
    }
    if (v === 'd' && passage) {
      const d = passage
      return <article className="x-esp-outil" data-ref={`Décision de classement ${d.reference}`}>
        <div className="x-txt-avert">{d.source === 'OMD' ? 'Avis de classement de l\'OMD' : 'Décision de classement suisse'} · réf. {d.reference} · état au {dateLisible(d.edition)}</div>
        <header className="x-txt-hd"><div className="x-eyebrow">SH {d.sh6.join(', ') || '—'}{d.tarif_ch ? ` · tarif suisse ${d.tarif_ch}` : ''}</div>
          <h1>{d.designation}</h1>
          {route.pos && POS[route.pos] && <a className="nx-xref" href={`#p-${route.pos}`}>Note explicative de la position {route.pos} →</a>}</header>
        <div className="x-txt-corps nx-corps">
          {d.source !== 'OMD' && <p className="nx-note">Décision nationale suisse : un précédent utile, mais seul le code à 6 chiffres est commun au Maroc.{d.mention_suisse ? ' Le texte renvoie au droit suisse.' : ''}</p>}
          {d.description && <p><Liens t={d.description} pos={POS} /></p>}
          {d.mots_cles?.length ? <p className="nx-kw">{d.mots_cles.join(' · ')}</p> : null}
          <Filigrane r={`Décision de classement ${d.reference}`} />
        </div></article>
    }
    return null
  }

  return (
    <SiteShell title="Tarif & SH : notes explicatives de Bruxelles et avis de l'OMD | IXP-Import-eXPert"
      description="Notes explicatives du Système harmonisé par position et décisions de classement internationales (avis de l'OMD, décisions suisses), un passage à la fois.">
      <section className="x-sec-tight x-c-bibliotheque" style={{ paddingTop: 18 }}>
        <div className="x-wrap">
          <div className="nx-entete">
          <div className="x-crumb"><Link href="/plateforme">Plateforme</Link> / <Link href="/espaces/bibliotheque">Bibliothèque</Link> / <a href="#notes">Tarif &amp; SH</a></div>
          <h1 className="x-h1" style={{ fontSize: 'clamp(30px,3.6vw,44px)', margin: '6px 0 4px' }}>Tarif &amp; SH</h1>
          <p className="x-lead" style={{ margin: '0 0 4px' }}>Selon les notes explicatives de Bruxelles et les avis de l'OMD : la note de chaque position du Système harmonisé et les décisions de classement qui s'y rattachent.</p>
          </div>

          <div className="x-txt-form nx-recherche" role="search">
            <label htmlFor="q-nesh">Code SH ou mot-clé</label>
            <div className="x-txt-champ">
              <input id="q-nesh" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="ex. 8544, multiprise, lactosérum" autoComplete="off" maxLength={80} />
            </div>
            {resultats && <div className="nx-res">
              {resultats.P.length > 0 && <><div className="nx-res-hd">Notes explicatives</div>{resultats.P.map(p => <a key={p} href={`#p-${p}`}><b>{p}</b><span>{POS[p]}</span></a>)}</>}
              {resultats.D.length > 0 && <><div className="nx-res-hd">Décisions internationales</div>{resultats.D.map(d => <a key={d[1]} href={'#' + did(d[1])}><b>{d[3].split(',')[0] || '—'}</b><span>{d[0]} <small>{d[2] === 'OMD' ? 'Avis OMD' : 'Suisse'}</small></span></a>)}</>}
              {!resultats.P.length && !resultats.D.length && <p className="x-txt-vide">Rien ne correspond. Essayez un autre mot ou les 4 premiers chiffres du code.</p>}
            </div>}
          </div>

          <div className="x-tabs nx-onglets" role="tablist" aria-label="Contenu">
            <a role="tab" href="#notes" className={'x-tab' + (route.tab === 'notes' ? ' on' : '')} aria-selected={route.tab === 'notes'}>Notes explicatives</a>
            <a role="tab" href="#decisions" className={'x-tab' + (route.tab === 'dec' ? ' on' : '')} aria-selected={route.tab === 'dec'}>Décisions internationales</a>
          </div>

          <div className="x-esp" style={{ marginTop: 0 }}>
            <aside className="x-esp-side" aria-label="Navigation">{Gauche()}</aside>
            <div className="x-esp-centre" role="tabpanel">{Centre()}</div>
          </div>
        </div>
      </section>
      <style jsx global>{`
        html.ixp-cadre .nx-entete{display:none}
        .nx-recherche{position:relative;z-index:5}
        .nx-res{position:absolute;left:0;right:0;top:calc(100% + 6px);background:#fff;border:1px solid var(--x-line);border-radius:14px;max-height:60vh;overflow:auto;box-shadow:0 12px 30px -12px rgba(0,0,0,.25)}
        .nx-res-hd{padding:8px 16px 4px;font-family:var(--x-mono);font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--x-ink3);background:var(--cb)}
        .nx-res a{display:grid;grid-template-columns:4.5em 1fr;gap:10px;padding:9px 16px;border-bottom:1px solid var(--x-line);text-decoration:none;color:var(--x-ink);font-size:14.5px}
        .nx-res a:hover{background:var(--cb)}.nx-res b{color:var(--c);font-family:var(--x-mono);font-weight:500}.nx-res small{color:var(--x-ink3)}
        .nx-onglets{margin:18px 0 16px}.nx-onglets a{text-decoration:none}
        .nx-filtres{margin:16px 0}
        .nx-sec{font-family:var(--x-mono);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--x-ink3);margin:10px 4px 0;line-height:1.4}
        .nx-h2{font-family:var(--x-serif);font-weight:400;font-size:clamp(24px,2.6vw,32px);line-height:1.2;margin:6px 0 10px;color:var(--x-ink)}
        .nx-h3{font-family:var(--x-serif);font-weight:400;font-size:20px;margin:22px 0 8px}.nx-h3 a{color:var(--x-ink);text-decoration:none}
        .nx-stats{display:flex;flex-wrap:wrap;gap:30px;margin:18px 0}
        .nx-stats>*{font-size:13.5px;color:var(--x-ink3);text-decoration:none}
        .nx-stats strong{display:block;font-family:var(--x-serif);font-weight:400;font-size:34px;line-height:1.05;color:var(--x-ink)}
        .nx-stats a strong{color:var(--c);text-decoration:underline;text-underline-offset:6px;text-decoration-thickness:2px}
        .nx-src{font-size:12.5px;color:var(--x-ink3);margin:16px 0 0}
        .nx-note{font-size:13.5px;color:var(--x-ink2);background:var(--cb);border-left:3px solid var(--c);border-radius:0 8px 8px 0;padding:10px 14px;margin:12px 0}
        .nx-xref{display:inline-block;margin:6px 8px 6px 0;padding:8px 14px;border-radius:999px;background:var(--cb);border:1px solid var(--cl);color:var(--c);font-size:13.5px;font-weight:600;text-decoration:none}
        .nx-lignes{border-top:1px solid var(--x-line)}
        .nx-ligne{display:grid;grid-template-columns:4.5em 1fr auto;gap:12px;align-items:baseline;padding:10px 6px;border-bottom:1px solid var(--x-line);text-decoration:none;color:var(--x-ink);font-size:14.5px}
        .nx-ligne:hover{background:var(--cb)}.nx-ligne b{color:var(--c);font-family:var(--x-mono);font-weight:500}
        .nx-tag{font-style:normal;font-size:11.5px;font-weight:600;padding:1px 8px;border-radius:999px;background:var(--cb);color:var(--c);white-space:nowrap}.nx-tag.omd{background:var(--c);color:#fff}
        .nx-mut{font-style:normal;color:var(--x-ink3);font-size:12.5px}
        .nx-code{font-family:var(--x-mono);color:var(--c);margin-right:6px}
        .nx-corps p{white-space:normal}
        .nx-st{font-family:var(--x-sans);font-size:15px;font-weight:600;color:var(--c);margin:18px 0 8px}
        .nx-liste{margin:0 0 .9em}.nx-li{margin:0 0 .35em}
        .nx-sp{border-left:3px solid var(--c);padding:2px 0 2px 16px;margin:18px 0}.nx-sp>b{display:block;font-size:13.5px;color:var(--c);margin-bottom:4px}
        .nx-kw{font-size:13.5px;color:var(--x-ink3);font-style:italic}
        .nx-wm{margin-top:22px;padding-top:10px;border-top:1px dashed var(--x-line2);font-size:12px;color:var(--x-ink3)}
        .nx-pn{display:flex;justify-content:space-between;gap:12px;margin-top:16px}.nx-pn a{padding:8px 14px;border:1px solid var(--x-line2);border-radius:999px;text-decoration:none;font-size:13.5px}
        @media(max-width:720px){.nx-ligne{grid-template-columns:4em 1fr}.nx-ligne i{grid-column:2}}
      `}</style>
    </SiteShell>
  )
}
