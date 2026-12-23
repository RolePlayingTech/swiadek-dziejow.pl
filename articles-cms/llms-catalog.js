// Structured portal catalog for dynamic /llms.txt and /llms-full.txt GEO endpoints.
// Kept in sync with static portal pages and sub-applications (zero external dependencies).

export const SITE_IDENTITY = {
  name: "Świadek Dziejów",
  origin: "https://swiadek-dziejow.pl",
  language: "pl-PL",
  author: "Grzegorz Stuczyński (roleplayinglife)",
  authorPath: "/o-projekcie#autor",
  sourcesPath: "/o-projekcie#zrodla",
  privacyPath: "/o-projekcie#prywatnosc",
  summary:
    "Polski portal historyczno-edukacyjny łączący dłuższe eseje źródłowe, interaktywną oś dziejów Polski (22 rozdziały, V–X w. – 1989), historię technologii (10 epok), globus 3D (Atlas, 167 wydarzeń), symulacje historyczne, warsztat czytania źródeł i filmy dokumentalne. Wszystkie materiały są dostępne bezpłatnie i bez konta.",
  methodology:
    "Narrator „Świadek Dziejów” („Byłem przy tym”) jest fikcyjną postacią literacką łączącą różne epoki. Jego perspektywa i opisy zmysłowe są zabiegiem literackim, natomiast fakty historyczne, daty i interpretacje w esejach oraz aplikacjach opierają się na weryfikowalnych opracowaniach naukowych, źródłach archiwalnych i zasobach muzealnych przywoływanych w bibliografiach oraz opisanych na stronie Metodologia i źródła.",
  knowsAbout: [
    "Historia Polski",
    "Historia świata",
    "Historia technologii",
    "Archeologia",
    "Krytyka źródeł historycznych",
    "Kryptologia",
  ],
  sameAs: [
    "https://www.youtube.com/@swiadek_dziejow",
    "https://www.instagram.com/swiadek_dziejow/",
    "https://www.facebook.com/profile.php?id=61588448017737",
  ],
};

export const INTERACTIVE_MODULES = [
  {
    title: "Historia Polski (V–X w. – 1989) – 22 rozdziały",
    path: "/historia-polski/",
    summary:
      "Interaktywna podróż przez 22 epoki dziejów Polski – od plemion słowiańskich przed chrztem Mieszka I (966) po Solidarność i narodziny III Rzeczypospolitej (1989).",
  },
  {
    title: "Historia Technologii (3,3 mln lat – XXI w.) – 10 epok",
    path: "/historia-technologii",
    summary:
      "Interaktywna oś czasu (71 wydarzeń, 67 wynalazków) i 10 monografii epok techniki – od narzędzi kamiennych z Lomekwi 3 po współczesne modele AI.",
  },
  {
    title: "Atlas Świadka Dziejów – interaktywny globus 3D (167 wydarzeń)",
    url: "https://atlas.swiadek-dziejow.pl/",
    summary:
      "Przestrzenna mapa świata 3D ze 167 wydarzeniami historycznymi, wyszukiwarką, filtrami epok oraz kolekcjami tematycznymi.",
  },
  {
    title: "Milionerzy bez chleba (1923–1924) – symulacja hiperinflacji",
    path: "/milionerzy-1923",
    summary:
      "Interaktywna symulacja ekonomiczna hiperinflacji marki polskiej i reformy walutowej Władysława Grabskiego na podstawie archiwalnych szeregów cen GUS.",
  },
  {
    title: "Wielki Trebusz: Tajemnica Palca Spustowego (1410) – eksponat 3D",
    path: "/wielki-trebusz",
    summary:
      "Interaktywny model 3D średniowiecznej machiny oblężniczej z symulacją balistyki i fizyki przeciwwagi.",
  },
  {
    title: "Warsztat historyczny „Skąd to wiemy?”",
    path: "/warsztat-historyczny",
    summary:
      "Praktyczny, gotowy do druku warsztat krytycznego czytania źródeł historycznych i weryfikacji mitów na przykładzie Biskupina i dziejów Polski.",
  },
  {
    title: "Artykuły historyczne – eseje i źródła",
    path: "/artykuly-historyczne",
    summary:
      "Dłuższe eseje historyczne z bibliografią, mapami i towarzyszącymi dokumentami wideo o dziejach Polski, świata i nauki.",
  },
  {
    title: "O projekcie, autorze i metodologii źródeł",
    path: "/o-projekcie",
    summary:
      "Informacje o autorze (Grzegorz Stuczyński / roleplayinglife), zasadach oddzielania narracji literackiej od źródeł historycznych oraz polityce prywatności bez plików cookie.",
  },
  {
    title: "Kanał YouTube Świadek Dziejów (@swiadek_dziejow)",
    url: "https://www.youtube.com/@swiadek_dziejow",
    summary:
      "Dokumenty historyczne i krótkie formy (Shorts) z animowanymi mapami o historii Polski, świata, geografii i wynalazkach.",
  },
];

