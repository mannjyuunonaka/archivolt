import { pickLocale, type ServerLocale } from './i18n.ts';

export type TagFacetRole =
  | 'medium'
  | 'ai_flag'
  | 'subject_scale'
  | 'work_character'
  | 'person_name'
  | 'creator'
  | 'ai_creator'
  | 'camera'
  | 'pose'
  | 'costume'
  | 'attribute';

export type MediaDomain = 'photo' | 'illust' | '3d';

export const ALL_MEDIA_DOMAINS: readonly MediaDomain[] = ['photo', 'illust', '3d'];

/**
 * Unified minimum margin confidence required before an inferred (unconfirmed)
 * media domain is used for soft scope attenuation, facet guidance, or style-debiased kNN.
 */
export const INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE = 0.05;

export const VALID_FACET_ROLES: ReadonlySet<TagFacetRole> = new Set<TagFacetRole>([
  'medium',
  'ai_flag',
  'subject_scale',
  'work_character',
  'person_name',
  'creator',
  'ai_creator',
  'camera',
  'pose',
  'costume',
  'attribute',
]);

export const STYLE_DEBIASED_FACETS: ReadonlySet<TagFacetRole> = new Set<TagFacetRole>([
  'camera',
  'pose',
  'costume',
  'subject_scale',
]);

export const FACET_DISPLAY_ORDER: readonly TagFacetRole[] = [
  'medium',
  'ai_flag',
  'subject_scale',
  'work_character',
  'person_name',
  'creator',
  'ai_creator',
  'camera',
  'pose',
  'costume',
  'attribute',
];

export const FACET_DISPLAY_LABELS: Record<TagFacetRole, string> = {
  medium: '媒体',
  ai_flag: 'AI生成',
  subject_scale: '被写体大中小',
  work_character: '作品・キャラ',
  person_name: '被写体名',
  creator: '作者',
  ai_creator: 'AI作者',
  camera: 'カメラ視点',
  pose: 'ポージング',
  costume: '衣装',
  attribute: '属性',
};

export const FACET_DISPLAY_LABELS_EN: Record<TagFacetRole, string> = {
  medium: 'Medium',
  ai_flag: 'AI Flag',
  subject_scale: 'Subject Scale',
  work_character: 'Work / Character',
  person_name: 'Subject Name',
  creator: 'Creator',
  ai_creator: 'AI Creator',
  camera: 'Camera Angle',
  pose: 'Pose',
  costume: 'Costume',
  attribute: 'Attribute',
};

export function getFacetDisplayLabel(role: TagFacetRole, locale: ServerLocale = 'en'): string {
  return locale === 'ja' ? FACET_DISPLAY_LABELS[role] : FACET_DISPLAY_LABELS_EN[role];
}

export interface TaxonomyTagInput {
  id: number;
  name: string;
  parent_id: number | null;
  color?: string;
  is_category?: number;
  is_exclusive?: number;
  description?: string;
  aliases?: string;
  facet_role?: string | null;
  media_scope?: string | null;
  media_domain?: string | null;
  direct_count?: number;
  recursive_count?: number;
}

export interface ExclusiveAncestorLink {
  exclusiveRootId: number;
  branchChildId: number;
}

export interface ResolvedTagMeta {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  isCategory: boolean;
  isExclusive: boolean;
  ownFacetRole: TagFacetRole | '';
  effectiveFacetRole: TagFacetRole | '';
  facetRootId: number | null;
  ownMediaScope: string;
  effectiveMediaScope: Set<MediaDomain>;
  effectiveMediaScopeRaw: string;
  ownMediaDomain: MediaDomain | '';
  effectiveMediaDomain: MediaDomain | '';
  exclusiveAncestors: ExclusiveAncestorLink[];
  breadcrumbPath: string;
  parentPath: string;
  isDuplicateName: boolean;
}

