// Parties de l'application affichées.
// Pour l'instant, seule la gestion du stock (flux des produits) est affichée. Les ventes complètes,
// les clients, les ordonnances, les commandes et les paiements sont cachés (« en cours de mise à jour ») ;
// leurs données sont conservées et continuent d'être sauvegardées et synchronisées.
// Les tests automatiques peuvent réafficher tout en mettant localStorage 'optistock.fullShop' à '1'.
let full = false;
try { full = localStorage.getItem('optistock.fullShop') === '1'; } catch { /* stockage indisponible */ }
export const FULL_SHOP = full;
