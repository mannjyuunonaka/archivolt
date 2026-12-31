import express from 'express';
import embeddingsAndModelsRouter from './ai/embeddingsAndModelsRouter.ts';
import searchAndSimilarRouter from './ai/searchAndSimilarRouter.ts';
import suggestTagsRouter from './ai/suggestTagsRouter.ts';
import reviewQueueRouter from './ai/reviewQueueRouter.ts';
import wdTaggerRouter from './ai/wdTaggerRouter.ts';

const router = express.Router();

router.use(embeddingsAndModelsRouter);
router.use(searchAndSimilarRouter);
router.use(suggestTagsRouter);
router.use(reviewQueueRouter);
router.use(wdTaggerRouter);

export default router;