export interface TagTaxonomyIndex {
  byId: Map<number, ResolvedTagMeta>;
  domainTagIds: Record<MediaDomain, Set<number>>;
  facetRootIdsByRole: Map<TagFacetRole, number[]>;
  childrenByParent: Map<number, number[]>;
  descendantsByTagId: Map<number, number[]>;
  hasConfiguredFacets: boolean;
  hasAnyMediaDomains: boolean;
}

export interface MissingFacetGuidanceItem {
  facetRole: TagFacetRole;
  label: string;
  rootTagId: number | null;
}

export interface ExclusiveConflictGuidanceItem {
  exclusiveRootId: number;
  exclusiveRootName: string;
  conflictingTags: Array<{
    id: number;
    name: string;
    color: string;
    parentPath: string;
  }>;
}

export interface SoftHintGuidanceItem {
  kind: 'ai_creator_missing_flag' | 'creator_ai_overlap' | 'visual_subject_scale';
  message: string;
  suggestedTagIds: number[];
  suggestedTags: Array<{
    id: number;
    name: string;
    color: string;
    parentPath: string;
  }>;
}

export interface FileTaxonomyGuidance {
  missingFacets: MissingFacetGuidanceItem[];
  exclusiveConflicts: ExclusiveConflictGuidanceItem[];
  softHints: SoftHintGuidanceItem[];
}

export interface InitialTaxonomySuggestion {
  tagId: number;
  name: string;
  parentPath: string;
  childCount: number;
  recommended: {
    facet_role?: TagFacetRole | '';
    media_scope?: string;
    media_domain?: MediaDomain | '';
    is_exclusive?: boolean;
    is_category?: boolean;
  };
  reason: string;
}

export function normalizeFacetRole(raw: unknown): TagFacetRole | '' {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase() as TagFacetRole;
  return VALID_FACET_ROLES.has(cleaned) ? cleaned : '';
}

export function normalizeMediaDomain(raw: unknown): MediaDomain | '' {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'photo' || cleaned === 'illust' || cleaned === '3d') {
    return cleaned;
  }
  return '';
}

