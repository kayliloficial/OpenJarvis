# MailScope

Analyse OSINT d'une adresse mail, en local. Python 3.10 ou plus, rien à installer.

```bash
cd osint-mail
python3 server.py        # Windows : py server.py
```

Le navigateur s'ouvre sur <http://127.0.0.1:8765>. Le serveur n'écoute que sur ta machine.

| Recherche | Sources |
|---|---|
| Fuites de données | XposedOrNot, LeakCheck, Have I Been Pwned |
| Appareils infectés | Hudson Rock |
| Présence publique | Gravatar, GitHub, npm, OpenPGP, serveur de clés Ubuntu |
| Adresse et domaine | DNS (MX, SPF, DMARC), RDAP |
| Pseudos | 11 sites avec une API publique |
| Mots de passe | Pwned Passwords (seul un préfixe d'empreinte est envoyé) |

- L'adresse analysée est transmise à ces services. Rien n'est enregistré sur le disque.
- `HIBP_API_KEY` (clé payante, facultative) active la recherche par adresse chez Have I Been Pwned.
- Une source muette est affichée « Pas de réponse », jamais « Rien trouvé ».
- Un pseudo identique ne prouve pas que le compte appartient à la même personne.
- À utiliser sur tes propres adresses ou avec l'accord de la personne.

Tests : `python3 -m unittest test_server.py`
