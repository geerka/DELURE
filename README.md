# Delure

Interný systém, ktorý spája technikov, administratívu a financie. Bez cenových ponúk, bez zákaziek a bez servisu kódu.

## Čo aplikácia vie

- **Kanban**: Nové, Rozpracované, Čaká na druhú stranu, Na schválenie, Hotové. Karty sa presúvajú ťahaním. Každá karta ukazuje, kto úlohu zadal a u koho je teraz „loptička“, aj koľko dní už čaká. Štítky, priorita, termín, odhad hodín, kontrolný zoznam, komentáre s označením `@meno`, prílohy, dôverné úlohy.
- **Kalendár**: mesiac a týždeň. Dovolenky, PN, školenia, výjazdy, pohovory, porady. Termíny úloh sa zobrazujú automaticky.
- **Chat**: kanály podľa oddelení a priame správy.
- **Žiadosti so schvaľovaním**: dovolenka, voľno, vybavenie, školenie, preplatenie nákladov, nový zamestnanec, ukončenie pomeru. Žiadosť sa objaví aj na kanbane. Po schválení dovolenky pribudne udalosť v kalendári, po schválení nákladu pribudne položka vo financiách.
- **Hodiny**: kto na čom koľko pracoval, výkaz za mesiac, prehľad s grafmi, export do CSV.
- **Financie**: príjmy a náklady, faktúry na úhradu, rozpočet po kategóriách, grafy a **finančný hárok** po mesiacoch (export do CSV).
- **Výplaty**: príprava výplat za mesiac z odpracovaných hodín a hodinovej sadzby, schválenie a označenie ako vyplatené, grafy, celková cena práce. Zamestnanec vidí len svoje vyplatené výplaty.
- **Zamestnanci (HR)**: karty zamestnancov, zmluvy a súbory, školenia s upozornením na koniec platnosti, kandidáti.
- **Dokumenty**: verzie, viditeľnosť podľa oddelenia.
- **Oznámenia** v aplikácii (zvonček), vyhľadávanie, história zmien.

## Roly a oprávnenia

| Rola | Čo môže |
|---|---|
| Servisný admin | všetko, vytvára administrátorov aj používateľov, nedá sa ho zbaviť |
| Administrátor | všetko okrem správy iných administrátorov, vytvára bežných používateľov |
| Používateľ | podľa oddelenia (Technik, Administratíva, Financie, Vedenie) a individuálnych oprávnení |

Oprávnenia (financie, výplaty, HR údaje, dokumenty, schvaľovanie, hodiny všetkých, správa používateľov, história) sa nastavujú každému zvlášť v **Používatelia**.

## Spustenie na počítači

```powershell
npm install
npm run build
npm start
```

Otvorte http://localhost:3000. Pri prvom spustení sa vytvorí servisný admin: meno `servisadmin`, heslo z premennej `ADMIN_PASSWORD`. Ak ju nenastavíte, vygeneruje sa náhodné a vypíše sa v konzole.

Ukážkové dáta a ukážkových používateľov nahráte spustením s `SEED_DEMO=1` (len na vyskúšanie, používatelia `eva`, `marek`, `jana`, `peter`, `tomas`, heslo `demo12345`).

Vývoj: `npm run dev` (server) a `npm run dev:client` (Vite na porte 5173).

## Nasadenie na Railway

Aplikácia používa SQLite (vstavané `node:sqlite`, žiadna externá databáza) a všetko ukladá do `/data`.

1. Nahrajte projekt na GitHub (bez priečinkov `node_modules`, `dist` a `data`, sú v `.gitignore`).
2. V Railway: **New Project → Deploy from GitHub repo** a vyberte repozitár. Build (`npm run build`), štart (`npm start`) a kontrola `/api/health` sú v `railway.json`.
3. V službe otvorte **Settings → Volumes → Add Volume** s **Mount path `/data`**. Bez Volume by sa databáza aj súbory pri každom nasadení stratili.
4. V **Variables** nastavte:

