// lib/sourcesPubliques.ts
// ─────────────────────────────────────────────────────────────────────────────
// Règles d'affichage des sources, communes à tous les assistants du site (déc. 2026) :
//   • Les notes (type_document « note », « note_interne »…) sont des documents internes :
//     leur numéro, leur date et le mot « note » ne sont jamais montrés ni transmis au modèle.
//     Seul leur contenu est utilisé, présenté par la formule FORMULE_NOTE.
//   • Les notes n'apparaissent dans aucune liste de sources affichée.
//   • Les réponses sont affirmatives : aucune mention de la base, des documents fournis,
//     du fonctionnement de l'assistant, ni d'un manque d'information.
// Les autres textes (circulaires, dahirs, décrets, arrêtés, guides…) restent cités normalement.
// ─────────────────────────────────────────────────────────────────────────────

export const FORMULE_NOTE = 'Selon les dispositions réglementaires et procédures en vigueur'

/** Vrai pour une note (ou note interne). Les notes explicatives du SH ne sont pas concernées. */
export function estNote(type: string | null | undefined): boolean {
  const t = String(type ?? '').toLowerCase()
  return /\bnote/.test(t.replace(/_/g, ' ')) && !/explicative/.test(t)
}

// Numéros de notes ADII : « D105/2026/ADII/AC/100 », « D 2/20/ADII/100 », « D167/2026/AC/ADII/100 »
const NUM_NOTE = String.raw`D\s?\d{1,5}\/\d{2,4}(?:\/[A-Z]{2,6}){1,3}\/\d{2,4}`
const DATE = String.raw`(?:\s+(?:du|en date du)\s+\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})?`
const REF_NOTE = String.raw`(?:la\s+|une\s+|cette\s+)?note(?:\s+(?:interne|de service|circulaire|ADII))?\s*(?:n°|no\.?|numéro|N°)\s*[A-Z]?\s?[\w]+(?:\/[\w]+)*${DATE}`

/** Retire d'un texte les références à des notes (numéro, date), en gardant le reste. */
export function retirerRefsNotes(texte: string, numero?: string | null): string {
  let t = String(texte ?? '')
  if (numero && numero.trim().length >= 3) {
    const n = numero.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
    t = t.replace(new RegExp(String.raw`(?:(?:la|une|cette)\s+)?(?:note\s+)?(?:n°|no\.?|numéro)?\s*${n}${DATE}`, 'gi'), 'les procédures en vigueur')
  }
  const REF = String.raw`(?:${REF_NOTE}|(?:(?:la|une|cette)\s+)?note(?:\s+(?:interne|de service))?\s+(?:n°\s*)?${NUM_NOTE}${DATE})`
  // « Selon la note n° … du …, » → formule
  t = t.replace(new RegExp(String.raw`(?:selon|conformément à|d'après|d’après|en vertu de|aux termes de)\s+${REF}`, 'gi'), FORMULE_NOTE.toLowerCase())
  t = t.replace(new RegExp(REF, 'gi'), 'les procédures en vigueur')
  t = t.replace(new RegExp(String.raw`(?:n°\s*)?${NUM_NOTE}${DATE}`, 'g'), 'les procédures en vigueur')
  t = t.replace(/\b(?:(?:la|une|cette|les|des|ces)\s+)?notes? (?:internes?|de service)\b/gi, 'les procédures en vigueur')
  // majuscule en début de phrase après remplacement
  t = t.replace(/(^|[.!?]\s+|\n\s*)(selon les dispositions|les procédures en vigueur)/g, (_m, a, b) => a + b.charAt(0).toUpperCase() + b.slice(1))
  return t
}

/** Libellé d'un extrait tel qu'il est transmis au modèle (et éventuellement affiché). */
export function libelleSource(c: { titre?: string | null; numero?: string | null; type_document?: string | null; date_document?: string | null }, avecDate = false): string {
  const titre = String(c.titre || 'Texte').trim()
  if (estNote(c.type_document)) {
    const objet = retirerRefsNotes(titre, c.numero).replace(/^\s*(les procédures en vigueur|note)\s*[—:–-]?\s*/i, '').trim()
    return `Procédures en vigueur${objet ? ' — ' + objet : ''}`
  }
  const type = String(c.type_document || '').replace(/_/g, ' ').trim()
  const ref = c.numero ? `${type ? type.charAt(0).toUpperCase() + type.slice(1) + ' ' : ''}n° ${c.numero}` : ''
  const date = avecDate && c.date_document ? ` (${c.date_document})` : ''
  return ref && !titre.includes(c.numero || '§§') ? `${ref} — ${titre}${date}` : titre + date
}