export function normalizeMediaScope(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (Array.isArray(raw)) {
    const picked = new Set<MediaDomain>();
    for (const item of raw) {
      const d = normalizeMediaDomain(item);
      if (d) picked.add(d);
    }
    if (picked.size === 0 || picked.size === ALL_MEDIA_DOMAINS.length) return 'all';
    return ALL_MEDIA_DOMAINS.filter((d) => picked.has(d)).join(',');
  }
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned === 'all') return 'all';
  const parts = cleaned
    .split(/[\s,、;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const picked = new Set<MediaDomain>();
  for (const p of parts) {
    if (p === 'all') return 'all';
    const d = normalizeMediaDomain(p);
    if (d) picked.add(d);
  }
  if (picked.size === 0) return '';
  if (picked.size === ALL_MEDIA_DOMAINS.length) return 'all';
  return ALL_MEDIA_DOMAINS.filter((d) => picked.has(d)).join(',');
}

export function parseMediaScopeToSet(scope: string): Set<MediaDomain> {
  if (!scope || scope === 'all') {
    return new Set<MediaDomain>(ALL_MEDIA_DOMAINS);
  }
  const set = new Set<MediaDomain>();
  for (const part of scope.split(',')) {
    const d = normalizeMediaDomain(part);
    if (d) set.add(d);
  }
  if (set.size === 0) {
    return new Set<MediaDomain>(ALL_MEDIA_DOMAINS);
  }
  return set;
}

function normalizeNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

function formatScopeRaw(set: ReadonlySet<MediaDomain>): string {
  if (set.size === 0 || set.size >= ALL_MEDIA_DOMAINS.length) return 'all';
  return ALL_MEDIA_DOMAINS.filter((d) => set.has(d)).join(',');
}

export function buildTagTaxonomyIndex(tags: TaxonomyTagInput[]): TagTaxonomyIndex {
  const rawById = new Map<number, TaxonomyTagInput>();
  const childrenByParent = new Map<number, number[]>();
  const nameCounts = new Map<string, number>();

  for (const t of tags) {
    rawById.set(t.id, t);
    const key = normalizeNameKey(t.name);
    if (key) {
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    if (t.parent_id !== null && t.parent_id !== undefined && t.parent_id !== t.id) {
      let arr = childrenByParent.get(t.parent_id);
      if (!arr) {
        arr = [];
        childrenByParent.set(t.parent_id, arr);
      }
      arr.push(t.id);
    }
  }

  // Cycle-safe descendant map (iterative DFS)
  const descendantsByTagId = new Map<number, number[]>();
  for (const t of tags) {
    const visited = new Set<number>();
    const out: number[] = [];
    const stack: number[] = [t.id];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      out.push(cur);
      const kids = childrenByParent.get(cur);
      if (kids) {
        for (const k of kids) {
          if (!visited.has(k)) stack.push(k);
        }
      }
    }
    descendantsByTagId.set(t.id, out);
  }

  const byId = new Map<number, ResolvedTagMeta>();
  const domainTagIds: Record<MediaDomain, Set<number>> = {
    photo: new Set<number>(),
    illust: new Set<number>(),
    '3d': new Set<number>(),
  };
  const facetRootIdsByRole = new Map<TagFacetRole, number[]>();
  let hasConfiguredFacets = false;
  let hasAnyMediaDomains = false;

  for (const t of tags) {
    // Walk upward from self to root (cycle-safe)
    const chainSelfToRoot: TaxonomyTagInput[] = [];
    const seen = new Set<number>();
    let cur: TaxonomyTagInput | undefined = t;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chainSelfToRoot.push(cur);
      if (cur.parent_id === null || cur.parent_id === undefined) break;
      cur = rawById.get(cur.parent_id);
    }

    const ownFacetRole = normalizeFacetRole(t.facet_role);
    const ownMediaScope = normalizeMediaScope(t.media_scope);
    const ownMediaDomain = normalizeMediaDomain(t.media_domain);

    let effectiveFacetRole: TagFacetRole | '' = '';
    let facetRootId: number | null = null;
    for (const node of chainSelfToRoot) {
      const role = normalizeFacetRole(node.facet_role);
      if (role) {
        effectiveFacetRole = role;
        facetRootId = node.id;
        break;
      }
    }

    let resolvedScopeRaw = '';
    for (const node of chainSelfToRoot) {
      const sc = normalizeMediaScope(node.media_scope);
      if (sc) {
        resolvedScopeRaw = sc;
        break;
      }
    }
    const effectiveMediaScope = parseMediaScopeToSet(resolvedScopeRaw);

    let effectiveMediaDomain: MediaDomain | '' = '';
    for (const node of chainSelfToRoot) {
      const md = normalizeMediaDomain(node.media_domain);
      if (md) {
        effectiveMediaDomain = md;
        break;
      }
    }

    // Build root -> self chain for exclusive ancestor branch tracking and breadcrumbs
    const chainRootToSelf = [...chainSelfToRoot].reverse();
    const exclusiveAncestors: ExclusiveAncestorLink[] = [];
    for (let i = 0; i < chainRootToSelf.length - 1; i++) {
      const anc = chainRootToSelf[i];
      if (Number(anc.is_exclusive) === 1) {
        const branchChild = chainRootToSelf[i + 1];
        exclusiveAncestors.push({
          exclusiveRootId: anc.id,
          branchChildId: branchChild.id,
        });
      }
    }

    const names = chainRootToSelf.map((n) => n.name);
    const breadcrumbPath = names.join(' > ');
    const parentPath = names.length > 1 ? names.slice(0, -1).join(' > ') : '';
    const isDuplicateName = (nameCounts.get(normalizeNameKey(t.name)) ?? 0) > 1;
    const isCategory = Number(t.is_category) === 1;
    const isExclusive = Number(t.is_exclusive) === 1;

    byId.set(t.id, {
      id: t.id,
      name: t.name,
      color: t.color || '#3b82f6',
      parent_id: t.parent_id ?? null,
      isCategory,
      isExclusive,
      ownFacetRole,
      effectiveFacetRole,
      facetRootId,
      ownMediaScope,
      effectiveMediaScope,
      effectiveMediaScopeRaw: formatScopeRaw(effectiveMediaScope),
      ownMediaDomain,
      effectiveMediaDomain,
      exclusiveAncestors,
      breadcrumbPath,
      parentPath,
      isDuplicateName,
    });

    if (ownFacetRole) {
      hasConfiguredFacets = true;
      let roots = facetRootIdsByRole.get(ownFacetRole);
      if (!roots) {
        roots = [];
        facetRootIdsByRole.set(ownFacetRole, roots);
      }
      roots.push(t.id);
    }

    if (effectiveMediaDomain) {
      hasAnyMediaDomains = true;
      if (!isCategory) {
        domainTagIds[effectiveMediaDomain].add(t.id);
      }
    }
  }

  return {
    byId,
    domainTagIds,
    facetRootIdsByRole,
    childrenByParent,
    descendantsByTagId,
    hasConfiguredFacets,
    hasAnyMediaDomains,
  };
}

