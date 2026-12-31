import express from 'express';
import authRouter, { extractTokenFromReq } from './system/authRouter.ts';
import statusAndAlltaskerRouter, {
  getLocalIpAddresses,
} from './system/statusAndAlltaskerRouter.ts';
import smartListsRouter from './system/smartListsRouter.ts';
import foldersAndScanRouter from './system/foldersAndScanRouter.ts';
import backupAndMaintenanceRouter, {
  runTrackedBackup,
} from './system/backupAndMaintenanceRouter.ts';
import ghostResolverRouter from './system/ghostResolverRouter.ts';

const router = express.Router();

router.use(authRouter);
router.use(statusAndAlltaskerRouter);
router.use(smartListsRouter);
router.use(foldersAndScanRouter);
router.use(backupAndMaintenanceRouter);
router.use(ghostResolverRouter);

export { extractTokenFromReq, getLocalIpAddresses, runTrackedBackup };
export default router;
