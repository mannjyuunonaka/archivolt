import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Sparkles, Search, RefreshCw, X, Plus } from 'lucide-react';
import type { TagItem } from '../types.ts';
import { formatNumber, useI18n, type TranslationKey } from '../i18n/index.ts';

const VISUAL_CONCEPT_PRESET_KEYS: ReadonlyArray<{ textKey: TranslationKey; descKey: TranslationKey }> = [
  { textKey: 'aiSearch.preset.0.text', descKey: 'aiSearch.preset.0.desc' },
  { textKey: 'aiSearch.preset.1.text', descKey: 'aiSearch.preset.1.desc' },
  { textKey: 'aiSearch.preset.2.text', descKey: 'aiSearch.preset.2.desc' },
  { textKey: 'aiSearch.preset.3.text', descKey: 'aiSearch.preset.3.desc' },
  { textKey: 'aiSearch.preset.4.text', descKey: 'aiSearch.preset.4.desc' },
  { textKey: 'aiSearch.preset.5.text', descKey: 'aiSearch.preset.5.desc' },
  { textKey: 'aiSearch.preset.6.text', descKey: 'aiSearch.preset.6.desc' },
  { textKey: 'aiSearch.preset.7.text', descKey: 'aiSearch.preset.7.desc' },
  { textKey: 'aiSearch.preset.8.text', descKey: 'aiSearch.preset.8.desc' },
  { textKey: 'aiSearch.preset.9.text', descKey: 'aiSearch.preset.9.desc' },
];

interface SuggestionOption {
  kind: 'tag' | 'concept';
  id: string;
  label: string;
  insertText: string;
  color?: string;
  parentBreadcrumb?: string;
  count?: number;
  desc?: string;
}

interface AiSearchInputBoxProps {
  inputId: string;
  value: string;
  onChange: (value: string) => void;
  onSearch: (queryText: string) => void;
  onClear: () => void;
  isSearching: boolean;
  tags: TagItem[];
  compositionEndAtRef: React.MutableRefObject<number | null>;
}

function splitActiveToken(rawValue: string): { prefix: string; activeRaw: string } {
  const match = rawValue.match(/^(.*[\s,、+/&])([^\s,、+/&]*)$/);
  if (!match) {
    return { prefix: '', activeRaw: rawValue };
  }
  return { prefix: match[1], activeRaw: match[2] };
}