export function isTagApplicableToDomains(
  meta: ResolvedTagMeta | undefined,
  domains: ReadonlySet<MediaDomain>
): boolean {
  if (!meta || domains.size === 0) return true;
  if (meta.effectiveMediaScope.size >= ALL_MEDIA_DOMAINS.length) return true;
  for (const d of domains) {
    if (meta.effectiveMediaScope.has(d)) return true;
  }
  return false;
}

export function resolveConfirmedDomainsFromTags(
  attachedTagIds: Iterable<number>,
  taxonomy: TagTaxonomyIndex
): Set<MediaDomain> {
  const confirmed = new Set<MediaDomain>();
  for (const tid of attachedTagIds) {
    const meta = taxonomy.byId.get(tid);
    if (meta && meta.effectiveMediaDomain) {
      confirmed.add(meta.effectiveMediaDomain);
    }
  }
  return confirmed;
}

export function detectFileTaxonomyGuidance(params: {
  attachedTagIds: ReadonlySet<number>;
  taxonomy: TagTaxonomyIndex;
  confirmedDomains: ReadonlySet<MediaDomain>;
  inferredDomain: MediaDomain | null;
  inferredConfidence: number;
  aiVisualCandidatesByFacet?: Partial<Record<TagFacetRole, Array<{ id: number; name: string; color: string; parentPath: string }>>>;
  locale?: ServerLocale;
}): FileTaxonomyGuidance {
  const {
    attachedTagIds,
    taxonomy,
    confirmedDomains,
    inferredDomain,
    inferredConfidence,
    aiVisualCandidatesByFacet,
    locale = 'en',
  } = params;

  const missingFacets: MissingFacetGuidanceItem[] = [];
  const exclusiveConflicts: ExclusiveConflictGuidanceItem[] = [];
  const softHints: SoftHintGuidanceItem[] = [];

  // Active domain filter for missing facet applicability
  const activeDomains = new Set<MediaDomain>();
  if (confirmedDomains.size > 0) {
    for (const d of confirmedDomains) activeDomains.add(d);
  } else if (inferredDomain && inferredConfidence >= INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE) {
    activeDomains.add(inferredDomain);
  }

  // Track attached facets
  const attachedRoles = new Set<TagFacetRole>();
  const exclusiveBranchesByRoot = new Map<number, Map<number, number[]>>();

  for (const tid of attachedTagIds) {
    const meta = taxonomy.byId.get(tid);
    if (!meta) continue;
    if (meta.effectiveFacetRole) {
      attachedRoles.add(meta.effectiveFacetRole);
    }
    for (const link of meta.exclusiveAncestors) {
      let branchMap = exclusiveBranchesByRoot.get(link.exclusiveRootId);
      if (!branchMap) {
        branchMap = new Map<number, number[]>();
        exclusiveBranchesByRoot.set(link.exclusiveRootId, branchMap);
      }
      const list = branchMap.get(link.branchChildId);
      if (list) list.push(tid);
      else branchMap.set(link.branchChildId, [tid]);
    }
  }

  // 1. Missing applicable facets (only among facets configured in the library)
  const guideExcludeRoles = new Set<TagFacetRole>(['attribute', 'ai_flag', 'ai_creator']);
  if (taxonomy.hasConfiguredFacets) {
    for (const role of FACET_DISPLAY_ORDER) {
      if (guideExcludeRoles.has(role)) continue;
      if (role === 'creator' && attachedRoles.has('ai_creator')) continue;
      if (attachedRoles.has(role)) continue;

      const rootIds = taxonomy.facetRootIdsByRole.get(role);
      if (!rootIds || rootIds.length === 0) continue;

      // Pick the first root tag applicable to activeDomains
      let applicableRootId: number | null = null;
      for (const rid of rootIds) {
        const meta = taxonomy.byId.get(rid);
        if (meta && isTagApplicableToDomains(meta, activeDomains)) {
          applicableRootId = rid;
          break;
        }
      }
      if (applicableRootId !== null) {
        missingFacets.push({
          facetRole: role,
          label: getFacetDisplayLabel(role, locale),
          rootTagId: applicableRootId,
        });
      }
    }
  }

  // 2. Multi-level exclusive conflicts (non-destructive: surface only, never auto-remove)
  for (const [exclusiveRootId, branchMap] of exclusiveBranchesByRoot.entries()) {
    if (branchMap.size < 2) continue;
    const rootMeta = taxonomy.byId.get(exclusiveRootId);
    const conflictingTags: ExclusiveConflictGuidanceItem['conflictingTags'] = [];
    for (const tagIds of branchMap.values()) {
      for (const tid of tagIds) {
        const m = taxonomy.byId.get(tid);
        if (!m) continue;
        conflictingTags.push({
          id: m.id,
          name: m.name,
          color: m.color,
          parentPath: m.parentPath,
        });
      }
    }
    if (conflictingTags.length >= 2) {
      exclusiveConflicts.push({
        exclusiveRootId,
        exclusiveRootName: rootMeta?.name ?? pickLocale(locale, '排他カテゴリ', 'Exclusive Category'),
        conflictingTags,
      });
    }
  }

  // 3. Soft hints (non-destructive)
  if (attachedRoles.has('ai_creator') && !attachedRoles.has('ai_flag')) {
    const aiFlagCandidates: SoftHintGuidanceItem['suggestedTags'] = [];
    for (const meta of taxonomy.byId.values()) {
      if (meta.effectiveFacetRole === 'ai_flag' && !meta.isCategory && !attachedTagIds.has(meta.id)) {
        aiFlagCandidates.push({
          id: meta.id,
          name: meta.name,
          color: meta.color,
          parentPath: meta.parentPath,
        });
        if (aiFlagCandidates.length >= 3) break;
      }
    }
    if (aiFlagCandidates.length > 0) {
      softHints.push({
        kind: 'ai_creator_missing_flag',
        message: pickLocale(
          locale,
          'AI作者タグが付いています。AI生成区分タグの付与を確認してください',
          'An AI creator tag is attached. Verify whether an AI-generated flag tag should also be added.'
        ),
        suggestedTagIds: aiFlagCandidates.map((c) => c.id),
        suggestedTags: aiFlagCandidates,
      });
    }
  }

  if (attachedRoles.has('creator') && attachedRoles.has('ai_creator')) {
    softHints.push({
      kind: 'creator_ai_overlap',
      message: pickLocale(
        locale,
        '通常作者とAI作者の両方が付与されています（意図した併用か確認）',
        'Both a creator tag and an AI creator tag are attached (confirm if intentional).'
      ),
      suggestedTagIds: [],
      suggestedTags: [],
    });
  }

  if (attachedRoles.has('work_character') && !attachedRoles.has('subject_scale')) {
    const scaleCandidates = aiVisualCandidatesByFacet?.subject_scale ?? [];
    if (scaleCandidates.length > 0) {
      const top = scaleCandidates.slice(0, 2);
      softHints.push({
        kind: 'visual_subject_scale',
        message: pickLocale(
          locale,
          '画像の見た目から推定された被写体大中小の候補（原作サイズ基準ではありません）',
          'Visual subject-scale candidates estimated from appearance (not canon size).'
        ),
        suggestedTagIds: top.map((c) => c.id),
        suggestedTags: top,
      });
    }
  }

  return {
    missingFacets,
    exclusiveConflicts,
    softHints,
  };
}

