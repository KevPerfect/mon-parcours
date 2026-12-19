# Mise en route : comptes et accès à vie à 19,99 €

Mon parcours utilise :

- **Supabase** pour la base de données : les comptes, le rôle administrateur, les accès payés et les données de chaque utilisateur ;
- **Revolut Business** (API Merchant) et **PayPal** pour encaisser le paiement unique de 19,99 €, qui donne l'accès à vie. L'utilisateur choisit l'un ou l'autre.

Tant que l'appli ne connaît pas l'adresse Supabase, elle fonctionne comme avant, sans compte. Le blocage (paiement obligatoire) commence dès que l'adresse et la clé publique sont ajoutées dans `www/index.html` (constante `CLOUD`).

L'appli Claude (artifact) n'est pas concernée : elle reste ton outil personnel.

## 1. Supabase (gratuit)

1. Crée un compte sur [supabase.com](https://supabase.com), puis un projet (région : *Central EU (Frankfurt)*). **Note bien le mot de passe de la base.**
2. *Project Settings > General* : note le **Project ID** (la « référence », par ex. `abcdwxyz…`).
3. *Project Settings > API* : note la **Project URL** et la clé publique **anon / publishable**. Ces deux valeurs vont dans l'appli. Elles ne sont pas secrètes.
4. *Authentication > URL Configuration* :
   - **Site URL** : `https://kevperfect.github.io/mon-parcours/app/`
   - **Redirect URLs** : ajoute `https://kevperfect.github.io/mon-parcours/merci.html` et `https://kevperfect.github.io/mon-parcours/app/`
5. *Account (en haut à droite) > Access Tokens* : crée un jeton pour le déploiement automatique.

> Sur l'offre gratuite, Supabase met le projet en pause après une semaine sans aucune visite. Il suffit de le relancer depuis le tableau de bord. Dès qu'il y a des utilisateurs, l'activité suffit à l'éviter.

## 2. Revolut Business

1. Il faut un compte **Revolut Business**, avec l'activité *Merchant* (paiements en ligne) activée.
   En Belgique, vendre l'appli demande en principe un numéro d'entreprise (statut d'étudiant-indépendant).
2. Dans Revolut Business : *Merchant > API* (ou *APIs > Merchant API*), copie la **clé secrète de test (Sandbox)**. Commence en test pour vérifier que tout marche sans vrai paiement.

## 3. GitHub : un seul secret pour tout configurer

1. Dans Supabase : avatar en haut à droite > **Account preferences** > **Access Tokens** > *Generate new token*. Copie-le.
2. Dans le dépôt GitHub : *Settings > Secrets and variables > Actions > New repository secret*, nom `SUPABASE_ACCESS_TOKEN`, puis colle le jeton.
3. *Actions > Déployer la base de données > Run workflow*.

Le workflow crée les tables et la sécurité, règle les adresses du site et désactive la confirmation par e-mail (le service d'e-mail gratuit de Supabase n'envoie que quelques messages par heure). Il met aussi en ligne les fonctions de paiement.

Pour le paiement, ajoute plus tard le secret `REVOLUT_SECRET_KEY` et la variable `REVOLUT_ENV` (`sandbox`, puis `production`), puis relance le workflow. Pour réactiver la confirmation par e-mail (après avoir branché un service d'e-mail), crée la variable `CONFIRMER_EMAIL` = `true`.

**Ne colle jamais ces secrets dans une conversation ou un fichier du dépôt.**

## 3 bis. Sans jeton : tout faire depuis le tableau de bord Supabase

Si la création d'un jeton d'accès n'est pas possible :

1. **Base** : colle [`supabase/base-mon-parcours.sql`](../supabase/base-mon-parcours.sql) dans *SQL Editor*, puis clique sur *Run*. Ce fichier peut être relancé sans risque après chaque mise à jour.
2. **Fonctions** : dans *Edge Functions > Deploy a new function > Via Editor*, crée deux fonctions et colle le fichier complet correspondant :
   - `abonnement` : [`supabase/tableau-de-bord/abonnement.ts`](../supabase/tableau-de-bord/abonnement.ts)
   - `revolut-webhook` : [`supabase/tableau-de-bord/revolut-webhook.ts`](../supabase/tableau-de-bord/revolut-webhook.ts). Dans ses réglages, désactive **Verify JWT**, car c'est Revolut qui l'appelle.
3. **Secrets** : dans *Edge Functions > Secrets*, ajoute :

   | Nom | Valeur |
   |---|---|
   | `SITE_URL` | `https://kevperfect.github.io/mon-parcours` |
   | `REVOLUT_SECRET_KEY` et `REVOLUT_ENV` | clé Revolut, et `sandbox` puis `production` |
   | `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET` et `PAYPAL_ENV` | identifiants PayPal, et `sandbox` puis `production` |

## PayPal

1. Connecte-toi sur [developer.paypal.com](https://developer.paypal.com) avec ton compte PayPal. Il faut un compte **Business** pour encaisser en réel.
2. *Apps & Credentials* : en mode **Sandbox**, crée une app (*Create App*, type *Merchant*), puis copie le **Client ID** et le **Secret**.
3. Mets-les dans les secrets `PAYPAL_CLIENT_ID` et `PAYPAL_SECRET`, avec `PAYPAL_ENV` = `sandbox`. Teste avec un compte acheteur de test, que tu trouves dans *Sandbox > Accounts*.
4. Pour encaisser en réel : refais l'étape 2 en mode **Live**, remplace les deux secrets et mets `PAYPAL_ENV` = `production`.

Après le paiement, l'appli vérifie elle-même la commande auprès de PayPal et encaisse le paiement approuvé. Il n'y a pas de webhook PayPal à configurer.

## 4. L'appli

1. Envoie la **Project URL** et la **clé anon** (étape 1.3) pour qu'elles soient ajoutées dans `CLOUD`. Le site et les paquets sont ensuite mis à jour.
2. Ouvre l'appli, puis crée ton compte et confirme ton adresse e-mail.
3. Dans Supabase, *SQL Editor*, choisis le **mot de passe administrateur** (8 caractères minimum, différent de celui de ton compte) :
   ```sql
   select public.set_admin_code('ton mot de passe administrateur');
   ```
   Il n'est jamais stocké en clair, seulement son empreinte. Pour le changer, relance la même ligne.
4. Pour ouvrir l'administration, va sur l'écran de connexion et clique sur le **point final** de la phrase « Connecte-toi pour retrouver ton parcours. ». Le titre devient « Administration » et un champ *Mot de passe administrateur* apparaît. Connecte-toi avec ton compte et ce mot de passe : ton compte devient administrateur. Ensuite, clique sur *Installer le paiement Revolut* : Revolut signalera alors chaque paiement à l'appli.

## 5. Tester puis passer en réel

1. Crée un second compte de test et paie avec une [carte de test Revolut](https://developer.revolut.com/docs/guides/merchant/get-started/test-implementation/test-cards). Vérifie que l'appli se débloque et que *Mon compte* affiche « Accès à vie ».
2. Pour encaisser pour de vrai :
   - remplace `REVOLUT_SECRET_KEY` par la clé de production ;
   - mets `REVOLUT_ENV` à `production` ;
   - relance *Déployer la base de données* ;
   - clique à nouveau sur *Installer le paiement Revolut*.

## Ce que fait l'administrateur

L'administration n'apparaît pas dans le menu. On l'ouvre par le point final de la phrase de l'écran de connexion. Seul un compte administrateur peut y entrer. Elle donne accès à :

- la liste des comptes, leur date d'inscription et leur accès ;
- le nombre d'accès à vie payés et le revenu total brut ;
- l'**accès offert**, une case à cocher qui donne l'accès sans payer ;
- le rôle *Administrateur*, à donner à un autre compte. Il reste toujours au moins un administrateur.

## Sécurité

- La base refuse à un utilisateur de lire ou d'écrire les données d'un autre compte.
- Elle refuse aussi de modifier son propre accès.
- Sans accès valide, la base refuse aussi les données : le blocage ne dépend donc pas seulement de l'appli.
- Seules les fonctions serveur, avec la clé de service, peuvent ouvrir l'accès à vie. Elles le font après avoir vérifié chez Revolut que la commande est payée.
- Les événements de Revolut sont vérifiés par signature (HMAC-SHA256) avant d'être pris en compte.
