# Mon parcours PAE

Application de gestion de parcours universitaire construite à partir du PAE (programme annuel de l'étudiant), disponible sur **Windows, Linux, Android et iOS**.

**Conception et développement : Kev Perfect (KP)**

🌐 **Site et appli web : [kevperfect.github.io/mon-parcours](https://kevperfect.github.io/mon-parcours/)**

## Site web

Site et appli web : https://kevperfect.github.io/mon-parcours/ (l'appli est dans `/app`, installable sur l'écran d'accueil de l'iPhone avec Safari › Partager › « Sur l'écran d'accueil »).

## Télécharger

Les fichiers prêts à installer se trouvent dans la page [Releases](../../releases/latest) :

| Système | Fichier | Installation |
|---|---|---|
| Windows | `Mon parcours_x.y.z_x64-setup.exe` ou `.msi` | Double-clic. Si Windows SmartScreen avertit : « Informations complémentaires » puis « Exécuter quand même ». |
| Linux | `.AppImage` ou `.deb` | AppImage : `chmod +x` puis lancer. Debian/Ubuntu : `sudo apt install ./fichier.deb`. |
| Android | `MonParcours-android.apk` | Ouvrir le fichier sur le téléphone et autoriser l'installation depuis cette source. |
| iOS | `MonParcours-ios-non-signe.ipa` | Non signé : à installer avec Sideloadly ou AltStore (compte Apple gratuit, à renouveler tous les 7 jours). Une diffusion sur l'App Store demande un compte Apple Developer. |

## Fonctions

- Import du PAE (PDF ou texte) : cours, crédits ECTS, quadrimestres
- Fiche par cours : statut, note /20, note visée, couleur, chapitres, notes personnelles
- Dépôt des syllabus en PDF
- Session de rattrapage (Q3) : un cours sous 10/20 y passe automatiquement, examen en août
- Horaire des cours connecté par un lien iCal (.ics / webcal), synchronisé automatiquement
- Accueil, tableau de bord, échéances, analyse (réussite, effort, cours à surveiller)
- Minuteur d'étude, 5 modèles d'affichage (Nuit par défaut), menu à trois barres
- Sauvegarde et restauration des données (JSON)

Les applications installées lisent elles-mêmes le PAE et les syllabus PDF, sans connexion : cours, crédits, titulaire, chapitres, modalités d'évaluation et dates d'examen ou de remise. Les données restent sur l'appareil. Le plan de révision généré et la synchronisation entre appareils existent seulement dans la version Claude de l'application.

## Contenu du dépôt

```
mon-parcours/
├── site/                    site web (présentation) et fichiers de l'appli web installable
├── www/                     l'application (index.html) et vendor/pdfjs (lecture des PDF hors ligne)
├── src-tauri/               version bureau Windows et Linux (Tauri, Rust)
├── capacitor.config.json    version mobile Android et iOS (Capacitor)
├── assets/                  icône et écran de démarrage mobiles
├── app-icon.png             icône de l'application (KP)
├── .github/workflows/       compilation automatique de toutes les versions
├── docs/apercus/            captures d'écran
├── package.json
├── LICENSE                  licence MIT
└── README.md
```

## Compiler

Automatique : pousser un tag `v*` (par exemple `git tag v1.0.1 && git push --tags`, après avoir changé la version dans `package.json`, `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`), ou lancer « Compiler Mon parcours » depuis l'onglet Actions. Les fichiers arrivent dans Releases.

À la main :

```bash
npm install
npm run build:bureau        # Windows ou Linux, selon la machine (Rust requis)
npm run android             # puis ouvrir le dossier android/ dans Android Studio
npm run ios                 # sur un Mac, puis ouvrir ios/App dans Xcode
```

## Aperçu

![Accueil](docs/apercus/accueil.png)
![Accueil et analyse](docs/apercus/accueil-analyse.png)
![Menu](docs/apercus/menu.png)
![Modèles d'affichage](docs/apercus/modeles.png)

## Licence

Distribué sous licence MIT. Voir [LICENSE](LICENSE).

© 2026 Kev Perfect