const SCALE_GROUP_NAMES = new Set(['大', '中', '小', '特大', '極小', '男の娘']);

function buildRawParentPathMap(tags: TaxonomyTagInput[]): {
  rawById: Map<number, TaxonomyTagInput>;
  childrenMap: Map<number, TaxonomyTagInput[]>;
  getParentPath: (t: TaxonomyTagInput) => string;
} {
  const rawById = new Map<number, TaxonomyTagInput>();
  const childrenMap = new Map<number, TaxonomyTagInput[]>();
  for (const t of tags) {
    rawById.set(t.id, t);
    if (t.parent_id !== null && t.parent_id !== undefined && t.parent_id !== t.id) {
      const list = childrenMap.get(t.parent_id);
      if (list) list.push(t);
      else childrenMap.set(t.parent_id, [t]);
    }
  }

  const getParentPath = (t: TaxonomyTagInput): string => {
    const parts: string[] = [];
    const seen = new Set<number>([t.id]);
    let curPid = t.parent_id;
    while (curPid !== null && curPid !== undefined && !seen.has(curPid)) {
      seen.add(curPid);
      const p = rawById.get(curPid);
      if (!p) break;
      parts.unshift(p.name);
      curPid = p.parent_id;
    }
    return parts.join(' > ');
  };

  return { rawById, childrenMap, getParentPath };
}

