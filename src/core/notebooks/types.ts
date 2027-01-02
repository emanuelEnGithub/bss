/**
 * Modelo de documentos de Notebooks.
 *
 * El documento de un cuaderno es un JSON versionado (`schemaVersion`) con una
 * lista ordenada de bloques. Cada bloque tiene `id` y `type`; los tipos
 * desconocidos se conservan intactos para que versiones futuras del editor
 * puedan añadir bloques sin reconstruir el formato ni perder datos.
 */

export const NOTEBOOK_SCHEMA_VERSION = 1;

export const KNOWN_BLOCK_TYPES = [
  "title",
  "subtitle",
  "richText",
  "bibleRef",
  "quote",
  "image",
  "list",
  "checklist",
  "separator",
  "commentary",
  "strongWord",
] as const;

export type KnownBlockType = (typeof KNOWN_BLOCK_TYPES)[number];

export type BlockGroup = "basic" | "bible" | "content" | "structure";

export type BaseBlock = {
  id: string;
  type: string;
};

export type TitleBlock = BaseBlock & {
  type: "title";
  text: string;
};

export type SubtitleBlock = BaseBlock & {
  type: "subtitle";
  text: string;
};

export type RichTextBlock = BaseBlock & {
  type: "richText";
  html: string;
};

export type BibleRefBlock = BaseBlock & {
  type: "bibleRef";
  bookFile: string;
  bookName: string;
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
  versionId: string;
  text: string;
  label: string;
};

export type QuoteBlock = BaseBlock & {
  type: "quote";
  text: string;
  source: string;
};

export type ImageBlock = BaseBlock & {
  type: "image";
  src: string;
  alt: string;
  caption: string;
};

export type ListBlock = BaseBlock & {
  type: "list";
  ordered: boolean;
  items: string[];
};

export type ChecklistItem = {
  id: string;
  text: string;
  checked: boolean;
};

export type ChecklistBlock = BaseBlock & {
  type: "checklist";
  items: ChecklistItem[];
};

export type SeparatorBlock = BaseBlock & {
  type: "separator";
};

export type CommentaryBlock = BaseBlock & {
  type: "commentary";
  bookFile: string;
  bookName: string;
  chapter: number;
  verse: number;
  label: string;
  era: string;
  eraName: string;
  author: string;
  work: string;
  ref: string;
  key: string;
  html: string;
};

export type StrongWordBlock = BaseBlock & {
  type: "strongWord";
  strongs: string;
  lemma: string;
  translit: string;
  gloss: string;
  definition: string;
  morph: string;
  pos: string;
  phonetic: string;
  origin: string;
  usage: string;
  lang: string;
  source: string;
  word: string;
  translitWord: string;
  bookFile: string;
  bookName: string;
  chapter: number;
  verse: number;
  versionId: string;
  refLabel: string;
};

export type KnownBlock =
  | TitleBlock
  | SubtitleBlock
  | RichTextBlock
  | BibleRefBlock
  | QuoteBlock
  | ImageBlock
  | ListBlock
  | ChecklistBlock
  | SeparatorBlock
  | CommentaryBlock
  | StrongWordBlock;

export type UnknownBlock = BaseBlock & Record<string, unknown>;

export type NotebookBlock = KnownBlock | UnknownBlock;

export type NotebookBlockOf<T extends KnownBlockType> = Extract<KnownBlock, { type: T }>;

export interface NotebookDoc {
  id: string;
  schemaVersion: number;
  title: string;
  description: string;
  folderId: string | null;
  blocks: NotebookBlock[];
  /** Tono neutro de la tarjeta en la biblioteca (tone-1..tone-4). */
  cover: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotebookFolder {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export type LibraryFilter = "all" | "notebooks" | "general" | "verse" | "folders";

export type NotebookSaveStateName = "idle" | "saving" | "saved" | "error";

export interface NotebookSaveState {
  state: NotebookSaveStateName;
  message?: string;
  at?: string;
}

export interface NotebookSaveResult {
  ok: boolean;
  error?: string;
}
