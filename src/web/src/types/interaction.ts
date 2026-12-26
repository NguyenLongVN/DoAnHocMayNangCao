export type InteractionType =
  | 'SINGLE_CHOICE'
  | 'TRUE_FALSE'
  | 'MULTI_CHOICE'
  | 'TRUE_FALSE_GROUP'
  | 'MATCHING'
  | 'FILL_BLANK'
  | 'ORDERING'
  | 'SHORT_ANSWER'
  | 'ESSAY'
  | 'FILE_UPLOAD';

export interface TrueFalseStatement {
  id: string;
  text: string;
  isCorrect: boolean;
}

export interface TrueFalseGroupConfig {
  statements: TrueFalseStatement[];
}

export interface MatchingItem {
  id: string;
  text: string;
  imageUrl?: string;
}

export interface MatchingPair {
  leftId: string;
  rightId: string;
}

export interface MatchingConfig {
  leftItems: MatchingItem[];
  rightItems: MatchingItem[];
  correctPairs: MatchingPair[];
  shuffleRight: boolean;
}

export interface FillBlankItem {
  id: string;
  index: number;
  acceptedAnswers: string[];
  caseSensitive: boolean;
}

export interface FillBlankConfig {
  blanks: FillBlankItem[];
}

export interface OrderingItem {
  id: string;
  text: string;
}

export interface OrderingConfig {
  items: OrderingItem[];
  correctOrder: string[];
}

export interface EssayUploadConfig {
  minWords?: number | null;
  maxWords?: number | null;
  allowedExtensions?: string[] | null;
  maxFileSizeMb?: number | null;
  gradingRubric?: string | null;
}

export type InteractionConfig =
  | TrueFalseGroupConfig
  | MatchingConfig
  | FillBlankConfig
  | OrderingConfig
  | EssayUploadConfig;

export interface StudentStructuredAnswer {
  choices?: Record<string, boolean>;
  pairs?: Record<string, string>;
  blanks?: Record<string, string>;
  orderedIds?: string[];
  fileKey?: string;
  fileName?: string;
  fileSizeBytes?: number;
  attachmentMime?: string;
}

const ALL_INTERACTION_TYPES = new Set<string>([
  'SINGLE_CHOICE',
  'TRUE_FALSE',
  'MULTI_CHOICE',
  'TRUE_FALSE_GROUP',
  'MATCHING',
  'FILL_BLANK',
  'ORDERING',
  'SHORT_ANSWER',
  'ESSAY',
  'FILE_UPLOAD',
]);

export function isTrueFalseOptionPair(options?: Array<{ content?: string; text?: string }> | null): boolean {
  if (!options || options.length !== 2) return false;
  const a = (options[0].content ?? options[0].text ?? '').trim().toLowerCase();
  const b = (options[1].content ?? options[1].text ?? '').trim().toLowerCase();
  return (a === 'đúng' && b === 'sai') || (a === 'sai' && b === 'đúng');
}

export function resolveInteractionType(
  rawInteractionType?: string | null,
  rawCoreType?: string | null,
  options?: Array<{ content?: string; text?: string }> | null,
): InteractionType {
  if (rawInteractionType) {
    const upper = rawInteractionType.trim().toUpperCase();
    if (upper === 'SINGLE') {
      return isTrueFalseOptionPair(options) ? 'TRUE_FALSE' : 'SINGLE_CHOICE';
    }
    if (upper === 'MULTI') return 'MULTI_CHOICE';
    if (upper === 'SHORT') return 'SHORT_ANSWER';
    if (upper === 'FILE') return 'FILE_UPLOAD';
    if (ALL_INTERACTION_TYPES.has(upper)) {
      if (upper === 'SINGLE_CHOICE' && isTrueFalseOptionPair(options)) return 'TRUE_FALSE';
      return upper as InteractionType;
    }
  }

  const core = (rawCoreType ?? 'SINGLE').trim().toUpperCase();
  switch (core) {
    case 'SINGLE':
      return isTrueFalseOptionPair(options) ? 'TRUE_FALSE' : 'SINGLE_CHOICE';
    case 'TRUE_FALSE':
      return 'TRUE_FALSE';
    case 'MULTI':
      return 'MULTI_CHOICE';
    case 'SHORT':
      return 'SHORT_ANSWER';
    case 'ESSAY':
      return 'ESSAY';
    case 'FILE':
      return 'FILE_UPLOAD';
    default:
      return 'SINGLE_CHOICE';
  }
}

export function interactionToCoreType(type: InteractionType): 'SINGLE' | 'MULTI' | 'SHORT' {
  if (type === 'SINGLE_CHOICE' || type === 'TRUE_FALSE') return 'SINGLE';
  if (
    type === 'MULTI_CHOICE' ||
    type === 'TRUE_FALSE_GROUP' ||
    type === 'MATCHING' ||
    type === 'FILL_BLANK' ||
    type === 'ORDERING'
  ) {
    return 'MULTI';
  }
  return 'SHORT';
}

export function isInteractiveStructuredType(type: InteractionType): boolean {
  return (
    type === 'TRUE_FALSE_GROUP' ||
    type === 'MATCHING' ||
    type === 'FILL_BLANK' ||
    type === 'ORDERING'
  );
}

export function createDefaultTrueFalseGroupConfig(): TrueFalseGroupConfig {
  return {
    statements: [
      { id: 'st-1', text: '', isCorrect: true },
      { id: 'st-2', text: '', isCorrect: false },
      { id: 'st-3', text: '', isCorrect: true },
      { id: 'st-4', text: '', isCorrect: false },
    ],
  };
}

export function createDefaultMatchingConfig(): MatchingConfig {
  return {
    leftItems: [
      { id: 'l-1', text: '' },
      { id: 'l-2', text: '' },
    ],
    rightItems: [
      { id: 'r-1', text: '' },
      { id: 'r-2', text: '' },
    ],
    correctPairs: [
      { leftId: 'l-1', rightId: 'r-1' },
      { leftId: 'l-2', rightId: 'r-2' },
    ],
    shuffleRight: true,
  };
}

export function createDefaultFillBlankConfig(): FillBlankConfig {
  return {
    blanks: [
      { id: 'b-1', index: 1, acceptedAnswers: [''], caseSensitive: false },
    ],
  };
}

export function createDefaultOrderingConfig(): OrderingConfig {
  return {
    items: [
      { id: 'ord-1', text: '' },
      { id: 'ord-2', text: '' },
      { id: 'ord-3', text: '' },
    ],
    correctOrder: ['ord-1', 'ord-2', 'ord-3'],
  };
}

export function createDefaultEssayUploadConfig(type: 'ESSAY' | 'FILE_UPLOAD'): EssayUploadConfig {
  if (type === 'FILE_UPLOAD') {
    return {
      allowedExtensions: ['pdf', 'docx', 'png', 'jpg'],
      maxFileSizeMb: 10,
      gradingRubric: '',
    };
  }
  return {
    minWords: 50,
    maxWords: 500,
    gradingRubric: '',
  };
}

export function countWords(text?: string | null): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}
