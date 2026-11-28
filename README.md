# SaveTransfer

Piattaforma web in italiano per analizzare file di salvataggio videogiochi e documentare percorsi di trasferimento tra piattaforme.

## Stato attuale

Questa è una prima versione frontend beta. Consente di:
- selezionare piattaforma di origine e destinazione;
- indicare il gioco;
- selezionare o trascinare un file;
- leggere nome, dimensione, tipo ed estensione;
- calcolare localmente l'hash SHA-256 nel browser.

**Non converte ancora i salvataggi.** La compatibilità non viene inventata: ogni conversione dovrà essere implementata con un adattatore specifico per gioco, piattaforme e versioni e dovrà superare test reali.

## Avvio

Aprire `index.html` in un browser moderno. Per pubblicarlo gratuitamente si può attivare GitHub Pages dalle impostazioni del repository, selezionando il branch `main` e la cartella root.

## Privacy e sicurezza

I file selezionati vengono letti nel browser e non sono caricati da questo frontend su un server. Conservare sempre una copia originale. Non vengono aggirate protezioni DRM, account o sistemi anti-cheat.

## Prossimi passi

1. Catalogo verificato per gioco/piattaforma/versione.
2. Specifiche e test per adattatori reali.
3. Conversione solo quando un adattatore verificato è disponibile.
4. Test automatici e validazione dei file risultanti.
