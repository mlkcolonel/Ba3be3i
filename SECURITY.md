# Sécurité

## Modèle de menace

Serveur exposé publiquement, dashboard contenant des IP de visiteurs. Attaquant visé : quelqu'un qui tente de forcer le login, de lire les logs sans droit, ou d'injecter du contenu via les champs collectés.

## Mesures en place

**Authentification**
- scrypt (N=16384, r=8, p=1) avec sel aléatoire par installation, comparaison `timingSafeEqual`
- 10 échecs → blocage 15 min par IP, en plus du rate limit 8 tentatives / 10 min
- session = 32 octets aléatoires, seul le SHA-256 du jeton est stocké en mémoire
- cookie `HttpOnly`, `SameSite=Strict`, `Secure` si activé, expiration glissante
- changement de mot de passe : exige l'ancien, révoque toutes les sessions

**Requêtes**
- jeton CSRF par session, vérifié en `timingSafeEqual` sur toute écriture
- rate limit par IP et par route (visites 30/min, livre d'or 5/5min, login 8/10min)
- corps JSON plafonné (1 Ko à 8 Ko selon la route), parsing strict
- chemins statiques normalisés + vérification de préfixe contre la traversée

**En-têtes**
- CSP `default-src 'self'`, pas d'inline script
- `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`
- `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`
- HSTS si `COOKIE_SECURE=1`

**Données**
- tout ce qui est affiché est échappé côté client et tronqué côté serveur
- `server.js` n'exécute jamais de contenu utilisateur
- `data/` n'est pas servi par le serveur statique

## Ce qui reste à ta charge

- **HTTPS obligatoire.** Sans TLS, le cookie de session circule en clair.
- `COOKIE_SECURE=1` et `TRUST_PROXY=1` derrière un proxy.
- mot de passe de 12 caractères minimum, unique.
- sauvegardes de `data/` : sans elles, un disque perdu = logs et hash perdus.
- `BLUR_IP=1` si tu affiches le dashboard sur un écran partagé.

## Limites connues

- l'anti-force est par IP : un attaquant avec un pool de proxies étale ses essais. Ajoute fail2ban sur nginx si nécessaire.
- pas de 2FA. Pour un besoin réel, ajoute TOTP (`otplib`) sur `/api/login`.
- les sessions sont en mémoire : un redémarrage déconnecte tout le monde (comportement voulu).
- l'IP peut être un proxy/VPN : la géo est indicative.
- la CSP autorise `'unsafe-inline'` pour les styles uniquement (attributs `style` générés).

## Checklist avant mise en ligne

- [ ] `.env` rempli, `ADMIN_PASSWORD` fort
- [ ] HTTPS + `COOKIE_SECURE=1` + `TRUST_PROXY=1`
- [ ] `data/` hors racine web (c'est le cas) et permissions 700
- [ ] sauvegarde planifiée
- [ ] `BLUR_IP=1` si la page est publique
- [ ] `docker compose` en utilisateur non-root (déjà fait dans l'image)
- [ ] test de connexion, de verrouillage et d'export après déploiement