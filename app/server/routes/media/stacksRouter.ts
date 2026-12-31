import express from 'express';
import {
  createMediaStack,
  addToMediaStack,
  updateStackOrder,
  setStackCover,
  removeFromStack,
  dissolveStack,
  getStackFiles,
} from '../../db.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { parsePositiveInt } from '../utils.ts';

const router = express.Router();

// Create a new stack
router.post('/stacks', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const { fileIds = [], coverFileId } = req.body || {};
    const ids = Array.isArray(fileIds)
      ? Array.from(
          new Set(
            fileIds
              .map((v) => parsePositiveInt(v))
              .filter((id): id is number => id !== null)
          )
        )
      : [];
    if (ids.length < 2) {
      res.status(400).json({
        error: pickLocale(
          locale,
          'スタックには2枚以上のメディアが必要です',
          'At least 2 files are required to create a stack'
        ),
      });
      return;
    }
    const coverId = parsePositiveInt(coverFileId) ?? undefined;
    const stackId = createMediaStack(ids, coverId, locale);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] create stack error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スタックの作成に失敗しました', 'Failed to create stack'),
    });
  }
});

// Add files to an existing stack
router.post('/stacks/:id/add', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const stackId = parsePositiveInt(req.params.id);
    if (stackId === null) {
      res.status(400).json({
        error: pickLocale(locale, 'スタックIDが不正です', 'Invalid stack ID'),
      });
      return;
    }
    const { fileIds = [] } = req.body || {};
    const ids = Array.isArray(fileIds)
      ? Array.from(
          new Set(
            fileIds
              .map((v) => parsePositiveInt(v))
              .filter((id): id is number => id !== null)
          )
        )
      : [];
    if (ids.length === 0) {
      res.status(400).json({
        error: pickLocale(locale, '追加するファイルが指定されていません', 'No files provided'),
      });
      return;
    }
    addToMediaStack(stackId, ids);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] add to stack error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スタックへの追加に失敗しました', 'Failed to add files to stack'),
    });
  }
});

// Get stack files
router.get('/stacks/:id/files', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const stackId = parsePositiveInt(req.params.id);
    if (stackId === null) {
      res.status(400).json({
        error: pickLocale(locale, 'スタックIDが不正です', 'Invalid stack ID'),
      });
      return;
    }
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] get stack files error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スタック内ファイルの取得に失敗しました', 'Failed to load stack files'),
    });
  }
});

// Update stack order
router.put('/stacks/:id/reorder', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const stackId = parsePositiveInt(req.params.id);
    if (stackId === null) {
      res.status(400).json({
        error: pickLocale(locale, 'スタックIDが不正です', 'Invalid stack ID'),
      });
      return;
    }
    const { orderedFileIds = [] } = req.body || {};
    const ids = Array.isArray(orderedFileIds)
      ? orderedFileIds
          .map((v) => parsePositiveInt(v))
          .filter((id): id is number => id !== null)
      : [];
    if (ids.length === 0) {
      res.status(400).json({
        error: pickLocale(locale, 'orderedFileIds を指定してください', 'orderedFileIds required'),
      });
      return;
    }
    updateStackOrder(stackId, ids);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] reorder stack error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スタックの並び替えに失敗しました', 'Failed to reorder stack'),
    });
  }
});

// Change stack cover
router.put('/stacks/:id/cover', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const stackId = parsePositiveInt(req.params.id);
    const coverFileId = parsePositiveInt(req.body?.coverFileId);
    if (stackId === null || coverFileId === null) {
      res.status(400).json({
        error: pickLocale(
          locale,
          'スタックIDまたはカバーファイルIDが不正です',
          'Invalid stack ID or coverFileId'
        ),
      });
      return;
    }
    setStackCover(stackId, coverFileId);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] set stack cover error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'カバー画像の設定に失敗しました', 'Failed to set stack cover'),
    });
  }
});

// Remove a single file from stack
router.delete('/stacks/:id/files/:fileId', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const stackId = parsePositiveInt(req.params.id);
    const fileId = parsePositiveInt(req.params.fileId);
    if (stackId === null || fileId === null) {
      res.status(400).json({
        error: pickLocale(
          locale,
          'スタックIDまたはファイルIDが不正です',
          'Invalid stack ID or file ID'
        ),
      });
      return;
    }
    removeFromStack(fileId);
    const remainingFiles = getStackFiles(stackId);
    res.json({ success: true, stackId, files: remainingFiles });
  } catch (err) {
    console.error('[API] remove from stack error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スタックからの除外に失敗しました', 'Failed to remove file from stack'),
    });
  }
});

// Dissolve stack (release all files)
router.delete('/stacks/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const stackId = parsePositiveInt(req.params.id);
    if (stackId === null) {
      res.status(400).json({
        error: pickLocale(locale, 'スタックIDが不正です', 'Invalid stack ID'),
      });
      return;
    }
    dissolveStack(stackId);
    res.json({ success: true, stackId });
  } catch (err) {
    console.error('[API] dissolve stack error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スタックの解散に失敗しました', 'Failed to dissolve stack'),
    });
  }
});

export default router;