export const AiSearchInputBox: React.FC<AiSearchInputBoxProps> = React.memo(
  ({
    inputId,
    value,
    onChange,
    onSearch,
    onClear,
    isSearching,
    tags,
    compositionEndAtRef,
  }) => {
    const { t, locale } = useI18n();
    const [isFocused, setIsFocused] = useState(false);
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [activeIndex, setActiveIndex] = useState<number>(-1);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);

    const visualConceptPresets = useMemo(
      () =>
        VISUAL_CONCEPT_PRESET_KEYS.map((item) => ({
          text: t(item.textKey),
          desc: t(item.descKey),
        })),
      [t]
    );

    const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

    const suggestions = useMemo<SuggestionOption[]>(() => {
      if (!isDropdownOpen) return [];
      const { prefix, activeRaw } = splitActiveToken(value);
      const trimmedToken = activeRaw.trim();
      const hasHash = trimmedToken.startsWith('#') || trimmedToken.startsWith('＃');
      const cleanToken = (hasHash ? trimmedToken.slice(1) : trimmedToken)
        .normalize('NFKC')
        .trim()
        .toLowerCase();

      // Skip tags already mentioned in earlier tokens
      const usedNormNames = new Set(
        prefix
          .split(/[\s,、+/&]+/)
          .map((t) => t.replace(/^[#＃]/, '').normalize('NFKC').trim().toLowerCase())
          .filter(Boolean)
      );

      if (!cleanToken && !hasHash) {
        // Show top populated non-category tags when focused on empty token
        const topTags = tags
          .filter((t) => !t.is_category && !usedNormNames.has(t.name.normalize('NFKC').toLowerCase()))
          .sort(
            (a, b) =>
              (b.recursive_count ?? b.count ?? 0) - (a.recursive_count ?? a.count ?? 0) ||
              a.id - b.id
          )
          .slice(0, 8)
          .map<SuggestionOption>((t) => {
            const parent = t.parent_id ? tagMap.get(t.parent_id) : undefined;
            return {
              kind: 'tag',
              id: `tag-${t.id}`,
              label: t.name,
              insertText: `#${t.name}`,
              color: t.color,
              parentBreadcrumb: parent?.name,
              count: t.recursive_count ?? t.count ?? 0,
            };
          });
        return topTags;
      }

      const scoredTags: Array<{ tag: TagItem; score: number }> = [];
      for (const t of tags) {
        const nameNorm = t.name.normalize('NFKC').trim().toLowerCase();
        if (!nameNorm || usedNormNames.has(nameNorm)) continue;

        let score = 0;
        if (!cleanToken && hasHash) {
          score = 50;
        } else if (nameNorm === cleanToken) {
          score = 100;
        } else if (nameNorm.startsWith(cleanToken)) {
          score = 80;
        } else if (nameNorm.includes(cleanToken)) {
          score = 50;
        }
        if (score > 0) {
          if (!t.is_category) score += 5;
          scoredTags.push({ tag: t, score });
        }
      }

      scoredTags.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const cntA = a.tag.recursive_count ?? a.tag.count ?? 0;
        const cntB = b.tag.recursive_count ?? b.tag.count ?? 0;
        if (cntB !== cntA) return cntB - cntA;
        return a.tag.name.length - b.tag.name.length || a.tag.id - b.tag.id;
      });

      const options: SuggestionOption[] = scoredTags.slice(0, 8).map(({ tag }) => {
        const parent = tag.parent_id ? tagMap.get(tag.parent_id) : undefined;
        return {
          kind: 'tag',
          id: `tag-${tag.id}`,
          label: tag.name,
          insertText: `#${tag.name}`,
          color: tag.color,
          parentBreadcrumb: parent?.name,
          count: tag.recursive_count ?? tag.count ?? 0,
        };
      });

      if (!hasHash && cleanToken.length >= 1 && options.length < 10) {
        const conceptMatches = visualConceptPresets.filter((p) => {
          const normText = p.text.normalize('NFKC').toLowerCase();
          return normText.includes(cleanToken) && !usedNormNames.has(normText);
        })
          .slice(0, 10 - options.length)
          .map<SuggestionOption>((p) => ({
            kind: 'concept',
            id: `concept-${p.text}`,
            label: p.text,
            insertText: p.text,
            desc: p.desc,
          }));
        options.push(...conceptMatches);
      }

      return options;
    }, [isDropdownOpen, value, tags, tagMap, visualConceptPresets]);

    useEffect(() => {
      if (activeIndex >= suggestions.length) {
        setActiveIndex(suggestions.length > 0 ? 0 : -1);
      }
    }, [suggestions.length, activeIndex]);

    useEffect(() => {
      if (!isDropdownOpen) return;
      const handleOutside = (e: MouseEvent | TouchEvent) => {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
          setIsDropdownOpen(false);
          setActiveIndex(-1);
        }
      };
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('touchstart', handleOutside, { passive: true });
      return () => {
        document.removeEventListener('mousedown', handleOutside);
        document.removeEventListener('touchstart', handleOutside);
      };
    }, [isDropdownOpen]);

    const applySuggestion = (opt: SuggestionOption, mode: 'search' | 'append') => {
      const { prefix } = splitActiveToken(value);
      const nextVal = mode === 'append' ? `${prefix}${opt.insertText} ` : `${prefix}${opt.insertText}`;
      onChange(nextVal);
      setActiveIndex(-1);
      if (mode === 'append') {
        setIsDropdownOpen(true);
        inputRef.current?.focus();
      } else {
        setIsDropdownOpen(false);
        onSearch(nextVal);
      }
    };

    return (
      <form
        action="/api/ai/search-text"
        method="GET"
        onSubmit={(e) => {
          e.preventDefault();
          setIsDropdownOpen(false);
          setActiveIndex(-1);
          onSearch(value);
        }}
        className="relative flex-1 min-w-0 flex items-center gap-1"
      >
        <label htmlFor={inputId} className="sr-only">
          {t('aiSearch.srLabel')}
        </label>
        <div ref={containerRef} className="relative flex-1 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-violet-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            id={inputId}
            name="q"
            type="search"
            role="combobox"
            aria-expanded={isFocused && suggestions.length > 0}
            aria-autocomplete="list"
            aria-controls={`${inputId}-listbox`}
            value={value}
            onFocus={() => {
              setIsFocused(true);
              setIsDropdownOpen(true);
            }}
            onBlur={() => {
              setIsFocused(false);
            }}
            onChange={(e) => {
              onChange(e.target.value);
              setIsDropdownOpen(true);
              setActiveIndex(-1);
            }}
            onCompositionEnd={(e) => {
              compositionEndAtRef.current = e.timeStamp;
            }}
            onKeyDown={(e) => {
              const ne = e.nativeEvent;
              if (
                ne.isComposing ||
                ne.keyCode === 229 ||
                (compositionEndAtRef.current !== null &&
                  Math.abs(e.timeStamp - compositionEndAtRef.current) < 50)
              ) {
                return;
              }

              if (e.key === 'ArrowDown' && suggestions.length > 0) {
                e.preventDefault();
                setIsDropdownOpen(true);
                setActiveIndex((prev) => (prev + 1) % suggestions.length);
                return;
              }
              if (e.key === 'ArrowUp' && suggestions.length > 0) {
                e.preventDefault();
                setIsDropdownOpen(true);
                setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
                return;
              }
              if (e.key === 'Escape' && isDropdownOpen) {
                e.preventDefault();
                setIsDropdownOpen(false);
                setActiveIndex(-1);
                return;
              }
              if (e.key === 'Tab' && isDropdownOpen && suggestions.length > 0) {
                const target = suggestions[activeIndex >= 0 ? activeIndex : 0];
                if (target) {
                  e.preventDefault();
                  applySuggestion(target, 'append');
                }
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (isDropdownOpen && activeIndex >= 0 && suggestions[activeIndex]) {
                  applySuggestion(suggestions[activeIndex], 'search');
                } else {
                  setIsDropdownOpen(false);
                  e.currentTarget.form?.requestSubmit();
                }
              }
            }}
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('aiSearch.placeholder')}
            className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-violet-950/35 border border-violet-500/45 text-xs text-text-primary placeholder:text-violet-300/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-violet-400 transition-colors"
          />
          {value && (
            <button
              type="button"
              aria-label={t('aiSearch.clearAria')}
              onClick={() => {
                onChange('');
                onClear();
                setActiveIndex(-1);
                inputRef.current?.focus();
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          {isDropdownOpen && suggestions.length > 0 && (
            <div
              id={`${inputId}-listbox`}
              role="listbox"
              aria-label={t('aiSearch.listboxAria')}
              className="absolute left-0 right-0 top-full mt-1 z-50 rounded-xl bg-bg-surface/95 border border-violet-500/45 shadow-2xl overflow-hidden backdrop-blur-md max-h-72 overflow-y-auto custom-scrollbar"
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold text-violet-300/80 border-b border-violet-500/20 flex items-center justify-between">
                <span>{t('aiSearch.dropdownHeader')}</span>
                <span className="hidden sm:inline font-mono text-[9px] text-text-muted">
                  {t('aiSearch.dropdownKeys')}
                </span>
              </div>
              {suggestions.map((opt, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <div
                    key={opt.id}
                    role="option"
                    aria-selected={isActive}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs transition-colors ${
                      isActive ? 'bg-violet-600/35 text-white' : 'text-text-secondary hover:bg-violet-600/20'
                    }`}
                    onMouseEnter={() => setActiveIndex(idx)}
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applySuggestion(opt, 'search')}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                    >
                      {opt.kind === 'tag' ? (
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: opt.color || '#8b5cf6' }}
                        />
                      ) : (
                        <Sparkles className="w-3 h-3 text-violet-400 shrink-0" />
                      )}
                      <span className="truncate font-semibold">
                        {opt.kind === 'tag' ? `#${opt.label}` : opt.label}
                      </span>
                      {opt.parentBreadcrumb && (
                        <span className="text-[10px] text-text-muted truncate shrink-0">
                          ({opt.parentBreadcrumb})
                        </span>
                      )}
                      {opt.desc && (
                        <span className="text-[10px] text-violet-300/75 truncate shrink-0">
                          {opt.desc}
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {opt.kind === 'tag' && opt.count !== undefined && (
                        <span className="text-[10px] text-text-muted font-mono tabular-nums-ui">
                          {t('aiSearch.tagCount', { count: formatNumber(opt.count, locale) })}
                        </span>
                      )}
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySuggestion(opt, 'append')}
                        title={t('aiSearch.appendTitle')}
                        className="px-1.5 py-0.5 rounded bg-bg-raised hover:bg-violet-600 text-[10px] text-text-secondary hover:text-white border border-border-default flex items-center gap-0.5 cursor-pointer transition-colors"
                      >
                        <Plus className="w-2.5 h-2.5" />
                        <span>{t('aiSearch.appendBtn')}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={isSearching}
          aria-label={t('aiSearch.submitAria')}
          className="px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
        >
          {isSearching ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Search className="w-3.5 h-3.5" />
          )}
          <span className="hidden md:inline">{t('aiSearch.submitBtn')}</span>
        </button>
      </form>
    );
  }
);

AiSearchInputBox.displayName = 'AiSearchInputBox';
