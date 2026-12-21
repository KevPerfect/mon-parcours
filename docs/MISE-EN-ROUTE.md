# Mise en route : comptes et accès à 19,99 € par an

Mon parcours utilise :

- **Supabase** pour la base de données : les comptes, le rôle administrateur, les accès payés et les données de chaque utilisateur ;
- **Stripe** et **PayPal** pour encaisser 19,99 €, qui donnent un an d'accès. Il n'y a pas de renouvellement automatique : à la fin de l'année, l'appli redemande le paiement, et l'utilisateur peut prolonger d'un an pendant le dernier mois (l'année s'ajoute à la date de fin). Les anciens accès à vie restent valables. L'utilisateur choisit :
  - **Wero, Bancontact ou sa banque** : page de paiement Stripe ; sur téléphone, l'app bancaire s'ouvre, sur ordinateur un QR code s'affiche ;
  - **carte Visa ou Mastercard** : champs sécurisés de PayPal dans l'appli ;
  - **PayPal** : connexion au compte PayPal.

  Les données de carte ou de banque sont saisies chez Stripe, chez PayPal ou dans l'app bancaire, jamais dans l'appli.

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

## 2. PayPal Business

1. Il faut un compte **PayPal Business** (gratuit à ouvrir). En Belgique, vendre l'appli demande en principe un numéro d'entreprise (statut d'étudiant-indépendant).
2. Connecte-toi sur [developer.paypal.com](https://developer.paypal.com). *Apps & Credentials* : en mode **Sandbox**, crée une app (*Create App*, type *Merchant*), puis copie le **Client ID** et le **Secret**. Commence en test pour vérifier que tout marche sans vrai paiement.
3. **Bancontact** passe maintenant par Stripe (section 2 bis) : rien à activer chez PayPal.
4. **Carte dans l'appli** : le bouton carte affiche les champs sécurisés de PayPal (*Card Fields*) directement dans l'appli. Le numéro de carte reste dans les champs de PayPal : l'appli ne le voit jamais. En sandbox, ça marche tout de suite. En réel, PayPal doit activer **Advanced Credit and Debit Card Payments** sur ton compte Business (*developer.paypal.com > Apps & Credentials > ton app Live > Features*). Tant que ce n'est pas activé, l'appli ouvre à la place la page PayPal « payer par carte ».
5. **App PayPal** : PayPal ne permet d'ouvrir directement son application (*App Switch*) qu'aux vendeurs et acheteurs des États-Unis. Ailleurs, le bouton PayPal ouvre la page de connexion PayPal ; sur téléphone, PayPal y propose lui-même son app quand il le peut.
6. **Carte sans compte PayPal** : dans ton compte PayPal Business, *Paramètres du compte > Paiements sur site web*, active **Compte PayPal facultatif**. L'acheteur peut alors payer par carte sans créer de compte PayPal.

Après le paiement, l'appli vérifie elle-même la commande auprès de PayPal et encaisse le paiement approuvé. Il n'y a pas de webhook à configurer.

## 2 bis. Stripe : Wero, Bancontact et banques

1. Crée un compte sur [dashboard.stripe.com/register](https://dashboard.stripe.com/register) (pays : celui de ton activité). Tu peux tout tester en **mode test** avant d'activer le compte.
2. *Settings > Payment methods* ([lien](https://dashboard.stripe.com/settings/payment_methods)) : active **Wero**, **Bancontact**, et si tu veux d'autres banques européennes (**iDEAL**, **EPS**…). Évite les prélèvements SEPA : leur confirmation prend plusieurs jours. Stripe montre à chaque acheteur les moyens qui marchent dans son pays.
3. *Developers > API keys* : copie la **Secret key** (`sk_test_…` en test, `sk_live_…` en réel). **Ne la colle jamais dans une conversation ni dans le dépôt.**
4. Supabase > *Edge Functions > Secrets* : ajoute le secret **`STRIPE_SECRET_KEY`** avec cette clé. Rien d'autre à configurer : pas de webhook, l'appli vérifie la session Stripe au retour.
5. Tant que ce secret manque, le bouton « Wero, Bancontact ou ta banque » affiche « Stripe n'est pas encore configuré » ; la carte et PayPal marchent quand même.
6. En test, Stripe affiche une page où tu choisis « autoriser » ou « refuser » le paiement. En réel (`sk_live_…`), c'est le vrai Wero / Bancontact / la vraie banque.

## 3. GitHub : un seul secret pour tout configurer

1. Dans Supabase : avatar en haut à droite > **Account preferences** > **Access Tokens** > *Generate new token*. Copie-le.
2. Dans le dépôt GitHub : *Settings > Secrets and variables > Actions > New repository secret*, nom `SUPABASE_ACCESS_TOKEN`, puis colle le jeton.
3. *Actions > Déployer la base de données > Run workflow*.

Le workflow crée les tables et la sécurité, règle les adresses du site et désactive la confirmation par e-mail (le service d'e-mail gratuit de Supabase n'envoie que quelques messages par heure). Il met aussi en ligne les fonctions de paiement.

Pour le paiement, ajoute les secrets `PAYPAL_CLIENT_ID` et `PAYPAL_SECRET` et la variable `PAYPAL_ENV` (`sandbox`, puis `production`), puis relance le workflow. Pour réactiver la confirmation par e-mail (après avoir branché un service d'e-mail), crée la variable `CONFIRMER_EMAIL` = `true`.

**Ne colle jamais ces secrets dans une conversation ou un fichier du dépôt.**

## 3 bis. Sans jeton : tout faire depuis le tableau de bord Supabase

Si la création d'un jeton d'accès n'est pas possible :

1. **Base** : colle [`supabase/base-mon-parcours.sql`](../supabase/base-mon-parcours.sql) dans *SQL Editor*, puis clique sur *Run*. Ce fichier peut être relancé sans risque après chaque mise à jour.
2. **Fonction** : dans *Edge Functions > Deploy a new function > Via Editor*, crée la fonction `abonnement` et colle le fichier complet [`supabase/tableau-de-bord/abonnement.ts`](../supabase/tableau-de-bord/abonnement.ts). Après une mise à jour, ouvre la fonction, remplace tout le code et clique sur *Deploy*. Si tu avais créé une fonction `revolut-webhook`, supprime-la : elle ne sert plus.
3. **Secrets** : dans *Edge Functions > Secrets*, ajoute :

   | Nom | Valeur |
   |---|---|
   | `SITE_URL` | `https://kevperfect.github.io/mon-parcours` |
   | `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET` et `PAYPAL_ENV` | identifiants PayPal, et `sandbox` puis `production` |

## 4. L'appli

1. Envoie la **Project URL** et la **clé anon** (étape 1.3) pour qu'elles soient ajoutées dans `CLOUD`. Le site et les paquets sont ensuite mis à jour.
2. Ouvre l'appli, puis crée ton compte et confirme ton adresse e-mail.
3. Dans Supabase, *SQL Editor*, choisis le **mot de passe administrateur** (8 caractères minimum, différent de celui de ton compte) :
   ```sql
   select public.set_admin_code('ton mot de passe administrateur');
   ```
   Il n'est jamais stocké en clair, seulement son empreinte. Pour le changer, relance la même ligne.
4. Pour ouvrir l'administration, va sur l'écran de connexion et clique sur le **point final** de la phrase « Connecte-toi pour retrouver ton parcours. ». Le titre devient « Administration » et un champ *Mot de passe administrateur* apparaît. Connecte-toi avec ton compte et ce mot de passe : ton compte devient administrateur.

## 5. Tester puis passer en réel

1. Crée un second compte de test et paie avec un compte acheteur de test PayPal (*Sandbox > Accounts* sur developer.paypal.com) ou une carte de test. Vérifie que l'appli se débloque et que *Mon compte* affiche « Accès à vie ».
2. Pour encaisser pour de vrai :
   - sur developer.paypal.com, passe en mode **Live** et copie le Client ID et le Secret de l'app Live ;
   - remplace `PAYPAL_CLIENT_ID` et `PAYPAL_SECRET` par ces valeurs ;
   - mets `PAYPAL_ENV` à `production` (dans les secrets des Edge Functions, ou relance *Déployer la base de données*).

## Ce que fait l'administrateur

L'administration n'apparaît pas dans le menu. On l'ouvre par le point final de la phrase de l'écran de connexion. Seul un compte administrateur peut y entrer. Elle donne accès à :

- la liste des comptes, leur date d'inscription et leur accès ;
- le nombre d'accès annuels actifs et le revenu annuel brut correspondant ;
- l'**accès offert**, une case à cocher qui donne l'accès sans payer ;
- le rôle *Administrateur*, à donner à un autre compte. Il reste toujours au moins un administrateur.

## Sécurité

- La base refuse à un utilisateur de lire ou d'écrire les données d'un autre compte.
- Elle refuse aussi de modifier son propre accès.
- Sans accès valide, la base refuse aussi les données : le blocage ne dépend donc pas seulement de l'appli.
- Seules les fonctions serveur, avec la clé de service, peuvent ajouter une année d'accès (colonne `paid_until`). Elles le font après avoir vérifié chez PayPal que la commande est payée, en euros, au bon montant et pour ce compte.

## Administration (version 2.0.0)

1. Dans Supabase › SQL Editor, colle et exécute `supabase/migrations/20261221230000_administration.sql` (journal des paiements, analyse d'utilisation, remise à zéro et restauration des données d'un client).
2. Recolle `supabase/tableau-de-bord/abonnement.ts` dans la fonction `abonnement` et déploie (actions « vérifier le paiement » et « supprimer le compte »).
3. Connecte-toi avec ton compte administrateur : « Administration » apparaît dans le menu ☰ (tableau de bord, comptes, paiements).

## Mois d'essai gratuit (version 2.1.0)

Colle et exécute `supabase/migrations/20261221240000_essai_gratuit.sql` dans SQL Editor, puis recolle `supabase/tableau-de-bord/abonnement.ts`. Chaque nouveau compte a 1 mois gratuit ; les comptes existants reçoivent 1 mois à partir du jour où le SQL est exécuté.
