import type { MediaDomain, TagFacetRole, TagItem } from '../types.ts';
import { getCurrentLocale, t, type AppLocale } from '../i18n/index.ts';

export function getFacetRoleOptions(
  locale?: AppLocale
): ReadonlyArray<{ value: TagFacetRole | ''; label: string }> {
  const loc = locale ?? getCurrentLocale();
  return [
    { value: '', label: t('taxonomy.facet.inherit', undefined, loc) },
    { value: 'medium', label: t('taxonomy.facet.medium', undefined, loc) },
    { value: 'ai_flag', label: t('taxonomy.facet.ai_flag', undefined, loc) },
    { value: 'subject_scale', label: t('taxonomy.facet.subject_scale', undefined, loc) },
    { value: 'work_character', label: t('taxonomy.facet.work_character', undefined, loc) },
    { value: 'person_name', label: t('taxonomy.facet.person_name', undefined, loc) },
    { value: 'creator', label: t('taxonomy.facet.creator', undefined, loc) },
    { value: 'ai_creator', label: t('taxonomy.facet.ai_creator', undefined, loc) },
    { value: 'camera', label: t('taxonomy.facet.camera', undefined, loc) },
    { value: 'pose', label: t('taxonomy.facet.pose', undefined, loc) },
    { value: 'costume', label: t('taxonomy.facet.costume', undefined, loc) },
    { value: 'attribute', label: t('taxonomy.facet.attribute', undefined, loc) },
  ];
}

export function getFacetRoleLabel(role: TagFacetRole, locale?: AppLocale): string {
  const loc = locale ?? getCurrentLocale();
  return t(`taxonomy.short.${role}` as Parameters<typeof t>[0], undefined, loc);
}

export function getMediaDomainOptions(
  locale?: AppLocale
): ReadonlyArray<{ value: MediaDomain | ''; label: string }> {
  const loc = locale ?? getCurrentLocale();
  return [
    { value: '', label: t('taxonomy.domain.inherit', undefined, loc) },
    { value: 'photo', label: t('taxonomy.domain.photoOpt', undefined, loc) },
    { value: 'illust', label: t('taxonomy.domain.illustOpt', undefined, loc) },
    { value: '3d', label: t('taxonomy.domain.3dOpt', undefined, loc) },
  ];
}

export function getMediaScopePresets(
  locale?: AppLocale
): ReadonlyArray<{ value: string; label: string }> {
  const loc = locale ?? getCurrentLocale();
  return [
    { value: '', label: t('taxonomy.scope.inherit', undefined, loc) },
    { value: 'all', label: t('taxonomy.scope.all', undefined, loc) },
    { value: 'photo', label: t('taxonomy.scope.photo', undefined, loc) },
    { value: 'illust', label: t('taxonomy.scope.illust', undefined, loc) },
    { value: '3d', label: t('taxonomy.scope.3d', undefined, loc) },
    { value: 'illust,3d', label: t('taxonomy.scope.illust3d', undefined, loc) },
    { value: 'photo,3d', label: t('taxonomy.scope.photo3d', undefined, loc) },
    { value: 'photo,illust', label: t('taxonomy.scope.photoIllust', undefined, loc) },
  ];
}

export const ALL_MEDIA_DOMAINS: readonly MediaDomain[] = ['photo', 'illust', '3d'];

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

/**
 * Unified minimum margin confidence required before an inferred (unconfirmed)
 * media domain is surfaced or applied (aligned with server/tagTaxonomy.ts).
 */
export const INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE = 0.05;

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
  const normalized = normalizeMediaScope(scope);
  if (!normalized || normalized === 'all') {
    return new Set<MediaDomain>(ALL_MEDIA_DOMAINS);
  }
  const set = new Set<MediaDomain>();
  for (const part of normalized.split(',')) {
    const d = normalizeMediaDomain(part);
    if (d) set.add(d);
  }
  if (set.size === 0) {
    return new Set<MediaDomain>(ALL_MEDIA_DOMAINS);
  }
  return set;
}

export function getMediaDomainLabel(domain: MediaDomain, locale?: AppLocale): string {
  const loc = locale ?? getCurrentLocale();
  return t(`taxonomy.domain.${domain}` as Parameters<typeof t>[0], undefined, loc);
}

export interface ClientTagMeta {
  id: number;
  ownFacetRole: TagFacetRole | '';
  effectiveFacetRole: TagFacetRole | '';
  facetInherited: boolean;
  ownMediaScope: string;
  effectiveMediaScope: string;
  scopeInherited: boolean;
  ownMediaDomain: MediaDomain | '';
  effectiveMediaDomain: MediaDomain | '';
  domainInherited: boolean;
  breadcrumbPath: string;
  parentPath: string;
  immediateParentName: string;
  isDuplicateName: boolean;
}

