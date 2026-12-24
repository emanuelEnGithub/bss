import { hello } from "./core/hello.js";

// Router simple: las pestañas cambian la vista visible. Sin lógica de negocio todavía.
function initRouter() {
  const tabs = document.querySelectorAll<HTMLElement>('[data-tab]');
  const views = document.querySelectorAll<HTMLElement>('.view');

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.getAttribute("data-tab")!;

      tabs.forEach((t) => t.classList.remove("active"));
      views.forEach((v) => v.classList.remove("active"));

      tab.classList.add("active");
      const targetView = document.getElementById(`view-${target}`);
      targetView?.classList.add("active");
    });
  });
}

function initHello() {
  const btn = document.getElementById("hello-btn") as HTMLButtonElement | null;
  const out = document.getElementById("hello-out") as HTMLParagraphElement | null;

  btn?.addEventListener("click", () => {
    if (out) out.textContent = hello();
  });
}

initRouter();
initHello();
