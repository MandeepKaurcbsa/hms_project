const express = require('express');
const router = express.Router();
const reviewController = require('../controllers/reviewController');
const authMiddleware = require('../middleware/authMiddleware');

router.post('/order/:id', authMiddleware, reviewController.submitOrderReview);
router.get('/my-reviews', authMiddleware, reviewController.getMyReviews);
router.get('/medicine/:medicineId', reviewController.getMedicineReviews);

module.exports = router;
