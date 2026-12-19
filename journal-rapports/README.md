# 📝 Mes Rapports

Journal de rapports quotidiens, pensé d'abord pour l'iPhone. Il fonctionne hors connexion et n'a aucune dépendance.

## Fonctionnalités
- **Écrire** un rapport pour n'importe quelle date (raccourcis « Hier » et « Aujourd'hui »), plusieurs rapports possibles par jour
- **Étiquettes** colorées et **étiquettes spéciales ★** (Important, Urgent…) : bordure de couleur dans la liste et filtre rapide
- Ressenti du jour (emoji), heures travaillées, lieu, favori ⭐
- Boutons d'insertion : heure, puce, tâche ☐ (on la coche en touchant le rapport), **modèle** personnalisable
- Les listes continuent automatiquement à chaque retour à la ligne, **brouillon enregistré automatiquement**
- **Recherche** dans tout le texte, avec surlignage, filtres par étiquettes, favoris et période, et choix du tri
- **Calendrier** avec des pastilles de couleur, qu'on fait défiler d'un geste du doigt
- **Statistiques** : série de jours 🔥, heures du mois, mots écrits, graphique par semaine, ressenti sur 30 jours
- Partager un rapport (feuille de partage iOS), le dupliquer ou le modifier
- **Exports** : sauvegarde JSON (avec restauration ou fusion), Markdown, CSV pour Excel, impression et PDF
- Rappel quotidien, verrouillage par code à 4 chiffres
- 🎨 **Personnalisation complète** (Réglages) : 9 thèmes prêts, couleur principale et couleurs du fond, mode clair, sombre ou automatique, décor du fond (dégradé, points, lignes), style des cartes, police (système, arrondie, classique, machine à écrire, manuscrite), taille du texte, arrondi des coins, espacement, animations, vibrations, choix des champs affichés, emojis du ressenti, icônes du bas, écran d'ouverture, premier jour de la semaine, nom de l'appli, salutation avec ton prénom, et copie ou collage d'un thème
- Synchronisation optionnelle avec `server.py`

## Langages
| Fichier | Langage | Rôle |
|---|---|---|
| `index.html` | HTML | Structure |
| `styles.css` | CSS | Design de type iOS, mode sombre, zones sûres de l'iPhone |
| `app.js` | JavaScript | Toute la logique, stockage local |
| `sw.js` | JavaScript (Service Worker) | Mode hors connexion |
| `manifest.webmanifest` | JSON | Installation comme une appli |
| `icons/icon.svg` | SVG | Icône |
| `server.py` | Python | Serveur et sauvegarde optionnels |

## Utilisation sur iPhone
1. Héberger le dossier (GitHub Pages, Netlify…) ou lancer `python3 server.py` sur un ordinateur du même Wi-Fi.
2. Ouvrir l'adresse dans **Safari**, puis **Partager → Sur l'écran d'accueil**.
3. L'appli s'ouvre en plein écran et marche sans réseau.

> Les données restent sur l'appareil (stockage local). Pense à faire une **sauvegarde JSON** de temps en temps (Réglages).
