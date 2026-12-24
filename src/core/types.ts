// Modelo de datos genérico de Study Suite.
// Annotation y Relation se definen aunque aún no se usan.

export interface Segment {
  id: string;
  ref: string;
  text: string;
  order: number;
  number: number;
}

export interface Document {
  id: string;
  title: string;
  segments: Segment[];
}

export interface Annotation {
  id: string;
  segmentId: string;
  type: string;
  note: string;
  createdAt: string;
}

export interface Relation {
  id: string;
  fromSegmentId: string;
  toSegmentId: string;
  kind: string;
}

export interface Corpus {
  id: string;
  title: string;
  language: string;
  documents: Document[];
}
