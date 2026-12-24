// Textes de l'interface par langue. Le français est la langue par défaut.
// Pour ajouter une langue : copier le bloc « fr », traduire les valeurs, puis appeler setLang('xx').
const CATALOG = {
  fr: {
    'cat.frame_medical': 'Montures médicales',
    'cat.sunglasses': 'Lunettes de soleil',
    'cat.contact_lens': 'Lentilles de contact',
    'cat.optical_lens': 'Verres optiques',
    'cat.accessory': 'Accessoires',
    'move.opening': 'Stock de départ',
    'move.purchase': 'Entrée (livraison)',
    'move.sale': 'Vente',
    'move.return': 'Retour client',
    'move.loss': 'Perte / casse',
    'move.adjustment': 'Ajustement',
    'move.split': 'Répartition en références',
    'move.cancel': 'Annulation de vente',
    'order.direct': 'Vente directe',
    'order.custom': 'Commande personnalisée',
    'status.pending': 'En attente',
    'status.preparing': 'En préparation',
    'status.ready': 'Prête',
    'status.delivered': 'Livrée',
    'status.cancelled': 'Annulée',
    'pay.cash': 'Espèces',
    'pay.card': 'Carte',
    'pay.other': 'Autre',
    'nav.home': 'Accueil',
    'nav.sales': 'Ventes',
    'nav.customers': 'Clients',
    'nav.stock': 'Stock',
    'nav.more': 'Plus',
  },
};

let lang = 'fr';
export function setLang(l) { if (CATALOG[l]) lang = l; }
/** Texte traduit ; si une clé manque dans la langue choisie, le français est utilisé. */
export function t(key) {
  return CATALOG[lang]?.[key] ?? CATALOG.fr[key] ?? key;
}
