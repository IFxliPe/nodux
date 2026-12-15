import type { Messages } from "./index";

// French typography: a narrow no-break space (U+202F) goes before ? ! : and %,
// and is the thousands separator. Written as \u202F so it stays visible here.
export const fr: Messages = {
  header: {
    nav: "Principal",
    product: "Produit",
    howItWorks: "Fonctionnement",
    getStarted: "Commencer",
    language: "Langue",
    themeToLight: "Passer au thème clair",
    themeToDark: "Passer au thème sombre",
  },
  cue: {
    scroll: "Faites défiler pour entrer dans vos données",
  },
  ask: {
    title: "Interrogez vos données.",
    subtitle: "Posez une question sur votre fichier. Nodux calcule la réponse en Python et dit comment.",
    button: "Demander",
    answerLabel: "Réponse",
    answerTop: "{group}\u202F: {value}",
    answerDetail: "Le plus élevé de {groups} groupes. Calculé à partir de {rows} lignes.",
  },
  layers: {
    title: "Sous chaque réponse, vos données couche par couche.",
    uploadTitle: "Apportez n’importe quel tableau",
    uploadBody: "Un CSV ou une feuille Excel. Les fichiers ne sont jamais enregistrés\u202F: ils restent en mémoire pendant que vous travaillez.",
    validateTitle: "Nodux le lit et le nettoie",
    validateBody: "Types de colonnes, lignes de titre, lignes de total et colonnes vides sont repérés et traités, avec une note pour chaque correction.",
    readTitle: "Lisez la réponse",
    readBody: "Un tableau de bord de constats aux chiffres exacts, des filtres en un clic et des questions en français, anglais ou espagnol.",
    validationCardTitle: "Nettoyage",
    validationCardBody: "Chaque correction faite à la lecture du fichier est listée.",
    metricsCardTitle: "Chiffres",
    metricsCardBody: "Calculés en Python. Rien n’est inventé.",
  },
  start: {
    title: "Commencez avec un fichier.",
    body: "Ouvrez un exemple en un clic, ou apportez votre propre fichier CSV ou Excel.",
    upload: "Essayer un exemple",
    example: "Utiliser mon fichier",
    inventedValue: "0",
    inventedLabel: "chiffre inventé",
    checkedValue: "100\u202F%",
    checkedLabel: "des lignes lues avant tout chiffre",
    languagesValue: "3",
    languagesLabel: "langues",
    previewLabel: "Chiffre d’affaires · juil.–déc. 2025",
    previewDelta: "vs janv.–juin",
    previewAria: "Aperçu du tableau de bord",
  },
  common: {
    synthetic: "Résultat réel sur données synthétiques",
    skip: "Aller au contenu",
  },
};
