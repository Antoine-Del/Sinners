# Sinners

Liste des véhicules recherchés, partagée avec les PM qui les livrent. Une application Node (seule dépendance npm : sharp, pour réduire les photos), base SQLite, photos stockées à côté.

## Lancer en local

```sh
npm ci
INSECURE_COOKIE=1 ADMIN_USER=Moi ADMIN_PASSWORD='au moins 8 caractères' node src/server.js
```

Puis ouvrir http://localhost:3000. Node 22.13 ou plus récent. Tests : `npm test`.

## Variables

| Nom | Rôle |
|---|---|
| `ADMIN_USER`, `ADMIN_PASSWORD` | Créent le premier compte admin, seulement si la base est vide. Peuvent être retirées ensuite. |
| `DATA_DIR` | Base et photos. `/data` dans l'image Docker : **y monter un volume persistant**. |
| `PORT` | 3000 par défaut. |
| `STOCK_SEED` | Facultatif. Stock de départ en JSON encodé en base64, lu une seule fois. Forme : `{"items":[{"name","units":[…]}],"places":[{"name","cash","max","stock":{item:[…]},"reserve":{…}}]}`. |
| `STOCK_ICONS` | Facultatif. Icônes de départ des items du stock, `{"nom":"icône"}` en JSON encodé en base64. Ne remplace jamais un choix fait dans Réglages. |
| `NOTES_SEED` | Facultatif. Notes de départ, `[{"title","body"}]` en JSON encodé en base64, lues une seule fois. |
| `MAIN_HOST` | Facultatif. Adresse principale du site, sans `https://`. La page ouverte depuis une autre adresse y est renvoyée. |
| `INSECURE_COOKIE` | `1` seulement en local, sans HTTPS. |

Le conteneur expose `/healthz` et tourne avec l'utilisateur `node`.

## Photos

`data/catalog.json` contient les modèles GTA V et l'adresse de leurs vues avant et arrière (gta.wiki, puis documentation FiveM ; le wiki Fandom refuse les serveurs). Le site télécharge chaque adresse une seule fois. Un nom absent du catalogue est cherché en direct sur le wiki. En cas de panne, le site réessaie toutes les 20 minutes.

Après une mise à jour du jeu : `node scripts/build-catalog.mjs`, puis valider le nouveau fichier.

## Lire une capture

« + », puis « Liste ou capture » : l'admin colle ou choisit une capture de la liste du jeu, le site en tire les noms et les montre avant l'ajout. La lecture se fait sur le serveur avec Tesseract (installé par le Dockerfile ; en local : `apt install tesseract-ocr tesseract-ocr-fra`). L'image n'est ni gardée, ni envoyée ailleurs. Les noms français du jeu absents du catalogue se déclarent dans `FRENCH` (`src/catalog.js`).

## Règles

