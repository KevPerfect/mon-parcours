# Mise en route : comptes et abonnement à 2 €/mois

Mon parcours utilise :

- **Supabase** pour la base de données : les comptes, le rôle administrateur, les abonnements et les données de chaque utilisateur ;
- **Revolut Business** (API Merchant) pour encaisser l'abonnement mensuel.

Tant que l'appli ne connaît pas l'adresse Supabase, elle fonctionne comme avant, sans compte. Le blocage par abonnement commence dès que l'adresse et la clé publique sont ajoutées dans `www/index.html` (constante `CLOUD`).

L'appli Claude (artifact) n'est pas concernée : elle reste ton outil personnel.

## 1. Supabase (gratuit)

1. Crée un compte sur [supabase.com](https://supabase.com), puis un projet (région : *Central EU (Frankfurt)*). **Note bien le mot de passe de la base.**
2. *Project Settings > General* : note le **Project ID** (la « référence », par ex. `abcdwxyz…`).
3. *Project Settings > API* : note la **Project URL** et la clé publique **anon / publishable**. Ces deux valeurs vont dans l'appli. Elles ne sont pas secrètes.
4. *Authentication > URL Configuration* :
   - **Site URL** : `https://kevperfect.github.io/mon-parcours/app/`
   - **Redirect URLs** : ajoute `https://kevperfect.github.io/mon-parcours/merci.html` et `https://kevperfect.github.io/mon-parcours/app/`
5. *Account (en haut à droite) > Access Tokens* : crée un jeton pour le déploiement automatique.

> Sur l'offre gratuite, Supabase met le projet en pause après une semaine sans aucune visite. Il suffit de le relancer depuis le tableau de bord. Dès qu'il y a des abonnés, l'activité suffit à l'éviter.

## 2. Revolut Business

1. Il faut un compte **Revolut Business**, avec l'activité *Merchant* (paiements en ligne) activée.
   En Belgique, vendre un abonnement demande en principe un numéro d'entreprise (statut d'étudiant-indépendant).
2. Dans Revolut Business : *Merchant > API* (ou *APIs > Merchant API*), copie la **clé secrète de test (Sandbox)**. Commence en test pour vérifier que tout marche sans vrai paiement.

## 3. GitHub : secrets du dépôt

Dans le dépôt : *Settings > Secrets and variables > Actions*.

| Onglet | Nom | Valeur |
|---|---|---|
| Secrets | `SUPABASE_ACCESS_TOKEN` | le jeton de l'étape 1.5 |
| Secrets | `SUPABASE_PROJECT_REF` | le Project ID de l'étape 1.2 |
| Secrets | `SUPABASE_DB_PASSWORD` | le mot de passe de la base (étape 1.1) |
| Secrets | `REVOLUT_SECRET_KEY` | la clé secrète Revolut (test d'abord) |
| Variables | `REVOLUT_ENV` | `sandbox` pour les tests, puis `production` |

Ensuite : *Actions > Déployer la base de données > Run workflow*. Le workflow crée les tables et la sécurité, et met en ligne les fonctions de paiement.

**Ne colle jamais ces secrets dans une conversation ou un fichier du dépôt.**

## 4. L'appli

1. Envoie la **Project URL** et la **clé anon** (étape 1.3) pour qu'elles soient ajoutées dans `CLOUD`. Le site et les paquets sont ensuite mis à jour.
2. Ouvre l'appli, puis crée ton compte et confirme ton adresse e-mail.
3. Dans Supabase, *SQL Editor*, rends ton compte administrateur (remplace l'adresse par la tienne) :
   ```sql
   update public.profiles set role = 'admin' where email = 'ton.adresse@exemple.be';
   ```
4. Dans l'appli : *Menu ☰ > Administration > Installer l'abonnement chez Revolut*. Cela crée chez Revolut le plan à 2 €/mois et l'adresse qui reçoit les paiements.

## 5. Tester puis passer en réel

1. Crée un second compte de test et abonne-toi avec une [carte de test Revolut](https://developer.revolut.com/docs/guides/merchant/get-started/test-implementation/test-cards). Vérifie que l'appli se débloque, puis teste la résiliation dans *Mon compte*.
2. Pour encaisser pour de vrai :
   - remplace `REVOLUT_SECRET_KEY` par la clé de production ;
   - mets `REVOLUT_ENV` à `production` ;
   - relance *Déployer la base de données* ;
   - clique à nouveau sur *Installer l'abonnement chez Revolut*.

## Ce que fait l'administrateur

Le menu *Administration* donne accès à :

- la liste des comptes, leur date d'inscription et l'état de leur abonnement ;
- le nombre d'abonnés actifs et le revenu mensuel brut ;
- l'**accès offert**, une case à cocher qui donne l'accès sans payer ;
- le rôle *Administrateur*, à donner à un autre compte. Il reste toujours au moins un administrateur.

## Sécurité

- La base refuse à un utilisateur de lire ou d'écrire les données d'un autre compte.
- Elle refuse aussi de modifier son propre abonnement.
- Sans abonnement valide, la base refuse aussi les données : le blocage ne dépend donc pas seulement de l'appli.
- Seules les fonctions serveur, avec la clé de service, peuvent changer un abonnement. Elles le font après vérification chez Revolut.
- Les événements de Revolut sont vérifiés par signature (HMAC-SHA256) avant d'être pris en compte.
