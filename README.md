# SaveTransfer

Laboratorio web in italiano per ispezionare file di salvataggio e documentare compatibilità tra piattaforme.

## Funzioni presenti
- Interfaccia responsive desktop/mobile.
- Selezione piattaforme e ricerca gioco.
- Caricamento e drag-and-drop locale.
- Lettura nome, dimensione, MIME, data e primi byte.
- Hash SHA-256 via Web Crypto.
- Catalogo con stati espliciti e modulo richieste via GitHub Issues.
- Nessun upload dei file dal frontend.

## Stato delle conversioni
**Le conversioni binarie non sono ancora implementate.** Le voci del catalogo sono informative: le funzioni ufficiali vanno verificate per edizione, account, regione e versione. Ogni adattatore futuro dovrà essere specifico e testato. Non verranno generati output fingendo una conversione.

## Pubblicazione
GitHub Pages: Settings → Pages → Deploy from a branch → `main` → `/(root)`.

## Sicurezza
I file vengono letti localmente tramite File API e Web Crypto. Conservare sempre il file originale. Nessun bypass di DRM, protezioni account o anti-cheat.

## Roadmap
1. Specifiche per gioco/piattaforma/versione/regione.
2. Adattatori indipendenti e fonti documentate.
3. Fixture e test automatici.
4. Backup e validazione del file risultante.
5. Conversione abilitata solo per casi verificati.