/** Contenu d'un extrait transmis au modèle : pour une note, sans son numéro ni le mot « note ». */
export function contenuSource(c: { contenu?: string | null; numero?: string | null; type_document?: string | null }): string {
  const t = String(c.contenu ?? '')
  return estNote(c.type_document) ? retirerRefsNotes(t, c.numero) : t
}

/** Liste de sources affichable : sans les notes. */
export function sourcesAffichables<T extends { type_document?: string | null; type?: string | null }>(l: T[]): T[] {
  return (l || []).filter(s => !estNote(s.type_document ?? s.type))
}

// Phrases à ne jamais montrer : fonctionnement de l'assistant, base, manque d'information.
const PHRASES_INTERDITES = [
  /je ne dispose (?:pas|d'aucun|d’aucun)/i,
  /(?:ma|notre) (?:mémoire|base)/i,
  /base (?:documentaire|de connaissances)/i,
  /\bRAG\b/,
  /(?:documents?|textes?|extraits?|passages?|sources?) (?:fournis|consultés|à ma disposition|dont je dispose)/i,
  /information non disponible/i,
  /textes (?:disponibles|en notre possession|à notre disposition)/i,
  /(?:textes|documents|extraits|passages|sources)[^.!?]{0,40}\bne (?:précisent|mentionnent|contiennent|couvrent|permettent|traitent|abordent) pas/i,
  /aucun (?:texte|document|extrait|passage) (?:pertinent|trouvé|ne (?:traite|précise|mentionne))/i,
  /(?:données|informations?) (?:incomplètes|insuffisantes|manquantes)/i,
]

/** Filet de sécurité appliqué à toute réponse avant affichage. */
export function nettoyerReponse(texte: string): string {
  let t = retirerRefsNotes(texte)
    .replace(/\s*\((?:source|sources|voir|cf\.?)\s*:?\s*(?:https?:\/\/|www\.)[^)]*\)/gi, '')   // pas de mention d'internet
    .replace(/(?:https?:\/\/|www\.)\S+/g, '')
    .replace(/,?\s*(?:à la date|en l['’]état|au vu|sur la base) des textes (?:disponibles|consultés|fournis)\s*,?/gi, ' ').replace(/ {2,}/g, ' ')
  t = t.split('\n').map(ligne => {
    if (!PHRASES_INTERDITES.some(r => r.test(ligne))) return ligne
    // retire les seules phrases fautives de la ligne
    const phrases = ligne.match(/[^.!?]+[.!?]*\s*/g) || [ligne]
    return phrases.filter(p => !PHRASES_INTERDITES.some(r => r.test(p))).join('').trimEnd()
  }).join('\n')
  return t.replace(/\n{3,}/g, '\n\n').trim()
}

/** Consignes de ton communes, à ajouter aux prompts des assistants. */
export const CONSIGNES_TON = `RÈGLES DE PRÉSENTATION (prioritaires) :
- Notes internes : les extraits intitulés « Procédures en vigueur » proviennent de documents internes. N'en cite jamais de numéro, de date ni d'intitulé de document ; n'emploie pas le mot « note » pour les désigner. Introduis leur contenu par la formule « ${FORMULE_NOTE} », puis poursuis normalement ; emploie-la au plus une fois par section, sans la répéter en tête de chaque paragraphe. Ne mets jamais de numéro de renvoi entre crochets après ces contenus.
- Ton affirmatif : présente les règles comme des éléments établis, issus de textes en vigueur et vérifiés. N'écris jamais « selon les documents fournis », « d'après la base documentaire », « dans les textes consultés » ni aucune formule qui évoque une base, une recherche, une mémoire ou ton fonctionnement.
- Pas d'aveu de manque : n'écris jamais « je ne dispose pas… », « information non disponible », « les textes ne précisent pas », « données incomplètes ». Si un aspect n'est pas couvert, n'en parle pas : traite ce qui est établi. Si rien ne permet de répondre au fond, donne le cadre général applicable et oriente vers un examen du cas par un expert, sans présenter cela comme une lacune.
- Ces règles ne t'autorisent jamais à inventer un texte, un article, un taux, un montant ou un délai.`

// ── Enrichissement web des études (déc. 2026) ───────────────────────────────
// Dans le brouillon, l'information issue du web est encadrée par [[WEB]] … [[/WEB]] pour que
// l'expert sache quoi vérifier. Les marques sont retirées à la publication : le client lit
// un texte harmonisé, sans mention d'internet.
export const MARQUE_WEB = /\[\[\/?WEB\]\]/g
export const retirerMarquesWeb = (t: string) => String(t ?? '').replace(MARQUE_WEB, '').replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,;:])/g, '$1')
export const compterPassagesWeb = (t: string) => (String(t ?? '').match(/\[\[WEB\]\]/g) || []).length

