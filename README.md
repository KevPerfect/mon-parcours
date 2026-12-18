# Mon parcours PAE

Application de gestion de parcours universitaire construite à partir du PAE (programme annuel de l'étudiant).

**Conception et développement : Kev Perfect (KP)**

## Fonctions

- Import du PAE (PDF ou texte), avec détection des cours, des crédits ECTS et des quadrimestres
- Fiche par cours : statut, note /20, note visée, couleur, notes personnelles
- Dépôt des syllabus en PDF et analyse automatique (résumé, évaluation, chapitres, dates)
- Session de rattrapage (Q3) : un cours dont la note est sous 10/20 y passe automatiquement, avec un examen en août
- Horaire des cours importé par un lien iCal (.ics / webcal) ou un fichier .ics
- Accueil, tableau de bord, échéances, analyse (réussite, effort, cours à surveiller)
- Minuteur d'étude et plan de révision
- 5 modèles d'affichage (Nuit par défaut), menu à trois barres
- Accueil : bien démarrer, ma semaine, conseil du jour
- Sauvegarde et restauration des données

## Utilisation

L'application tient dans un seul fichier, `index.html`. Elle fonctionne comme artifact Claude : synchronisation entre appareils, dépôt de fichiers, aide de Claude, et installation comme app sur Windows, Linux et macOS. Ouverte directement dans un navigateur, elle fonctionne aussi, avec des données gardées seulement sur l'appareil.

## Contenu du dépôt

```
mon-parcours/
├── index.html      l'application complète (HTML, CSS et JavaScript)
├── apercus/        captures d'écran des différents écrans et modèles
├── LICENSE         licence MIT
└── README.md
```

## Aperçu

![Accueil](apercus/accueil.png)
![Accueil et analyse](apercus/accueil-analyse.png)
![Menu](apercus/menu.png)
![Modèles d'affichage](apercus/modeles.png)

## Licence

Distribué sous licence MIT. Voir [LICENSE](LICENSE).

© 2026 Kev Perfect
