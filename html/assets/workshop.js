(function () {
  "use strict";
  var button = document.getElementById("printWorkshop");
  if (!button) return;
  button.hidden = false;
  button.addEventListener("click", function () { window.print(); });

  var closedDetails = [];
  window.addEventListener("beforeprint", function () {
    closedDetails = Array.prototype.slice.call(document.querySelectorAll(".workshop-step details:not([open])"));
    closedDetails.forEach(function (detail) { detail.open = true; });
  });
  window.addEventListener("afterprint", function () {
    closedDetails.forEach(function (detail) { detail.open = false; });
    closedDetails = [];
  });
})();
