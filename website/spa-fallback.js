// Restores a deep link that GitHub Pages served through 404.html.
// 404.html stores the original path and bounces to /app/; this runs before the
// SPA boots and puts the path back so the client router lands on the right page.
(function () {
  try {
    var redirect = sessionStorage.getItem("freehands-spa-redirect");
    if (!redirect) return;
    sessionStorage.removeItem("freehands-spa-redirect");
    if (redirect.indexOf("/app/") === -1) return;
    history.replaceState(null, "", redirect);
  } catch (error) {
    /* storage disabled: the app still boots at /app/ */
  }
})();