export const HISTORIA_POLSKI_CHAPTERS = [
  {
    slug: "przed-chrztem",
    title: "Polska przed Chrztem (V–X w.)",
    summary: "Plemiona słowiańskie, wierzenia i świat ziem polskich przed 966 rokiem.",
  },
  {
    slug: "poczatki",
    title: "Początki Państwa (966)",
    summary: "Chrzest Mieszka I i wejście państwa Polan w krąg łacińskiej Europy.",
  },
  {
    slug: "chrobry",
    title: "Bolesław Chrobry (1025)",
    summary: "Zjazd gnieźnieński, polityka cesarska i pierwsza koronacja królewska w Polsce.",
  },
  {
    slug: "rozbicie",
    title: "Rozbicie i Zjednoczenie (1138)",
    summary: "Od ustawy sukcesyjnej Bolesława Krzywoustego do odrodzenia Królestwa Polskiego.",
  },
  {
    slug: "legnica",
    title: "Najazd Mongołów (1241)",
    summary: "Bitwa pod Legnicą i spór historiograficzny o zatrzymanie ekspansji mongolskiej.",
  },
  {
    slug: "kazimierz-wielki",
    title: "Kazimierz Wielki (1333)",
    summary: "Reformy prawne, zamki, miasta i założenie Akademii Krakowskiej (1364).",
  },
  {
    slug: "grunwald",
    title: "Grunwald (1410)",
    summary: "Wielka wojna z zakonem krzyżackim i zwycięstwo pod Grunwaldem 15 lipca 1410 roku.",
  },
  {
    slug: "zloty-wiek",
    title: "Złoty Wiek (1569)",
    summary: "Unia lubelska, rozkwit kultury renesansu i Rzeczpospolita Obojga Narodów.",
  },
  {
    slug: "hold-ruski",
    title: "Hołd Ruski (1611)",
    summary: "Zwycięstwo pod Kłuszynem i hołd Wasyla Szujskiego przed Zygmuntem III Wazą w Warszawie.",
  },
  {
    slug: "chocim",
    title: "Bitwa pod Chocimiem (1621)",
    summary: "Obrona Rzeczypospolitej przed wyprawą Imperium Osmańskiego w 1621 roku.",
  },
  {
    slug: "potop",
    title: "Potop Szwedzki (1655)",
    summary: "Najazd szwedzki 1655–1660, kryzys elit i odbudowa państwa po pokoju w Oliwie.",
  },
  {
    slug: "wiedenska",
    title: "Odsiecz Wiedeńska (1683)",
    summary: "Szarża husarii i zwycięstwo Jana III Sobieskiego pod Wiedniem 12 września 1683 roku.",
  },
  {
    slug: "zmierzch",
    title: "Noc Saska (1717)",
    summary: "Sejm Niemy, paraliż ustrojowy i osłabienie suwerenności Rzeczypospolitej w XVIII wieku.",
  },
  {
    slug: "rozbiory",
    title: "Rozbiory (1795)",
    summary: "Konstytucja 3 maja, konfederacja targowicka, insurekcja kościuszkowska i upadek państwa.",
  },
  {
    slug: "napoleon",
    title: "Epoka Napoleońska (1807)",
    summary: "Legiony Polskie, Księstwo Warszawskie i kampanie napoleońskie.",
  },
  {
    slug: "romantyzm",
    title: "Romantyzm i Powstania (1831)",
    summary: "Powstanie listopadowe, Wielka Emigracja i rola kultury w podtrzymaniu tożsamości.",
  },
  {
    slug: "niepodleglosc",
    title: "Odzyskanie Niepodległości (1918)",
    summary: "Proces odbudowy II Rzeczypospolitej po 123 latach zaborów i prawa wyborcze kobiet.",
  },
  {
    slug: "enigma",
    title: "Złamanie Enigmy (1932)",
    summary: "Przełom kryptologiczny Mariana Rejewskiego, Jerzego Różyckiego i Henryka Zygalskiego.",
  },
  {
    slug: "ii-wojna",
    title: "II Wojna Światowa (1939)",
    summary: "Agresja niemiecka i sowiecka, Polskie Państwo Podziemne i walka na frontach wojny.",
  },
  {
    slug: "prl",
    title: "Polska Ludowa (1945)",
    summary: "Powojenny ład jałtański, system komunistyczny i społeczne protesty okresu PRL.",
  },
  {
    slug: "solidarnosc",
    title: "Solidarność (1980)",
    summary: "Strajki sierpnia 1980 roku w Stoczni Gdańskiej i powstanie niezależnego ruchu społecznego.",
  },
  {
    slug: "iii-rp",
    title: "III Rzeczpospolita (1989)",
    summary: "Wybory 4 czerwca 1989 roku, transformacja ustrojowa i powrót Polski do wolnej Europy.",
  },
];

