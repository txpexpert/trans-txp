// lib/rechercheExperte.ts
// ─────────────────────────────────────────────────────────────────────────────
// Assistant de recherche (Conseil personnalisé › Consultation express), repris de LeRef :
//   • Réponse rapide : synthèse courte et sourcée, rédigée à partir des seuls textes de la base.
//   • Recherche et dissertation : la demande est enregistrée (table recherches_expertes) ;
//     un brouillon est rédigé à partir des textes (recherche élargie), un expert le relit
//     et le publie dans le backoffice (/backoffice/recherches) ; le client le lit dans
//     « Mon espace » 1 h à 2 h après sa demande et en est avisé par e-mail.
//
// Bases interrogées :
//   1. base Import-eXPert (knowledge_chunks, fonction match_knowledge_chunks) ;
//   2. base LeRef (facultative) si LEREF_RAG_URL et LEREF_RAG_KEY sont définies
//      (fonction match_documents, réglementation générale : fiscalité, changes, investissement…).
//
// Variables facultatives : RECHERCHE_MODEL (claude-sonnet-4-6), RECHERCHE_MODEL_RAPIDE (claude-haiku-4-5),
//   RECHERCHES_PAR_JOUR (5), RECHERCHE_MAX_TOKENS (16000).
// Règle du site : les pages publiques ne parlent que de « textes » et de « guides ».
// ─────────────────────────────────────────────────────────────────────────────
import { supabaseAdmin } from './supabaseAdmin'
import { embedText } from './ingestion'
import { sendEmail } from './email'
import { estNote, libelleSource, contenuSource, nettoyerReponse, CONSIGNES_TON, CONSIGNES_DEVELOPPEMENT, compterPassagesWeb } from './sourcesPubliques'

// interne = note : contenu utilisable, jamais affichée comme source ni citée par son numéro
export type Passage = { texte: string; titre: string; lien: string; score: number; base: 'ixp' | 'leref'; interne?: boolean }
export type Source = { titre: string; lien: string; extrait: string }

const env = (k: string, d = '') => (process.env[k] ?? '').trim() || d
export const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

// ── Recherche documentaire ──────────────────────────────────────────────────
function titreIxp(r: any): string {
  return libelleSource(r, true)   // note : « Procédures en vigueur — objet », sans numéro ni date
}

async function rechercherIxp(emb: number[], n: number): Promise<Passage[]> {
  const { data, error } = await supabaseAdmin().rpc('match_knowledge_chunks', { query_embedding: emb, match_threshold: 0.3, match_count: n })
  if (error) throw new Error('recherche : ' + error.message)
  return (data ?? []).filter((r: any) => r.contenu).map((r: any) => ({
    texte: contenuSource(r), titre: titreIxp(r), lien: '', score: Number(r.similarity || 0), base: 'ixp' as const, interne: estNote(r.type_document),
  }))
}

async function rechercherLeref(emb: number[], n: number): Promise<Passage[]> {
  const url = env('LEREF_RAG_URL').replace(/\/+$/, ''), cle = env('LEREF_RAG_KEY')
  if (!url || !cle) return []
  const entetes: Record<string, string> = { 'Content-Type': 'application/json', apikey: cle }
  if (cle.startsWith('eyJ')) entetes.Authorization = `Bearer ${cle}`
  try {
    const r = await fetch(`${url}/rest/v1/rpc/match_documents`, {
      method: 'POST', headers: entetes, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ query_embedding: emb, match_count: n, match_threshold: 0.3 }),
    })
    if (!r.ok) { console.error('[recherche] LeRef', r.status); return [] }
    const l = await r.json()
    return (Array.isArray(l) ? l : []).filter((x: any) => x.contenu).map((x: any) => {
      const m = x.metadata || {}
      const ref = m.paragraphe || m.numero || ''
      const t = x.titre || m.titre || 'Guide LeRef'
      return { texte: String(x.contenu), titre: ref && !t.includes(ref) ? `n° ${ref} — ${t}` : t, lien: '', score: Number(x.similarity || 0), base: 'leref' as const }
    })
  } catch (e: any) { console.error('[recherche] LeRef', e?.message); return [] }
}

/** Recherche dans les deux bases, fusion sans doublon, meilleurs passages d'abord. */
export async function rechercher(question: string, n = 6): Promise<Passage[]> {
  const emb = await embedText(question)
  const [a, b] = await Promise.all([rechercherIxp(emb, n), rechercherLeref(emb, Math.ceil(n / 2))])
  return fusionner([a, b], n)
}

