import { Router } from 'express';
import { getProfile, updateProfile, getUserDataSummary, deleteAccount } from '../controllers/user.controller.js';
import { authenticateToken } from '../middleware/authMiddleware.js';

const router = Router();

// GET /api/user/profile
router.get('/profile', authenticateToken, getProfile);

// PUT /api/user/profile
router.put('/profile', authenticateToken, updateProfile);

// GET /api/user/data-summary
router.get('/data-summary', authenticateToken, getUserDataSummary);

// DELETE /api/user/account
router.delete('/account', authenticateToken, deleteAccount);

export default router;
