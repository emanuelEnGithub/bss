import { hello } from "./core/hello";

const btn = document.getElementById("hello-btn") as HTMLButtonElement | null;
const out = document.getElementById("hello-out") as HTMLParagraphElement | null;

btn?.addEventListener("click", () => {
  if (out) out.textContent = hello();
});
