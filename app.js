const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(2)+' KB':(n/1048576).toFixed(2)+' MB';
let file=null;
const platforms=['PlayStation 1','PlayStation 2','PlayStation 3','PlayStation 4','PlayStation 5','PSP','PS Vita','Xbox','Xbox 360','Xbox One','Xbox Series X|S','Nintendo NES','Super Nintendo','Nintendo 64','GameCube','Wii','Wii U','Nintendo Switch','Nintendo DS','Nintendo 3DS','PC / Windows','Linux','macOS','Steam Deck','Android','iOS','Altro / Non so'];
const games=[
['Grand Theft Auto V','PS3 BLES01807 1.27 ↔ PS4 (file interni decifrati)','research','Adattatore sperimentale','Decifratura AES/CHKS e verifica PSO/PSCH implementate; conversione cross-gen consentita solo con schema identico e modello di destinazione.'],
['L.A. Noire','PS3 / PS4','research','In ricerca','Esistono riferimenti a strumenti di analisi dei salvataggi; manca ancora un adattatore SaveTransfer verificato.'],
['Diablo III','PS3 / PS4','research','In ricerca','Formati e strutture di ciascuna edizione da confrontare prima di convertire.'],
['Alien: Isolation','PS3 / PS4','research','In ricerca','Verifica checksum e struttura specifica per piattaforma ancora da implementare.'],
['LEGO Dimensions','PS3 (RPCS3) ↔ PS4 (shadPS4)','research','Adattatore sperimentale','Conversione specifica per versione 13; usare uno slot di prova e conservare i metadati di destinazione.'],
['Minecraft','Java / Bedrock · console · mobile','official','Percorso ufficiale da verificare','Mondi e progressi dipendono da edizione, account e servizi supportati.'],
['The Witcher 3: Wild Hunt','PC / PlayStation / Xbox / Switch','official','Percorso ufficiale da verificare','Cross-progression soggetta a versioni e account supportati.'],
['Cyberpunk 2077','PC / PlayStation / Xbox','official','Percorso ufficiale da verificare','Cross-progression soggetta a requisiti e versioni.'],
['Red Dead Redemption 2','PC / PlayStation / Xbox','unknown','Non verificato','Non esiste un formato universale intercambiabile.'],
['Elden Ring','PC / PlayStation / Xbox','unknown','Non verificato','I salvataggi sono specifici per piattaforma.'],
['Skyrim Special Edition','PC / PlayStation / Xbox / Switch','research','In ricerca','Mod, edizioni e strutture possono differire.'],
['Gran Turismo 6','PlayStation 3','unknown','Non verificato','Nessuna conversione verso altre piattaforme verificata.'],
['Baldur’s Gate 3','PC / PlayStation / Xbox','official','Percorso ufficiale da verificare','Cross-save dipendente da account e configurazione.'],
['Stardew Valley','PC / console / mobile','research','In ricerca','Possibili differenze tra versioni e struttura dei file.'],
['Terraria','PC / console / mobile','research','In ricerca','Compatibilità variabile tra edizioni e aggiornamenti.'],
['Dark Souls / Dark Souls II / III','PC / PlayStation / Xbox','unknown','Non verificato','Ogni capitolo e piattaforma richiede analisi distinta.'],
['Bloodborne','PlayStation 4','unknown','Non verificato','Formato specifico della piattaforma.'],
['Demon’s Souls','PS3 / PS5','unknown','Non verificato','Le due edizioni non sono intercambiabili automaticamente.'],
['Horizon Zero Dawn / Forbidden West','PC / PlayStation','unknown','Non verificato','Edizioni e piattaforme da verificare separatamente.'],
['God of War (2018) / Ragnarök','PC / PlayStation','unknown','Non verificato','Percorsi distinti per titolo e piattaforma.'],
['The Last of Us Part I / Part II','PC / PlayStation','unknown','Non verificato','Non assumere compatibilità tra capitoli o piattaforme.'],
['Final Fantasy (serie)','PC / PlayStation / Xbox / Nintendo','unknown','Non verificato','Ogni capitolo usa strutture e regole proprie.'],
['Pokémon (serie)','Nintendo portatili / Switch','unknown','Non verificato','Salvataggi e trasferimenti dipendono dal titolo e dai servizi ufficiali.'],
['The Legend of Zelda (serie)','Nintendo','unknown','Non verificato','Formati specifici per gioco e console.'],
['Animal Crossing: New Horizons','Nintendo Switch','official','Percorso ufficiale da verificare','Trasferimento tramite strumenti ufficiali Nintendo.'],
['Super Smash Bros. Ultimate','Nintendo Switch','unknown','Non verificato','Formato specifico della console e del gioco.'],
['Mario Kart (serie)','Nintendo','unknown','Non verificato','Compatibilità da valutare per ogni capitolo.'],
['Forza Horizon 4 / 5','Xbox / PC','official','Percorso ufficiale da verificare','Sincronizzazione dipendente da account e piattaforma supportata.'],
['Halo (serie)','Xbox / PC','unknown','Non verificato','Dipende dal capitolo e dal servizio/account.'],
['The Sims 4','PC / PlayStation / Xbox','research','In ricerca','Salvataggi, contenuti e mod non sono equivalenti tra piattaforme.'],
['The Elder Scrolls Online','PC / PlayStation / Xbox','unknown','Non verificato','Progressi legati a server e account.'],
['Fallout 4 / 76','PC / PlayStation / Xbox','unknown','Non verificato','Fallout 76 è online; Fallout 4 varia per piattaforma e mod.'],
['Resident Evil (serie)','PC / PlayStation / Xbox / Nintendo','unknown','Non verificato','Ogni titolo e versione richiede verifica.'],
['Metal Gear Solid (serie)','PC / PlayStation / Xbox / Nintendo','unknown','Non verificato','Strutture diverse tra capitoli e raccolte.'],
['Assassin’s Creed (serie)','PC / PlayStation / Xbox / Nintendo','unknown','Non verificato','Progressi cloud e file locali variano per titolo.'],
['Call of Duty (serie)','PC / PlayStation / Xbox','unknown','Non verificato','Progressi online e dati locali sono categorie differenti.'],
['EA SPORTS FC / FIFA','PC / PlayStation / Xbox / Switch','unknown','Non verificato','Carriere e progressi online hanno regole differenti.'],
['Persona (serie)','PC / PlayStation / Xbox / Nintendo','unknown','Non verificato','Compatibilità specifica per capitolo e piattaforma.'],
['Hades / Hades II','PC / console / Nintendo','research','In ricerca','Cross-save e formati da verificare per versione.'],
['Hollow Knight / Silksong','PC / console / Nintendo','research','In ricerca','File e percorsi dipendono dalla piattaforma.'],
['No Man’s Sky','PC / PlayStation / Xbox / Nintendo','official','Percorso ufficiale da verificare','Cross-save e sincronizzazione dipendono dai servizi disponibili.'],
['Subnautica','PC / PlayStation / Xbox / Switch','research','In ricerca','Strutture e versioni da confrontare.'],
['Euro Truck Simulator 2 / American Truck Simulator','PC','research','In ricerca','Profili e mod richiedono controlli specifici.'],
['The Binding of Isaac','PC / console','unknown','Non verificato','Edizioni e piattaforme da verificare.'],
['Giochi non presenti nel catalogo','Qualsiasi piattaforma','unknown','Analisi su richiesta','Inserisci il nome esatto: il sistema può comunque analizzare il file localmente.']
];
function catalog(){const q=$('search').value.toLowerCase(),f=$('filter').value;const a=games.filter(x=>(f==='all'||x[2]===f)&&x.join(' ').toLowerCase().includes(q));$('catalogList').innerHTML=a.length?a.map(x=>'<article class="item"><div><h3>'+esc(x[0])+'</h3><p>'+esc(x[1])+' · '+esc(x[4])+'</p></div><span class="state '+x[2]+'">'+esc(x[3])+'</span></article>').join(''):'<div class="meta">Nessun risultato. Puoi comunque analizzare un file di questo gioco o proporre una compatibilità.</div>';}
$('search').addEventListener('input',catalog);$('filter').addEventListener('change',catalog);catalog();
function choose(f){file=f;window.SaveTransferSelectedFile=f;$('analyze').disabled=false;$('clear').disabled=false;$('filemeta').classList.remove('hide');$('report').classList.add('hide');$('filemeta').innerHTML='<strong>File selezionato · '+esc(f.name)+'</strong><br>Dimensione: '+fmt(f.size)+'<br>Tipo MIME: '+esc(f.type||'non dichiarato')+'<br>Ultima modifica: '+new Date(f.lastModified).toLocaleString('it-IT');}
$('file').addEventListener('change',e=>{if(e.target.files[0])choose(e.target.files[0]);});
['dragover','dragenter'].forEach(x=>$('drop').addEventListener(x,e=>{e.preventDefault();$('drop').classList.add('over')}));
['dragleave','drop'].forEach(x=>$('drop').addEventListener(x,e=>{e.preventDefault();$('drop').classList.remove('over')}));
$('drop').addEventListener('drop',e=>{if(e.dataTransfer.files[0])choose(e.dataTransfer.files[0]);});
$('clear').onclick=()=>{file=null;window.SaveTransferSelectedFile=null;$('file').value='';$('filemeta').classList.add('hide');$('report').classList.add('hide');$('analyze').disabled=$('clear').disabled=true;};
function identify(bytes,name){const b=[...bytes],ascii=(start,len)=>String.fromCharCode(...b.slice(start,start+len));const ext=(name.split('.').pop()||'').toLowerCase();if(b.length>=4&&b[0]===0x50&&b[1]===0x4b)return 'Archivio ZIP o formato basato su ZIP';if(b.length>=4&&ascii(0,4)==='%PDF')return 'Documento PDF (non riconosciuto come salvataggio)';if(b.length>=4&&ascii(0,4)==='DDS ')return 'Texture DDS (non riconosciuta come salvataggio)';if(b.length>=4&&ascii(0,4)==='SQLite format 3')return 'Database SQLite';if(b.length>=4&&b[0]===0x7f&&ascii(1,3)==='ELF')return 'Eseguibile ELF (non riconosciuto come salvataggio)';if(ext==='sav'||ext==='save')return 'Estensione generica di salvataggio; formato interno non identificato';if(ext==='dat'||ext==='bin')return 'File binario generico; formato interno non identificato';if(ext==='json')return 'File JSON';if(ext==='xml')return 'File XML';if(ext==='zip'||ext==='7z'||ext==='rar')return 'Archivio compresso (contenuto da verificare)';return 'Formato non identificato automaticamente';}
$('analyze').onclick=async()=>{if(!file)return;const b=$('analyze');b.disabled=true;b.textContent='Analisi in corso…';try{if(!crypto.subtle)throw Error('SHA-256 richiede un browser moderno su HTTPS.');const buffer=await file.arrayBuffer();const [digest]=await Promise.all([crypto.subtle.digest('SHA-256',buffer)]);const hash=[...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');const head=new Uint8Array(buffer.slice(0,32));const hex=[...head].map(x=>x.toString(16).padStart(2,'0')).join(' ').toUpperCase();const kind=identify(head,file.name);$('report').classList.remove('hide');$('report').innerHTML='<strong>✓ Analisi completata</strong><br>Gioco: '+esc($('game').value||'Non specificato')+'<br>Percorso: '+esc($('source').value)+' → '+esc($('target').value)+'<br>Dimensione: '+fmt(file.size)+'<br>Formato rilevato: '+esc(kind)+'<br>SHA-256:<br><code>'+hash+'</code><br>Primi byte (hex):<br><code>'+hex+'</code><br><br><strong>Compatibilità: da verificare.</strong><br>Analisi informativa locale: il file originale non è stato modificato né caricato. Il riconoscimento del contenitore non prova che il file sia un salvataggio valido.';}catch(e){$('report').classList.remove('hide');$('report').textContent='Analisi non completata: '+e.message;}finally{b.disabled=false;b.textContent='Analizza file →';}};
$('request').onclick=()=>$('dlg').showModal();$('close').onclick=()=>$('dlg').close();
$('requestForm').onsubmit=e=>{e.preventDefault();const title='Compatibilità richiesta: '+$('rgame').value;const body='Gioco: '+$('rgame').value+'\nDa: '+$('rfrom').value+'\nA: '+$('rto').value+'\nDettagli: '+$('details').value;const url='https://github.com/Fulmine1000/SaveTransfer/issues/new?title='+encodeURIComponent(title)+'&body='+encodeURIComponent(body);window.open(url,'_blank','noopener');$('dlg').close();};