/**
 * Pure heuristic previewer suggesting initial facet_role / media_scope / media_domain /
 * is_exclusive / is_category metadata without mutating the database.
 */
export function suggestInitialTaxonomyMappings(
  tags: TaxonomyTagInput[],
  locale: ServerLocale = 'en'
): InitialTaxonomySuggestion[] {
  const { rawById, childrenMap, getParentPath } = buildRawParentPathMap(tags);
  const suggestions: InitialTaxonomySuggestion[] = [];
  const suggestedRoleById = new Map<number, TagFacetRole>();

  const getEffectivePreviewRole = (t: TaxonomyTagInput): TagFacetRole | '' => {
    const seen = new Set<number>();
    let cur: TaxonomyTagInput | undefined = t;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const s = suggestedRoleById.get(cur.id) || normalizeFacetRole(cur.facet_role);
      if (s) return s;
      cur = cur.parent_id !== null ? rawById.get(cur.parent_id) : undefined;
    }
    return '';
  };

  // Pass 1: Root and branch-level facet & domain detection (shallowest first)
  const depthOf = (t: TaxonomyTagInput): number => {
    let d = 0;
    const seen = new Set<number>([t.id]);
    let pid = t.parent_id;
    while (pid !== null && pid !== undefined && !seen.has(pid)) {
      seen.add(pid);
      const p = rawById.get(pid);
      if (!p) break;
      d++;
      pid = p.parent_id;
    }
    return d;
  };

  const ordered = [...tags].sort((a, b) => depthOf(a) - depthOf(b) || a.id - b.id);

  for (const t of ordered) {
    const nameNorm = normalizeNameKey(t.name);
    const children = childrenMap.get(t.id) ?? [];
    const childCount = children.length;
    const d = depthOf(t);
    const hasOwnRole = Boolean(normalizeFacetRole(t.facet_role));
    const hasOwnDomain = Boolean(normalizeMediaDomain(t.media_domain));

    if (d <= 2 && !hasOwnRole) {
      if (
        /(媒体|メディア|表現区分|画種|タイプ|種別|\bmedium\b|\bmedia\b|\bformat\b)/.test(nameNorm) &&
        childCount >= 2
      ) {
        suggestedRoleById.set(t.id, 'medium');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'medium',
            media_scope: 'all',
            is_exclusive: true,
            is_category: true,
          },
          reason: pickLocale(
            locale,
            '写真・絵・3Dを排他分類する媒体カテゴリ候補',
            'Candidate medium category for mutually exclusive photo/illust/3D classification'
          ),
        });
        continue;
      }

      if (/(^ai生成$|^ai作品$|^ai区分$|^ai$|^ai[-_\s]?generated$|^ai[-_\s]?flag$)/.test(nameNorm)) {
        suggestedRoleById.set(t.id, 'ai_flag');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'ai_flag',
            media_scope: 'all',
          },
          reason: pickLocale(
            locale,
            '写真・絵・3Dと直交して管理するAI生成区分候補',
            'Candidate AI-generated flag facet orthogonal to photo/illust/3D media'
          ),
        });
        continue;
      }

      if (/(ai作者|ai絵師|ai投稿|aiモデル|aiクリエイタ|ai[-_\s]?creator|ai[-_\s]?artist|ai[-_\s]?model)/.test(nameNorm)) {
        suggestedRoleById.set(t.id, 'ai_creator');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'ai_creator',
            media_scope: 'all',
            is_exclusive: childCount >= 2,
          },
          reason: pickLocale(
            locale,
            'AI作品の作者・モデル管理軸候補',
            'Candidate AI creator / model facet'
          ),
        });
        continue;
      }

      if (
        /(作者|絵師|イラストレーター|作家|クリエイタ|アーティスト|\bcreator\b|\bartist\b|\billustrator\b|\bauthor\b|\bpainter\b)/.test(nameNorm) &&
        !/\bai\b/.test(nameNorm)
      ) {
        suggestedRoleById.set(t.id, 'creator');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'creator',
            media_scope: 'illust,3d',
            is_exclusive: childCount >= 2,
          },
          reason: pickLocale(
            locale,
            '通常作者（絵・3D対象、排他対比で絵柄識別強化）候補',
            'Candidate creator facet (illust/3D scope; exclusivity improves style separation)'
          ),
        });
        continue;
      }

      if (/(被写体名|人物名|モデル名|実写モデル|レイヤー|グラビア|\bperson\b|\bsubject[-_\s]?name\b|\bcosplayer\b)/.test(nameNorm)) {
        suggestedRoleById.set(t.id, 'person_name');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'person_name',
            media_scope: 'photo',
          },
          reason: pickLocale(
            locale,
            '人物写真専用の被写体名軸候補',
            'Candidate subject-name facet scoped to photos'
          ),
        });
        continue;
      }

      if (/(被写体|体格|体型|サイズ|大中小|\bscale\b|\bbody[-_\s]?type\b|\bsize\b)/.test(nameNorm) && childCount >= 2) {
        const hasScaleChildren = children.some((c) => SCALE_GROUP_NAMES.has(normalizeNameKey(c.name)));
        if (hasScaleChildren || /(体格|体型|大中小|\bscale\b|\bbody[-_\s]?type\b)/.test(nameNorm)) {
          suggestedRoleById.set(t.id, 'subject_scale');
          suggestions.push({
            tagId: t.id,
            name: t.name,
            parentPath: getParentPath(t),
            childCount,
            recommended: {
              facet_role: 'subject_scale',
              media_scope: 'all',
              is_exclusive: true,
              is_category: true,
            },
            reason: pickLocale(
              locale,
              '画像の見た目基準で付ける被写体の大中小軸候補',
              'Candidate visual subject-scale facet based on apparent size'
            ),
          });
          continue;
        }
      }

      if (/(作品|キャラ|キャラクター|版権|タイトル|\bcharacter\b|\bseries\b|\bwork\b|\bfranchise\b)/.test(nameNorm) && childCount >= 1) {
        suggestedRoleById.set(t.id, 'work_character');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'work_character',
            media_scope: 'all',
            is_category: true,
          },
          reason: pickLocale(
            locale,
            '作品・キャラクター管理軸候補',
            'Candidate work / character facet'
          ),
        });
        continue;
      }

      if (/(カメラ|視点|アングル|画角|構図|\bcamera\b|\bangle\b|\bviewpoint\b|\bcomposition\b)/.test(nameNorm)) {
        suggestedRoleById.set(t.id, 'camera');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'camera',
            media_scope: 'all',
          },
          reason: pickLocale(
            locale,
            '画風除去クロスドメイン対象のカメラ視点軸候補',
            'Candidate camera-angle facet for style-debiased cross-domain matching'
          ),
        });
        continue;
      }

      if (/(ポーズ|ポージング|姿勢|仕草|\bpose\b|\bposture\b|\bgesture\b)/.test(nameNorm)) {
        suggestedRoleById.set(t.id, 'pose');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'pose',
            media_scope: 'all',
          },
          reason: pickLocale(
            locale,
            '画風除去クロスドメイン対象のポージング軸候補',
            'Candidate pose facet for style-debiased cross-domain matching'
          ),
        });
        continue;
      }

      if (/(衣装|服装|コスチューム|服|ファッション|\bcostume\b|\boutfit\b|\bclothing\b|\bfashion\b)/.test(nameNorm)) {
        suggestedRoleById.set(t.id, 'costume');
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: {
            facet_role: 'costume',
            media_scope: 'all',
          },
          reason: pickLocale(
            locale,
            '写真・絵・3D共通の衣装軸候補',
            'Candidate costume facet shared across photo/illust/3D'
          ),
        });
        continue;
      }
    }

    // Media domain detection for photo / illust / 3d tags
    if (!hasOwnDomain && (d <= 2 || getEffectivePreviewRole(t) === 'medium')) {
      if (
        /(人物写真|^写真$|実写|フォト|グラビア|コスプレ写真|\bphoto\b|\bphotography\b|\blive[-_\s]?action\b)/.test(nameNorm) &&
        !/(絵|イラスト|3d|３d|\billust)/.test(nameNorm)
      ) {
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: { media_domain: 'photo' },
          reason: pickLocale(
            locale,
            '写真ドメイン（photo）の識別タグ候補',
            'Candidate photo domain anchor tag'
          ),
        });
        continue;
      }
      if (
        /(人物絵|イラスト|２d|2d|絵画|アニメ絵|^絵$|\billust|\billustration\b|\banime\b|\bartwork\b|\bdrawing\b)/.test(nameNorm) &&
        !/(写真|実写|3d|３d|\bphoto)/.test(nameNorm)
      ) {
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: { media_domain: 'illust' },
          reason: pickLocale(
            locale,
            'イラストドメイン（illust）の識別タグ候補',
            'Candidate illustration domain anchor tag'
          ),
        });
        continue;
      }
      if (
        /(3d|３d|cgモデル|mmd|blender|バーチャル|\b3d[-_\s]?render\b|\bcgi\b)/.test(nameNorm) &&
        !/(写真|実写|\bphoto)/.test(nameNorm)
      ) {
        suggestions.push({
          tagId: t.id,
          name: t.name,
          parentPath: getParentPath(t),
          childCount,
          recommended: { media_domain: '3d' },
          reason: pickLocale(
            locale,
            '3Dキャラクタードメイン（3d）の識別タグ候補',
            'Candidate 3D domain anchor tag'
          ),
        });
        continue;
      }
    }

    // Detect intermediate 大/中/小 folders inside work_character branches
    if (
      d >= 2 &&
      Number(t.is_category) !== 1 &&
      SCALE_GROUP_NAMES.has(normalizeNameKey(t.name)) &&
      childCount >= 1 &&
      getEffectivePreviewRole(t) === 'work_character'
    ) {
      suggestions.push({
        tagId: t.id,
        name: t.name,
        parentPath: getParentPath(t),
        childCount,
        recommended: { is_category: true },
        reason: pickLocale(
          locale,
          '作品配下の中間整理見出し（被写体の大中小タグと分離）候補',
          'Candidate intermediate grouping header under a work (separates from visual scale tags)'
        ),
      });
    }
  }

  return suggestions;
}