- Le premier compte créé est le super admin : lui seul nomme, modifie ou retire les admins, et personne d'autre ne peut toucher à son compte. Un admin gère la liste, les livraisons et les comptes PM.
- « Vue Petite Main » change seulement l'affichage : un véhicule marqué trouvé dans cette vue l'est vraiment.
- Un compte se supprime une fois désactivé. S'il a des livraisons, elles restent au compteur sous « Nom (supprimé) » et son identifiant redevient libre.
- Une ligne = un véhicule, trouvé par une seule personne. Pas de réservation : le premier qui appuie sur « Je l'ai trouvé » l'emporte, et il revient à trouver tant qu'il n'est pas reçu : par « Annuler » juste après pour un PM, par « Je l'ai perdu » pour Sinners et les admins. Ensuite, un admin le remet à trouver.
- Étapes : à trouver → trouvé → à payer (reçu) → payé. Seuls le compte « Sinners » et le super admin passent en « Reçu » la trouvaille d'un PM ou d'un autre admin, et elle attend sans limite de temps. La réception ajoute un véhicule au compteur. Un PM ne voit que la liste à trouver : le serveur ne lui envoie rien d'autre, pas même ses trouvailles. Un véhicule payé disparaît de l'écran des admins ; « Annuler », dans le message affiché juste après, le remet à payer.
- Compte « Sinners » (celui du groupe, reconnu à son identifiant) : ce qu'il trouve reste 15 minutes dans « Trouvé », avec « Je l'ai perdu », puis passe tout seul en payé et compte au compteur, sans réception. S'il est PM, il garde les onglets « Trouvé » et « Payé », et voit aussi les véhicules trouvés par les autres tant qu'ils ne sont pas reçus. Le serveur vérifie toutes les 10 secondes et au démarrage. Ce que trouve le super admin est enregistré au nom de ce compte, de la même façon. Au démarrage, ce qui restait à son propre nom (véhicules et compteur) passe à Sinners ; la colonne `moved_from` garde l'ancien compte. Retour arrière : `UPDATE vehicles SET user_id = moved_from, moved_from = NULL WHERE moved_from IS NOT NULL`, et pareil pour `deliveries`.
- Le compte « Sinners », admin ou PM, crée des comptes PM depuis la roue. Il ne crée pas d'admin, et ne voit ni ne modifie les comptes existants. Même admin, il n'a ni Compteur, ni Comptes, ni Réglages, ni « Vue Petite Main ». Il ne change pas son propre mot de passe, même par un lien : cela se fait depuis Comptes, par le super admin.
- Pas de doublon : un véhicule encore à trouver ou trouvé ne s'ajoute pas une deuxième fois (même modèle, ou même nom pour un véhicule hors catalogue). Une liste collée garde le reste et dit ce qui a été ignoré. Une fois reçu ou payé, un véhicule peut être redemandé. Remettre un véhicule à trouver n'est jamais bloqué.
- Chaque matin à 6h, heure de Paris, les véhicules encore à trouver sont supprimés. Trouvés, à payer et payés restent. Si le site est arrêté à 6h, il le fait au démarrage. L'historique garde les noms supprimés.
- Liste fermée : le compte « Sinners » et le super admin ferment et rouvrent la liste depuis la page Véhicules. Fermée, les PM ne reçoivent plus les véhicules à trouver et ne peuvent plus en déclarer un. Les admins voient toujours tout. L'état est en base et survit à un redémarrage.
- Réglages (super admin seulement) : items du stock et appartements.
- Remettre à trouver un véhicule « À payer » retire sa livraison du compteur. Une fois payé, elle reste comptée, même si le véhicule est supprimé.
- Un véhicule « À payer » ne se supprime pas : il faut d'abord le marquer payé ou le remettre à trouver.
- Mot de passe d'un PM : généré par le site à la création du compte, ou depuis « Modifier », et affiché une seule fois. Tant que le PM ne l'a pas remplacé par le sien, le serveur lui refuse tout le reste. Les comptes admin et « Sinners » gardent un mot de passe choisi à la main, sans changement imposé.
- Changer un mot de passe annule le lien de réinitialisation en attente. Un admin change le sien depuis « Mon compte », avec l'actuel.
- Compteur des véhicules trouvés : admins seulement.
- Stock (les admins voient et modifient les quantités, les PM n'y ont pas accès) : des appartements, avec leur argent et leur plafond, et des items, avec une seule quantité ou découpés en étapes. Nommer la première étape d'un item simple garde ses quantités. La réserve est comptée à part, hors total et hors valeur marchande. Une quantité ne passe jamais sous zéro. Pour l'argent, « Vide » met 0 et « Max » met le plafond de l'appartement. Items, étapes, prix de vente et appartements se gèrent dans Réglages, par le super admin seulement (vérifié par le serveur).
- Ardoise (admins seulement, vérifié par le serveur) : ce qu'on doit à quelqu'un et ce qu'il nous doit, en texte libre (« 50.000$ », « 2 Uzi »). Une ardoise réglée passe dans « Réglées » et peut être remise en cours.
- Notes (admins seulement, vérifié par le serveur ; dans la barre pour Sinners et le super admin, sous la roue pour les autres admins) : des textes libres, par exemple les tarifs. « Crochet : » seul sur une ligne s'affiche en titre, « PM : 200$ » en ligne nom et valeur. Deux admins ne peuvent pas s'écraser une note sans le voir.
- Historique (super admin seulement, vérifié par le serveur) : chaque changement du stock, des véhicules trouvés et payés, des ardoises et des notes, avec le compte connecté, l'heure, l'ancienne et la nouvelle valeur. Écrit dans la même transaction que le changement. Commence à l'installation de cette version.