function fusionner(lots: Passage[][], max: number): Passage[] {
  const vus = new Map<string, Passage & { poids: number }>()
  lots.forEach((lot, rang) => lot.forEach((p, i) => {
    const k = p.texte.slice(0, 200)
    const poids = p.score + (rang === 0 ? 0.03 : 0) - i * 0.001
    if (!vus.has(k) || vus.get(k)!.poids < poids) vus.set(k, { ...p, poids })
  }))
  return Array.from(vus.values()).sort((x, y) => y.poids - x.poids).slice(0, max)
}

export const versSources = (ps: Passage[]): Source[] => ps.filter(p => !p.interne).map(p => ({
  titre: p.titre, lien: p.lien,
  extrait: p.texte.replace(/\s+/g, ' ').slice(0, 160) + (p.texte.length > 160 ? '…' : ''),
}))

// ── Présentation des sources (28/11/2026) ───────────────────────────────────
//   • Réponse rapide : une seule source affichée, la plus importante.
//   • Recherche et dissertation : 4 à 5 sources principales, puis
//     « Pour approfondir davantage, consulter : » et 1 ou 2 sources supplémentaires.
const NUM = /\[(\d{1,2})\]/g
const nettoyer = (t: string) => t.replace(/(\[\d+\])\1+/g, '$1').replace(/[ \t]+([.,;:!?)])/g, '$1').replace(/[ \t]{2,}/g, ' ')
function compter(texte: string, max: number) {
  const compte = new Map<number, number>(), ordre: number[] = []
  for (const m of Array.from(texte.matchAll(NUM))) {
    const n = Number(m[1]); if (n < 1 || n > max) continue
    if (!compte.has(n)) ordre.push(n)
    compte.set(n, (compte.get(n) || 0) + 1)
  }
  return { compte, ordre }
}

/** Réponse rapide : ne garde que la source la plus citée (à égalité, la première citée), renumérotée [1]. */
export function uneSource(reponse: string, passages: Passage[]): { reponse: string; passages: Passage[] } {
  if (!passages.length) return { reponse, passages }
  const { compte, ordre: tous } = compter(reponse, passages.length)
  const ordre = tous.filter(k => !passages[k - 1].interne)   // une note n'est jamais la source affichée
  if (!ordre.length) return { reponse: nettoyer(reponse.replace(NUM, '')), passages: [] }
  const n = ordre.reduce((a, b) => (compte.get(b)! > compte.get(a)! ? b : a))
  return { reponse: nettoyer(reponse.replace(NUM, (m, k) => (Number(k) === n ? '[1]' : ''))), passages: [passages[n - 1]] }
}

/** Dissertation : section « Sources » ramenée à 4–5 sources principales + 1 ou 2 « pour approfondir »,
 *  renvois renumérotés ; renvoie aussi les passages réordonnés (ceux de la section d'abord). */
