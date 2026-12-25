import { Router } from 'express';
import { createAssignment, getAssignments, getAssignmentResult, deleteAssignment, regenerateAssignment, triggerAnswerKey } from '../controllers/assignmentController';

import multer from 'multer';
import Assignment from '../models/Assignment';
import { verifyAssignmentAccess } from '../utils/assignmentAccess';

const router = Router();
const upload = multer({ storage: multer.memoryStorage() });

router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const userId = verifyAssignmentAccess(req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]);
  if (!userId) {
    res.status(401).json({ error: 'Sign in to access your assessments.' });
    return;
  }
  res.locals.assignmentUserId = userId;
  next();
});

router.param('id', async (_req, res, next, id) => {
  if (!/^[a-f0-9]{24}$/i.test(id) || !await Assignment.exists({ _id: id, userId: res.locals.assignmentUserId })) {
    res.status(404).json({ error: 'Assignment not found' });
    return;
  }
  next();
});

router.post('/', upload.single('file'), createAssignment);
router.post('/:id/regenerate', regenerateAssignment);
router.post('/:id/answer-key', triggerAnswerKey);
router.get('/', getAssignments);
router.get('/:id/result', getAssignmentResult);
router.delete('/:id', deleteAssignment);

export default router;
