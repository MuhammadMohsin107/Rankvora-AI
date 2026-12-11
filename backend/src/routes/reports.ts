import { Router } from 'express';
import { exportReport, getAudit, getAudits, getComparison, getTrend } from '../controllers/report.controller.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  reportAuditListQuerySchema,
  reportAuditParamsSchema,
  reportAuditQuerySchema,
  reportComparisonQuerySchema,
  reportExportQuerySchema,
  reportTrendQuerySchema,
} from '../schemas/report.schema.js';

export const reportsRouter = Router();

reportsRouter.use(authenticate);
reportsRouter.get('/trend', validateRequest({ query: reportTrendQuerySchema }), asyncHandler(getTrend));
reportsRouter.get('/comparison', validateRequest({ query: reportComparisonQuerySchema }), asyncHandler(getComparison));
reportsRouter.get('/audits', validateRequest({ query: reportAuditListQuerySchema }), asyncHandler(getAudits));
reportsRouter.get('/audits/:id', validateRequest({ params: reportAuditParamsSchema, query: reportAuditQuerySchema }), asyncHandler(getAudit));
reportsRouter.get('/export', validateRequest({ query: reportExportQuerySchema }), asyncHandler(exportReport));