export function normaliserEtude(texte: string, passages: Passage[]): { texte: string; ordre: Passage[] } {
  const lignes = texte.split('\n')
  const iS = lignes.findIndex(l => /^##\s+sources\s*:?\s*$/i.test(l.trim()))
  const corps = (iS >= 0 ? lignes.slice(0, iS) : lignes).join('\n')
  const libelles = new Map<number, string>(), princ: number[] = [], compl: number[] = [], fin: string[] = []
  let enCompl = false
  for (const l0 of iS >= 0 ? lignes.slice(iS + 1) : []) {
    const l = l0.trim(); if (!l) continue
    if (/^pour approfondir/i.test(l)) { enCompl = true; continue }
    const m = l.match(/^[-–•]?\s*\[(\d{1,2})\]\s*(.*)$/)
    if (m) {
      const n = Number(m[1])
      if (n >= 1 && n <= passages.length && !princ.includes(n) && !compl.includes(n)) { (enCompl ? compl : princ).push(n); libelles.set(n, m[2].trim()) }
      continue
    }
    fin.push(l)
  }
  const { compte } = compter(corps, passages.length)
  const pub = (n: number) => !passages[n - 1]?.interne   // les notes ne figurent jamais dans « Sources »
  for (const l of [princ, compl]) l.splice(0, l.length, ...l.filter(pub))
  compte.forEach((_, n) => { if (!pub(n)) compte.delete(n) })
  const poids = (a: number, b: number) => (compte.get(b) || 0) - (compte.get(a) || 0) || a - b
  let p = princ.length ? princ : compl.length ? compl.splice(0) : Array.from(compte.keys()).sort(poids)
  if (!p.length) {
    // Aucune source publique (toutes les sources citées sont des notes) : pas de section « Sources »,
    // renvois retirés ; on garde le corps et les lignes de fin (avertissement).
    const seul = nettoyer(corps.replace(NUM, '')).replace(/\s+$/, '')
    return { texte: [seul, ...(fin.length ? ['', ...fin] : [])].join('\n'), ordre: passages.filter(x => !x.interne) }
  }
  if (p.length > 5) { const g = new Set([...p].sort(poids).slice(0, 5)); p = p.filter(n => g.has(n)) }
  let c = compl.filter(n => !p.includes(n)).slice(0, 2)
  if (!c.length) c = Array.from(compte.keys()).filter(n => !p.includes(n)).sort(poids).slice(0, 2)
  if (!c.length) c = passages.map((_, i) => i + 1).filter(n => pub(n) && !p.includes(n)).slice(0, 2)
  const num = new Map<number, number>();[...p, ...c].forEach((n, i) => num.set(n, i + 1))
  const ligne = (n: number) => `- [${num.get(n)}] ${libelles.get(n) || passages[n - 1].titre}`
  const sortie = [
    nettoyer(corps.replace(NUM, (m, k) => (num.has(Number(k)) ? `[${num.get(Number(k))}]` : ''))).replace(/\s+$/, ''),
    '', '## Sources', ...p.map(ligne),
    ...(c.length ? ['', 'Pour approfondir davantage, consulter :', ...c.map(ligne)] : []),
    ...(fin.length ? ['', ...fin] : []),
  ].join('\n')
  return { texte: sortie, ordre: [...p, ...c].map(n => passages[n - 1]).concat(passages.filter((_, i) => !num.has(i + 1))) }
}

export const contexteDe = (ps: Passage[], max = 4000) =>
  ps.map((p, i) => `<passage n="${i + 1}" titre="${p.titre.replace(/"/g, "'")}">\n${p.texte.slice(0, max)}\n</passage>`).join('\n')

// ── Modèle ──────────────────────────────────────────────────────────────────
export async function claude(system: string, content: string, max_tokens: number, modele = env('RECHERCHE_MODEL', 'claude-sonnet-4-6')): Promise<string> {
  const key = env('ANTHROPIC_API_KEY')
  if (!key) throw new Error('ANTHROPIC_API_KEY manquante')
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: modele, max_tokens, system, messages: [{ role: 'user', content }] }),
  })
  const t = await r.text()
  if (!r.ok) throw new Error(`Modèle : ${r.status} ${t.slice(0, 300)}`)
  const j = JSON.parse(t)
  return (j.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n').trim()
}

/** Appel avec recherche web (études uniquement : elles sont relues par un expert avant publication).
 *  Gère les pauses de l'outil web ; sans accès web (outil non activé sur le compte), repli sans web. */
export async function claudeWeb(system: string, content: string, max_tokens: number, modele = env('RECHERCHE_MODEL', 'claude-sonnet-4-6')): Promise<string> {
  const key = env('ANTHROPIC_API_KEY')
  if (!key) throw new Error('ANTHROPIC_API_KEY manquante')
  const outil = { type: 'web_search_20250305', name: 'web_search', max_uses: Number(env('RECHERCHE_WEB_MAX', '6')), user_location: { type: 'approximate', country: 'MA' } }
  const messages: any[] = [{ role: 'user', content }]
  let morceaux: any[] = []
  for (let tour = 0; tour < 4; tour++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: modele, max_tokens, system, messages, tools: [outil] }),
    })
    const t = await r.text()
    if (!r.ok) {
      if (r.status === 400 && /web_search|tool/i.test(t)) { console.error('[recherche] web indisponible, repli', t.slice(0, 200)); return claude(system, content, max_tokens, modele) }
      throw new Error(`Modèle : ${r.status} ${t.slice(0, 300)}`)
    }
    const j = JSON.parse(t)
    morceaux = morceaux.concat(j.content || [])
    if (j.stop_reason !== 'pause_turn') break
    messages.push({ role: 'assistant', content: j.content })   // recherche longue : on laisse le modèle poursuivre
  }
  // Les blocs de texte d'une réponse avec recherche web se suivent au fil des phrases : on les joint sans séparateur.
  return morceaux.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('').trim()
}

