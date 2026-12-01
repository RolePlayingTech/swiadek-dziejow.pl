// Corrections for specific assets in the historical imports. The CMS record stays
// intact, so a later Mumro edit that supplies a new image can take effect.
const LEGACY_FIGURES = new Map([
  ["zapomniani-pogromcy-enigmy-jak-trzej-polacy-zamali-szyfr-ktory-mia-byc-nie-do-zamania", {
    original: "https://swiadek-dziejow.pl/assets/enigma.png",
    src: "/assets/enigma.webp",
    dimensions: [1254, 1254],
    socialImage: "/assets/articles/enigma.jpg",
  }],
  ["potop-szwedzki-1655-1660-jak-rzeczpospolita-ocalala", {
    original: "data:image/webp;base64,",
    src: "/assets/articles/potop-szwedzki.webp",
    dimensions: [560, 1180],
    socialImage: "/assets/articles/potop-szwedzki.jpg",
  }],
  ["zdrajcy-polski-targowica-kiejdany-radziejowski-ujscie-komunisci", {
    original: "https://app.mumro.io/smm-originals/4/2d7e321f-35af-4764-91d8-21a3275879a6/swiadek-dziejow-zdrady.png?",
    placeholder: "<p>Pięć opisanych niżej przykładów to konfederacja targowicka, ugoda w Kiejdanach, działania Hieronima Radziejowskiego, kapitulacja pod Ujściem i budowa systemu zależnego od ZSRR.</p>",
  }],
  ["polska-przed-chrztem-jak-powstawalo-panstwo-piastow", {
    original: "https://app.mumro.io/api/public/media/6b61ced1-c126-4e3e-b1d2-8e829118f1de",
    placeholder: "<p>Do najważniejszych procesów przed chrztem Mieszka I należały rozwój sieci grodów, organizacja drużyny i skupianie władzy przez Piastów.</p>",
  }],
]);

export function articleMedia(article) {
  let html = article.content_html;
  let image = article.metadata?.og_image;
  const legacy = LEGACY_FIGURES.get(article.slug);
  if (!legacy) return { html, image };

  html = html.replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, (figure) => {
    const source = figure.match(/<img\b[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1/i);
    if (!source || !source[2].startsWith(legacy.original)) return figure;
    if (legacy.placeholder) {
      if (image?.startsWith(legacy.original)) image = "";
      return legacy.placeholder;
    }

    if (!image || image === source[2]) image = legacy.socialImage;
    const [width, height] = legacy.dimensions;
    return figure.replace(/<img\b[^>]*>/i, (tag) => {
      const updated = tag.replace(source[2], legacy.src).replace(/\s(?:loading|decoding)=["'][^"']*["']/gi, "");
      return updated.replace(/\s*\/?>$/, ` width="${width}" height="${height}" loading="lazy" decoding="async">`);
    });
  });
  return { html, image };
}