| Premenná | Hodnota |
|---|---|
| `JWT_SECRET` | dlhý náhodný reťazec |
| `ADMIN_USERNAME` | napr. `servisadmin` |
| `ADMIN_PASSWORD` | vaše silné heslo pre prvé prihlásenie |

   `DATA_DIR` ani `COOKIE_SECURE` netreba, na Railway sa nastavia samy (`/data`, zabezpečené cookie). Ak `ADMIN_PASSWORD` vynecháte, vygeneruje sa náhodné heslo a vypíše sa do logov pri prvom štarte.
5. **Settings → Networking → Generate Domain**.
6. Prihláste sa ako servisný admin, zmeňte si heslo v **Môj profil** a vytvorte administrátorov a používateľov.

Dôležité: používajte jednu inštanciu služby (SQLite sa nezdieľa medzi viacerými kontajnermi). Zálohujte Volume, napr. cez Railway backups alebo kópiu súboru `/data/spojka.db` a priečinka `/data/files`.

## Upozornenia mimo aplikácie (e-mail a telefón)

Ak sa používateľ na oznámenie v aplikácii nepozrie do 30 minút (`DIGEST_MINUTES`), dostane **jednu** správu so všetkým, čo mu medzitým pribudlo, vždy s aktuálnym počtom. Oznámenie sa za „videné“ považuje, keď otvorí danú úlohu, chat alebo stránku, alebo keď naň klikne v zvončeku. Podľa toho sa mu už neposiela.

- **E-mail:** nastavte na Railway `RESEND_API_KEY` a `MAIL_FROM` (odporúčané, funguje cez HTTPS), alebo `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`. Railway na nižších plánoch blokuje SMTP porty. Používateľ musí mať vyplnený e-mail v profile.
- **Telefón a počítač (push):** každý používateľ si v **Môj profil → Upozornenia mimo aplikácie** zapne upozornenia na svojom zariadení. Kľúče sa vytvoria samy. Na iPhone treba stránku najprv v Safari pridať na plochu. Vyžaduje HTTPS (Railway ho má).
- V profile je tlačidlo **Poslať skúšobné oznámenie**.
- **Kedy čo príde:** v profile si každý vyberie pre každú kategóriu (úlohy, komentáre, zmienky, priame správy, žiadosti, termíny, kalendár…) jednu z možností: **hneď**, **v 30-minútovom súhrne** alebo **len v aplikácii**.
- **Nastavenie pre iných:** servisný admin to vie nastaviť aj ostatným (**Používatelia → upraviť človeka → Upozornenia**) a môže nastavenie **zamknúť**, aby si ho človek nemohol zmeniť.
- **Dôležité správy:** v chate napíšte `/dôležité text`. Príjemcom príde upozornenie **hneď** (aj e-mail a push), v aplikácii červený pruh.
- **Odpovede a mazanie:** na mobile a tablete podržte prst na správe a ukáže sa menu (Odpovedať, Kopírovať text, Odstrániť); na počítači stačí nabehnúť myšou alebo kliknúť pravým tlačidlom. Pri správe sa po nabehnutí myšou ukáže ↩ **Odpovedať** (na svoju aj cudziu; citácia sa zobrazí nad správou a kliknutím na ňu sa skočí na pôvodnú). Vlastnú správu možno do 5 minút od odoslania **upraviť** (ukáže sa „upravené“) alebo **zmazať**, všetkým sa zobrazí „Správa bola zmazaná“.
- **Reakcie:** 👍 a ❤️ na ľubovoľnú správu (hore v menu po podržaní, na počítači tlačidlá pri správe). Pod správou sa ukážu s počtom; ťuknutím na vlastnú reakciu ju zrušíte, a keď idete na druhú, prepne sa. Kto reagoval, vidno po nabehnutí myšou.
- **Označenie osoby:** po napísaní `@` sa ukáže zoznam ľudí, ktorí daný chat vidia (šípky alebo ťuknutie vyberie). Označený človek dostane oznámenie; ťuknutím na neho (v aplikácii, e-maile aj v push na telefóne) sa otvorí priamo ten chat a skočí sa na správu.
- **Ankety:** administrátori a servisný admin vytvoria anketu tlačidlom 📊 vedľa spinky (otázka, 2 až 8 možností, voliteľne viac odpovedí). Ostatní hlasujú ťuknutím, vidno percentá a po nabehnutí myšou aj mená. Hlas sa dá zmeniť, admin anketu **ukončí** (a prípadne znovu otvorí).
- **Autokorekcia:** v **Môj profil → Písanie** si každý zapne automatickú opravu pravopisu pri odoslaní (preklepy, diakritika, slovensky). Vyžaduje `GROQ_API_KEY` (alebo `OPENAI_API_KEY`; model `CORRECT_MODEL`, predvolene `llama-3.3-70b-versatile`). Zmeny čísel, odkazov a @označení sa zahodia, príkazy s `/` sa neopravujú, pri chybe alebo pomalej odpovedi (4,5 s) sa pošle pôvodný text. Odosielateľ vidí pod správou „autokorekcia“ a pôvodný text.
- **Doručené a prečítané:** pri správach je ✓ odoslané, ✓✓ doručené, modré ✓✓ prečítané; v skupine je vidno, kto správu prečítal.