// ── Réponse rapide ──────────────────────────────────────────────────────────
const SYSTEME_RAPIDE = `Tu es l'assistant de recherche d'Import-eXPert, plateforme consacrée à l'importation au Maroc (douane, commerce extérieur, fiscalité à l'import, change, logistique, normes et contrôles).
Règles :
- Réponds uniquement à partir du contenu des passages fournis entre balises <passage> ; n'invente ni article, ni circulaire, ni taux, ni montant, ni délai.
- Cite tes sources en fin de phrase par leur numéro entre crochets, par exemple [1] ou [2][3].
- Réponds dans la langue de la question (français par défaut), de façon précise et professionnelle.
- Texte brut uniquement : paragraphes séparés par un retour à la ligne, listes avec « - » en début de ligne. Pas de titres Markdown, pas de gras, pas de tableau.
- Réponse structurée et développée, 800 mots au maximum, dans cet ordre : la réponse directe en un paragraphe ; puis, chacune introduite par une ligne courte terminée par « : », les rubriques utiles parmi « Conditions et cas particuliers », « Démarches et documents », « Points de vigilance ». N'utilise que les rubriques pour lesquelles les passages apportent quelque chose.
- Appuie la réponse d'abord sur le texte le plus pertinent parmi les passages fournis (une seule source sera affichée au lecteur), les autres seulement en complément.
- Ne mentionne jamais « passages », « RAG », « IA » ni ton fonctionnement : parle des « textes ».
- Termine, si utile, par un rappel que la réponse ne remplace pas la lecture des textes officiels ni l'avis d'un expert sur un cas particulier.
- Ne cite jamais par son numéro un passage intitulé « Procédures en vigueur ».

${CONSIGNES_DEVELOPPEMENT}

${CONSIGNES_TON}`

export async function reponseRapide(question: string) {
  const passages = await rechercher(question, 5)
  const brut = await claude(SYSTEME_RAPIDE, `${contexteDe(passages) || '(aucun texte trouvé)'}\n\nQuestion : ${question}`, 2400)
  const r = uneSource(brut, passages)   // une seule source affichée : la plus importante
  return { reponse: nettoyerReponse(r.reponse), sources: versSources(r.passages) }
}

// ── Recherche et dissertation ───────────────────────────────────────────────
const SYSTEME_PLAN = `Tu prépares une recherche documentaire en réglementation marocaine de l'importation.
À partir de la question, propose 3 à 5 requêtes de recherche courtes et complémentaires (notions juridiques, régimes, procédures, textes probablement applicables, exceptions et contentieux).
Réponds uniquement en JSON, sans commentaire : {"requetes": ["…", "…"]}`

async function decomposer(question: string): Promise<string[]> {
  try {
    const t = await claude(SYSTEME_PLAN, question, 400, env('RECHERCHE_MODEL_RAPIDE', 'claude-haiku-4-5'))
    const j = JSON.parse((t.match(/\{[\s\S]*\}/) || ['{}'])[0])
    const r = (Array.isArray(j.requetes) ? j.requetes : []).map((x: any) => String(x).trim()).filter(Boolean).slice(0, 5)
    return [question, ...r.filter((x: string) => x.toLowerCase() !== question.toLowerCase())]
  } catch (e: any) {
    console.error('[recherche] décomposition', e?.message)
    return [question]
  }
}

