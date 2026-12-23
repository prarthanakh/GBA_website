// FILE: public/js/a11y.js
// ROLE: Controls the responsive navigation menu with keyboard and screen-reader state.
// USED BY: views/layouts/main.ejs.

(() => {
  const toggle = document.querySelector("[data-menu-toggle]");
  const menu = document.getElementById("primary-links");
  if (!toggle || !menu) return;

  function closeMenu(returnFocus = false) {
    menu.classList.add("hidden");
    toggle.setAttribute("aria-expanded", "false");
    if (returnFocus) toggle.focus();
  }

  toggle.addEventListener("click", () => {
    const isOpen = toggle.getAttribute("aria-expanded") === "true";
    menu.classList.toggle("hidden", isOpen);
    toggle.setAttribute("aria-expanded", String(!isOpen));
    if (isOpen) toggle.focus();
  });

  menu.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMenu(true);
  });
})();