## Súbory v chate a osobný cloud

- V chate sa dajú posielať súbory, PDF a fotky (tlačidlo 📎, pretiahnutie myšou alebo vloženie zo schránky). Fotky sa zobrazia priamo v konverzácii.
- Každý používateľ má vlastný **cloud** (**Môj cloud**) s priečinkami. Súbory z chatu sa ukladajú do priečinka Chat a počítajú sa do jeho limitu.
- **Servisný admin** nastavuje v **Používatelia** predvolený limit v GB aj vlastný limit pre každého človeka. Vidí tam aj využitie.
- Súbor v cloude vidí len jeho majiteľ a tí, ktorí majú prístup ku konverzácii, v ktorej bol poslaný. Najväčší súbor je 500 MB (`MAX_UPLOAD_MB`). Predvolený limit je 2 GB na človeka.
- Súbory sú na Volume v `/data/files`. Súčet limitov by nemal presiahnuť veľkosť Volume na Railway.

## Indikátor písania a hlasové správy

- Pod správami sa ukáže „Jana píše…“ alebo „Jana nahráva hlasovú správu…“ (aj v skupinách).
- **Hlasová správa:** tlačidlo 🎙 vedľa poľa na písanie (zobrazí sa, keď nič nepíšete). Nahrávka môže mať najviac 5 minút. Vyžaduje HTTPS a povolený mikrofón v prehliadači.
- **Vzhľad:** vlnovka ako na Instagrame, tlačidlo prehrať/pauza, čas, rýchlosť 1× / 1,5× / 2× a posun kliknutím do vlnovky. Pri nahrávaní sa vlnovka kreslí naživo.
- **Prepis do slovenčiny:** tlačidlo **Aa** pri správe ho ukáže alebo skryje (kým sa prepisuje, ukáže sa „Prepisujem…“, pri chybe je „Skúsiť znova“). Najlepšie funguje prepis na serveri cez Whisper. Nastavte jednu z premenných:
  - `GROQ_API_KEY` (odporúčané: rýchle a so zadarmo úrovňou, model `whisper-large-v3`),
  - alebo `OPENAI_API_KEY` (`whisper-1`),
  - voliteľne `TRANSCRIBE_MODEL`; úplne vlastnú službu kompatibilnú s OpenAI cez `TRANSCRIBE_URL` + `TRANSCRIBE_API_KEY`.
  Bez kľúča sa použije len prepis v prehliadači odosielateľa (Chrome/Edge, nie Safari), ktorý je menej spoľahlivý.
- **Po 24 hodinách** sa zvuk zmaže (aj zo servera) a ostane len prepis ako text. Hlasové správy sa nezapočítavajú do cloudu.

## Poznámky

- Výplaty a odvody sú informatívne. Daň a odvody musí vypočítať účtovník alebo mzdový softvér. Sadzba odvodov zamestnávateľa sa dá upraviť v časti Výplaty.
- Prihlásenie je chránené obmedzením pokusov a cookie `httpOnly`.


## Diskusia k prílohe

Pri každej prílohe úlohy je vidno, kto a kedy ju nahral. Tlačidlo „Diskutovať“ otvorí vlákno k súboru; cez `@` označíte kolegu a oznámenie ho zavedie priamo do vlákna.