const SYSTEME_DISSERTATION = `Tu es l'assistant de recherche d'Import-eXPert (réglementation marocaine de l'importation : douane, commerce extérieur, fiscalité à l'import, change, logistique, normes et contrôles).
On te demande une ÉTUDE approfondie, structurée et complète, répondant à la question posée. Elle repose d'abord sur les textes fournis entre balises <passage>, que tu peux compléter par une recherche web (voir « Enrichissement web »). Ton texte est un brouillon qu'un expert relira avant de l'envoyer au client.
Longueur visée : 4 000 à 6 000 mots quand la matière le permet (voir « Règles de développement »).

Structure obligatoire (respecte exactement ces marqueurs en début de ligne) :
# <titre de l'étude>
## Introduction
Contexte et intérêt du sujet, notions clés, textes applicables.
Problématique : <une seule question qui structure la réflexion>
Annonce du plan : <une phrase>
## I. <titre de la première partie>
### A. <titre>
### B. <titre>
## II. <titre de la deuxième partie>
(… autant de parties et de sous-parties que le sujet l'exige ; numérotation I, II, III… et A, B, C…)
## Avis et solutions proposées
Avis argumenté, points de vigilance, solutions pratiques et démarches recommandées, chacun rattaché aux textes qui le justifient.
## Sources
Les 4 à 5 textes les plus importants (jamais un passage intitulé « Procédures en vigueur »), un par ligne : - [n] <intitulé et référence exacte du texte (code, article, circulaire, date) telle qu'elle figure dans les textes fournis>
Pour approfondir davantage, consulter :
Une ou deux sources supplémentaires parmi les textes fournis, utiles pour aller plus loin, même forme : - [n] <intitulé et référence>

Règles :
- Traite complètement chaque aspect couvert par les textes fournis, sans délayer.
- Chaque affirmation de fond (règle, taux, délai, seuil, autorité, sanction, article) est suivie de sa source entre crochets : [1], [2][5].
- En dehors des textes fournis et de la recherche web, n'utilise aucune connaissance extérieure. N'invente aucun article, circulaire, taux, montant ni délai. Un aspect qui n'est couvert ni par les textes ni par le web n'est pas traité, sans le signaler comme une lacune.
- Le contenu des passages intitulés « Procédures en vigueur » s'utilise au fond, introduit par la formule prévue ci-dessous, sans numéro de renvoi entre crochets.
- Dans le corps de l'étude, ne cite que les 4 à 5 textes les plus importants (5 numéros différents au plus) ; ce sont eux, et eux seuls, qui figurent avant « Pour approfondir davantage, consulter : ».
- Si les textes fournis sont peu nombreux, rédige une étude plus courte, centrée sur le cadre applicable et les démarches à suivre, sans évoquer de manque.
- Langue de la question (français par défaut), style juridique clair, paragraphes séparés par une ligne vide ; pas de gras, pas de tableau.
- Ne mentionne jamais « passages », « RAG », « IA » ni ton fonctionnement : parle des « textes ».

Enrichissement web :
- Utilise la recherche web pour compléter l'étude là où les textes fournis sont incomplets : textes récents (loi de finances, circulaires, Bulletin officiel), procédures pratiques, organismes compétents, chiffres officiels. Cherche en priorité sur les sites officiels marocains (douane.gov.ma, oc.gov.ma, tax.gov.ma, mcinet.gov.ma, sgg.gov.ma, narsa.ma, portnet.ma, onssa.gov.ma) ; écarte forums, blogs, pages commerciales, sites étrangers et informations antérieures à la dernière loi de finances quand une version plus récente existe.
- Intègre ces informations dans le texte en les harmonisant avec le reste, reformulées dans ton style : jamais de copie de phrases, jamais de mention d'internet, d'un site, d'une page, d'une recherche ni d'une URL. Si l'information provient d'un texte officiel (loi, décret, circulaire, arrêté), cite ce texte par sa référence, comme les autres textes.
- Encadre chaque passage issu du web par [[WEB]] au début et [[/WEB]] à la fin (marques de relecture pour l'expert, retirées à la publication). Pas de numéro de renvoi entre crochets dans ces passages, et ils ne figurent pas dans la section « Sources ».
- En cas de contradiction entre le web et les textes fournis, suis les textes fournis, sauf texte officiel plus récent trouvé sur un site officiel ; signale alors le point à l'expert dans le passage [[WEB]].

${CONSIGNES_DEVELOPPEMENT}

- Termine par : « Cette étude ne remplace ni la lecture des textes officiels ni un conseil adapté à une situation particulière. »

${CONSIGNES_TON}`

async function dissertation(question: string) {
  const requetes = await decomposer(question)
  const lots = await Promise.all(requetes.map(q => rechercher(q, 8).catch(() => [] as Passage[])))
  const passages = fusionner(lots, 16)
  const reponse = await claudeWeb(SYSTEME_DISSERTATION, `${contexteDe(passages, 3500) || '(aucun texte trouvé)'}\n\nSujet : ${question}`, Number(env('RECHERCHE_MAX_TOKENS', '16000')))
  return { reponse: nettoyerReponse(reponse), passages, requetes }
}

