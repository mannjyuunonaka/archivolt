import { commonMessages } from './common.ts';
import { galleryMessages } from './gallery.ts';
import { sidebarMessages } from './sidebar.ts';
import { lightboxMessages } from './lightbox.ts';
import { tagManagerMessages } from './tagManager.ts';
import { modalsMessages } from './modals.ts';
import { aiMessages } from './ai.ts';

export const ALL_MESSAGES = {
  ...commonMessages,
  ...galleryMessages,
  ...sidebarMessages,
  ...lightboxMessages,
  ...tagManagerMessages,
  ...modalsMessages,
  ...aiMessages,
} as const satisfies Record<string, { ja: string; en: string }>;

export type TranslationKey = keyof typeof ALL_MESSAGES;
