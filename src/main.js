import { hello } from "./core/hello.js";

// Router simple: las pestañas cambian la vista visible. Sin lógica de negocio todavía.
function initRouter() {
  const tabs = document.querySelectorAll('[data-tab]');
  const views = document.querySelectorAll('.view');

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab");

      tabs.forEach((t) => t.classList.remove("active"));
      views.forEach((v) => v.classList.remove("active"));

      tab.classList.add("active");
      const targetView = document.getElementById(`view-${target}`);
      if (targetView) targetView.classList.add("active");
    });
  });
}

function initHello() {
  const btn = document.getElementById("hello-btn");
  const out = document.getElementById("hello-out");

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initRouter();
initHello();