export interface ClientTagTaxonomy {
  byId: Map<number, ClientTagMeta>;
  hasConfiguredFacets: boolean;
}

function normalizeNameKey(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase();
}

export function formatMediaScopeLabel(scope: string, locale?: AppLocale): string {
  const loc = locale ?? getCurrentLocale();
  const normalized = normalizeMediaScope(scope);
  if (!normalized || normalized === 'all') return t('taxonomy.scope.common', undefined, loc);
  const parts = normalized
    .split(',')
    .map((p) => normalizeMediaDomain(p))
    .filter((p): p is MediaDomain => Boolean(p));
  if (parts.length === 0 || parts.length >= ALL_MEDIA_DOMAINS.length) {
    return t('taxonomy.scope.common', undefined, loc);
  }
  const sep = loc === 'ja' ? '・' : ' / ';
  return parts.map((d) => getMediaDomainLabel(d, loc)).join(sep);
}

export function buildClientTagTaxonomy(tags: TagItem[]): ClientTagTaxonomy {
  const rawById = new Map<number, TagItem>();
  const nameCounts = new Map<string, number>();

  for (const t of tags) {
    rawById.set(t.id, t);
    const key = normalizeNameKey(t.name);
    if (key) {
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
  }

  const byId = new Map<number, ClientTagMeta>();
  let hasConfiguredFacets = false;

  for (const t of tags) {
    const chainSelfToRoot: TagItem[] = [];
    const seen = new Set<number>();
    let cur: TagItem | undefined = t;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chainSelfToRoot.push(cur);
      if (cur.parent_id === null || cur.parent_id === undefined) break;
      cur = rawById.get(cur.parent_id);
    }

    const ownFacetRole = normalizeFacetRole(t.facet_role);
    if (ownFacetRole) hasConfiguredFacets = true;

    let effectiveFacetRole: TagFacetRole | '' = ownFacetRole;
    if (!effectiveFacetRole) {
      for (let i = 1; i < chainSelfToRoot.length; i++) {
        const role = normalizeFacetRole(chainSelfToRoot[i].facet_role);
        if (role) {
          effectiveFacetRole = role;
          break;
        }
      }
    }

    const ownMediaScope = normalizeMediaScope(t.media_scope);
    let effectiveMediaScope = ownMediaScope;
    if (!effectiveMediaScope) {
      for (let i = 1; i < chainSelfToRoot.length; i++) {
        const sc = normalizeMediaScope(chainSelfToRoot[i].media_scope);
        if (sc) {
          effectiveMediaScope = sc;
          break;
        }
      }
    }
    if (!effectiveMediaScope) effectiveMediaScope = 'all';

    const ownMediaDomain = normalizeMediaDomain(t.media_domain);
    let effectiveMediaDomain: MediaDomain | '' = ownMediaDomain;
    if (!effectiveMediaDomain) {
      for (let i = 1; i < chainSelfToRoot.length; i++) {
        const md = normalizeMediaDomain(chainSelfToRoot[i].media_domain);
        if (md) {
          effectiveMediaDomain = md;
          break;
        }
      }
    }

    const chainRootToSelf = [...chainSelfToRoot].reverse();
    const names = chainRootToSelf.map((n) => n.name);
    const breadcrumbPath = names.join(' > ');
    const parentPath = names.length > 1 ? names.slice(0, -1).join(' > ') : '';
    const immediateParentName = names.length > 1 ? names[names.length - 2] : '';
    const isDuplicateName = (nameCounts.get(normalizeNameKey(t.name)) ?? 0) > 1;

    byId.set(t.id, {
      id: t.id,
      ownFacetRole,
      effectiveFacetRole,
      facetInherited: !ownFacetRole && Boolean(effectiveFacetRole),
      ownMediaScope,
      effectiveMediaScope,
      scopeInherited: !ownMediaScope && Boolean(effectiveMediaScope && effectiveMediaScope !== 'all'),
      ownMediaDomain,
      effectiveMediaDomain,
      domainInherited: !ownMediaDomain && Boolean(effectiveMediaDomain),
      breadcrumbPath,
      parentPath,
      immediateParentName,
      isDuplicateName,
    });
  }

  return { byId, hasConfiguredFacets };
}

/**
 * Formats a concise tag label, adding its immediate parent name when multiple tags
 * share the same name (e.g. "被写体 / 大" vs "作品A / 大").
 */
export function formatDisambiguatedTagLabel(
  tag: { id: number; name: string },
  taxonomy: ClientTagTaxonomy
): string {
  const meta = taxonomy.byId.get(tag.id);
  if (!meta || !meta.isDuplicateName || !meta.immediateParentName) {
    return tag.name;
  }
  return `${meta.immediateParentName} / ${tag.name}`;
}
