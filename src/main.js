import { hello } from "./core/hello.js";

const btn = document.getElementById("hello-btn");
const out = document.getElementById("hello-out");

btn?.addEventListener("click", () => {
  if (out) out.textContent = hello();
});
