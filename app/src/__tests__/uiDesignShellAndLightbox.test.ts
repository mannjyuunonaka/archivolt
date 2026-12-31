import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = path.resolve(__dirname, '..');

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), 'utf8');
}

const OWNED_SHELL_AND_LIGHTBOX_FILES = [
  'components/Sidebar.tsx',
  'components/sidebar/SidebarLibraryNav.tsx',
  'components/sidebar/SidebarPinnedSection.tsx',
  'components/sidebar/SidebarTagContextMenu.tsx',
  'components/sidebar/SidebarTagModals.tsx',
  'components/gallery/GalleryFilterSubBar.tsx',
  'components/gallery/GalleryOverlays.tsx',
  'components/gallery/GalleryTopHeader.tsx',
  'components/gallery/GridContextMenus.tsx',
  'components/gallery/GridHoverPreviewCard.tsx',
  'components/gallery/TimelineScrubber.tsx',
  'components/gallery/virtualGrid/BookshelfSectionHeader.tsx',
  'components/gallery/virtualGrid/GridEmptyState.tsx',
  'components/gallery/virtualGrid/MediaGridCard.tsx',
  'components/lightbox/LightboxFacetGuideSection.tsx',
  'components/lightbox/LightboxImageStage.tsx',
  'components/lightbox/LightboxInspectorPanel.tsx',
  'components/lightbox/LightboxStackSidebar.tsx',
  'components/lightbox/LightboxTopBar.tsx',
  'components/lightbox/LightboxVideoPlayer.tsx',
  'components/LightboxSyncTagTree.tsx',
  'components/LightboxTagContextMenu.tsx',
  'components/MediaInspector.tsx',
  'components/PdfLightboxStage.tsx',
  'components/BatchActionDock.tsx',
  'components/AiSearchInputBox.tsx',
  'components/AiSearchStatusBar.tsx',
] as const;

describe('UI Design System & WCAG 2.2 A11y — App Shell, Gallery & Lightbox', () => {
  it('eliminates all legacy zinc-* utility classes across all owned shell, gallery, and lightbox files', () => {
    const violations: string[] = [];
    for (const relPath of OWNED_SHELL_AND_LIGHTBOX_FILES) {
      const content = readSrc(relPath);
      const matches = content.match(/\bzinc-\d+/g);
      if (matches && matches.length > 0) {
        violations.push(`${relPath}: ${matches.join(', ')}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('eliminates legacy raw charcoal hex UI classes across all owned files', () => {
    const rawHexUtilityRegex =
      /(?:bg|border|text|from|via|to|ring|shadow)-\[[^\]]*#[0-9a-fA-F]{3,6}[^\]]*\]/g;
    const violations: string[] = [];
    for (const relPath of OWNED_SHELL_AND_LIGHTBOX_FILES) {
      const content = readSrc(relPath);
      const matches = content.match(rawHexUtilityRegex);
      if (matches && matches.length > 0) {
        violations.push(`${relPath}: ${matches.join(', ')}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('enforces zero backdrop-blur inside virtualized MediaGridCard.tsx for 60fps scroll performance', () => {
    const cardSource = readSrc('components/gallery/virtualGrid/MediaGridCard.tsx');
    expect(cardSource).not.toMatch(/backdrop-blur/);
  });

  it('provides ARIA menu/menuitem semantics on all owned context & preset menus', () => {
    const menuFiles = [
      'components/sidebar/SidebarTagContextMenu.tsx',
      'components/sidebar/SidebarPinnedSection.tsx',
      'components/gallery/GalleryOverlays.tsx',
      'components/gallery/GridContextMenus.tsx',
      'components/LightboxTagContextMenu.tsx',
    ] as const;

    for (const relPath of menuFiles) {
      const content = readSrc(relPath);
      expect(content, `${relPath} should declare role="menu"`).toContain('role="menu"');
      expect(content, `${relPath} should declare role="menuitem"`).toContain('role="menuitem"');
    }
  });

  it('provides ARIA dialog, accessible names, and toggle states across shell and lightbox controls', () => {
    const tagModals = readSrc('components/sidebar/SidebarTagModals.tsx');
    expect(tagModals).toContain('role="dialog"');
    expect(tagModals).toContain('aria-modal="true"');
    expect(tagModals).toContain('z-[75]');
    expect(tagModals).toContain("e.key === 'Escape'");

    const labeledFiles = [
      'components/Sidebar.tsx',
      'components/gallery/GalleryTopHeader.tsx',
      'components/gallery/GridContextMenus.tsx',
      'components/lightbox/LightboxTopBar.tsx',
      'components/lightbox/LightboxStackSidebar.tsx',
      'components/lightbox/LightboxInspectorPanel.tsx',
      'components/LightboxSyncTagTree.tsx',
      'components/PdfLightboxStage.tsx',
      'components/BatchActionDock.tsx',
      'components/AiSearchInputBox.tsx',
    ] as const;

    for (const relPath of labeledFiles) {
      const content = readSrc(relPath);
      expect(content, `${relPath} should include aria-label`).toContain('aria-label=');
    }

    const toggleFiles = [
      'components/Sidebar.tsx',
      'components/sidebar/SidebarPinnedSection.tsx',
      'components/gallery/GalleryTopHeader.tsx',
      'components/gallery/GalleryFilterSubBar.tsx',
      'components/lightbox/LightboxTopBar.tsx',
      'components/lightbox/LightboxInspectorPanel.tsx',
      'components/lightbox/LightboxVideoPlayer.tsx',
      'components/lightbox/LightboxFacetGuideSection.tsx',
      'components/LightboxSyncTagTree.tsx',
      'components/MediaInspector.tsx',
      'components/PdfLightboxStage.tsx',
      'components/BatchActionDock.tsx',
    ] as const;

    for (const relPath of toggleFiles) {
      const content = readSrc(relPath);
      expect(
        content.includes('aria-pressed=') || content.includes('aria-expanded='),
        `${relPath} should expose aria-pressed or aria-expanded on toggle controls`
      ).toBe(true);
    }
  });

  it('applies .tabular-nums-ui to dynamic counters, sizes, durations, and percentages', () => {
    const numericFiles = [
      'components/Sidebar.tsx',
      'components/sidebar/SidebarLibraryNav.tsx',
      'components/sidebar/SidebarPinnedSection.tsx',
      'components/sidebar/SidebarTagContextMenu.tsx',
      'components/gallery/GalleryTopHeader.tsx',
      'components/gallery/GalleryFilterSubBar.tsx',
      'components/gallery/GridContextMenus.tsx',
      'components/gallery/GridHoverPreviewCard.tsx',
      'components/gallery/TimelineScrubber.tsx',
      'components/gallery/virtualGrid/BookshelfSectionHeader.tsx',
      'components/gallery/virtualGrid/MediaGridCard.tsx',
      'components/lightbox/LightboxImageStage.tsx',
      'components/lightbox/LightboxInspectorPanel.tsx',
      'components/lightbox/LightboxStackSidebar.tsx',
      'components/lightbox/LightboxTopBar.tsx',
      'components/lightbox/LightboxVideoPlayer.tsx',
      'components/LightboxSyncTagTree.tsx',
      'components/MediaInspector.tsx',
      'components/PdfLightboxStage.tsx',
      'components/BatchActionDock.tsx',
      'components/AiSearchInputBox.tsx',
      'components/AiSearchStatusBar.tsx',
    ] as const;

    for (const relPath of numericFiles) {
      const content = readSrc(relPath);
      expect(content, `${relPath} should use tabular-nums-ui`).toContain('tabular-nums-ui');
    }
  });
});