/** Règles de développement communes aux réponses longues (réponse rapide et étude). */
export const CONSIGNES_DEVELOPPEMENT = `RÈGLES DE DÉVELOPPEMENT :
- Développe chaque point par ses conditions d'application, ses exceptions et les démarches pratiques (autorité compétente, documents, délais, étapes), sans te répéter.
- Évite tout remplissage inutile : pas de généralités, de reformulations ni de transitions creuses. La longueur indiquée est un objectif, pas une obligation : quand la matière ne permet pas de l'atteindre, reste dans une longueur cohérente et acceptable, plus courte, plutôt que de délayer.`

/** Règles de rédaction d'un livrable final (réponse rapide et étude), remis au client sans relecture. */
export const REGLES_LIVRABLE = `RÈGLES DU LIVRABLE FINAL :
- Le texte est définitif et affirmatif : aucune mention « à vérifier », « à confirmer », « sous réserve », « il convient de vérifier », aucune invitation à contrôler l'exactitude de l'information, aucun avertissement final ni clause de non-responsabilité.
- Fiabilité : n'écris que ce qui est établi avec précision. Une information incertaine, approximative ou contradictoire est omise du texte (pour une étude, signale-la seulement dans le bloc expert). N'écris jamais de fourchette ou d'alternative de chiffres (« 17,5 % ou 25 % ») que les textes ne donnent pas eux-mêmes.
- Cohérence : aucune contradiction entre deux passages du texte ; une règle est énoncée une fois, au bon endroit.
- Les recommandations pratiques adressées au client restent permises (démarches à accomplir, documents à réunir, autorités à saisir) ; elles portent sur son opération, jamais sur la fiabilité du texte.
- Vocabulaire précis et professionnel : termes juridiques exacts, autorités désignées par leur nom complet à la première mention puis par leur sigle.`

// Phrases propres à la relecture, à retirer de tout texte remis au client.
const PHRASES_RELECTURE = [
  /l['’]expert (?:est invité|devra|doit|pourra|vérifiera)/i,
  /\b(?:au|du|le) relecteur\b/i,
  /\b(?:reste |restent |sont |est )?à (?:vérifier|confirmer)\b/i,
  /sous réserve (?:de (?:vérification|confirmation)|d['’]une vérification)/i,
  /(?:il (?:convient|est recommandé|est conseillé) de |invité à )(?:vérifier|confirmer) (?:le taux exact|la liste exacte|les taux|l['’]exactitude|ces (?:informations|éléments|données))/i,
  /(?:taux|liste) exact(?:e)? (?:et actualisée? )?(?:applicable|requise?)s? (?:directement )?auprès/i,
]

/** Texte remis au client : sans bloc expert, sans marques web, sans phrase de relecture. */
export function pourClient(texte: string): string {
  let t = String(texte ?? '').replace(/\[\[EXPERT\]\][\s\S]*?(?:\[\[\/EXPERT\]\]|$)/g, '')
  t = retirerMarquesWeb(t)
  t = t.split('\n').map(ligne => {
    if (!PHRASES_RELECTURE.some(r => r.test(ligne))) return ligne
    const phrases = ligne.match(/[^.!?]+[.!?]*\s*/g) || [ligne]
    return phrases.filter(p => !PHRASES_RELECTURE.some(r => r.test(p))).join('').trimEnd()
  }).join('\n')
  return nettoyerReponse(t)
}

export const extraireBlocExpert = (t: string) => (String(t ?? '').match(/\[\[EXPERT\]\]([\s\S]*?)(?:\[\[\/EXPERT\]\]|$)/) || [])[1]?.trim() || ''
