/**
 * Lógica pura de la pila de retorno de foco y del ciclo de Tab dentro de un
 * diálogo modal. Sin dependencias del DOM para poder probarla aislada.
 */

export class FocusReturnStack<T> {
  private items: T[] = [];

  push(item: T): void {
    this.items.push(item);
  }

  pop(): T | null {
    return this.items.pop() ?? null;
  }

  peek(): T | null {
    return this.items.length ? this.items[this.items.length - 1] : null;
  }

  size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items.length = 0;
  }
}

/**
 * Devuelve el índice al que debe ir el foco al pulsar Tab/Shift+Tab dentro de una
 * lista de `count` elementos enfocables. Cicla por los extremos y devuelve -1 si
 * no hay elementos.
 */
export function nextFocusIndex(currentIndex: number, count: number, backwards: boolean): number {
  if (count <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= count) return backwards ? count - 1 : 0;
  return (currentIndex + (backwards ? -1 : 1) + count) % count;
}
