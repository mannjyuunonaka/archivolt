import express from 'express';
import {
  attachTagsWithHierarchy,
  cleanupRedundantAncestorFileTags,
} from './tags/hierarchyService.ts';
import mediaTaggingRouter from './tags/mediaTaggingRouter.ts';
import tagMergeRouter from './tags/tagMergeRouter.ts';
import tagCrudRouter from './tags/tagCrudRouter.ts';
import tagPresetsRouter from './tags/tagPresetsRouter.ts';

const router = express.Router();

// 1. Media tagging endpoints (/media/batch-tags, /media/attach-tag, /media/:id/tags)
router.use(mediaTaggingRouter);
// 2. Static tag merge endpoints (/tags/merge, /tags/bulk-merge, /tags/bulk-duplicate-merge)
//    mounted ahead of parameterized /tags/:id routes in tagCrudRouter
router.use(tagMergeRouter);
// 3. Tag CRUD, taxonomy, restore, reorder, batch endpoints (static /tags/* before /tags/:id*)
router.use(tagCrudRouter);
// 4. Tag presets endpoints (static /tag-presets/clear-pins before /tag-presets/:id*)
router.use(tagPresetsRouter);

export { attachTagsWithHierarchy, cleanupRedundantAncestorFileTags };
export default router;