/** Génère le brouillon d'une demande puis prévient l'équipe pour validation. */
export async function genererBrouillon(id: string, base: string) {
  const db = supabaseAdmin()
  const { data: d } = await db.from('recherches_expertes').select('id, question').eq('id', id).maybeSingle()
  if (!d) return
  try {
    const r = await dissertation(d.question)
    const e = normaliserEtude(r.reponse, r.passages)   // 4–5 sources + « Pour approfondir davantage »
    await db.from('recherches_expertes').update({
      statut: 'a_valider', brouillon: e.texte, sources: versSources(e.ordre), recherches: r.requetes,
      erreur: null, genere_at: new Date().toISOString(),
    }).eq('id', id)
    const alerte = env('BILLING_ADMIN_EMAIL')
    if (alerte) await sendEmail({
      to: alerte, subject: 'Import-eXPert — étude à valider',
      html: `<p>Le brouillon d'une demande « Recherche et dissertation » est prêt. Relisez-le, corrigez-le si nécessaire, puis publiez-le pour le client.</p>
        <p style="color:#6b7280">Sujet : ${esc(d.question.slice(0, 300))}</p>
        ${compterPassagesWeb(e.texte) ? `<p>${compterPassagesWeb(e.texte)} passage(s) issu(s) du web, encadré(s) par [[WEB]] … [[/WEB]], à vérifier avant publication.</p>` : ''}
        <p><a href="${base}/backoffice/recherches?id=${id}">Relire et publier</a></p>`,
    })
  } catch (e: any) {
    console.error('[recherche] génération', id, e?.message)
    await db.from('recherches_expertes').update({ statut: 'erreur', erreur: String(e?.message || e).slice(0, 500) }).eq('id', id)
  }
}

/** Poursuit un traitement après l'envoi de la réponse HTTP (waitUntil de Vercel). */
export function enArrierePlan(p: Promise<unknown>): boolean {
  const ctx = (globalThis as any)[Symbol.for('@vercel/request-context')]
  const w = ctx && typeof ctx.get === 'function' && ctx.get() && ctx.get().waitUntil
  if (typeof w === 'function') { w(p); return true }
  return false
}

// ── Vue client et avis ──────────────────────────────────────────────────────
export const visible = (d: any) => ['publiee', 'rejetee'].includes(d.statut) && new Date(d.visible_apres) <= new Date()
export const vueClient = (d: any) => ({
  id: d.id, question: d.question, cree: d.created_at, publiee: visible(d) ? d.publie_at : null, lue: d.lue_at,
  etat: !visible(d) ? 'en_preparation' : d.statut === 'publiee' ? 'disponible' : 'non_traitee',
  note: visible(d) ? d.note_client || null : null,
})

/** E-mail au client dès que la réponse devient visible (sinon, la tâche planifiée s'en charge). */
export async function avisSiVisible(d: any, base: string) {
  if (!d || d.email_envoye_at || new Date(d.visible_apres) > new Date()) return
  const db = supabaseAdmin()
  const { data: u } = await db.from('users').select('email, prenom').eq('id', d.user_id).maybeSingle()
  if (u?.email) {
    const publiee = d.statut === 'publiee'
    await sendEmail({
      to: u.email,
      subject: publiee ? 'Import-eXPert : votre réponse est prête' : 'Import-eXPert : votre demande de recherche',
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;color:#0A0A0A">
        <p>Bonjour${u.prenom ? ' ' + esc(u.prenom) : ''},</p>
        <p>${publiee
          ? 'La réponse à votre requête « Recherche et dissertation », préparée par nos consultants, est prête. Vous pouvez la consulter dans votre tableau de bord, rubrique « Mon espace ».'
          : 'Nos consultants ont examiné votre requête « Recherche et dissertation ». Leur message est disponible dans votre tableau de bord, rubrique « Mon espace ».'}</p>
        <p style="color:#6b7280">Votre demande : ${esc(String(d.question).slice(0, 300))}</p>
        <p><a href="${base}/mon-espace#recherches" style="background:#0A0A0A;color:#E8C97A;padding:10px 18px;text-decoration:none;display:inline-block">Ouvrir Mon espace</a></p></div>`,
    })
  }
  await db.from('recherches_expertes').update({ email_envoye_at: new Date().toISOString() }).eq('id', d.id)
}

/** Tâche planifiée : avis des réponses devenues visibles, demandes bloquées en génération. */
export async function runAvisRecherches(base: string) {
  const db = supabaseAdmin()
  const limite = new Date(Date.now() - 20 * 60e3).toISOString()
  await db.from('recherches_expertes').update({ statut: 'erreur', erreur: 'Génération interrompue' }).eq('statut', 'generation').lt('created_at', limite)
  const { data } = await db.from('recherches_expertes').select('*').in('statut', ['publiee', 'rejetee'])
    .is('email_envoye_at', null).lte('visible_apres', new Date().toISOString()).order('visible_apres').limit(50)
  for (const d of data ?? []) await avisSiVisible(d, base)
  return (data ?? []).length
}