export const HISTORIA_TECHNOLOGII_EPOCHS = [
  {
    slug: "kamien-i-ogien",
    title: "Kamień i Ogień (3,3 mln – 3000 p.n.e.)",
    summary: "Pierwsze narzędzia z Lomekwi 3, opanowanie ognia, rewolucja neolityczna i kopalnie krzemienia w Krzemionkach.",
  },
  {
    slug: "starozytne-cywilizacje",
    title: "Starożytne Cywilizacje (3000 p.n.e. – 500 n.e.)",
    summary: "Pismo klinowe Sumerów, budownictwo i inżynieria grodu w Biskupinie (738 p.n.e.), akwedukty, beton rzymski i mechanizm z Antykithiry.",
  },
  {
    slug: "sredniowiecze-i-renesans",
    title: "Średniowiecze i Renesans (500–1700)",
    summary: "Młyny wodne, zegar mechaniczny, proch i kompas, prasa drukarska Gutenberga, Kopernik i Poczta Królewska.",
  },
  {
    slug: "rewolucja-przemyslowa",
    title: "Rewolucja Przemysłowa (1700–1855)",
    summary: "Maszyna parowa Newcomena i Watta, mechaniczne krosna, kolej Stephensona, telegraf Morse’a i lampa naftowa Ignacego Łukasiewicza.",
  },
  {
    slug: "era-elektrycznosci",
    title: "Era Elektryczności (1855–1920)",
    summary: "Telefon Bella, elektrownie Edisona, prąd przemienny Tesli, badania Marii Skłodowskiej-Curie, pleograf Prószyńskiego i lot braci Wright.",
  },
  {
    slug: "era-atomowa-i-kosmiczna",
    title: "Era Atomowa i Kosmiczna (1916–1970)",
    summary: "Metoda Czochralskiego (1916), penicylina, złamanie Enigmy, tranzystor, energia jądrowa i program Apollo 11.",
  },
  {
    slug: "rewolucja-komputerowa",
    title: "Rewolucja Komputerowa (1970–1995)",
    summary: "Mikroprocesor Intel 4004, polski minikomputer K-202 Jacka Karpińskiego (1971), komputery osobiste, GUI i narodziny WWW.",
  },
  {
    slug: "era-internetu",
    title: "Era Internetu (1995–2010)",
    summary: "Rozwój globalnej sieci, wyszukiwarki, Wikipedia, Web 2.0 i początek ery smartfonów.",
  },
  {
    slug: "era-mobilna-i-chmury",
    title: "Era Mobilna i Chmury (2010–2020)",
    summary: "Chmura obliczeniowa, edycja genów CRISPR-Cas9, rakiety wielokrotnego użytku Falcon 9 i technologia szczepionek mRNA.",
  },
  {
    slug: "era-ai",
    title: "Era Sztucznej Inteligencji (2020–2026)",
    summary: "Architektura Transformer, AlphaFold 2, duże modele językowe (LLM), badania nad fuzją i etyka współczesnej techniki.",
  },
];
