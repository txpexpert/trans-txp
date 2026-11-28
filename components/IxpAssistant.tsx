// components/IxpAssistant.tsx — espace de requêtes IXP-Assistant (LLM + RAG), avec dictée et lecture vocale.
// Reprend la logique de l'ancien accueil :
//   - session : GET /api/auth/me (le verrou réel reste côté serveur, dans chat-homepage.ts)
//   - question : POST /api/recherche { question, mode: 'rapide' } -> { reponse, sources, liens }
//     (même moteur et même présentation que la « Réponse rapide » de la page Expertise :
//     synthèse sourcée, une seule source affichée, renvoi vers la page Expertise — 28/11/2026)
//   - voix : dictée Web Speech API (fr-FR) ; lecture POST /api/voice/synthesize { text } -> audio
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { TexteSource, ListeSources } from './AssistantRecherche'

type Source = { titre: string; lien?: string; extrait: string }

// Exemples courts proposés sous la zone de saisie : un clic remplit la question.
const EXEMPLES = [
  'Documents pour une admission temporaire ?',
  'Payer un fournisseur en devises',
  'Quelle preuve d’origine UE ?',
]

export default function IxpAssistant() {
  const [question, setQuestion] = useState('')
  const [authorized, setAuthorized] = useState<boolean | undefined>(undefined)
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(false)
  const [answer, setAnswer] = useState('')
  const [sources, setSources] = useState<Source[]>([])
  const [liens, setLiens] = useState<Record<string, string>>({})
  const [locked, setLocked] = useState(false)
  const [listening, setListening] = useState(false)
  const [micOk, setMicOk] = useState(true)
  const [audioState, setAudioState] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle')
  const recRef = useRef<any>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch('/api/auth/me').then(r => (r.ok ? r.json() : null)).then(d => setAuthorized(!!(d && d.email))).catch(() => setAuthorized(undefined))
    const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!Ctor) { setMicOk(false); return }
    const rec = new Ctor()
    rec.lang = 'fr-FR'; rec.interimResults = false; rec.maxAlternatives = 1
    rec.onresult = (e: any) => { const t = e.results[0][0].transcript; setQuestion(t); setStatus(`Question captée : « ${t} »`) }
    rec.onend = () => setListening(false)
    rec.onerror = () => { setListening(false); setStatus('Micro non disponible : vérifiez les autorisations du navigateur.') }
    recRef.current = rec
    return () => { try { rec.abort() } catch { /* déjà arrêté */ } }
  }, [])

  const stopAudio = () => {
    if (audioRef.current) { audioRef.current.pause(); audioRef.current = null }
    setAudioState('idle')
  }

  const toggleMic = () => {
    const rec = recRef.current
    if (!rec) return
    if (listening) { rec.stop(); return }
    setListening(true); setStatus('Je vous écoute…'); rec.start()
  }

  const showLocked = () => {
    setLocked(true); setAnswer(''); setSources([])
    setStatus('Cette fonctionnalité est réservée aux abonnés.')
  }

  const submit = async () => {
    const q = question.trim()
    if (!q) { inputRef.current?.focus(); return }
    if (authorized === false) { showLocked(); return }
    if (q.length < 10) { setStatus('Formulez votre question en une phrase au moins.'); inputRef.current?.focus(); return }
    stopAudio(); setLoading(true); setStatus(''); setLocked(false); setAnswer('')
    try {
      const res = await fetch('/api/recherche', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: q, mode: 'rapide' }) })
      if (res.status === 401 || res.status === 403) { showLocked(); return }
      const data = await res.json().catch(() => ({}))
      if (res.status === 400 || res.status === 429) { setStatus(data.error || 'Question non traitée.'); return }
      if (!res.ok) throw new Error('indisponible')
      setAnswer(data.reponse || 'Réponse indisponible pour le moment.')
      setSources(Array.isArray(data.sources) ? data.sources.slice(0, 1) : [])
      setLiens(data.liens && typeof data.liens === 'object' ? data.liens : {})
    } catch {
      setAnswer('IXP-Assistant n’a pas pu répondre pour le moment. Réessayez dans un instant.')
    } finally {
      setLoading(false)
    }
  }

  const listen = async () => {
    const text = [answer.replace(/\[\d+\]/g, ''), sources.length ? 'Source : ' + sources.map(s => s.titre).join(', ') : ''].join('. ').trim()
    if (!text) return
    stopAudio(); setAudioState('loading')
    try {
      const res = await fetch('/api/voice/synthesize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
      if (!res.ok) throw new Error('tts')
      const audio = new Audio(URL.createObjectURL(await res.blob()))
      audio.addEventListener('ended', () => setAudioState('idle'))
      audioRef.current = audio
      await audio.play(); setAudioState('playing')
    } catch {
      setAudioState('error'); setTimeout(() => setAudioState('idle'), 2500)
    }
  }

  const reset = () => { stopAudio(); setQuestion(''); setAnswer(''); setSources([]); setStatus(''); setLocked(false); inputRef.current?.focus() }

  return (
    <section className="x-assist" id="assistant" aria-labelledby="assist-title" data-assistant>
      <div className="x-assist-intro">
        <div className="x-eyebrow x-eyebrow-strong">IXP-Assistant · Votre IA experte</div>
        <h2 id="assist-title" className="x-assist-title">Une question précise ?</h2>
        <p>L’assistant répond à partir des textes officiels et cite ses sources, pour que vous puissiez vérifier.</p>
      </div>
      <div className="x-assist-box">
        {authorized !== true && !answer && (
          <div className="x-assist-hint x-assist-hint-top" data-assist-hint>🔒 Un compte gratuit est nécessaire pour poser une question. <Link href="/auth/login">Se connecter</Link> · <Link href="/auth/register">essai gratuit de 14 jours</Link></div>
        )}
        <div className="x-assist-row">
          <input ref={inputRef} className="x-assist-input" data-assist-input value={question} onChange={e => setQuestion(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submit() }} placeholder="Ex. : quels documents pour une admission temporaire ?"
            aria-label="Votre question à IXP-Assistant" autoComplete="off" />
          {micOk && (
            <button type="button" data-assist-mic className={`x-assist-mic ${listening ? 'on' : ''}`} onClick={toggleMic}
              aria-label={listening ? 'Arrêter la dictée' : 'Poser la question à la voix'} title="Poser la question à la voix">🎤</button>
          )}
          <button type="button" data-assist-submit className="x-btn x-btn-dark x-assist-go" onClick={submit} disabled={loading}>
            {loading ? 'Recherche…' : 'Soumettre →'}
          </button>
        </div>
        <div className="x-assist-ex" aria-label="Exemples de questions">
          {EXEMPLES.map(ex => (
            <button type="button" key={ex} className="x-assist-chip" onClick={() => { setQuestion(ex); inputRef.current?.focus() }}>{ex}</button>
          ))}
        </div>
        <div className="x-assist-status" data-assist-status aria-live="polite">{loading ? 'Recherche dans la base documentaire…' : status}</div>
        {locked && (
          <div className="x-assist-answer">
            <p>Connectez-vous ou démarrez votre essai gratuit pour interroger IXP-Assistant.</p>
            <div className="x-assist-acts"><Link href="/auth/login" className="x-btn x-btn-dark">Se connecter</Link><Link href="/auth/register" className="x-btn x-btn-line">Essai gratuit</Link></div>
          </div>
        )}
        {answer && (
          <div className="x-assist-answer">
            <div className="x-mono" style={{ marginBottom: 8 }}>IXP-ASSISTANT · RÉPONSE RAPIDE</div>
            <TexteSource texte={answer} liens={liens} />
            <ListeSources sources={sources} />
            <p style={{ marginTop: 12 }}>Pour une réponse plus approfondie, veuillez consulter la rubrique de la <Link href="/expertise#conseil" className="x-assist-link">page Expertise →</Link></p>
            <div className="x-assist-acts">
              {audioState === 'playing'
                ? <button type="button" className="x-btn x-btn-line" onClick={stopAudio}>⏹ Arrêter</button>
                : <button type="button" className="x-btn x-btn-line" onClick={listen} disabled={audioState === 'loading'}>
                    {audioState === 'loading' ? '⏳ Synthèse…' : audioState === 'error' ? 'Audio indisponible' : '🔊 Écouter la réponse'}
                  </button>}
              <button type="button" className="x-btn x-btn-ghost" onClick={reset}>↻ Nouvelle question</button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
