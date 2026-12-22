import express from 'express';
import thumbnailsRouter from './media/thumbnailsRouter.ts';
import queryRouter from './media/queryRouter.ts';
import stacksRouter from './media/stacksRouter.ts';
import mutationsRouter from './media/mutationsRouter.ts';
import transferRouter, { handleStreamMedia } from './media/transferRouter.ts';

const router = express.Router();

router.use(thumbnailsRouter);
router.use(queryRouter);
router.use(stacksRouter);
router.use(mutationsRouter);
router.use(transferRouter);

export { handleStreamMedia };
export default router;
