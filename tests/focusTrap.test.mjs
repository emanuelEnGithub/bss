// Pruebas de la lógica pura de foco de las hojas: pila de disparadores y ciclo de Tab.
import test from "node:test";
import assert from "node:assert/strict";

import { FocusReturnStack, nextFocusIndex } from "../src/core/focusTrap.ts";

test("pila de foco: guarda y restaura los disparadores en orden LIFO", () => {
  const stack = new FocusReturnStack();
  const primero = { id: "boton-comentarios" };
  const segundo = { id: "boton-interlineal" };
  assert.equal(stack.peek(), null);
  assert.equal(stack.pop(), null);

  stack.push(primero);
  stack.push(segundo);
  assert.equal(stack.size(), 2);
  assert.equal(stack.peek(), segundo);
  assert.equal(stack.pop(), segundo);
  assert.equal(stack.pop(), primero);
  assert.equal(stack.size(), 0);

  stack.push(primero);
  stack.clear();
  assert.equal(stack.size(), 0);
  assert.equal(stack.pop(), null);
});

test("ciclo de Tab: avanza, retrocede y da la vuelta en los extremos", () => {
  assert.equal(nextFocusIndex(0, 3, false), 1);
  assert.equal(nextFocusIndex(1, 3, false), 2);
  assert.equal(nextFocusIndex(2, 3, false), 0);
  assert.equal(nextFocusIndex(0, 3, true), 2);
  assert.equal(nextFocusIndex(2, 3, true), 1);
  assert.equal(nextFocusIndex(1, 3, true), 0);
});

test("ciclo de Tab: sin elementos devuelve -1 y desde fuera entra por el extremo correcto", () => {
  assert.equal(nextFocusIndex(0, 0, false), -1);
  assert.equal(nextFocusIndex(-1, 0, true), -1);
  assert.equal(nextFocusIndex(-1, 4, false), 0);
  assert.equal(nextFocusIndex(-1, 4, true), 3);
  assert.equal(nextFocusIndex(4, 4, false), 0);
  assert.equal(nextFocusIndex(9, 4, true), 3);
  assert.equal(nextFocusIndex(0, 1, false), 0);
  assert.equal(nextFocusIndex(0, 1, true), 0);
});
