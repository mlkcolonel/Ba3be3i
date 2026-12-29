# hypno-backend

Page de profil façon Hypnospace avec journal de visites **côté serveur** et dashboard administrateur.

Node 18+, aucune dépendance npm.

## Ce qui change par rapport à la version statique

- l'IP est lue à la source par le serveur, pas par une API tierce côté client
- les logs sont partagés entre tous les visiteurs, plus limités à un navigateur
- session admin en cookie `HttpOnly` + `SameSite=Strict`, jeton CSRF sur chaque écriture
- mot de passe haché en scrypt, verrouillage par IP, rate limit par route
- livre d'or serveur, partagé lui aussi

## Démarrage

```bash
cp .env.example .env
# édite .env : ADMIN_PASSWORD au minimum
npm start
```

Sans `ADMIN_PASSWORD`, un mot de passe aléatoire est généré et affiché en console au premier lancement.

Ouvre `http://localhost:8080`, onglet Admin.

## Docker

```bash
cp .env.example .env
docker compose up -d --build
```

Le dossier `data/` est monté en volume : sauvegarde-le, c'est toute la base.

## Derrière un reverse proxy

```
TRUST_PROXY=1
COOKIE_SECURE=1
```

Sans `TRUST_PROXY`, toutes les IP seront celles du proxy. Sans `COOKIE_SECURE` en HTTPS, le cookie de session peut fuiter en clair.

Exemple nginx :

```nginx
location / {
  proxy_pass http://127.0.0.1:8080;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

## Variables

| clé | défaut | rôle |
|---|---|---|
| `PORT` | 8080 | port d'écoute |
| `ADMIN_PASSWORD` | aléatoire | mot de passe initial |
| `TRUST_PROXY` | 0 | lit `X-Forwarded-For` |
| `COOKIE_SECURE` | 0 | cookie `Secure` |
| `SESSION_MINUTES` | 30 | expiration de session |
| `RETENTION` | 2000 | visites conservées |
| `GEO` | 1 | enrichissement ipwho.is |
| `WEBHOOK_URL` | vide | relais Discord |
| `BLUR_IP` | 0 | masque les IP à l'affichage |

## Fichiers de données

- `data/logs.ndjson` — une visite par ligne
- `data/auth.json` — sel + hash scrypt
- `data/settings.json` — réglages du dashboard
- `data/guest.json` — livre d'or

## API

`POST /api/visit` · `GET /api/session` · `POST /api/login` · `POST /api/logout` · `GET /api/logs` · `GET /api/stats` · `GET /api/logs/export?format=csv|json` · `DELETE /api/logs` · `PUT /api/settings` · `POST /api/password` · `GET|POST /api/guest`

Les routes admin exigent le cookie de session et, en écriture, l'en-tête `X-CSRF-Token`.

## Sauvegarde

```bash
tar czf sauvegarde-$(date +%F).tgz data/
```

## Aller plus loin

Le stockage NDJSON tient sans problème quelques dizaines de milliers de lignes. Au-delà, remplace `appendLog()` par SQLite (`node:sqlite`) ou Postgres.