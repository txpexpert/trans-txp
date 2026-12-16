/**
 * lib/routeAccess.ts
 * ─────────────────────────────────────────────────────────────────────────────
 * Config de contrôle d'accès pour middleware.ts.
 * FREE_PATHS : pages toujours ouvertes, sans compte.
 * pathToModuleCode : convertit une URL en code module pour canAccessModule().
 * Remplace l'ancien lib/access-control.ts (basé sur Supabase Auth, abandonné).
 */

export const FREE_PATHS = [
  // Pages structurelles — indispensables, jamais bloquées
  '/',
  '/abonnements',
  '/abonnement-requis',
  '/auth/login',
  '/auth/register',
  '/auth/mot-de-passe-oublie',
  '/auth/reinitialiser',
  '/contact',
  '/a-propos',
  '/mobile',

  // Vitrine refonte 2026 : pages publiques de présentation de la suite
  '/plateforme',
  '/tarifs',
  '/expertise',
  '/espaces/qualifier',
  '/espaces/optimiser',
  '/espaces/chiffrer',
  '/espaces/executer',
  '/espaces/securiser',
  '/espaces/bibliotheque',
  '/espaces/piloter',
  '/diagnostic',
  '/cas-types',
  '/demo/fiche-produit',
  '/calculateur-charges-import',
  '/calculateur-dum',
  '/lf-2027',
  '/echange-expert',
  '/profils/pme',
  '/profils/transitaire',
  '/profils/industriel',
  '/profils/daf',
  '/profils/prescripteurs',
  '/enquete',
  '/tools/enquete-barometre.html',
  '/tools/enquete-barometre-ar.html',
  '/ar',
  '/ar/tarifs',
  '/tools/diagnostic-conformite.html',
  '/ar/diagnostic',
  '/ar/inscription',
  '/ar/contact',
  '/ar/echange-expert',
  '/tools/diagnostic-conformite-ar.html',
  // Kits opérationnels téléchargeables (démo : accès libre, à arbitrer)
  '/kits/Kit01_Origine_preferentielle_ALE.html',
  '/kits/Kit02_Regimes_suspensifs_economiques.html',
  '/kits/Kit03_Classement_SH_controle_a_posteriori.html',
  '/kits/Kit04_Pack_conformite_integral.html',
  // Kits pratiques (page Présentation) : consultation et téléchargement libres
  '/kits/pratiques/IXP_Kit01_Origine_ALE.html',
  '/kits/pratiques/IXP_Kit02_Regimes_economiques.html',
  '/kits/pratiques/IXP_Kit03_Classement_SH.html',
  '/kits/pratiques/IXP_Kit04_Pack_conformite.html',
  '/kits/pratiques/IXP_Kit05_Commerce_exterieur.html',
  '/kits/pratiques/IXP_Kit06_Regime_de_change.html',
  '/kits/pratiques/IXP_Kit07_Logistique.html',

  // Pages légales / conformité stores — doivent rester accessibles sans
  // compte pour les reviewers Google Play et les visiteurs anonymes
  // (Data safety / Privacy policy / Delete account declarations).
  '/politique-confidentialite.html',
  '/suppression-compte.html',
  '/politique-confidentialite', // page Next.js (pages/politique-confidentialite.tsx) — sans .html, distincte du fichier statique ci-dessus

  // Pages légales / consentement à l'inscription (CGU + confidentialité,
  // liées depuis le formulaire d'inscription — doivent être consultables
  // par un visiteur qui n'a pas encore de compte, avant de s'inscrire).
  '/cgu',
  '/confidentialite',

  // Vitrines/démos marketing — choix assumé : aperçu de fonctionnalités
  // Pro/Premium en accès libre pour convaincre. Changement futur possible
  // mais rare — si le module est retiré des plans payants, le retirer ici.
  '/tools/carte-bureauxdouaniers.html',
  '/modules/conseil',
  '/modules/export',
  '/tools/douane-engineering.html',
  '/modules/index-commerce',
  '/tools/mondoscope-veillestrategique.html',
  '/modules/mondoscope', // Global MondoScope : module gratuit de la Bibliothèque, ouvert sans compte
  '/tools/Substances-dangereuses.html',
  '/tools/marquage-warnings.html',
  '/tools/transit-doc-generator.html',
  '/tools/generateur-docs.html', // générateur déplacé depuis transit-doc-generator.html : accès inchangé
  '/tools/glossaire-douanier.html',

  '/modules/analyses',

  '/tools/alertes-fiscales.html',
  '/modules/contentieux', // redirigé vers /risques (nov. 2026)
  '/modules/veille-reglementaire',
  '/tools/surestaries.html',
]

/**
 * Préfixes toujours ouverts, sans compte : la page vérifie elle-même ce qu'elle montre.
 * Bibliothèque « Textes officiels » : recherche et liste ouvertes à tous, texte complet
 * réservé aux abonnés — contrôlé côté serveur dans lib/textesPage.ts (getServerSideProps).
 * Qualifier, outil 04 « Tarif & SH » : listes ouvertes, texte servi un passage à la fois avec quotas
 * (pages/api/nomenclature/[...chemin].ts, migration 0014).
 */
export const FREE_PREFIXES = [
  '/espaces/bibliotheque/textes',
  '/modules/tarif-sh',   // Tarif & SH (Qualifier, outil 04) : page ouverte, texte servi passage par passage avec quotas (pages/api/nomenclature)
  '/ar/bibliotheque/textes',
]

export function isFreePath(pathname: string): boolean {
  return FREE_PATHS.includes(pathname) || FREE_PREFIXES.some(p => pathname === p || pathname.startsWith(p + '/'))
}

/**
 * Convertit un chemin d'URL en code module pour canAccessModule().
 * /modules/{code}      → code
 * /tools/{fichier}.ext → fichier (sans extension, en minuscules)
 * Tout le reste (backoffice, pages inconnues...) → null : ces routes ne
 * sont pas gérées par cette matrice et suivent une politique par défaut
 * (voir middleware.ts).
 */
export function pathToModuleCode(pathname: string): string | null {
  // Accords préférentiels : page d'aiguillage, fiches et leurs fichiers HTML
  if (pathname === '/accords' || pathname.startsWith('/accords/') || pathname.startsWith('/tools/accords/')) {
    return 'accords-preferentiels'
  }
  // Risques et litiges : page mère et fiches, accès Pro et au-dessus
  if (pathname === '/risques' || pathname.startsWith('/risques/') || pathname.startsWith('/tools/risques/')) {
    return 'risques-litiges'
  }
  if (pathname.startsWith('/modules/')) {
    return pathname.replace(/^\/modules\//, '').replace(/\/$/, '')
  }
  if (pathname.startsWith('/tools/')) {
    const file = pathname.replace(/^\/tools\//, '')
    return file.replace(/\.[a-zA-Z0-9]+$/, '').toLowerCase()
  }
  return null
}
