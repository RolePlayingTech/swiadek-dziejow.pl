// Durable local media & editorial metadata fallbacks for legacy un-enriched CMS records.
// When a record already uses durable local /assets/... paths (such as articles-merged-12.json),
// articleMedia() leaves its HTML and metadata untouched.

const LEGACY_FIGURES = new Map([
  ["zapomniani-pogromcy-enigmy-jak-trzej-polacy-zamali-szyfr-ktory-mia-byc-nie-do-zamania", {
    original: "https://swiadek-dziejow.pl/assets/enigma.png",
    src: "/assets/enigma.webp",
    dimensions: [1254, 1254],
    alt: "Plansza edukacyjna o złamaniu szyfru Enigmy przez Mariana Rejewskiego, Jerzego Różyckiego i Henryka Zygalskiego",
    figcaption: "Infografika podsumowująca zasadę działania Enigmy oraz przełom dokonany przez polskich kryptologów: Mariana Rejewskiego, Jerzego Różyckiego i Henryka Zygalskiego.",
    socialImage: "/assets/articles/enigma-social.jpg",
  }],
  ["potop-szwedzki-1655-1660-jak-rzeczpospolita-ocalala", {
    original: "data:image/webp;base64,",
    src: "/assets/articles/potop-szwedzki.webp",
    dimensions: [560, 1180],
    socialImage: "/assets/articles/potop-szwedzki-social.jpg",
    linkReplacements: [
      [
        "https://historia.org.pl/2015/08/22/szwedzkie-lupy-czyli-co-nam-zostalo-po-potopie/",
        "https://muzhp.pl/kalendarium/pokoj-w-oliwie-koniec-potopu-szwedzkiego",
      ],
    ],
  }],
  ["zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci", {
    original: "https://app.mumro.io/smm-originals/4/2d7e321f-35af-4764-91d8-21a3275879a6/swiadek-dziejow-zdrady.png?",
    src: "/assets/articles/zdrajcy-polski-rejtan.webp",
    dimensions: [1100, 636],
    alt: "Obraz Jana Matejki „Rejtan - Upadek Polski” (1866) przedstawiający protest Tadeusza Rejtana wobec rozbioru Rzeczypospolitej i uległości części magnaterii",
    figcaption: "Jan Matejko, „Rejtan - Upadek Polski” (1866), Zamek Królewski w Warszawie (domena publiczna). Symboliczny obraz sporu o granice zdrady, kapitulacji i odpowiedzialności elit.",
    socialImage: "/assets/articles/zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci-social.jpg",
  }],
  ["polska-przed-chrztem-jak-powstawalo-panstwo-piastow", {
    original: "https://app.mumro.io/api/public/media/6b61ced1-c126-4e3e-b1d2-8e829118f1de",
    src: "/assets/articles/polska-przed-chrztem-matejko.webp",
    dimensions: [1100, 790],
    alt: "Obraz Jana Matejki „Zaprowadzenie chrześcijaństwa R.P. 965” (1889) ukazujący chrzest drużyny i otoczenia Mieszka I nad jeziorem lednickim",
    figcaption: "Jan Matejko, „Zaprowadzenie chrześcijaństwa R.P. 965” z cyklu „Dzieje cywilizacji w Polsce” (1889), Muzeum Narodowe w Warszawie (domena publiczna).",
    socialImage: "/assets/articles/polska-przed-chrztem-jak-powstawalo-panstwo-piastow-social.jpg",
  }],
]);

const LEGACY_TOPICS = new Map([
  ["pol-pot-i-kambodza", "Kambodża, Czerwoni Khmerzy, XX wiek"],
  ["zapomniani-pogromcy-enigmy-jak-trzej-polacy-zamali-szyfr-ktory-mia-byc-nie-do-zamania", "Enigma, II wojna światowa, kryptologia, Polska"],
  ["zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci", "Historia Polski, Targowica, potop szwedzki, PRL"],
  ["potop-szwedzki-1655-1660-jak-rzeczpospolita-ocalala", "Historia Polski, potop szwedzki, XVII wiek, Rzeczpospolita"],
  ["polska-przed-chrztem-jak-powstawalo-panstwo-piastow", "Historia Polski, Piastowie, średniowiecze, archeologia"],
  ["biskupin-nie-byl-praslowianska-stolica", "Archeologia, Biskupin, pradzieje"],
  ["11-listopada-1918-dlaczego-niepodleglosc-nie-narodzila-sie-w-jeden-dzien", "Historia Polski, niepodległość, 1918, II RP"],
  ["noc-listopadowa-1830-drugie-powstanie-warszawskie", "Historia Polski, powstanie listopadowe, XIX wiek"],
  ["28-listopada-1918-prawa-wyborcze-kobiet-w-polsce-108-rocznica", "Historia Polski, prawa kobiet, 1918, II RP"],
  ["pierwsza-stala-poczta-w-polsce-krakow-wieden-wenecja-1558-1562", "Historia Polski, renesans, komunikacja, XVI wiek"],
]);

function escapeAttrSimple(val) {
  return String(val)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function articleTopicFallback(article) {
  return article.metadata?.topic || LEGACY_TOPICS.get(article.slug) || "";
}

export function articleMedia(article) {
  let html = String(article.content_html || "");
  let image = article.metadata?.og_image || "";
  const legacy = LEGACY_FIGURES.get(article.slug);
  if (!legacy) return { html, image };

  if (legacy.linkReplacements) {
    for (const [brokenUrl, fixedUrl] of legacy.linkReplacements) {
      html = html.replaceAll(brokenUrl, fixedUrl);
    }
  }

  let replacedLegacyFigure = false;
  html = html.replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, (figure) => {
    const source = figure.match(/<img\b[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1/i);
    if (!source || !source[2].startsWith(legacy.original)) return figure;

    replacedLegacyFigure = true;
    if (!image || image.startsWith(legacy.original) || image === source[2]) {
      image = legacy.socialImage;
    }

    const [width, height] = legacy.dimensions;
    const existingAltMatch = source[0].match(/\salt\s*=\s*(["'])([\s\S]*?)\1/i);
    const finalAlt = legacy.alt || (existingAltMatch ? existingAltMatch[2] : "");

    let updatedFigure = figure.replace(
      /<img\b[^>]*>/i,
      `<img src="${escapeAttrSimple(legacy.src)}" alt="${escapeAttrSimple(finalAlt)}" width="${width}" height="${height}" loading="lazy" decoding="async">`,
    );

    if (legacy.figcaption) {
      if (/<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/i.test(updatedFigure)) {
        updatedFigure = updatedFigure.replace(
          /<figcaption\b[^>]*>[\s\S]*?<\/figcaption>/i,
          `<figcaption>${escapeAttrSimple(legacy.figcaption)}</figcaption>`,
        );
      } else {
        updatedFigure = updatedFigure.replace(
          /<\/figure>$/i,
          `  <figcaption>${escapeAttrSimple(legacy.figcaption)}</figcaption>\n</figure>`,
        );
      }
    }

    return updatedFigure;
  });

  if (replacedLegacyFigure && (!image || image.startsWith(legacy.original)) && legacy.socialImage) {
    image = legacy.socialImage;
  }

  return { html, image };
}
