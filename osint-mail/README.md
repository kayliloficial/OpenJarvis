# MailScope

Analyse OSINT d'une adresse mail, en local. Python 3.10 ou plus.

```bash
cd osint-mail
python3 -m pip install -r requirements.txt   # facultatif : liste complète des sites
python3 server.py        # Windows : py server.py
```

Le navigateur s'ouvre sur <http://127.0.0.1:8765>. Par défaut, le serveur n'écoute que sur ta machine.

| Recherche | Sources |
|---|---|
| Fuites de données | XposedOrNot, LeakCheck, Have I Been Pwned |
| Appareils infectés | Hudson Rock |
| Présence publique | Gravatar, GitHub, npm, OpenPGP, serveur de clés Ubuntu |
| Adresse et domaine | DNS (MX, SPF, DMARC), RDAP |
| Comptes liés | Environ 140 sites avec `requirements.txt`, 5 sinon, plus les sites cités dans les fuites et profils |
| Pseudos | 11 sites avec une API publique |
| Mots de passe | Pwned Passwords (seul un préfixe d'empreinte est envoyé) |

- L'adresse analysée est transmise à ces services. Rien n'est enregistré sur le disque.
- `HIBP_API_KEY` (clé payante, facultative) active la recherche par adresse chez Have I Been Pwned.
- Une source muette est affichée « Pas de réponse », jamais « Rien trouvé ».
- Les comptes sont testés avec [user-scanner](https://github.com/kaifcodec/user-scanner) (MIT). Sont
  exclus les tests qui enverraient un mail et les sites intimes (adulte, rencontre, santé).
- Chaque compte trouvé est revérifié avec une adresse inventée. Un site qui dit « oui » à tout est écarté.
- Un pseudo identique ne prouve pas que le compte appartient à la même personne.
- À utiliser sur tes propres adresses ou avec l'accord de la personne.

Tests : `python3 -m unittest test_server.py`

## Un seul fichier HTML

`mailscope.html` s'ouvre d'un double-clic, sans Python ni serveur. Le navigateur y interroge
directement les sources. X, Spotify, Firefox, Replit, LeakCheck, Hudson Rock, le serveur de clés Ubuntu, Docker Hub, Codeberg
et Chess.com ne le permettent pas : ils ne sont disponibles que dans la version Python.
Après une modification de `static/` ou `standalone/` : `python3 build_html.py`.

## En ligne

`MAILSCOPE_PASSWORD=... python3 server.py --online` écoute sur toutes les interfaces, sur le
port `PORT`. Le mot de passe (12 caractères minimum) est obligatoire, l'identifiant est libre.
À placer derrière HTTPS. `render.yaml` décrit le déploiement sur Render.
