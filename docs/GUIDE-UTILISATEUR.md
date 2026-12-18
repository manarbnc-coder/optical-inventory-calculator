# Guide d’utilisation — Inventaire Optique

## Avant de commencer
- L’application fonctionne **sans Internet** une fois installée.
- Les données restent **uniquement sur ce téléphone**. Faites une **sauvegarde** régulièrement (Paramètres › Sauvegarde).
- Il n’y a pas de mot de passe : gardez le téléphone verrouillé quand vous ne l’utilisez pas.

## 1. Démarrer un inventaire
1. **Accueil** › **Nouvel inventaire**.
2. Donnez un titre (facultatif) et vérifiez la date.
3. **Emplacements à compter** : indiquez le nombre de **zones d’exposition** (E1, E2…), de **tiroirs** (D1, D2…) et de **sections par tiroir** (S1, S2…). Les valeurs du dernier inventaire sont déjà remplies. L’application affiche combien d’emplacements seront comptés.
4. **Démarrer l’inventaire**.

Changer ces nombres ne modifie jamais les inventaires précédents : ils gardent leurs emplacements dans l’Historique.

## 2. Compter un emplacement
1. Onglet **Comptage** : chaque emplacement est affiché avec sa couleur :
   - blanc = **En attente** (pas encore visité) ;
   - orange = **En cours** (commencé, pas terminé) ;
   - vert ✓ = **Terminé**.
2. Touchez un emplacement (par ex. **E1**).
3. Pour chaque groupe de lunettes : choisissez la **Marque**, la **Cible** (Homme, Femme, Enfant, Unisexe), le **Type** (Médical, Solaire), saisissez la **Quantité**, puis **Ajouter la ligne**.
   - La marque, la cible et le type restent sélectionnés pour aller plus vite.
   - Marque absente ? Touchez **+ Nouvelle marque**.
   - Si la même marque/cible/type existe déjà dans cet emplacement, l’application propose de **l’ajouter à la ligne existante**.
4. Corriger : ✎ pour modifier une ligne, ✕ pour la supprimer.
5. Quand tout l’emplacement est compté : **Terminer et enregistrer la zone**.
   - Emplacement vide ? Appuyez quand même sur le bouton et confirmez **zéro lunette**.

Chaque ligne est enregistrée immédiatement : si le téléphone s’éteint, rien n’est perdu.

## 3. Corriger un emplacement terminé
Touchez l’emplacement vert › **Rouvrir pour corriger** › faites les corrections › **Terminer et enregistrer la zone**.
Tant qu’il est rouvert, il n’est **pas** compté dans les totaux.

## 4. Calculatrice
Onglet **Calcul** : choisissez Marque, Cible et Type (ou « Toutes / Tous »).
Exemples :
- Tous + Tous + **Médical** = total des lunettes médicales ;
- **Ray-Ban** + Toutes + Tous = total Ray-Ban ;
- **Dior** + **Enfant** + **Médical**.

Seuls les emplacements **terminés** sont comptés. La ligne « Calculé sur X emplacement(s) terminé(s) sur Y » le rappelle.

**Enregistrer le résultat** : choisissez les filtres puis **Exporter en Excel (.xlsx)**. Le fichier contient les filtres, le total, les répartitions (marque, cible, type, emplacement), chaque ligne comptée et la liste des emplacements non inclus.

Pour chaque export (calculatrice, rapports, sauvegardes), une fenêtre **Fichier prêt** s’ouvre :
- **Enregistrer** : le fichier va dans **Téléchargements** (application *Fichiers* du téléphone) ;
- **Partager…** (si le téléphone le permet) : l’envoyer vers Drive, e-mail, WhatsApp…

## 5. Terminer l’inventaire et les rapports
- **Accueil** › **Clôturer l’inventaire** quand tout est compté. S’il reste des emplacements, l’inventaire est gardé comme **INCOMPLET**.
- **Historique** : touchez un inventaire pour voir le rapport, puis **Excel (.xlsx)** ou **PDF**. Le fichier est enregistré dans les Téléchargements du téléphone.

## 6. Sauvegarde et restauration
- **Paramètres › Créer une sauvegarde** : crée un fichier `.json` dans les Téléchargements. Copiez-le ailleurs (ordinateur, clé USB…).
- **Sauvegarde chiffrée** : même chose, protégée par un mot de passe (8 caractères minimum). **Sans ce mot de passe, la sauvegarde est irrécupérable.**
- **Restaurer une sauvegarde** : choisissez le fichier. L’application le vérifie, affiche son contenu, puis demande de taper **REMPLACER** si le téléphone contient déjà des données. Une sauvegarde de sécurité des données actuelles est téléchargée avant le remplacement.
- Pour changer de téléphone : sauvegarde sur l’ancien › copier le fichier › installer l’application sur le nouveau › Restaurer.

## 7. Paramètres
- **Marques** : ajouter, coller une liste, importer un fichier Excel/CSV (1ʳᵉ colonne), renommer, supprimer. Une marque déjà comptée est **archivée** (masquée), pas effacée.
- **Emplacements** : ajouter, modifier le code, le groupe, la capacité (indicative), supprimer (archivé s’il a un historique).
- **Classifications** : ajouter ou retirer des cibles et des types.

## En cas de problème
- **Bandeau rouge « Échec de l’enregistrement »** : la dernière modification n’a pas été enregistrée. Libérez de l’espace sur le téléphone puis recommencez.
- **Bandeau bleu « Nouvelle version disponible »** : touchez **Mettre à jour**. Les données sont conservées.
- Ne videz pas les données du navigateur Chrome pour ce site : cela efface l’inventaire (sauf si vous avez une sauvegarde).
