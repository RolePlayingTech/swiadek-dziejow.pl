/* Legacy progressive-enhancement shim kept as a safe no-op/a11y helper for cached clients.
   Historia Polski (/historia-polski/) now ships native EcosystemBar, SEO metadata, and
   accessible controls directly from its Next.js static export (no DOM monkey-patching or auto-clicker). */
(function () {
  function ready(callback) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", callback, { once: true });
    } else {
      callback();
    }
  }

  function labelFrames() {
    var frames = document.querySelectorAll("iframe");
    Array.prototype.forEach.call(frames, function (frame) {
      var src = frame.getAttribute("src") || "";
      if (!frame.getAttribute("loading")) frame.setAttribute("loading", "lazy");
      if (!frame.getAttribute("title")) {
        if (src.indexOf("youtube.com") !== -1 || src.indexOf("youtu.be") !== -1) {
          frame.setAttribute("title", "Film historyczny");
        } else if (src.indexOf("instagram.com") !== -1) {
          frame.setAttribute("title", "Film z Instagrama");
        } else {
          frame.setAttribute("title", "Osadzona treść");
        }
      }
    });
  }

  ready(function () {
    document.documentElement.classList.add("sd-polished");
    labelFrames();
  });
})();
